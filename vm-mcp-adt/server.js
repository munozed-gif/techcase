#!/usr/bin/env node
/**
 * HTTP bridge: wraps mcp-abap-abap-adt-api (stdio) behind a
 * StreamableHTTP endpoint so Anthropic's MCP client can reach it.
 *
 * Setup: clone https://github.com/mario-andreschak/mcp-abap-abap-adt-api
 * into the SAME parent folder as this file, then build it:
 *   cd ../mcp-abap-abap-adt-api && npm install && npm run build
 *
 * ENV vars required:
 *   SAP_URL       e.g. https://your-sap-host:44300
 *   SAP_USER      e.g. BWDEVELOPER
 *   SAP_PASSWORD  your password
 *   SAP_CLIENT    e.g. 100  (default: 100)
 *   SAP_LANGUAGE  e.g. EN   (default: EN)
 *   PORT          HTTP port  (default: 3101)
 *
 *   ADT_PATH      override the path to index.js if needed
 */

import express from 'express';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { isFormObjtype, createFormObject } from './formObjects.js';
import { execSync } from 'node:child_process';
import net from 'node:net';
import https from 'node:https';
import http from 'node:http';
import { SocksProxyAgent } from 'socks-proxy-agent';
import os from 'node:os';
import {
  netContext, currentNet, ensureNetwork, disconnectNetwork, networkStatus,
  reapIdleNetworks, spawnInNetwork, touchNetwork, helperAvailable,
} from './netns.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const PORT = Number(process.env.PORT ?? 3101);
const SERVER_START = Date.now();
const __dir = dirname(fileURLToPath(import.meta.url));

// ── Laptop SOCKS5 tunnel helpers ──────────────────────────────
// When the laptop creates a reverse SSH tunnel (ssh -R 1080:...), all SAP traffic
// can route through the laptop's FortiClient VPN.
const SOCKS_PORT = Number(process.env.SOCKS_PORT ?? 1080);
const SOCKS_URL  = `socks5://127.0.0.1:${SOCKS_PORT}`;

function isSocksUp() {
  return new Promise(resolve => {
    const sock = net.createConnection({ host: '127.0.0.1', port: SOCKS_PORT });
    sock.setTimeout(500);
    sock.on('connect', () => { sock.destroy(); resolve(true); });
    sock.on('error',   () => resolve(false));
    sock.on('timeout', () => { sock.destroy(); resolve(false); });
  });
}

// SAP fetch — always uses https.request directly so we can:
//   1. Skip self-signed cert validation (SAP uses self-signed certs)
//   2. Optionally route through SOCKS5 when laptop tunnel is active
async function sapFetch(url, options = {}) {
  // A project with its own VPN: go through the SOCKS proxy inside that VPN's namespace.
  const vnet = currentNet();
  if (vnet) touchNetwork(vnet.id);
  const useSocks = vnet ? false : (process.env.NO_SOCKS ? false : await isSocksUp());
  const parsed = new URL(url);
  const isHttps = parsed.protocol === 'https:';
  const mod = isHttps ? https : http;
  // The agent must match the protocol: an https.Agent on an http:// URL (e.g. a
  // private trial system on port 50000) throws 'Protocol "http:" not supported'.
  const agent = vnet
    ? new SocksProxyAgent(vnet.socksUrl)
    : useSocks
    ? new SocksProxyAgent(SOCKS_URL)
    : (isHttps ? new https.Agent({ rejectUnauthorized: false }) : new http.Agent());
  return new Promise((resolve, reject) => {
    const reqOpts = {
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.pathname + parsed.search,
      method: options.method || 'GET',
      headers: options.headers || {},
      agent,
      ...(isHttps ? { rejectUnauthorized: false } : {}),
    };
    const req = mod.request(reqOpts, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          headers: { get: (h) => res.headers[h.toLowerCase()] ?? null, entries: () => Object.entries(res.headers) },
          arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
          text: async () => body.toString('utf8'),
          json: async () => JSON.parse(body.toString('utf8')),
        });
      });
    });
    req.on('error', reject);
    if (options.signal) {
      options.signal.addEventListener('abort', () => req.destroy(new Error('AbortError')));
    }
    const bodyData = options.body;
    if (bodyData) req.write(bodyData);
    req.end();
  });
}

// Resolve the ADT server entry point for each supported server type.
//   serverType 'abap-adt-readonly'  → mcp-abap-adt          (16 tools, read-only)
//   serverType 'abap-adt' (default) → mcp-abap-abap-adt-api (127 tools, read+write)
//
// Resolution order for each:
//   1. ADT_PATH / ADT_READONLY_PATH env var (explicit override)
//   2. Sibling git clone: ../mcp-abap-*/dist/index.js
//   3. npm package under node_modules/
function resolveAdtScript(serverType) {
  if (serverType === 'abap-adt-readonly') {
    if (process.env.ADT_READONLY_PATH) return process.env.ADT_READONLY_PATH;
    const sibling = resolve(__dir, '..', 'mcp-abap-adt', 'dist', 'index.js');
    if (existsSync(sibling)) return sibling;
    return resolve(__dir, 'node_modules', 'mcp-abap-adt', 'dist', 'index.js');
  }
  // default: abap-adt (read+write, 127 tools)
  if (process.env.ADT_PATH) return process.env.ADT_PATH;
  const sibling = resolve(__dir, '..', 'mcp-abap-abap-adt-api', 'dist', 'index.js');
  if (existsSync(sibling)) return sibling;
  return resolve(__dir, 'node_modules', 'mcp-abap-abap-adt-api', 'dist', 'index.js');
}

// Pre-resolve both scripts at startup so missing clones are caught early
const ADT_SCRIPTS = {
  'abap-adt':          resolveAdtScript('abap-adt'),
  'abap-adt-readonly': resolveAdtScript('abap-adt-readonly'),
};
Object.entries(ADT_SCRIPTS).forEach(([k, v]) => console.log(`[bridge] ${k}: ${v}`));

// ── DDIC properties for domains and data elements ─────────────────────────────
// mcp-abap-abap-adt-api's createObject only creates DOMA/DTEL skeletons (name,
// description, package) and it has no tool to set their properties, so SAP cannot
// activate them ("Data type ' ' does not exist"). The library it wraps, abap-adt-api,
// has setDomainProperties / setDataElementProperties (the same ADT PUT that Eclipse
// does). Load that library from the MCP clone and call it with its own stateful session:
// lock -> set properties -> unlock, one call at a time, no retries.
const _require = createRequire(import.meta.url);
let _adtApi = null;
function loadAdtApi() {
  if (_adtApi) return _adtApi;
  const candidates = [
    resolve(dirname(ADT_SCRIPTS['abap-adt']), '..', 'node_modules', 'abap-adt-api'),
    resolve(__dir, 'node_modules', 'abap-adt-api'),
  ];
  for (const c of candidates) {
    if (existsSync(c)) { _adtApi = _require(c); return _adtApi; }
  }
  throw new Error('abap-adt-api not found (expected next to mcp-abap-abap-adt-api)');
}

const DDIC_TYPE_RE = /^[A-Z][A-Z0-9_]{1,9}$/;
const ddicInt = (v, d = 0) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) && n >= 0 ? n : d; };
const ddicLabel = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// HTTP options for abap-adt-api's ADTClient (axios): the same route to SAP as sapFetch — the SOCKS proxy
// of the project's VPN namespace, or the VM's SOCKS proxy — so its direct calls reach SAP behind a VPN.
async function adtClientOptions(host) {
  const vnet = currentNet();
  if (vnet) touchNetwork(vnet.id);
  const useSocks = vnet ? false : (process.env.NO_SOCKS ? false : await isSocksUp());
  const isHttps = /^https:/i.test(host);
  const agent = vnet ? new SocksProxyAgent(vnet.socksUrl)
    : useSocks ? new SocksProxyAgent(SOCKS_URL)
    : (isHttps ? new https.Agent({ rejectUnauthorized: false }) : new http.Agent());
  return { timeout: 60000, proxy: false, ...(isHttps ? { httpsAgent: agent } : { httpAgent: agent }) };
}

// Returns { set: true } | { set: false, reason } ; throws on SAP errors.
// Logon language of a write (two-letter ISO code, e.g. ES): the app sends the environment's language, else the user's.
const DEFAULT_SAP_LANGUAGE = (process.env.SAP_LANGUAGE || 'EN').toUpperCase();
const sapLang = v => { const x = String(v ?? '').trim().toUpperCase(); return /^[A-Z]{2}$/.test(x) ? x : DEFAULT_SAP_LANGUAGE; };

async function setDdicProperties({ host, username, password, client, objtype, objectUrl, props, transport, overwrite, language }) {
  const isDoma = /^DOMA/i.test(objtype ?? '');
  const isDtel = /^DTEL/i.test(objtype ?? '');
  if (!isDoma && !isDtel) return { set: false, reason: 'not a domain or data element' };
  if (!props || typeof props !== 'object') return { set: false, reason: 'no properties sent' };

  const { ADTClient, session_types } = loadAdtApi();
  const c = new ADTClient(host, username, password, client, sapLang(language), await adtClientOptions(host));
  c.stateful = session_types.stateful;
  try {
    await c.login();
    let current;
    try { current = isDoma ? await c.getDomainProperties(objectUrl) : await c.getDataElementProperties(objectUrl); }
    catch { current = isDoma ? await c.getDomainProperties(objectUrl, 'inactive') : await c.getDataElementProperties(objectUrl, 'inactive'); }
    const meta = { ...current.metaData };
    // The texts sent are those of the logon language; the original language is kept as it is.
    meta.masterLanguage = meta.masterLanguage || meta.language || sapLang(language);
    meta.language = sapLang(language);
    // SAP keeps the texts of a domain / data element written through ADT only in its original language:
    // a write in another language would overwrite the original texts. Those translations are made in SE63.
    if (String(meta.masterLanguage).toUpperCase() !== sapLang(language)) {
      return { set: false, language: sapLang(language), error: `the texts of ${objectUrl.split('/').pop()?.toUpperCase()} are kept in its original language ${String(meta.masterLanguage).toUpperCase()}: translate them to ${sapLang(language)} in SE63 (not written, so the ${String(meta.masterLanguage).toUpperCase()} texts are kept)` };
    }
    meta.masterLanguage = meta.masterLanguage || meta.language;
    meta.responsible = meta.responsible || username.toUpperCase();
    // Short description (DD01T / DD04T) in the logon language, when the app sends one.
    if (props.description) meta.description = ddicLabel(props.description, 60);

    // Don't overwrite a definition someone already completed (e.g. in SE11/Eclipse)
    // unless the app asks for it (regeneration with feedback).
    const cp = current.properties ?? {};
    const alreadyDefined = isDoma ? !!cp.typeInformation?.datatype : !!(cp.typeName || cp.dataType);
    if (alreadyDefined && !overwrite) return { set: false, reason: 'already defined in SAP' };

    let properties;
    if (isDoma) {
      const datatype = String(props.datatype ?? props.dataType ?? '').toUpperCase().trim();
      if (!DDIC_TYPE_RE.test(datatype)) throw new Error(`invalid domain data type "${datatype}"`);
      const length = ddicInt(props.length);
      const fix = Array.isArray(props.fixValues) ? props.fixValues.filter(f => f && String(f.low ?? '').trim()) : [];
      properties = {
        typeInformation: { datatype, length, decimals: ddicInt(props.decimals) },
        outputInformation: {
          length: ddicInt(props.outputLength, length), style: '', conversionExit: String(props.conversionExit ?? '').toUpperCase(),
          signExists: !!props.signExists, lowercase: !!props.lowercase, ampmFormat: false,
        },
        ...(fix.length ? { valueInformation: { valueTableRef: '', appendExists: false,
          fixValues: fix.slice(0, 200).map(f => ({ low: String(f.low).slice(0, 10), ...(f.high ? { high: String(f.high).slice(0, 10) } : {}), ...(f.text ? { text: ddicLabel(f.text, 60) } : {}) })) } } : {}),
      };
    } else {
      const typeName = String(props.domain ?? props.typeName ?? '').toUpperCase().trim();
      const dataType = String(props.dataType ?? props.datatype ?? '').toUpperCase().trim();
      if (!typeName && !DDIC_TYPE_RE.test(dataType)) throw new Error('data element needs a domain or a data type');
      if (typeName && !/^[A-Z0-9_\/]{2,30}$/.test(typeName)) throw new Error(`invalid domain name "${typeName}"`);
      const l = props.labels ?? props.fieldLabels ?? {};
      const base = ddicLabel(l.long ?? l.medium ?? meta.description ?? '', 40);
      properties = {
        typeName,
        dataType: typeName ? (DDIC_TYPE_RE.test(dataType) ? dataType : '') : dataType,
        dataTypeLength: ddicInt(props.length),
        dataTypeDecimals: ddicInt(props.decimals),
        fieldLabels: {
          shortFieldLabel: ddicLabel(l.short ?? base, 10),
          mediumFieldLabel: ddicLabel(l.medium ?? base, 20),
          longFieldLabel: ddicLabel(l.long ?? base, 40),
          headingFieldLabel: ddicLabel(l.heading ?? l.long ?? base, 55),
        },
      };
    }

    const lock = await c.lock(objectUrl);
    const handle = lock?.LOCK_HANDLE;
    if (!handle) throw new Error('could not lock the object to set its properties');
    try {
      if (isDoma) await c.setDomainProperties(objectUrl, properties, meta, handle, transport || undefined);
      else await c.setDataElementProperties(objectUrl, properties, meta, handle, transport || undefined);
    } finally {
      await c.unLock(objectUrl, handle).catch(() => {});
    }
    return { set: true, properties, language: sapLang(language) };
  } finally {
    await c.logout().catch(() => {});
  }
}

// ── Message texts of a message class (MSAG) ──────────────────────────────────
// createObject makes an empty message class and abap-adt-api has no call for its messages. Eclipse
// keeps them in the class document itself (application/vnd.sap.adt.mc.messageclass+xml, one
// <mc:messages> element per message): read it, add the missing messages, write it back with the same
// stateful session (lock -> PUT -> unlock) and read it again to confirm SAP kept them.
// messages: [{ msgno: '001', text: 'FU &1 enviada', selfExplanatory?: true }]
// Returns { set: true, added, total } | { set: false, reason }; throws on SAP errors.
const MC_TYPE = 'application/vnd.sap.adt.mc.messageclass+xml';
const xmlAttr = s => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const mcMsgNos = xml => new Set([...String(xml).matchAll(/<(?:[\w-]+:)?messages\b[^>]*?\b(?:[\w-]+:)?msgno="(\d{1,3})"/g)].map(m => m[1].padStart(3, '0')));
async function setMessageClassMessages({ host, username, password, client, objectUrl, messages, transport, overwrite, language }) {
  const list = (Array.isArray(messages) ? messages : [])
    .map(m => ({ msgno: String(m?.msgno ?? m?.number ?? '').replace(/\D/g, '').padStart(3, '0').slice(-3), text: String(m?.text ?? m?.msgtext ?? '').replace(/\s+/g, ' ').trim().slice(0, 73), self: m?.selfExplanatory !== false }))
    .filter(m => /^\d{3}$/.test(m.msgno) && m.text);
  if (!list.length) return { set: false, reason: 'no messages sent' };
  const { ADTClient, session_types } = loadAdtApi();
  // The texts are written in the logon language (T100-SPRSL).
  const c = new ADTClient(host, username, password, client, sapLang(language), await adtClientOptions(host));
  c.stateful = session_types.stateful;
  try {
    await c.login();
    const h = c.httpClient;
    const read = async () => String((await h.request(objectUrl, { headers: { Accept: MC_TYPE } }))?.body ?? '');
    let xml = await read();
    if (!/messageClass\b/.test(xml)) return { set: false, reason: 'the message class document could not be read through ADT' };
    // Logon language other than the class's original language: the document shows the original texts, so the
    // texts of this language are written over them (a translation), whatever the numbers already there.
    const master = (xml.match(/adtcore:masterLanguage="([A-Za-z]{2})"/) ?? [])[1]?.toUpperCase() ?? null;
    const translation = !!master && master !== sapLang(language);
    const have = mcMsgNos(xml);
    const todo = list.filter(m => overwrite || translation || !have.has(m.msgno));
    if (!todo.length) return { set: false, reason: 'already defined in SAP' };
    // Prefix of the MessageClass namespace as SAP wrote it (normally "mc").
    const pfx = (xml.match(/xmlns:([\w-]+)="http:\/\/www\.sap\.com\/adt\/MessageClass"/) ?? [])[1] ?? 'mc';
    for (const m of todo) {   // an overwritten message is removed first, then written again
      if (have.has(m.msgno)) xml = xml.replace(new RegExp(`<${pfx}:messages\\b[^>]*?\\b${pfx}:msgno="0*${Number(m.msgno)}"[^>]*?(?:/>|>[\\s\\S]*?</${pfx}:messages>)\\s*`), '');
    }
    const els = todo.map(m => `<${pfx}:messages ${pfx}:msgno="${m.msgno}" ${pfx}:msgtext="${xmlAttr(m.text)}" ${pfx}:selfexplainatory="${m.self ? 'true' : 'false'}" ${pfx}:documented="false"/>`).join('');
    const close = new RegExp(`</${pfx}:messageClass>\\s*$`);
    if (close.test(xml)) xml = xml.replace(close, `${els}</${pfx}:messageClass>`);
    else if (/\/>\s*$/.test(xml)) xml = xml.replace(/\s*\/>\s*$/, `>${els}</${pfx}:messageClass>`);   // empty class written as one element
    else return { set: false, reason: 'unexpected message class document from SAP' };

    const lock = await c.lock(objectUrl);
    const handle = lock?.LOCK_HANDLE;
    if (!handle) throw new Error('could not lock the message class to write its messages');
    try {
      await h.request(objectUrl, { method: 'PUT', body: xml, headers: { 'Content-Type': MC_TYPE, Accept: MC_TYPE },
        qs: { lockHandle: handle, ...(transport ? { corrNr: transport } : {}) } });
    } finally {
      await c.unLock(objectUrl, handle).catch(() => {});
    }
    const after = mcMsgNos(await read());
    const missing = todo.filter(m => !after.has(m.msgno)).map(m => m.msgno);
    if (missing.length) throw new Error(`SAP accepted the write but these messages are not in the class: ${missing.join(', ')}`);
    return { set: true, added: todo.length, total: after.size, language: sapLang(language), ...(master ? { masterLanguage: master } : {}) };
  } finally {
    await c.logout().catch(() => {});
  }
}

// ── ABAP language version of a class ─────────────────────────────────────────
// A class created in a package whose default is "ABAP for Cloud Development" can only use released
// objects. A Clean Core exception (e.g. a subclass of a non-released view exit class) must be
// "Standard ABAP". The MCP tools have no way to set it, so read the class metadata (the same ADT
// resource Eclipse's Properties tab uses), change its abapLanguageVersion attribute and write it back
// with the same stateful session: lock -> PUT metadata -> unlock.
// Returns { set: true, from, to } | { set: false, reason }; throws on SAP errors.
async function setClassLanguageVersion({ host, username, password, client, objectUrl, version, transport }) {
  if (version !== 'standard') return { set: false, reason: `unsupported version "${version}"` };
  const { ADTClient, session_types } = loadAdtApi();
  const c = new ADTClient(host, username, password, client, 'EN', await adtClientOptions(host));
  c.stateful = session_types.stateful;
  try {
    await c.login();
    const h = c.httpClient;
    const ACCEPTS = ['application/vnd.sap.adt.oo.classes.v4+xml', 'application/vnd.sap.adt.oo.classes.v3+xml',
      'application/vnd.sap.adt.oo.classes.v2+xml', 'application/vnd.sap.adt.oo.classes+xml'];
    let xml = null, ctype = null;
    for (const qs of [{}, { version: 'inactive' }]) {
      for (const acc of ACCEPTS) {
        try {
          const r = await h.request(objectUrl, { headers: { Accept: acc }, qs });
          if (r?.body) { xml = String(r.body); ctype = acc; break; }
        } catch { /* try the next media type */ }
      }
      if (xml) break;
    }
    if (!xml) return { set: false, reason: 'the class metadata could not be read through ADT' };
    const m = xml.match(/(\s)((?:[\w-]+:)?abapLanguageVersion)="([^"]*)"/);
    if (!m) return { set: false, reason: 'this system does not expose the ABAP language version through ADT — set it in Eclipse (Properties → General)' };
    const from = m[3];
    const isCloud = /cloud/i.test(from) || from === '5';
    if (!isCloud) return { set: false, reason: `already ${from || 'standard'}` };
    const to = from === '5' ? 'X' : 'standard';
    const next = xml.replace(m[0], `${m[1]}${m[2]}="${to}"`);
    const lock = await c.lock(objectUrl);
    const handle = lock?.LOCK_HANDLE;
    if (!handle) throw new Error('could not lock the class to change its ABAP language version');
    try {
      await h.request(objectUrl, {
        method: 'PUT', headers: { 'Content-Type': ctype, Accept: ctype },
        qs: { lockHandle: handle, ...(transport ? { corrNr: transport } : {}) }, body: next,
      });
    } finally {
      await c.unLock(objectUrl, handle).catch(() => {});
    }
    return { set: true, from, to };
  } finally {
    await c.logout().catch(() => {});
  }
}

// Where a class is registered in a BOPF configuration. The where-used list does not see these references, so
// the BOPF tables with a class-name field are found in the dictionary and read for the class name.
async function bopfClassUsage(c, className) {
  const N = String(className).toUpperCase().replace(/'/g, '');
  try {
    const fields = await c.runQuery(
      "SELECT d~tabname, d~fieldname FROM dd03l AS d INNER JOIN dd02l AS t ON t~tabname = d~tabname AND t~as4local = d~as4local " +
      "WHERE d~tabname LIKE '/BOBF/%' AND d~as4local = 'A' AND t~tabclass = 'TRANSP' AND d~leng >= 30 " +
      "AND ( d~rollname = 'SEOCLSNAME' OR d~fieldname LIKE '%CLASS%' OR d~rollname LIKE '%CLASS%' )", 200);
    const pairs = (fields?.values ?? []).map(v => [String(v.TABNAME ?? '').trim(), String(v.FIELDNAME ?? '').trim()]).filter(([t, f]) => t && f && !f.startsWith('.'));
    if (!pairs.length) return { hits: [], error: 'no BOPF configuration table with a class field was found' };
    const hits = [];
    for (const [t, f] of pairs.slice(0, 60)) {
      try {
        const r = await c.runQuery(`SELECT * FROM ${t} WHERE ${f} = '${N}'`, 5);
        for (const row of (r?.values ?? [])) {
          const bo = row.BO_NAME ?? row.EXT_BO_NAME ?? row.NAME ?? row.BO_KEY ?? '';
          hits.push(`${t}-${f}${bo ? ` (${String(bo).trim()})` : ''}`);
        }
      } catch { /* a table that cannot be read in the data preview: skip it */ }
    }
    return { hits: [...new Set(hits)] };
  } catch (e) {
    return { hits: [], error: String(e?.message ?? e).slice(0, 200) };
  }
}

// ── Removal of a cleanup object (platform "Remove in SAP") ────────────────────
// Only objects the app sends as cleanup of the case (the server validation checks the blueprint, the
// policy and the name). Here: find the object by its exact name, refuse BOPF objects (removed in
// /BOBF/CUST_UI), refuse when another object still uses it, keep a copy of its source, then
// lock -> delete in the transport request (the one SAP already locks it in, if any).
async function deleteSapObject({ host, username, password, client, name, transport, packageName, allowBopf = false }) {
  const N = String(name ?? '').trim().toUpperCase();
  if (!/^(Z|Y)[A-Z0-9_\/]{2,}$/.test(N)) return { ok: false, step: 'name', error: `${N}: only customer objects (Z / Y) can be removed` };
  const { ADTClient, session_types } = loadAdtApi();
  const c = new ADTClient(host, username, password, client, 'EN', await adtClientOptions(host));
  c.stateful = session_types.stateful;
  try {
    await c.login();
    const found = (await c.searchObject(N, undefined, 50)).filter(o => String(o['adtcore:name'] ?? '').toUpperCase() === N);
    if (!found.length) return { ok: true, alreadyGone: true, note: `${N} is not in SAP (already removed)` };
    const obj = found[0];
    const type = String(obj['adtcore:type'] ?? '');
    const uri = String(obj['adtcore:uri'] ?? '');
    const pkg = String(obj['adtcore:packageName'] ?? '').toUpperCase();
    const isBopf = /^BOBF|^BOBX|bobf/i.test(type) || /\/bobf\//i.test(uri);
    // BOPF objects (e.g. an enhancement of a standard business object): only with the separate setting, as an
    // experimental generic ADT removal — SAP accepts or refuses it as a whole; the removal check confirms it.
    if (isBopf && !allowBopf) return { ok: false, step: 'type', type, error: `${N} is a BOPF object (${type}): remove it in transaction /BOBF/CUST_UI (Enhancement Workbench), or turn on "Remove BOPF cleanup objects (experimental)", then verify the removal` };
    if (packageName && pkg && pkg !== String(packageName).toUpperCase()) return { ok: false, step: 'package', error: `${N} is in package ${pkg}, not in the case package ${String(packageName).toUpperCase()} — not removed` };
    // Still used by another object?
    let refs = [];
    try {
      refs = (await c.usageReferences(uri)).filter(r => r.isResult && r['adtcore:name'] && String(r['adtcore:name']).toUpperCase() !== N && !String(r.uri ?? '').startsWith(uri));
    } catch { /* where-used not available for this type */ }
    if (refs.length) return { ok: false, step: 'usage', error: `${N} is still used by: ${[...new Set(refs.map(r => `${r['adtcore:name']}${r['adtcore:type'] ? ` (${r['adtcore:type']})` : ''}`))].slice(0, 8).join(', ')} — remove or change those first` };
    // A class registered in a BOPF configuration (determination, validation, action, ... of a business object or of
    // a BOPF enhancement) is not found by the where-used list: look for it in the BOPF configuration tables.
    if (/^CLAS/i.test(type)) {
      const bopf = await bopfClassUsage(c, N);
      if (bopf.error) return { ok: false, step: 'usage', error: `${N}: could not check whether a BOPF configuration uses this class (${bopf.error}) — not removed; remove it by hand after checking /BOBF/CUST_UI` };
      if (bopf.hits.length) return { ok: false, step: 'usage', error: `${N} is still registered in a BOPF configuration: ${bopf.hits.slice(0, 6).join('; ')} — remove the BOPF entry first (e.g. the enhancement object in /BOBF/CUST_UI), then remove the class` };
    }
    // Copy of its source before removing it (when it has one).
    let backup = null;
    try { backup = String(await c.getObjectSource(`${uri}/source/main`)).slice(0, 200000); } catch { /* no single source (e.g. ENHO) */ }
    // Request: the one SAP already locks it in, else the case request.
    let tr = transport || null, trSource = tr ? 'request' : null;
    try {
      const ti = await c.transportInfo(uri, pkg || packageName || '');
      const locked = ti?.LOCKS?.HEADER?.TRKORR;
      if (locked && locked !== tr) { tr = locked; trSource = 'locked'; }
    } catch { /* keep the given one */ }
    const lock = await c.lock(uri);
    const handle = lock?.LOCK_HANDLE;
    if (!handle) throw new Error(`could not lock ${N}`);
    try {
      await c.deleteObject(uri, handle, tr || undefined);
    } catch (e) {
      await c.unLock(uri, handle).catch(() => {});
      throw e;
    }
    let stillThere = false;
    if (isBopf) {
      try { stillThere = (await c.searchObject(N, undefined, 50)).some(o => String(o['adtcore:name'] ?? '').toUpperCase() === N); } catch { /* the removal check of the app confirms it */ }
    }
    if (stillThere) return { ok: false, step: 'delete', type, error: `${N}: SAP accepted the request but the BOPF object is still in the repository — remove it in /BOFU/CUST_UI`.replace('/BOFU/', '/BOBF/') };
    return { ok: true, deleted: true, name: N, type, uri, package: pkg, transport: tr, transportSource: trSource, requestedTransport: transport || null, backup, experimental: isBopf || undefined };
  } finally {
    await c.logout().catch(() => {});
  }
}

// ── Parse SAP credentials from Authorization header ──────────
// The app sends: Authorization: Bearer <base64(JSON)>
// JSON shape: { host, username, password, client, type, proxyUrl }
function parseSapCreds(authHeader) {
  try {
    if (!authHeader?.startsWith('Bearer ')) return null;
    return JSON.parse(Buffer.from(authHeader.slice(7), 'base64').toString('utf8'));
  } catch { return null; }
}

// ── Subprocess client pool (keyed by SAP host+user) ──────────
// mcp-abap-abap-adt-api enters an "interrupted" state (refusing further calls until
// login/dropSession) when an MCP call is cancelled mid-request. Its own SAP timeout is
// SAP_REQUEST_TIMEOUT_MS; give every MCP call a margin beyond that so the subprocess
// times out and reports first, instead of us cancelling it (README: "Cancellation
// closes real sockets ... an interrupted write may already have changed SAP").
const SAP_REQUEST_TIMEOUT_MS = 90000;
const MCP_CALL_TIMEOUT_MS    = SAP_REQUEST_TIMEOUT_MS + 15000;

const clientPool = new Map();
// Per connection: { lastUsed, inFlight, netId }. Several SAP systems stay connected at once;
// the limit follows the VM's memory (each connection process takes ~100-150 MB).
const clientMeta = new Map();
const MAX_POOL_CLIENTS = Number(process.env.MAX_SAP_CONNECTIONS) ||
  Math.max(2, Math.min(16, Math.floor((os.totalmem() / 1048576 - 1200) / 180)));
const CLIENT_IDLE_MS = Number(process.env.SAP_CONNECTION_IDLE_MINUTES ?? 15) * 60 * 1000;
// Pool key of a SAP connection (same format getClient() uses), in the current request's network.
// The SAP client (mandante) is part of the key: the same user on another client of the same server
// is a different session (a pooled login to client 100 must never answer for client 120).
function poolKeyFor(host, user, serverType, client, language) { const l = language ? String(language).toUpperCase() : DEFAULT_SAP_LANGUAGE; return `${host}|${client ?? ''}|${user}|${serverType}|${currentNet()?.id ?? 'vm'}${l !== DEFAULT_SAP_LANGUAGE ? `|${l}` : ''}`; }
function touchClient(key) { const m = clientMeta.get(key); if (m) m.lastUsed = Date.now(); }
function closeClient(key, why) {
  const c = clientPool.get(key);
  try { c?.close?.(); } catch {}
  clientPool.delete(key);
  clientMeta.delete(key);
  console.log(`[bridge] Closed SAP connection ${key} (${why})`);
}
function makeRoomInPool() {
  while (clientPool.size >= MAX_POOL_CLIENTS) {
    const idle = [...clientMeta.entries()].filter(([, m]) => m.inFlight === 0).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    if (!idle.length) break;  // all busy: go over the limit briefly rather than cut a call
    closeClient(idle[0][0], 'pool full, least recently used');
  }
}
setInterval(() => {
  for (const [k, m] of [...clientMeta.entries()]) {
    if (m.inFlight === 0 && Date.now() - m.lastUsed > CLIENT_IDLE_MS) closeClient(k, 'idle');
  }
  const netsInUse = new Set([...clientMeta.values()].map(m => m.netId).filter(Boolean));
  reapIdleNetworks(netsInUse).catch(e => console.warn(`[netns] reap: ${e.message}`));
}, 60_000).unref();
// Serializes all subprocess spawning — only one subprocess may be created at a time on this VM.
let _spawnMutex = Promise.resolve();

async function getClient(creds) {
  // Prefer per-request credentials from the auth token; fall back to .env
  const sapUrl      = creds?.host       || process.env.SAP_URL      || '';
  const sapUser     = creds?.username   || process.env.SAP_USER     || '';
  const sapPassword = creds?.password   || process.env.SAP_PASSWORD || '';
  const sapClient   = creds?.client     || process.env.SAP_CLIENT   || '100';
  const sapLanguage = creds?.language ? sapLang(creds.language) : DEFAULT_SAP_LANGUAGE;
  const serverType  = creds?.serverType || 'abap-adt';

  const adtScript = ADT_SCRIPTS[serverType] ?? ADT_SCRIPTS['abap-adt'];

  const vnet = currentNet();
  const key = poolKeyFor(sapUrl, sapUser, serverType, sapClient, sapLanguage);
  // Fast path — subprocess already connected
  if (clientPool.has(key)) { touchClient(key); return clientPool.get(key); }

  // Acquire global spawn mutex: concurrent callers (e.g. infra check + write-queue poller)
  // both pass the pool check above because getClient is async. The mutex ensures only one
  // subprocess is ever being spawned at a time, preventing OOM on memory-constrained VMs.
  const _spawnResult = _spawnMutex.then(async () => {
    // Re-check after acquiring the lock — a concurrent call may have just spawned this client.
    if (clientPool.has(key)) { touchClient(key); return clientPool.get(key); }

    // Keep several SAP connections open (limit sized to the VM's memory): make room by
    // closing the least recently used idle ones — never one with a call in progress.
    makeRoomInPool();

    // Pass SOCKS5 proxy env vars to subprocesses — respected by axios, undici, and some node:https uses
    const proxyEnv = {};
    const socksActive = vnet ? false : (process.env.NO_SOCKS ? false : await isSocksUp());
    if (socksActive) {
      proxyEnv.ALL_PROXY   = SOCKS_URL;
      proxyEnv.HTTPS_PROXY = SOCKS_URL;
      proxyEnv.HTTP_PROXY  = SOCKS_URL;
    }

    // mcp-abap-abap-adt-api (R+W) throws if NODE_TLS_REJECT_UNAUTHORIZED=0 is set —
    // it explicitly blocks that flag and requires NODE_EXTRA_CA_CERTS instead.
    // mcp-abap-adt (R/O) uses TLS_REJECT_UNAUTHORIZED (a different var) — keep as-is.
    // mcp-abap-abap-adt-api only accepts an http:// SAP_URL with SAP_ALLOW_HTTP=1
    // ("explicitly permits a trusted private HTTP origin"). Allow it only for
    // private-network addresses (e.g. a trial system in the VM's own VPC), never
    // for public hosts.
    let privateHttp = false;
    try {
      const u = new URL(sapUrl);
      privateHttp = u.protocol === 'http:' &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|localhost$)/.test(u.hostname);
    } catch {}
    const tlsEnv = serverType === 'abap-adt'
      ? {
          // Provide CA cert via env if available; if blank the subprocess uses system trust store
          ...(process.env.NODE_EXTRA_CA_CERTS
            ? { NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS }
            : {}),
          ...(privateHttp ? { SAP_ALLOW_HTTP: '1' } : {}),
        }
      : {
          NODE_TLS_REJECT_UNAUTHORIZED: '0',
          TLS_REJECT_UNAUTHORIZED: '0',
        };

    // Inside the project's VPN namespace when it has one (as the same user, same environment).
    const spawnSpec = spawnInNetwork(vnet, vnet ? process.execPath : 'node', ['--max-old-space-size=256', adtScript]);
    const transport = new StdioClientTransport({
      command: spawnSpec.command,
      args: spawnSpec.args,
      env: {
        ...process.env,
        SAP_URL:      sapUrl,
        SAP_USER:     sapUser,
        SAP_USERNAME: sapUser,         // mcp-abap-adt uses SAP_USERNAME
        SAP_PASSWORD: sapPassword,
        SAP_CLIENT:   sapClient,
        SAP_LANGUAGE: sapLanguage,
        SAP_REQUEST_TIMEOUT_MS: String(SAP_REQUEST_TIMEOUT_MS),
        ...tlsEnv,
        ...proxyEnv,
      },
    });

    const client = new Client({ name: 'adt-http-bridge', version: '1.0.0' });
    await client.connect(transport);

    // mcp-abap-abap-adt-api runs ONE operation at a time on its single SAP session and
    // rejects overlaps with "SAP session is busy" (429). Several callers share this
    // subprocess (pipeline writes, infrastructure checks, Claude MCP sessions), so queue
    // every call: each starts only after the previous one has finished.
    const rawClientCallTool = client.callTool.bind(client);
    let callChain = Promise.resolve();
    client.callTool = (...callArgs) => {
      const meta = clientMeta.get(key);
      if (meta) { meta.inFlight++; meta.lastUsed = Date.now(); }
      if (vnet) touchNetwork(vnet.id);
      const run = callChain.then(() => rawClientCallTool(...callArgs));
      callChain = run.then(() => {}, () => {});
      return run.finally(() => {
        const m = clientMeta.get(key);
        if (m) { m.inFlight = Math.max(0, m.inFlight - 1); m.lastUsed = Date.now(); }
      });
    };

    transport.onclose = () => {
      console.warn(`[bridge] Client closed for ${key} — will respawn`);
      clientPool.delete(key);
      clientMeta.delete(key);
    };

    clientPool.set(key, client);
    clientMeta.set(key, { lastUsed: Date.now(), inFlight: 0, netId: vnet?.id ?? null });
    console.log(`[bridge] Connected subprocess (${serverType}) for ${sapUrl} / ${sapUser}${vnet ? ` via VPN ${vnet.ns}` : ''} — ${clientPool.size}/${MAX_POOL_CLIENTS} open`);
    return client;
  });

  // Advance the mutex regardless of success or failure so future spawns are not blocked.
  _spawnMutex = _spawnResult.then(() => {}, () => {});
  return _spawnResult;
}

// ── Auto-register tunnel URL in Supabase system_settings ─────
// When PUBLIC_URL + SUPABASE_URL + SUPABASE_ANON_KEY are set (via start-local.sh),
// upsert { key: 'adt_bridge_tunnel_url', value: PUBLIC_URL } so the platform can
// auto-detect the new URL without manual copy-paste after each restart.
async function registerTunnelUrl() {
  const publicUrl   = process.env.PUBLIC_URL?.trim();
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  // Prefer service key (bypasses RLS); fall back to anon key
  // Strip any non-printable / non-ASCII chars that could corrupt the HTTP header
  const rawKey = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_ANON_KEY || '';
  const supabaseKey = rawKey.trim().replace(/[^\x21-\x7E]/g, '');
  if (!publicUrl || !supabaseUrl || !supabaseKey) return;

  try {
    const endpoint = `${supabaseUrl}/rest/v1/system_settings`;
    const payload  = JSON.stringify({ key: 'adt_bridge_tunnel_url', value: publicUrl });
    const res = await new Promise((resolve, reject) => {
      const u = new URL(endpoint);
      const req = https.request({
        hostname: u.hostname,
        path: u.pathname + '?on_conflict=key',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': supabaseKey,
          'Authorization': `Bearer ${supabaseKey}`,
          'Prefer': 'resolution=merge-duplicates',
        },
      }, (r) => { r.resume(); resolve(r.statusCode); });
      req.on('error', reject);
      req.write(payload);
      req.end();
    });
    console.log(`[bridge] Registered tunnel URL in Supabase (HTTP ${res}): ${publicUrl}`);
  } catch (e) {
    console.warn(`[bridge] Could not register tunnel URL: ${e.message}`);
  }
}

// ── Express app ───────────────────────────────────────────────
const app = express();
// Raw body for /sap-proxy (SAP expects exact bytes); JSON for everything else
app.use('/sap-proxy', express.raw({ type: '*/*', limit: '4mb' }));
app.use(express.json({ limit: '4mb' }));

app.use((_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,mcp-session-id,X-Sap-Target,X-App-Token,X-CSRF-Token,sap-client,corrNbr,Accept');
  if (_req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// ── App-user check on action endpoints ───────────────────────
// This bridge is reachable on a public Cloudflare URL, while mcp-abap-abap-adt-api is
// "a trusted operator tool, not … a multi-user service". SAP writes, the SAP proxy,
// VPN control and SAP checks therefore require a logged-in app user: the browser (or
// /api/adt-write on its behalf) sends its Supabase access token in X-App-Token, and we
// verify it with Supabase (production and preproduction). /health and /status stay open.
const APP_AUTH_PROJECTS = [
  [process.env.SUPABASE_URL,     process.env.SUPABASE_SERVICE_KEY],
  [process.env.SUPABASE_URL_DEV, process.env.SUPABASE_SERVICE_KEY_DEV],
].map(([u, k]) => [String(u || '').trim().replace(/\/$/, ''), String(k || '').trim().replace(/[^\x21-\x7E]/g, '')])
 .filter(([u, k]) => u && k);
const _appTokenCache = new Map(); // token -> { until (ms), user: { id, url, key } }
// The app user behind a token (and which Supabase project it belongs to), or null.
async function appUserFromToken(token) {
  if (!token || typeof token !== 'string') return null;
  const now = Date.now();
  const hit = _appTokenCache.get(token);
  if (hit && hit.until > now) return hit.user;
  for (const [url, key] of APP_AUTH_PROJECTS) {
    try {
      const r = await fetch(`${url}/auth/v1/user`, {
        headers: { apikey: key, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(8000),
      });
      if (r.ok) {
        const body = await r.json().catch(() => ({}));
        if (!body?.id) continue;
        const user = { id: body.id, url, key };
        if (_appTokenCache.size > 500) _appTokenCache.clear();
        _appTokenCache.set(token, { until: now + 5 * 60 * 1000, user });
        return user;
      }
    } catch { /* try the next project */ }
  }
  return null;
}
async function isValidAppToken(token) {
  return !!(await appUserFromToken(token));
}
let _warnedNoAppAuth = false;
async function requireAppUser(req, res, next) {
  if (req.method === 'OPTIONS') return next();
  // Explicit opt-in for a local test bridge only; never set it on a bridge reachable from the internet.
  if (process.env.BRIDGE_ALLOW_ANONYMOUS === '1') {
    if (!_warnedNoAppAuth) { console.warn('[bridge] BRIDGE_ALLOW_ANONYMOUS=1 — action endpoints are OPEN (test bridges only)'); _warnedNoAppAuth = true; }
    return next();
  }
  // Fail closed: without Supabase credentials no user can be verified, so nobody gets in.
  if (!APP_AUTH_PROJECTS.length) {
    if (!_warnedNoAppAuth) { console.error('[bridge] No Supabase credentials (SUPABASE_URL / SUPABASE_SERVICE_KEY) — action endpoints are CLOSED until they are set'); _warnedNoAppAuth = true; }
    return res.status(503).json({ ok: false, error: 'Bridge not configured: it cannot verify platform users (missing Supabase credentials)' });
  }
  const user = await appUserFromToken(req.headers['x-app-token']);
  if (user) { req.appUser = user; return next(); }
  return res.status(401).json({ ok: false, error: 'App login required — sign in to the platform and retry' });
}
app.use(['/sap-proxy', '/vpn', '/sap-write', '/sap-write-mcp', '/sap-info', '/mcp-test', '/transport-release'], requireAppUser);

// ── SAP passwords filled in server-side ──────────────────────
// SAP environment passwords are kept in the database (sap_env_secrets), readable only with
// the service key. The app sends host + SAP user without the password; here it is looked
// up for the logged-in user (sap_env_password_for checks they may use that SAP system:
// staff, the customer, or someone on one of its cases/projects). A password sent by the
// caller is used as is.
// Service-role headers. Supabase's newer secret keys (sb_secret_…) are not JWTs and are
// rejected in "Authorization: Bearer"; send them only as apikey. Legacy service_role JWTs
// work either way.
function serviceHeaders(key, extra = {}) {
  return { apikey: key, ...(String(key).startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), ...extra };
}
async function supabaseRpc(url, key, fn, args) {
  const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: serviceHeaders(key, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) {
    const body = (await r.text().catch(() => '')).slice(0, 200);
    throw new Error(`${fn}: HTTP ${r.status} ${body}`);
  }
  return r.json();
}
// Password + VPN profile of the SAP environment (host / SAP user / client) for this platform
// user — sap_env_connection_for checks they may use it. { password, vpn } or null.
async function lookupSapConnection(user, host, username, client) {
  if (!user || !host || !username) return null;
  const args = { p_user: user.id, p_host: String(host), p_username: String(username), p_client: client ? String(client) : null };
  try {
    const c = await supabaseRpc(user.url, user.key, 'sap_env_connection_for', args);
    return c && typeof c === 'object' ? c : null;
  } catch (e) {
    // Database without per-project VPNs yet: fall back to the password lookup only.
    if (/HTTP 404/.test(e.message)) {
      try {
        const pw = await supabaseRpc(user.url, user.key, 'sap_env_password_for', args);
        return { password: typeof pw === 'string' && pw ? pw : null, vpn: null };
      } catch (e2) { console.warn(`[bridge] SAP password lookup failed: ${e2.message}`); return null; }
    }
    console.warn(`[bridge] SAP connection lookup failed: ${e.message}`);
    return null;
  }
}

// Runs the rest of the request inside the SAP environment's VPN (when it has a profile):
// connects it if needed, then sapFetch()/getClient() use that network via netContext.
async function runInSapNetwork(conn, res, next) {
  if (!conn?.vpn) return next();
  let vnet;
  try {
    vnet = await ensureNetwork(conn.vpn);
  } catch (e) {
    const setupHint = (await helperAvailable()) ? '' : ' — the VM is not set up for project VPNs yet (run vm-mcp-adt/setup-netns.sh)';
    return res.status(502).json({ ok: false, vpn: true, error: `VPN "${conn.vpn.name ?? ''}" could not connect: ${e.message}${setupHint}` });
  }
  return netContext.run({ net: vnet }, () => next());
}

async function fillSapPassword(req, res, next) {
  if (req.method === 'OPTIONS' || !req.appUser) return next();
  let conn = null;
  try {
    const auth = String(req.headers['authorization'] ?? '');
    const b = req.body;
    const hasBody = b && typeof b === 'object' && !Buffer.isBuffer(b);
    if (auth.startsWith('Bearer ')) {
      // base64(JSON) credentials token (same format as /mcp)
      const creds = parseSapCreds(auth);
      if (creds?.host && creds?.username) {
        conn = await lookupSapConnection(req.appUser, creds.host, creds.username, creds.client);
        if (!creds.password && conn?.password) {
          req.headers['authorization'] = 'Bearer ' + Buffer.from(JSON.stringify({ ...creds, password: conn.password })).toString('base64');
        }
      }
    } else if (auth.startsWith('Basic ') && req.headers['x-sap-target']) {
      // SAP proxy: Basic user:password, target in X-Sap-Target
      const dec = Buffer.from(auth.slice(6), 'base64').toString('utf8');
      const i = dec.indexOf(':');
      const user = i >= 0 ? dec.slice(0, i) : dec;
      const pass = i >= 0 ? dec.slice(i + 1) : '';
      if (user) {
        conn = await lookupSapConnection(req.appUser, req.headers['x-sap-target'], user, req.headers['sap-client']);
        if ((!pass || pass === 'undefined') && conn?.password) {
          req.headers['authorization'] = 'Basic ' + Buffer.from(`${user}:${conn.password}`).toString('base64');
        }
      }
    }
    if (hasBody && b.host && b.username) {
      conn = conn ?? await lookupSapConnection(req.appUser, b.host, b.username, b.client);
      if (!b.password && conn?.password) b.password = conn.password;
    }
  } catch (e) {
    console.warn(`[bridge] fillSapPassword: ${e.message}`);
  }
  return runInSapNetwork(conn, res, next);
}
app.use(['/sap-proxy', '/sap-write', '/sap-write-mcp', '/sap-info', '/mcp-test', '/transport-release'], fillSapPassword);

// ── Project VPN status / connect / disconnect (SAP setup screens) ──
// Body: { host, username, client } of a SAP environment. Only users who may use that
// environment see or change its VPN (sap_env_connection_for checks it).
app.post('/net/:action(status|connect|disconnect)', requireAppUser, async (req, res) => {
  try {
    const { host, username, client } = req.body ?? {};
    if (!host || !username) return res.status(400).json({ ok: false, error: 'host and username are required' });
    const conn = await lookupSapConnection(req.appUser, host, username, client);
    if (!conn) return res.status(404).json({ ok: false, error: 'No SAP environment you can use matches this host and user' });
    if (!conn.vpn) return res.json({ ok: true, mode: 'direct', vpn: null });
    const base = { id: conn.vpn.id, name: conn.vpn.name, type: conn.vpn.type, gateway: conn.vpn.gateway };
    if (!(await helperAvailable())) {
      return res.json({ ok: false, mode: 'vpn', vpn: { ...base, state: 'not-set-up' },
        error: 'The VM is not set up for project VPNs yet (run vm-mcp-adt/setup-netns.sh)' });
    }
    const action = req.params.action;
    if (action === 'connect') {
      try { await ensureNetwork(conn.vpn); }
      catch (e) { return res.json({ ok: false, mode: 'vpn', vpn: { ...base, ...(await networkStatus(conn.vpn.id)) }, error: e.message }); }
    } else if (action === 'disconnect') {
      await disconnectNetwork(conn.vpn.id);
    }
    const st = await networkStatus(conn.vpn.id);
    res.json({ ok: action !== 'connect' || st.state === 'up', mode: 'vpn', vpn: { ...base, ...st } });
  } catch (e) {
    res.status(500).json({ ok: false, error: (e?.message ?? String(e)).slice(0, 300) });
  }
});

// ── Write tickets (server-side validation) ───────────────────
// /api/adt-write checks the user's role permission and the case's validation rules
// (Global → Customer → Project) and then issues a one-time ticket for that exact write or
// release (table sap_action_tickets). SAP writes and transport releases are only done with
// a valid, unused ticket, so those checks cannot be skipped by calling this bridge directly.
// BRIDGE_REQUIRE_TICKET=0 turns this off (emergency only).
const _normHost = (h) => String(h ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
async function consumeTicket(ticketId, { action, objectName = null, transport = null, host = null }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(ticketId ?? ''))) return { ok: false, error: 'missing write ticket' };
  for (const [url, key] of APP_AUTH_PROJECTS) {
    try {
      const now = new Date().toISOString();
      const r = await fetch(`${url}/rest/v1/sap_action_tickets?id=eq.${ticketId}&used_at=is.null&expires_at=gt.${encodeURIComponent(now)}`, {
        method: 'PATCH',
        headers: serviceHeaders(key, { 'Content-Type': 'application/json', Prefer: 'return=representation' }),
        body: JSON.stringify({ used_at: now }),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) continue;
      const rows = await r.json().catch(() => []);
      const t = Array.isArray(rows) ? rows[0] : null;
      if (!t) continue;
      if (t.action !== action) return { ok: false, error: 'ticket is for a different action' };
      if (objectName && t.object_name && String(t.object_name).toUpperCase() !== String(objectName).toUpperCase()) return { ok: false, error: 'ticket is for a different object' };
      if (transport && t.transport && String(t.transport).toUpperCase() !== String(transport).toUpperCase()) return { ok: false, error: 'ticket is for a different transport' };
      if (host && t.sap_host && t.sap_host !== _normHost(host)) return { ok: false, error: 'ticket is for a different SAP system' };
      return { ok: true, ticket: t };
    } catch { /* try the next project */ }
  }
  return { ok: false, error: 'write ticket is invalid, expired or already used' };
}
function requireTicket(action) {
  return async (req, res, next) => {
    if (req.method === 'OPTIONS') return next();
    if (process.env.BRIDGE_REQUIRE_TICKET === '0' || process.env.BRIDGE_ALLOW_ANONYMOUS === '1') return next();
    if (!APP_AUTH_PROJECTS.length) return next(); // no Supabase credentials: cannot check (warned above)
    const creds = parseSapCreds(req.headers['authorization']) || {};
    const r = await consumeTicket(req.body?.ticket, {
      action,
      objectName: action === 'write' ? (req.body?.name || null) : null,
      transport: action === 'release' ? (req.body?.transport || null) : null,
      host: creds.host || req.body?.host || null,
    });
    if (r.ok) return next();
    console.warn(`[bridge] ${req.path} refused: ${r.error}`);
    return res.status(403).json({ ok: false, validation: true, error: `Server validation: ${r.error} — run it from the platform (case → SAP implementation / Transports)` });
  };
}
app.post(['/sap-write', '/sap-write-mcp'], requireTicket('write'));
app.post('/transport-release', requireTicket('release'));

// Health endpoint (used by infrastructure check)
const BRIDGE_STARTED_AT = new Date().toISOString();
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'abap-adt-bridge',
    version: '1.0.0',
    // What this build can do (to check from outside that the VM runs the current code) and when it started.
    features: ['ddic-properties', 'class-language-version', 'message-class-texts', 'msag-unlock-existing', 'logon-language', 'message-class-translations', 'ddic-translations', 'ddic-original-language-only', 'create-in-logon-language', 'rap-objects', 'form-objects', 'autoconfig-classrun'],
    startedAt: BRIDGE_STARTED_AT,
    servers: {
      'abap-adt':          { available: existsSync(ADT_SCRIPTS['abap-adt']),          tools: 127 },
      'abap-adt-readonly': { available: existsSync(ADT_SCRIPTS['abap-adt-readonly']), tools: 16  },
    },
    // runtime state — helps infra check show full MCP chain
    activeSessions: null, // filled after sessions Map is defined (see /mcp-probe)
    poolClients: null,
  });
});

// MCP probe — reports runtime subprocess pool + session state
// Handler runs only after full module init so clientPool and sessions are always defined
// Public: counts only. The pool keys (SAP host, client and user of each open connection) and the
// file paths are shown only to a logged-in platform user — they tell an attacker what to target.
app.get('/mcp-probe', async (req, res) => {
  const base = { ok: true, activeSessions: sessions.size, poolClients: clientPool.size,
    rw: { exists: existsSync(ADT_SCRIPTS['abap-adt']) }, ro: { exists: existsSync(ADT_SCRIPTS['abap-adt-readonly']) } };
  const user = APP_AUTH_PROJECTS.length ? await appUserFromToken(req.headers['x-app-token']).catch(() => null) : null;
  if (!user) return res.json(base);
  res.json({ ...base, poolKeys: [...clientPool.keys()],
    rw: { ...base.rw, path: ADT_SCRIPTS['abap-adt'] }, ro: { ...base.ro, path: ADT_SCRIPTS['abap-adt-readonly'] } });
});

// Infrastructure status — mirrors /status on the custom MCP server
app.get('/status', async (_req, res) => {
  let vpn = false, vpnDetail = '', vpnService = '';
  const isMac = process.platform === 'darwin';
  try {
    try {
      // Mac (FortiClient uses utun*): use ifconfig; Linux: use ip link
      let ifaces = '';
      if (isMac) {
        ifaces = execSync('ifconfig 2>/dev/null | grep -oE "^(ppp|tun|utun)[0-9]+" | head -3', { timeout: 2000 }).toString().trim();
      } else {
        ifaces = execSync('ip link show up 2>/dev/null | grep -oE "(ppp|tun)[0-9]+" | head -3', { timeout: 2000 }).toString().trim();
      }
      if (ifaces) {
        const ifName = ifaces.split('\n')[0].trim();
        vpn = true; vpnService = ifName;
        vpnDetail = isMac ? `FortiClient connected (${ifName})` : `Tunnel up (${ifName})`;
        if (!isMac) {
          for (const svc of ['openfortivpn@vpn', 'openfortivpn', 'wg-quick@wg0', 'wireguard']) {
            try {
              const st = execSync(`systemctl is-active ${svc} 2>/dev/null`, { timeout: 1500 }).toString().trim();
              if (st === 'active') { vpnService = svc; vpnDetail = `Connected (${svc})`; break; }
            } catch { /* try next */ }
          }
        }
      } else {
        let svcActive = '';
        if (!isMac) {
          for (const svc of ['openfortivpn@vpn', 'openfortivpn', 'wg-quick@wg0', 'wireguard']) {
            try {
              const st = execSync(`systemctl is-active ${svc} 2>/dev/null`, { timeout: 1500 }).toString().trim();
              if (st === 'active') { svcActive = svc; break; }
            } catch { /* try next */ }
          }
        }
        vpn = false;
        vpnDetail = svcActive ? `Service running (${svcActive}) but tunnel interface missing — VPN dropped` : 'No VPN service detected';
        vpnService = svcActive;
      }
    } catch { vpnDetail = 'inactive'; }
  } catch (e) { vpnDetail = e.message?.slice(0, 80) ?? 'error'; }

  const laptopTunnel = await isSocksUp();

  const uptime = Math.floor((Date.now() - SERVER_START) / 1000);
  res.json({
    vm: true, mcp: true, vpn, vpnDetail, vpnService,
    laptopTunnel,
    laptopTunnelDetail: laptopTunnel ? `SOCKS5 tunnel active (127.0.0.1:${SOCKS_PORT}) — SAP routed via laptop VPN` : `No laptop tunnel (run: microsocks + ssh -R ${SOCKS_PORT})`,
    version: '1.0.0', uptime, timestamp: new Date().toISOString(),
  });
});

// VPN control — mirrors /vpn/start and /vpn/stop on the custom MCP server
app.post('/vpn/:action(start|stop|restart)', async (req, res) => {
  const action = req.params.action;
  try {
    const vpnCfg = req.body?.host ? req.body : null;

    if (action === 'start' && vpnCfg?.host) {
      const lines = [`host = ${vpnCfg.host}`, `port = ${vpnCfg.port || '443'}`, `username = ${vpnCfg.username || ''}`];
      if (vpnCfg.trusted_cert) lines.push(`trusted-cert = ${vpnCfg.trusted_cert}`);
      execSync('sudo mkdir -p /etc/openfortivpn', { timeout: 3000 });
      execSync('sudo tee /etc/openfortivpn/vpn.conf', { input: lines.join('\n') + '\n', timeout: 5000 });
      execSync('sudo chmod 600 /etc/openfortivpn/vpn.conf', { timeout: 3000 });
      execSync('sudo tee /etc/openfortivpn/.pw', { input: vpnCfg.password || '', timeout: 3000 });
      execSync('sudo chmod 600 /etc/openfortivpn/.pw', { timeout: 3000 });
      const wrapper = `#!/bin/bash\nexec /usr/bin/openfortivpn -c /etc/openfortivpn/vpn.conf -p "$(sudo cat /etc/openfortivpn/.pw)"\n`;
      execSync('sudo tee /etc/openfortivpn/start.sh', { input: wrapper, timeout: 3000 });
      execSync('sudo chmod 755 /etc/openfortivpn/start.sh', { timeout: 3000 });
      const dropin = `[Service]\nExecStart=\nExecStart=/etc/openfortivpn/start.sh\nRestart=no\n`;
      execSync('sudo mkdir -p /etc/systemd/system/openfortivpn@vpn.service.d', { timeout: 3000 });
      execSync('sudo tee /etc/systemd/system/openfortivpn@vpn.service.d/override.conf', { input: dropin, timeout: 3000 });
      execSync('sudo systemctl daemon-reload', { timeout: 5000 });
    }

    if (action === 'stop') {
      const noRestart = `[Service]\nExecStart=\nExecStart=/etc/openfortivpn/start.sh\nRestart=no\nRestartSec=30\n`;
      execSync('sudo mkdir -p /etc/systemd/system/openfortivpn@vpn.service.d', { timeout: 3000 });
      execSync('sudo tee /etc/systemd/system/openfortivpn@vpn.service.d/override.conf', { input: noRestart, timeout: 3000 });
      execSync('sudo systemctl daemon-reload', { timeout: 5000 });
      execSync('sudo systemctl stop openfortivpn@vpn', { timeout: 30000 });
      execSync('sudo systemctl disable openfortivpn@vpn 2>/dev/null || true', { timeout: 5000 });
    } else {
      execSync(`sudo systemctl ${action} openfortivpn@vpn`, { timeout: 120000 });
    }
    const out = execSync('if systemctl is-active --quiet openfortivpn@vpn 2>/dev/null; then echo active; else echo inactive; fi', { timeout: 4000 }).toString().trim();
    res.json({ ok: true, vpn: out === 'active', vpnDetail: out });
  } catch (e) {
    res.json({ ok: false, error: e.message?.slice(0, 200) });
  }
});

// SAP CORS proxy — browser sends ADT requests here, bridge forwards to SAP
// Same chain as infrastructure check: browser → tunnel → bridge → VM VPN → SAP
// The browser sets X-Sap-Target to the SAP host URL; we strip it and forward.
app.all('/sap-proxy*', async (req, res) => {
  const sapTarget = req.headers['x-sap-target'];
  if (!sapTarget) return res.status(400).json({ error: 'Missing X-Sap-Target header' });

  const adtPath = req.path.replace(/^\/sap-proxy/, '') || '/';
  // Only SAP ADT/ICF paths (as mcp-abap-abap-adt-api: "HTTP stays … under /sap/").
  if (!adtPath.startsWith('/sap/')) return res.status(400).json({ error: 'Only /sap/... paths can be proxied' });
  let _targetOk = false;
  try { _targetOk = /^https?:$/.test(new URL(sapTarget).protocol); } catch {}
  if (!_targetOk) return res.status(400).json({ error: 'Invalid X-Sap-Target' });
  const targetUrl = sapTarget.replace(/\/$/, '') + adtPath + (req.url.includes('?') ? '?' + req.url.split('?')[1] : '');

  const SKIP_REQ = new Set(['host', 'x-sap-target', 'x-app-token', 'connection', 'transfer-encoding', 'keep-alive']);
  const forwardHeaders = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (!SKIP_REQ.has(k.toLowerCase())) forwardHeaders[k] = v;
  }
  forwardHeaders['host'] = new URL(sapTarget).host;

  try {
    const sapRes = await sapFetch(targetUrl, {
      method: req.method,
      headers: forwardHeaders,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : (req.body?.length ? req.body : undefined),
      signal: AbortSignal.timeout(30000),
    });

    const SKIP_RES = new Set(['transfer-encoding', 'connection', 'keep-alive', 'access-control-allow-origin', 'access-control-allow-headers', 'access-control-allow-methods']);
    for (const [k, v] of sapRes.headers.entries()) {
      if (!SKIP_RES.has(k.toLowerCase())) res.setHeader(k, v);
    }
    res.status(sapRes.status);
    const buf = await sapRes.arrayBuffer();
    res.end(Buffer.from(buf));
  } catch (e) {
    res.status(502).json({ error: `SAP proxy error: ${e.message?.slice(0, 120)}` });
  }
});

// SAP connectivity test — mirrors /sap-info on the custom MCP server
// Accepts SAP creds from Authorization header (same base64 JSON token as /mcp)
// OR from request body { host, username, password, client }
app.post('/sap-info', async (req, res) => {
  try {
    const creds = parseSapCreds(req.headers['authorization']) || {};
    const host     = (creds.host     || req.body?.host     || process.env.SAP_URL      || '').replace(/\/$/, '');
    const username = creds.username  || req.body?.username || '';
    const password = creds.password  || req.body?.password || '';
    // Callers must bring their own SAP credentials: never fall back to the VM's .env user.
    if (!username || !password) return res.status(401).json({ ok: false, error: 'SAP credentials required' });
    const client   = creds.client    || req.body?.client   || process.env.SAP_CLIENT   || '100';

    if (!host || !username || !password) {
      return res.json({ ok: false, error: 'Missing SAP credentials' });
    }

    const basicAuth = Buffer.from(`${username}:${password}`).toString('base64');
    const url = `${host}/sap/bc/adt/discovery`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let r;
    try {
      r = await sapFetch(url, {
        headers: {
          'Authorization': `Basic ${basicAuth}`,
          'sap-client': client,
          'Accept': 'application/atomsvc+xml',
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (r.ok || r.status === 401 || r.status === 403) {
      // 401/403 means SAP is reachable, just wrong creds/perms
      if (r.ok) {
        res.json({ ok: true, status: r.status, systemInfo: `${host} (ADT reachable)` });
      } else {
        res.json({ ok: false, status: r.status, error: r.status === 401 ? 'Invalid credentials' : 'No ADT authorization' });
      }
    } else {
      res.json({ ok: false, status: r.status, error: `HTTP ${r.status}` });
    }
  } catch (err) {
    const msg = err.name === 'AbortError' ? 'SAP request timed out' : (err.message?.slice(0, 80) || 'Connection failed');
    res.json({ ok: false, error: msg });
  }
});

// MCP connectivity test — spawns both subprocesses and calls listTools (no SAP call)
// Proves subprocess can start and speak MCP protocol. Use for infra check "MCP read/write" step.
// Body: { host, username, password, client }
app.post('/mcp-test', async (req, res) => {
  const creds     = parseSapCreds(req.headers['authorization']) || {};
  const host      = (creds.host     || req.body?.host     || '').replace(/\/$/, '');
  const username  =  creds.username || req.body?.username || '';
  const password  =  creds.password || req.body?.password || '';
  const sapClient =  creds.client   || req.body?.client   || '100';

  if (!host || !username || !password) {
    return res.status(400).json({ ok: false, error: 'Missing SAP credentials' });
  }

  const rw = { ok: false, tools: 0, error: null };
  const ro = { ok: false, tools: 0, error: null };

  // Test subprocesses SEQUENTIALLY — never both alive simultaneously (VM memory constraint).
  // R+W: mcp-abap-abap-adt-api (127 tools) — spawn, test, then evict before R/O
  try {
    const rwClient = await getClient({ host, username, password, client: sapClient, serverType: 'abap-adt' });
    const list = await rwClient.listTools();
    rw.ok = true;
    rw.tools = list?.tools?.length ?? 0;
  } catch (e) {
    rw.error = e.message?.slice(0, 150) ?? 'spawn failed';
  } finally {
    const rwKey = poolKeyFor(host, username, 'abap-adt', sapClient);
    if (clientPool.has(rwKey)) {
      try { clientPool.get(rwKey).close?.(); } catch {}
      clientPool.delete(rwKey);
    }
  }

  // R/O: mcp-abap-adt (16 tools) — spawn, test, then evict
  try {
    const roClient = await getClient({ host, username, password, client: sapClient, serverType: 'abap-adt-readonly' });
    const list = await roClient.listTools();
    ro.ok = true;
    ro.tools = list?.tools?.length ?? 0;
  } catch (e) {
    ro.error = e.message?.slice(0, 150) ?? 'spawn failed';
  } finally {
    const roKey = poolKeyFor(host, username, 'abap-adt-readonly', sapClient);
    if (clientPool.has(roKey)) {
      try { clientPool.get(roKey).close?.(); } catch {}
      clientPool.delete(roKey);
    }
  }

  res.json({ ok: rw.ok || ro.ok, rw, ro });
});

// SAP write endpoint — does the full CSRF-fetch + PUT in one server-side session
// so SAP session cookies are maintained and the CSRF token is always valid.
// Body: { host, username, password, client, path, source, transport? }
app.post('/sap-write', async (req, res) => {
  try {
    const creds = parseSapCreds(req.headers['authorization']) || {};
    const host      = (creds.host     || req.body?.host     || process.env.SAP_URL      || '').replace(/\/$/, '');
    const username  = creds.username  || req.body?.username || '';
    const password  = creds.password  || req.body?.password || '';
    // Callers must bring their own SAP credentials: never fall back to the VM's .env user.
    if (!username || !password) return res.status(401).json({ ok: false, error: 'SAP credentials required' });
    const client    = creds.client    || req.body?.client   || process.env.SAP_CLIENT   || '100';
    const adtPath   = req.body?.path;
    const source    = req.body?.source;
    const transport = req.body?.transport;

    if (!host || !username || !password || !adtPath || source === undefined) {
      return res.status(400).json({ ok: false, error: 'Missing required fields: host, username, password, path, source' });
    }

    const basicAuth = Buffer.from(`${username}:${password}`).toString('base64');
    const baseHeaders = {
      'Authorization': `Basic ${basicAuth}`,
      'sap-client': client,
    };

    // Step 1: fetch CSRF token (server-side — session cookie stays in https.Agent)
    const csrfRes = await sapFetch(`${host}/sap/bc/adt/discovery`, {
      headers: { ...baseHeaders, 'X-CSRF-Token': 'Fetch', Accept: 'application/atomsvc+xml' },
      signal: AbortSignal.timeout(15000),
    });

    const csrfToken = csrfRes.headers.get('x-csrf-token') || '';
    // Node's http module returns set-cookie as an array; handle both array and string
    const setCookieRaw = csrfRes.headers.get('set-cookie');
    const setCookieArr = Array.isArray(setCookieRaw) ? setCookieRaw : (setCookieRaw ? [setCookieRaw] : []);
    const cookieHeader = setCookieArr.map(c => c.split(';')[0].trim()).filter(Boolean).join('; ');

    if (!csrfRes.ok && csrfRes.status !== 200) {
      return res.json({ ok: false, status: csrfRes.status, phase: 'csrf', error: `CSRF fetch failed HTTP ${csrfRes.status}` });
    }

    // Step 2: PUT the source code with the CSRF token and session cookie
    const putHeaders = {
      ...baseHeaders,
      'Content-Type': 'text/plain; charset=utf-8',
      Accept: 'application/xml',
      ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      ...(transport ? { corrNbr: transport } : {}),
    };

    const putUrl = `${host}${adtPath}`;
    const putRes = await sapFetch(putUrl, {
      method: 'PUT',
      headers: putHeaders,
      body: source,
      signal: AbortSignal.timeout(30000),
    });

    const body = await putRes.text().catch(() => '');
    res.json({ ok: putRes.ok, status: putRes.status, phase: 'write', body: body.slice(0, 400) });
  } catch (err) {
    const msg = err.name === 'AbortError' ? 'Request timed out' : (err.message?.slice(0, 120) || 'Write failed');
    res.status(502).json({ ok: false, error: msg });
  }
});

// ── R/O object verification via mcp-abap-adt ─────────────────
// After a write, reads back the object using the read-only subprocess and
// returns a short summary so the platform can show it in the implementation log.
async function verifyWithRO(host, username, password, client, objtype, resolvedName) {
  try {
    const roClient = await getClient({ host, username, password, client, serverType: 'abap-adt-readonly' });

    // Discover available tools so we can pick the right one without hardcoding names.
    const listed = await roClient.listTools();
    const toolList = listed?.tools ?? [];

    // Object-type → ordered list of tool name fragments to look for (case-insensitive).
    const hints = {
      'PROG/P': ['getprogram', 'readprogram', 'program'],
      'PROG/I': ['getinclude', 'include', 'getprogram'],
      'CLAS/OC': ['getclass', 'readclass', 'class'],
      'FUGR/FF': ['getfunctiongroup', 'functiongroup', 'getfunction'],
      'DOMA/DD': ['getdomain', 'domain'],
      'DTEL/DE': ['getdataelement', 'dataelement', 'element'],
      'MSAG/N':  ['getmessageclass', 'messageclass', 'message'],
      'TABL/DT': ['gettable', 'table'],
      'STRU/DS': ['getstructure', 'structure'],
      'TABL/DS': ['getstructure', 'structure'],
    };
    const candidates = hints[objtype] ?? ['getobject', 'readobject', 'get', 'read'];
    const matched = toolList.find(t =>
      candidates.some(h => t.name.toLowerCase().includes(h))
    ) ?? toolList.find(t => /^get|^read/i.test(t.name));

    if (!matched) {
      return { ok: false, skipped: true, reason: `No read tool found for ${objtype} in R/O server (${toolList.length} tools available)` };
    }

    // Determine argument key from the tool's input schema (first required property).
    const schema = matched.inputSchema ?? matched.input_schema ?? {};
    const props   = schema.properties ?? {};
    const required = schema.required ?? [];
    const argKey  = required[0] ?? Object.keys(props)[0] ?? 'name';

    const vr    = await roClient.callTool({ name: matched.name, arguments: { [argKey]: resolvedName } });
    if (vr?.isError) throw new Error(vr.content?.[0]?.text ?? 'R/O tool isError');
    const text  = vr?.content?.[0]?.text ?? '';
    // Trim to a one-paragraph summary: first 400 chars, then a JSON preview of the whole result
    const excerpt = text.slice(0, 400).replace(/\s+/g, ' ').trim();

    return { ok: true, tool: matched.tool ?? matched.name, excerpt };
  } catch (e) {
    return { ok: false, error: e.message?.slice(0, 150) };
  }
}

// ── Transport auto-creation via ADT CTS API ───────────────────
// SAP object short texts (adtcore:description) are limited to 60 characters;
// longer ones fail with "The description is too long" (ExceptionInvalidData).
// Collapse whitespace and cut at a word boundary when possible.
function sapShortText(text, max = 60) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp >= max / 2 ? cut.slice(0, sp) : cut).replace(/[\s.,;:(\-–—]+$/, '');
}

// Accept header for "does this object exist?" GETs. ADT DDIC endpoints (data
// elements, domains, ...) only serve their vendor XML types and answer a plain
// application/xml request with 406 Not Acceptable even when the object exists,
// which made every data-element verify fail. List the vendor types first and
// fall back to anything, so SAP answers 200 (exists) or 404 (missing).
const ADT_VERIFY_ACCEPT = [
  'application/vnd.sap.adt.dataelements.v2+xml',
  'application/vnd.sap.adt.dataelements.v1+xml',
  'application/vnd.sap.adt.domains.v2+xml',
  'application/vnd.sap.adt.domains.v1+xml',
  'application/vnd.sap.adt.mc.messageclass+xml',
  'application/xml',
  '*/*',
].join(', ');

async function createTransportViaAdt(host, username, password, client, description) {
  const auth = 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64');
  const baseHeaders = { Authorization: auth, 'sap-client': client };

  // 1. Fetch CSRF token
  const csrfRes = await sapFetch(`${host}/sap/bc/adt/cts/transportrequests`, {
    method: 'GET',
    headers: { ...baseHeaders, 'X-CSRF-Token': 'Fetch', Accept: 'application/xml' },
    signal: AbortSignal.timeout(30000),
  });
  const csrfToken = csrfRes.headers.get('x-csrf-token') || '';
  const setCookieRaw = csrfRes.headers.get('set-cookie');
  const setCookieArr = Array.isArray(setCookieRaw) ? setCookieRaw : (setCookieRaw ? [setCookieRaw] : []);
  const cookieHeader = setCookieArr.map(c => c.split(';')[0].trim()).filter(Boolean).join('; ');
  if (!csrfToken || csrfToken === 'Required') {
    throw new Error(`CSRF fetch for TR creation failed HTTP ${csrfRes.status}`);
  }

  // 2. Create workbench transport request
  const safeDesc = description.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const xmlBody = `<?xml version="1.0" encoding="UTF-8"?>\n<tm:root xmlns:tm="http://www.sap.com/cts/adt/tm" tm:category="Workbench" tm:description="${safeDesc}"/>`;

  const createRes = await sapFetch(`${host}/sap/bc/adt/cts/transportrequests`, {
    method: 'POST',
    headers: {
      ...baseHeaders,
      'X-CSRF-Token': csrfToken,
      'Content-Type': 'application/vnd.sap.cts.transport.request+xml',
      Accept: 'text/plain',
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
    body: xmlBody,
    signal: AbortSignal.timeout(20000),
  });

  const respText = await createRes.text().catch(() => '');
  if (!createRes.ok && createRes.status !== 201) {
    throw new Error(`TR creation failed HTTP ${createRes.status}: ${respText.slice(0, 400)}`);
  }

  // TR number from Location header (preferred) or response body
  const location = createRes.headers.get('location') || '';
  const trPattern = /[A-Z]{1,4}K\d{6}/i;
  const fromLoc = location.match(trPattern);
  if (fromLoc) return fromLoc[0].toUpperCase();
  const fromBody = respText.match(trPattern);
  if (fromBody) return fromBody[0].toUpperCase();

  throw new Error(`TR created but could not parse TR number (Location: ${location || 'none'}, body: ${respText.slice(0, 80)})`);
}

// POST /sap-write-mcp — uses the mcp-abap-abap-adt-api MCP tools:
// Normal:      lock → setObjectSource → unLock → activateByName (+ optional createObject)
// createOnly:  createObject → lock → unLock → activateByName  (domain / data_element / message_class — no source)
// Body: { host, username, password, client, path, source, transport?,
//         autoCreate?, createOnly?, objtype?, name?, parentName?, description?,
//         parentPath?, objectSpec? }
// ── Release a transport request (ADT CTS, via mcp-abap-abap-adt-api transportRelease) ──
// Releasing is a mutation: it is called once and never repeated automatically. SAP's
// release report (messages E/W/I) is returned so the app can show why a release failed.
app.post('/transport-release', async (req, res) => {
  try {
    const creds    = parseSapCreds(req.headers['authorization']) || {};
    const host     = (creds.host || req.body?.host || '').replace(/\/$/, '');
    const username = creds.username || req.body?.username || '';
    const password = creds.password || req.body?.password || '';
    const client   = creds.client || req.body?.client || '100';
    const tr       = String(req.body?.transport ?? '').trim().toUpperCase();
    if (!host || !username || !password) return res.status(401).json({ ok: false, error: 'SAP credentials required' });
    if (!/^[A-Z0-9]{3}K\d{6}$/.test(tr)) return res.status(400).json({ ok: false, error: `Invalid transport number "${tr}"` });

    const c = await getClient({ host, username, password, client, serverType: 'abap-adt' });
    // One release call: returns { failed, statuses, messages } or { error } when the tool failed.
    const releaseOnce = async (number) => {
      const result = await c.callTool({ name: 'transportRelease', arguments: { transportNumber: number } }, undefined, { timeout: MCP_CALL_TIMEOUT_MS });
      const text = result?.content?.[0]?.text ?? '';
      if (result?.isError) return { error: text.slice(0, 500) };
      let parsed = null;
      try { parsed = JSON.parse(text); } catch { /* not JSON */ }
      const reports = Array.isArray(parsed?.result) ? parsed.result : [];
      const msgs = reports.flatMap(r => (r.messages ?? []).map(m => ({
        type: m['chkrun:type'] ?? m.type ?? '', text: String(m['chkrun:shortText'] ?? m.shortText ?? m.text ?? '').trim(),
      }))).filter(m => m.text);
      const sts = reports.map(r => String(r['chkrun:status'] ?? r.status ?? '')).filter(Boolean);
      const bad = msgs.some(m => /^[EAX]$/i.test(m.type)) || sts.some(st => /abort|error|fail/i.test(st));
      return { failed: bad, statuses: sts, messages: msgs };
    };

    let out = await releaseOnce(tr);
    if (out.error) return res.json({ ok: false, transport: tr, error: out.error });
    // Like SE09: a request is released only after its tasks. When SAP answers
    // "Referencing task X not yet released", release those tasks of this request, then retry once.
    const taskMessages = [];
    if (out.failed) {
      const tasks = [...new Set(out.messages
        .map(m => m.text.match(/task\s+([A-Z0-9]{3}K\d{6})\s+not yet released/i)?.[1])
        .filter(t => t && t !== tr))];
      if (tasks.length) {
        for (const task of tasks) {
          const tOut = await releaseOnce(task);
          const okTask = !tOut.error && !tOut.failed;
          console.log(`[bridge] transportRelease task ${task} (of ${tr}): ${okTask ? 'released' : 'FAILED'}`);
          taskMessages.push({ type: okTask ? 'S' : 'E', text: okTask ? `Task ${task} released` : `Task ${task}: ${tOut.error ?? tOut.messages.map(m => m.text).join(' · ')}` });
          if (!okTask) return res.json({ ok: false, transport: tr, messages: taskMessages.concat(tOut.messages ?? []).slice(0, 30),
            error: `Could not release task ${task}: ${(tOut.error ?? tOut.messages.filter(m => /^[EAX]$/i.test(m.type)).map(m => m.text).join(' · ')).slice(0, 400)}` });
        }
        out = await releaseOnce(tr);
        if (out.error) return res.json({ ok: false, transport: tr, messages: taskMessages, error: out.error });
      }
    }
    const { failed, statuses } = out;
    const messages = taskMessages.concat(out.messages);
    console.log(`[bridge] transportRelease ${tr}: ${failed ? 'FAILED' : 'released'} ${statuses.join(',')}`);
    res.json({
      ok: !failed, transport: tr, statuses, messages: messages.slice(0, 30),
      ...(failed ? { error: messages.filter(m => /^[EAX]$/i.test(m.type)).map(m => m.text).join(' · ').slice(0, 500) || `Release status: ${statuses.join(', ')}` } : {}),
    });
  } catch (e) {
    res.json({ ok: false, error: (e?.message ?? String(e)).slice(0, 500) });
  }
});

app.post('/sap-write-mcp', async (req, res) => {
  try {
    const creds      = parseSapCreds(req.headers['authorization']) || {};
    const host       = (creds.host     || req.body?.host     || process.env.SAP_URL      || '').replace(/\/$/, '');
    const username   = creds.username  || req.body?.username || '';
    const password   = creds.password  || req.body?.password || '';
    // Callers must bring their own SAP credentials: never fall back to the VM's .env user.
    if (!username || !password) return res.status(401).json({ ok: false, error: 'SAP credentials required' });
    const sapClient  = creds.client    || req.body?.client   || process.env.SAP_CLIENT   || '100';
    // Removal of a cleanup object (validated by the server ticket like a write).
    if (req.body?.deleteObject === true) {
      try {
        const r = await deleteSapObject({ host, username, password, client: sapClient, name: req.body?.name,
          transport: req.body?.transport || null, packageName: req.body?.parentName || null, allowBopf: req.body?.allowBopf === true });
        console.log(`[bridge] delete ${req.body?.name}: ${JSON.stringify({ ...r, backup: r.backup ? `${r.backup.length} chars` : null }).slice(0, 300)}`);
        return res.json(r);
      } catch (e) {
        return res.json({ ok: false, step: 'delete', error: String(e?.message ?? e).slice(0, 300) });
      }
    }
    // Group activation of RAP objects written inactive (deferActivation), then publication of the bindings.
    if (Array.isArray(req.body?.activateGroup)) {
      try {
        const r = await rapActivateGroup({ host, username, password, client: sapClient, language: req.body?.language,
          objects: req.body.activateGroup, publish: req.body?.publish });
        console.log(`[bridge] activate group (${req.body.activateGroup.length}): ${JSON.stringify(r).slice(0, 400)}`);
        return res.json(r);
      } catch (e) {
        return res.json({ ok: false, step: 'activateGroup', error: String(e?.message ?? e).slice(0, 300) });
      }
    }
    // Auto Config: run the local helper class ZCL_ARENA_AUTOCFG ($TMP) with ADT classrun, in one server-side SAP
    // session (CSRF token and session cookie of the same session). Only that class; validated by the write ticket.
    if (req.body?.runClass) {
      const cls = String(req.body.runClass).trim().toUpperCase();
      if (cls !== 'ZCL_ARENA_AUTOCFG' || String(req.body?.name ?? '').trim().toUpperCase() !== cls) {
        return res.json({ ok: false, step: 'run', error: 'only the Auto Config helper class ZCL_ARENA_AUTOCFG can be run' });
      }
      try {
        const baseHeaders = { Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`, 'sap-client': sapClient,
          ...(req.body?.language ? { 'sap-language': String(req.body.language) } : {}) };
        const csrfRes = await sapFetch(`${host}/sap/bc/adt/discovery`, {
          headers: { ...baseHeaders, 'X-CSRF-Token': 'Fetch', Accept: 'application/atomsvc+xml' }, signal: AbortSignal.timeout(15000) });
        if (!csrfRes.ok) return res.json({ ok: false, step: 'csrf', status: csrfRes.status, error: `CSRF fetch failed HTTP ${csrfRes.status}` });
        const csrfToken = csrfRes.headers.get('x-csrf-token') || '';
        const setCookieRaw = csrfRes.headers.get('set-cookie');
        const setCookieArr = Array.isArray(setCookieRaw) ? setCookieRaw : (setCookieRaw ? [setCookieRaw] : []);
        const cookieHeader = setCookieArr.map(c => c.split(';')[0].trim()).filter(Boolean).join('; ');
        const runRes = await sapFetch(`${host}/sap/bc/adt/oo/classrun/${cls}`, {
          method: 'POST',
          headers: { ...baseHeaders, 'X-CSRF-Token': csrfToken, ...(cookieHeader ? { Cookie: cookieHeader } : {}), Accept: 'text/plain' },
          signal: AbortSignal.timeout(120000),
        });
        const output = await runRes.text().catch(() => '');
        console.log(`[bridge] classrun ${cls}: HTTP ${runRes.status}, ${output.length} chars`);
        return res.json({ ok: runRes.ok, step: 'run', status: runRes.status, output: output.slice(0, 20000) });
      } catch (e) {
        return res.json({ ok: false, step: 'run', error: String(e?.message ?? e).slice(0, 300) });
      }
    }
    const adtPath    = req.body?.path;
    const source     = req.body?.source;
    let   transport  = req.body?.transport || null;
    // Where the transport came from: 'request' (sent by the app), 'locked' (SAP says the
    // object is already locked in it), 'created' (new request made here), or null.
    let   transportSource = transport ? 'request' : null;
    // Description for a transport created here (the app sends one per case).
    const transportDescription = req.body?.transportDescription || null;
    const autoCreate = !!req.body?.autoCreate;
    const createOnly = !!req.body?.createOnly;
    const objtype    = req.body?.objtype;
    const objName    = req.body?.name;
    const parentName = req.body?.parentName  || '$TMP';
    const description= sapShortText(req.body?.description);
    const parentPath = req.body?.parentPath  || `/sap/bc/adt/packages/${(req.body?.parentName || '$TMP')}`;
    const policy     = req.body?.policy      || {};
    const capabilities = req.body?.capabilities || {};
    const effectivePolicy = {
      autoCreateTransport: true, activateAfterWrite: true, verifyAfterWrite: true,
      syntaxCheckBeforeWrite: false, stopOnSyntaxError: true,
      ...policy,
    };
    const effectiveCaps = {
      hasCts: true, hasRwMcp: true, hasRoMcp: true, hasSyntaxCheck: true, hasActivation: true,
      ...capabilities,
    };

    if (!host || !username || !password || !adtPath) {
      return res.status(400).json({ ok: false, error: 'Missing required fields: host, username, password, path' });
    }
    if (!createOnly && source === undefined) {
      return res.status(400).json({ ok: false, error: 'Missing required field: source' });
    }

    const objectUrl       = adtPath.replace(/\/source\/main$/, '');
    const objectSourceUrl = adtPath;
    const resolvedName    = objName || objectUrl.split('/').pop()?.toUpperCase() || '';

    // Logon language of the write: the app sends the environment's language, else the user's.
    const language   = sapLang(req.body?.language);
    const creds4Pool = { host, username, password, client: sapClient, serverType: 'abap-adt', language };

    // Create an object with its original language and texts in the logon language. The MCP createObject
    // sends adtcore:language="EN" whatever the logon language, so the object's description was kept in
    // English (DD01T / DD04T / DD02T / T100A) beside the texts of the logon language. With a non-English
    // logon the object is created here, with language / masterLanguage set to the logon language.
    const deferActivation = req.body?.deferActivation === true;
    const createObject = async (args) => {
      if (RAP_OBJTYPE_RE.test(String(args.objtype ?? ''))) {
        await rapCreateObject({ host, username, password, client: sapClient, language, objtype: args.objtype, name: args.name,
          parentName: args.parentName, description: args.description, transport: args.transport ?? '', props: req.body?.ddicProperties });
        console.log(`[bridge] ${args.name} (${args.objtype}) created with original language ${language}`);
        return;
      }
      if (language === 'EN') return callTool('createObject', args);
      const { ADTClient } = loadAdtApi();
      const c = new ADTClient(host, username, password, sapClient, language, await adtClientOptions(host));
      try {
        await c.login();
        await c.createObject({ objtype: args.objtype, name: args.name, parentName: args.parentName, description: args.description,
          parentPath: args.parentPath, responsible: username.toUpperCase(), transport: args.transport ?? '', language, masterLanguage: language });
        console.log(`[bridge] ${args.name} created with original language ${language}`);
      } finally { try { await c.logout(); } catch {} }
    };

    const parseMcpText = (result) => {
      try { return JSON.parse(result?.content?.[0]?.text ?? '{}'); }
      catch { return { raw: result?.content?.[0]?.text }; }
    };

    // callTool: wraps client.callTool with two layers of protection:
    //   1. isError: true in the result → convert to thrown Error (SAP rejected the call)
    //   2. -32000 crash code → delete pool entry and retry once with a fresh subprocess
    // Calls that are safe to repeat after the SAP session was interrupted: reads and
    // idempotent steps. Anything else (createTransport, createObject, deletes, releases…)
    // may already have run in SAP and is NOT repeated — mcp-abap-abap-adt-api "does not
    // retry mutations" and says to "inspect writes and locks" first.
    const SAFE_TO_REPEAT = new Set([
      'searchObject', 'transportInfo', 'objectStructure', 'getObjectSource', 'ddicElement',
      'syntaxCheckCode', 'lock', 'unLock', 'setObjectSource', 'activateByName', 'healthcheck',
    ]);
    // "Previous operation was interrupted…": rejected BEFORE running → always safe to repeat.
    const INTERRUPTED_RE = /interrupted.*(login|dropSession)|dropSession before continuing/i;
    // This call itself ran into a timeout/cancellation → it may have reached SAP.
    const RAN_AND_CUT_RE = /SAP operation cancelled or timed out|Request timed out|-32001/i;
    const CRASH_RE       = /connection closed|-32000/i;

    async function callTool(name, args) {
      async function rawCall(c) {
        const result = await c.callTool({ name, arguments: args }, undefined, { timeout: MCP_CALL_TIMEOUT_MS });
        if (result?.isError) {
          const errText = result.content?.[0]?.text ?? 'tool returned isError';
          console.error(`[bridge] ${name} isError — ${errText.slice(0, 200)}`);
          const sapErr = new Error(errText.slice(0, 300));
          sapErr.isSapError = true;
          throw sapErr;
        }
        return result;
      }
      const poolKey = poolKeyFor(host, username, 'abap-adt', sapClient, language);
      async function respawn() {
        try { clientPool.get(poolKey)?.close?.(); } catch {}
        clientPool.delete(poolKey);
        return getClient(creds4Pool);
      }
      async function recoverSession(c) {
        try { await c.callTool({ name: 'dropSession', arguments: {} }, undefined, { timeout: MCP_CALL_TIMEOUT_MS }); }
        catch (dsErr) { console.warn(`[bridge] dropSession failed: ${dsErr.message?.slice(0, 80)}`); }
        try { await c.callTool({ name: 'login', arguments: {} }, undefined, { timeout: MCP_CALL_TIMEOUT_MS }); }
        catch (liErr) { console.warn(`[bridge] login failed: ${liErr.message?.slice(0, 80)}`); }
      }

      let client = await getClient(creds4Pool);
      try {
        return await rawCall(client);
      } catch (e0) {
        const msg0 = e0?.message ?? '';
        const rejectedBeforeRunning = INTERRUPTED_RE.test(msg0);
        const ranAndCut = !rejectedBeforeRunning && RAN_AND_CUT_RE.test(msg0);
        const crashed   = !rejectedBeforeRunning && !ranAndCut && !e0?.isSapError && (e0?.code === -32000 || CRASH_RE.test(msg0));
        if (!rejectedBeforeRunning && !ranAndCut && !crashed) throw e0;
        if (name === 'dropSession' || name === 'login') throw e0;

        const why = rejectedBeforeRunning ? 'session was in interrupted state' : ranAndCut ? 'call was cancelled/timed out' : 'subprocess crashed';
        console.warn(`[bridge] '${name}': ${why} — recovering SAP session`);
        if (crashed) client = await respawn();
        await recoverSession(client);

        if (!rejectedBeforeRunning && !SAFE_TO_REPEAT.has(name)) {
          const err = new Error(`SAP ${name} was cancelled or timed out and was NOT repeated — it may already have run in SAP (session recovered).`);
          err.notRepeated = true;
          throw err;
        }
        try {
          return await rawCall(client);
        } catch (e2) {
          if (!INTERRUPTED_RE.test(e2?.message ?? '')) throw e2;
          // Session still stuck after in-place recovery: replace the subprocess once.
          console.warn(`[bridge] '${name}': session still interrupted — replacing subprocess`);
          client = await respawn();
          await recoverSession(client);
          return await rawCall(client);
        }
      }
    }

    // Inspect before writing (mcp-abap-abap-adt-api README: "inspect writes and locks").
    // searchObject sees active and inactive repository objects. Returns true/false, or
    // null when the search fails or can't be parsed (then we fall back to create-and-see).
    async function existsInRepository() {
      try {
        const r = parseMcpText(await callTool('searchObject', { query: resolvedName }));
        const items = Array.isArray(r) ? r : Array.isArray(r?.results) ? r.results : null;
        if (!items) return null;
        const typePrefix = String(objtype ?? '').split('/')[0].toUpperCase();
        return items.some(o =>
          String(o?.['adtcore:name'] ?? o?.name ?? '').toUpperCase() === resolvedName.toUpperCase()
          && (!typePrefix || String(o?.['adtcore:type'] ?? o?.type ?? '').toUpperCase().startsWith(typePrefix)));
      } catch (e) {
        console.warn(`[bridge] searchObject pre-check failed (${e.message?.slice(0, 80)}) — continuing`);
        return null;
      }
    }

    async function doLock() {
      const r = parseMcpText(await callTool('lock', { objectUrl }));
      const handle = r.lockHandle || r.lock_handle || r.handle;
      if (!handle) throw new Error(`Lock returned no handle: ${JSON.stringify(r).slice(0, 200)}`);
      return handle;
    }

    // mcp-abap-abap-adt-api README: "Obtain the transport request number (e.g., from
    // transportInfo or from the user)". If SAP reports the object is already locked in a
    // request, it must be written into that request — reuse it instead of creating one.
    // Also when a request was given: SAP only lets the object be written into the request that already
    // locks it (e.g. the one created when the object was made by hand) — use it and say so, it is not an error.
    let requestedTransport = null;
    if (parentName && parentName !== '$TMP' && effectiveCaps.hasCts !== false) {
      try {
        const ti = parseMcpText(await callTool('transportInfo', { objSourceUrl: objectUrl }));
        const lockedTr = ti?.LOCKS?.HEADER?.TRKORR || ti?.transportInfo?.LOCKS?.HEADER?.TRKORR || ti?.TRKORR || null;
        if (lockedTr && String(lockedTr).trim() !== String(transport ?? '').trim()) {
          // Setting "Object locked in another request" = stop: write nothing and say which request holds it.
          if (req.body?.lockedTransport === 'stop' && transport) {
            return res.json({ ok: false, step: 'transport', transport: String(lockedTr).trim(), transportSource: 'locked', requestedTransport: transport,
              error: `${resolvedName} is locked in transport request ${String(lockedTr).trim()}, not in ${transport}: nothing was written (setting "Object locked in another request" = Stop). Release or merge that request, or change the setting.` });
          }
          requestedTransport = transport || null;
          transport = String(lockedTr).trim();
          transportSource = 'locked';
          console.log(`[bridge] transportInfo: ${resolvedName} is already in ${transport}${requestedTransport ? ` (requested ${requestedTransport})` : ''} — using it`);
        }
      } catch (tiErr) {
        // Typical for objects that don't exist yet; fall through to creating a request.
        console.log(`[bridge] transportInfo gave no request for ${resolvedName}: ${tiErr.message?.slice(0, 120)}`);
      }
    }

    // Auto-create transport via MCP createTransport tool (uses subprocess's live authenticated session —
    // avoids the cold CSRF GET to /sap/bc/adt/cts/transportrequests that AbortErrors on this VM).
    // Falls back to direct HTTP if the MCP tool is unavailable, then proceeds without TR as last resort.
    if (!transport && parentName && parentName !== '$TMP' && effectivePolicy.autoCreateTransport && effectiveCaps.hasCts) {
      const trDesc = transportDescription
        ? sapShortText(transportDescription)
        : `Arena: ${resolvedName}${description ? ' - ' + description : ''}`.slice(0, 60);
      console.log(`[bridge] [timing] createTransport start for ${resolvedName} (MCP tool)`);
      const _trStart = Date.now();
      try {
        const trResult = parseMcpText(await callTool('createTransport', {
          objSourceUrl: `/sap/bc/adt/packages/${parentName}`,
          REQUEST_TEXT: trDesc,
          DEVCLASS: parentName,
        }));
        transport = trResult?.transportNumber ?? trResult?.TRKORR ?? trResult?.trkorr ?? null;
        if (transport) {
          transportSource = 'created';
          console.log(`[bridge] [timing] createTransport (MCP) done in ${Date.now() - _trStart}ms → ${transport}`);
        } else {
          console.warn(`[bridge] createTransport (MCP) returned no TR number: ${JSON.stringify(trResult).slice(0, 200)}`);
        }
      } catch (trMcpErr) {
        if (trMcpErr.notRepeated) {
          // The request may already exist in SAP: creating another one would duplicate it.
          return res.json({ ok: false, step: 'createTransport',
            error: `Creating the transport request was interrupted and NOT repeated — a request "${trDesc}" may already exist in SAP. Check SE09/SE10, enter it as the case's Transport Request, then retry.` });
        }
        console.warn(`[bridge] createTransport (MCP) failed: ${trMcpErr.message?.slice(0, 200)} — falling back to direct HTTP`);
        try {
          transport = await createTransportViaAdt(host, username, password, sapClient, trDesc);
          if (transport) transportSource = 'created';
          console.log(`[bridge] [timing] createTransport (HTTP fallback) done in ${Date.now() - _trStart}ms → ${transport}`);
        } catch (trErr) {
          console.warn(`[bridge] Could not auto-create transport (HTTP fallback): ${trErr.message?.slice(0, 200)}`);
          // Non-fatal: proceed without TR (object will be in SAP's default open request)
        }
      }
    }

    // ── createOnly path: domain / data_element / message_class ──────────────
    // These have no ABAP source/main. Create via MCP createObject + activate.
    if (createOnly) {
      if (!objtype || !resolvedName) {
        return res.status(400).json({ ok: false, error: 'createOnly requires objtype and name' });
      }
      // Form-based objects (application log object, authorization field / object, Business Configuration object,
      // BAdI implementation): created with their definition in one stateful ADT session (formObjects.js).
      if (isFormObjtype(objtype)) {
        const { ADTClient, session_types } = loadAdtApi();
        const c = new ADTClient(host, username, password, sapClient, language, await adtClientOptions(host));
        c.stateful = session_types.stateful;
        try {
          await c.login();
          const io = {
            http: (path, o = {}) => c.httpClient.request(path, { method: o.method || 'GET', body: o.body, headers: o.headers || {}, qs: o.qs || {} }),
            lock: async url => (await c.lock(url))?.LOCK_HANDLE,
            unlock: (url, h) => c.unLock(url, h),
            activate: async (name, url) => {
              const r = await c.activate(name, url);
              return { success: r?.success, messages: (r?.messages ?? []).map(m => ({ type: m.type, text: String(m.shortText ?? '').trim() })) };
            },
          };
          const activate = !deferActivation && effectivePolicy.activateAfterWrite !== false && effectiveCaps.hasActivation !== false;
          const r = await createFormObject(io, { objtype, name: resolvedName, description, language, responsible: username,
            pkg: parentName, transport, overwrite: !!req.body?.overwriteDdic, activate }, req.body?.ddicProperties ?? {});
          console.log(`[bridge] form object ${objtype} ${resolvedName}: ${JSON.stringify({ ...r, definition: undefined }).slice(0, 400)}`);
          const verifyOk = r.verified && !r.missing.length;
          return res.json({
            ok: true, status: 200, createOnly: true, created: r.created, formObject: true,
            package: parentName, transport: transport || null, transportSource,
            note: `${objtype} ${resolvedName} ${r.existed ? 'already existed' : 'created'} in SAP (pkg: ${parentName}).${r.contentWritten ? ' Definition written.' : r.existed ? ' Definition kept as it was.' : ''}`,
            verify: { ok: verifyOk, method: 'form-read-back', ...(verifyOk ? {} : { reason: r.missing.length ? `missing in SAP: ${r.missing.join(', ')}` : 'not read back' }) },
            steps: { created: r.created, existed: r.existed, unlocked: null, propertiesSet: r.contentWritten,
              activated: r.activated, ...(deferActivation ? { activationDeferred: true } : {}), verified: verifyOk },
            ...(r.activateError ? { activateError: r.activateError } : {}),
            ddic: { set: r.contentWritten, ...(r.contentWritten ? {} : { reason: r.existed ? 'already defined in SAP' : 'not written' }), language },
          });
        } catch (e) {
          const msg = String(e?.message ?? e).slice(0, 400);
          console.warn(`[bridge] form object ${objtype} ${resolvedName} failed: ${msg}`);
          return res.json({ ok: false, step: /needs|only customer|at most/i.test(msg) ? 'definition' : 'create', error: msg });
        } finally { try { await c.logout(); } catch {} }
      }
      const _coT0 = Date.now();
      const _coElapsed = () => `+${Math.round((Date.now() - _coT0) / 1000)}s`;
      console.log(`[bridge] [timing] createOnly start: ${objtype} ${resolvedName} pkg=${parentName} tr=${transport || 'none'}`);
      // Evict R/O subprocess from pool before spawning R+W — prevents simultaneous
      // subprocesses that exhaust VM memory (OOM/SIGKILL).
      const roKey = poolKeyFor(host, username, 'abap-adt-readonly', sapClient);
      if (clientPool.has(roKey)) {
        try { clientPool.get(roKey).close?.(); } catch {}
        clientPool.delete(roKey);
        console.log(`[bridge] Evicted R/O pool entry to free memory before createOnly`);
      }
      let created = false;
      const existedBefore = (await existsInRepository()) === true;
      if (existedBefore) {
        console.log(`[bridge] ${resolvedName} already in SAP repository — skipping createObject (${_coElapsed()})`);
        created = true;
      } else try {
        console.log(`[bridge] [timing] createObject calling MCP (${_coElapsed()})`);
        await createObject({
          objtype, name: resolvedName, parentName, description, parentPath,
          ...(transport ? { transport } : {}),
        });
        created = true;
        console.log(`[bridge] [timing] createObject done (${_coElapsed()})`);
      } catch (e) {
        const msg = e.message ?? '';
        console.log(`[bridge] [timing] createObject error at ${_coElapsed()}: ${msg.slice(0, 200)}`);
        if (/already exist|duplicate|409/i.test(msg)) {
          // Object already exists in SAP — treat as success, proceed to activate
          created = true;
        } else if (/ExceptionResourceNoAccess|currently editing/i.test(msg)) {
          // "currently editing" means the object EXISTS but has a lock (stale from a previous
          // crashed run). Verify via HTTP GET — if the object is there, treat as already created.
          console.log(`[bridge] createObject locked — verifying object existence via HTTP (${_coElapsed()})`);
          try {
            const _vAuth = 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64');
            const _vRes = await sapFetch(`${host}${objectUrl}`, {
              headers: { Authorization: _vAuth, 'sap-client': sapClient, Accept: ADT_VERIFY_ACCEPT },
              signal: AbortSignal.timeout(15000),
            });
            // 200 or 423 (locked) both confirm the object exists
            if (_vRes.ok || _vRes.status === 423) {
              console.log(`[bridge] Object ${resolvedName} exists (HTTP ${_vRes.status}) — treating lock conflict as already-created`);
              created = true;
            } else {
              return res.json({ ok: false, step: 'create', error: `SAP lock conflict: ${resolvedName} is locked but does not exist (HTTP ${_vRes.status}). Go to SM12 in SAP and delete the lock, then retry. (${msg.slice(0, 150)})` });
            }
          } catch (verifyErr) {
            return res.json({ ok: false, step: 'create', error: `SAP lock conflict: ${resolvedName} is locked by another session. Go to SM12 in SAP and delete the lock for this object, then retry. (${msg.slice(0, 150)})` });
          }
        } else if (/cancelled or timed out|inspect writes and locks|-32603|-32001|timed out/i.test(msg)) {
          // SAP may have completed the object creation even though our MCP client timed out,
          // or a previous run left the session in a "recovery needed" state.
          // Verify via direct HTTP GET before reporting failure.
          console.log(`[bridge] createObject uncertain — verifying object existence via HTTP (${_coElapsed()})`);
          try {
            const _vAuth = 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64');
            const _vRes = await sapFetch(`${host}${objectUrl}`, {
              headers: { Authorization: _vAuth, 'sap-client': sapClient, Accept: ADT_VERIFY_ACCEPT },
              signal: AbortSignal.timeout(15000),
            });
            if (_vRes.ok) {
              console.log(`[bridge] Object ${resolvedName} exists in SAP despite error — treating as created`);
              created = true;
            } else {
              return res.json({ ok: false, step: 'create', error: `SAP createObject timed out/cancelled and object not found (HTTP ${_vRes.status}). If a previous attempt left locks, go to SM12 in SAP and clear locks for ${resolvedName}, then retry. (${msg.slice(0, 100)})` });
            }
          } catch (verifyErr) {
            return res.json({ ok: false, step: 'create', error: `SAP createObject timed out/cancelled. Verify ${resolvedName} exists in SAP manually, then use Reset to retry. (${msg.slice(0, 100)})` });
          }
        } else {
          return res.json({ ok: false, step: 'create', error: msg.slice(0, 300) });
        }
      }

      // Message classes (MSAG) are active-on-create; skip lock/unlock/activation entirely.
      // For other types, lock → unLock → activate (lock needed to get the handle for unLock).
      const skipActivation = /^MSAG/i.test(objtype ?? '');
      // createObject implicitly locks the object in SAP. Attempt to unlock before activating.
      // If doLock() fails (e.g. lock handle not available), log it and skip activation.
      // Skip entirely for skipActivation types — there's nothing to unlock/activate and the
      // implicit createObject lock will be released when the transport is released in SAP.
      let unlocked = false;
      // A message class whose messages are written next: release the lock the MCP session holds on it
      // (createObject's, from this run or an earlier one — the MCP session keeps it), or the texts cannot be written.
      const msagWithTexts = skipActivation && /^MSAG/i.test(objtype ?? '') && Array.isArray(req.body?.ddicProperties?.messages);
      if (!skipActivation || msagWithTexts) {
        try {
          console.log(`[bridge] [timing] doLock start (${_coElapsed()})`);
          const createLockHandle = await doLock();
          console.log(`[bridge] [timing] unLock start (${_coElapsed()})`);
          await callTool('unLock', { objectUrl, lockHandle: createLockHandle });
          unlocked = true;
          console.log(`[bridge] [timing] unLock done (${_coElapsed()})`);
        } catch (unlockErr) {
          console.warn(`[bridge] Could not unlock ${resolvedName} before activate (${_coElapsed()}): ${unlockErr.message?.slice(0, 200)}`);
        }
      }
      // Domains / data elements: write their definition (type, length, domain, labels) so
      // SAP can activate them. The MCP unlock above released createObject's lock first.
      let ddic = null;
      if (/^(DOMA|DTEL)/i.test(objtype ?? '') && req.body?.ddicProperties) {
        try {
          console.log(`[bridge] [timing] set DDIC properties start (${_coElapsed()})`);
          ddic = await setDdicProperties({
            host, username, password, client: sapClient, objtype, objectUrl,
            props: req.body.ddicProperties, transport, overwrite: !!req.body?.overwriteDdic, language,
          });
          // Texts in other languages ({ EN: { labels, fixValues, description } }): same definition, written with a
          // logon in that language (labels / fixed value texts / description of that language).
          const tr = req.body.ddicProperties.translations;
          // Also when SAP did not keep the logon-language texts (ddic.language set): the other languages still go in.
          if ((ddic?.set || ddic?.language) && tr && typeof tr === 'object') {
            ddic.translations = {};
            const { translations: _t, ...baseProps } = req.body.ddicProperties;
            for (const [tl, tp] of Object.entries(tr)) {
              const l2 = sapLang(tl);
              if (l2 === language || !tp || typeof tp !== 'object') continue;
              try {
                ddic.translations[l2] = await setDdicProperties({ host, username, password, client: sapClient, objtype, objectUrl,
                  props: { ...baseProps, ...tp }, transport, overwrite: true, language: l2 });
                delete ddic.translations[l2].properties;
              } catch (e) { ddic.translations[l2] = { set: false, error: (e?.message || String(e)).slice(0, 300) }; }
              console.log(`[bridge] DDIC texts ${l2} of ${resolvedName}: ${JSON.stringify(ddic.translations[l2]).slice(0, 200)}`);
            }
          }
          console.log(`[bridge] [timing] set DDIC properties done (${_coElapsed()}): ${ddic.set ? 'set' : ddic.reason}`);
        } catch (e) {
          ddic = { set: false, error: (e?.message || String(e)).slice(0, 300) };
          console.warn(`[bridge] set DDIC properties failed for ${resolvedName}: ${ddic.error}`);
        }
      }
      // Message classes: write the message texts (the class itself was created empty).
      if (/^MSAG/i.test(objtype ?? '') && Array.isArray(req.body?.ddicProperties?.messages)) {
        try {
          console.log(`[bridge] [timing] set message texts start (${_coElapsed()})`);
          ddic = await setMessageClassMessages({
            host, username, password, client: sapClient, objectUrl,
            messages: req.body.ddicProperties.messages, transport, overwrite: !!req.body?.overwriteDdic, language,
          });
          console.log(`[bridge] [timing] set message texts done (${_coElapsed()}): ${ddic.set ? `${ddic.added} added (${language})` : ddic.reason}`);
          // Texts in other languages ({ EN: [{ msgno, text }] }): written with a logon in that language, replacing what is there.
          const tr = req.body.ddicProperties.translations;
          if (tr && typeof tr === 'object') {
            ddic.translations = {};
            for (const [tl, msgs] of Object.entries(tr)) {
              const l2 = sapLang(tl);
              if (l2 === language || !Array.isArray(msgs) || !msgs.length) continue;
              try {
                ddic.translations[l2] = await setMessageClassMessages({ host, username, password, client: sapClient, objectUrl, messages: msgs, transport, overwrite: true, language: l2 });
              } catch (e) { ddic.translations[l2] = { set: false, error: (e?.message || String(e)).slice(0, 300) }; }
              console.log(`[bridge] message texts ${l2}: ${JSON.stringify(ddic.translations[l2]).slice(0, 200)}`);
            }
          }
        } catch (e) {
          ddic = { set: false, error: (e?.message || String(e)).slice(0, 300) };
          console.warn(`[bridge] set message texts failed for ${resolvedName}: ${ddic.error}`);
        }
      }
      let activateError = null;
      const activationAttempted = !skipActivation && !deferActivation && unlocked && effectivePolicy.activateAfterWrite !== false && effectiveCaps.hasActivation !== false;
      if (activationAttempted) {
        try {
          console.log(`[bridge] [timing] activate start (${_coElapsed()})`);
          await activateOrThrow(callTool, resolvedName, objectUrl);
          console.log(`[bridge] [timing] activate done (${_coElapsed()})`);
        } catch (e) {
          activateError = e.message?.slice(0, 400);
          console.log(`[bridge] [timing] activate error (${_coElapsed()}): ${activateError}`);
        }
      }
      // Verify: for skipActivation types (MSAG etc.) the createObject success is authoritative —
      // the HTTP GET may return non-2xx while the implicit lock is still held (SAP returns 423).
      // For all other types verify via direct HTTP GET to avoid spawning a second subprocess.
      let verify;
      if (effectivePolicy.verifyAfterWrite === false) {
        verify = { ok: false, skipped: true, reason: 'verifyAfterWrite disabled in policy' };
      } else if (skipActivation && created) {
        verify = { ok: true, method: 'createObject-success' };
        console.log(`[bridge] [timing] verify skipped — trusted createObject success for ${objtype} (${_coElapsed()})`);
      } else {
        console.log(`[bridge] [timing] verifyViaHttp start (${_coElapsed()})`);
        const _vAuth = 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64');
        try {
          const _vRes = await sapFetch(`${host}${objectUrl}`, {
            headers: { Authorization: _vAuth, 'sap-client': sapClient, Accept: ADT_VERIFY_ACCEPT },
            signal: AbortSignal.timeout(15000),
          });
          // 423 = locked by our own just-created session, which also proves it exists
          verify = { ok: _vRes.ok || _vRes.status === 423, method: 'http-get', status: _vRes.status,
                     ...(_vRes.ok || _vRes.status === 423 ? {} : { reason: `SAP returned HTTP ${_vRes.status} for ${objectUrl}` }) };
        } catch (e) {
          verify = { ok: false, reason: e.message?.slice(0, 100) };
        }
        console.log(`[bridge] [timing] verifyViaHttp done (${_coElapsed()}) ok=${verify.ok}`);
      }
      return res.json({
        ok: true, status: 200, createOnly: true, created: !existedBefore,
        package: parentName,
        transport: transport || null, transportSource,
        note: `${objtype} ${resolvedName} ${existedBefore ? 'already existed' : 'created'} in SAP (pkg: ${parentName}).${ddic?.set ? (ddic.added ? ` ${ddic.added} message text(s) written.` : ' Properties set.') : /^(DOMA|DTEL)/i.test(objtype ?? '') ? ' Set properties (data type, length, labels) in SE11.' : /^MSAG/i.test(objtype ?? '') ? ' Add the message texts in SE91.' : ''}`,
        verify,
        // Per-step outcome so the app can tell "done" apart from "written but not
        // activated / not confirmed". null = step not applicable or skipped by policy.
        steps: {
          created: !existedBefore,
          existed: existedBefore,
          unlocked: skipActivation ? null : unlocked,
          propertiesSet: ddic ? (ddic.set ? true : (ddic.error ? false : null)) : null,
          activated: skipActivation || deferActivation ? null : (activationAttempted ? !activateError : (unlocked ? null : false)),
          ...(deferActivation ? { activationDeferred: true } : {}),
          verified: verify.skipped ? null : verify.ok === true,
        },
        ...(activateError ? { activateError } : {}),
        ...(ddic ? { ddic: { set: !!ddic.set, ...(ddic.reason ? { reason: ddic.reason } : {}), ...(ddic.error ? { error: ddic.error } : {}),
          ...(ddic.added ? { added: ddic.added } : {}), ...(ddic.language ? { language: ddic.language } : {}),
          ...(ddic.translations ? { translations: ddic.translations } : {}) } } : {}),
      });
    }

    // ── Normal path: source-based objects ───────────────────────────────────

    // 1. Auto-create if requested (skip when the object is already in the repository)
    const existedBefore = autoCreate && objtype && resolvedName ? (await existsInRepository()) === true : null;
    if (existedBefore) console.log(`[bridge] ${resolvedName} already in SAP repository — skipping createObject`);
    if (autoCreate && objtype && resolvedName && !existedBefore) {
      try {
        await createObject({
          objtype, name: resolvedName, parentName, description, parentPath,
          ...(transport ? { transport } : {}),
        });
      } catch (e) {
        const msg = e.message ?? '';
        if (e.notRepeated && (await existsInRepository()) === true) {
          console.log(`[bridge] createObject for ${resolvedName} was interrupted but the object exists — continuing`);
        } else if (!/already exist|duplicate|409/i.test(msg)) {
          return res.json({ ok: false, step: 'create', error: msg.slice(0, 300) });
        }
      }
    }

    // 2. Lock (retry with createObject on 404)
    let lockHandle;
    try {
      lockHandle = await doLock();
    } catch (lockErr) {
      const msg = lockErr.message ?? '';
      if (/404|not found|does not exist/i.test(msg) && objtype && resolvedName) {
        try {
          await createObject({
            objtype, name: resolvedName, parentName, description, parentPath,
            ...(transport ? { transport } : {}),
          });
          lockHandle = await doLock();
        } catch (e2) {
          const m2 = e2.message ?? '';
          // SAP says it exists but cannot lock it as if it didn't: typically an object left
          // half-created by an interrupted run. Report that instead of "already exists".
          const error = /already exist/i.test(m2)
            ? `${resolvedName} exists in SAP but cannot be locked (${msg.slice(0, 120)}). It may be half-created by an interrupted run — open it in SE11/SE80, activate or delete it, then retry.`
            : m2.slice(0, 300);
          return res.json({ ok: false, step: 'lock_after_create', error });
        }
      } else {
        return res.json({ ok: false, step: 'lock', error: msg.slice(0, 300) });
      }
    }

    // 3. setObjectSource
    try {
      await callTool('setObjectSource', {
        objectSourceUrl, source, lockHandle,
        ...(transport ? { transport } : {}),
      });
    } catch (e) {
      try { await callTool('unLock', { objectUrl, lockHandle }); } catch {}
      return res.json({ ok: false, step: 'setObjectSource', error: e.message?.slice(0, 300) });
    }
    // Behavior pool: the handler / saver classes go in the class's local types include (CCIMP).
    const localTypes = req.body?.classIncludes?.implementations;
    if (typeof localTypes === 'string' && localTypes.trim() && /^CLAS/i.test(objtype ?? '')) {
      try {
        await callTool('setObjectSource', {
          objectSourceUrl: `${objectUrl}/includes/implementations`, source: localTypes, lockHandle,
          ...(transport ? { transport } : {}),
        });
      } catch (e) {
        try { await callTool('unLock', { objectUrl, lockHandle }); } catch {}
        return res.json({ ok: false, step: 'setObjectSource', error: `local types: ${e.message?.slice(0, 280)}` });
      }
    }

    // 4. unLock (best-effort)
    let unlocked = false;
    try { await callTool('unLock', { objectUrl, lockHandle }); unlocked = true; } catch {}

    // 4b. ABAP language version (a Clean Core exception must be Standard ABAP), before activation.
    let languageVersion = null;
    const wantVersion = req.body?.abapLanguageVersion || null;
    if (wantVersion && /^CLAS/i.test(objtype ?? '')) {
      try {
        languageVersion = await setClassLanguageVersion({ host, username, password, client: sapClient, objectUrl, version: wantVersion, transport });
        console.log(`[bridge] language version of ${resolvedName}: ${JSON.stringify(languageVersion)}`);
      } catch (e) {
        languageVersion = { set: false, error: (e.message ?? String(e)).slice(0, 200) };
        console.warn(`[bridge] language version of ${resolvedName} not changed: ${languageVersion.error}`);
      }
    }

    // 5. Syntax check (optional, conditional on policy)
    let syntaxErrors = null;
    // Always for DDIC sources (tables/structures): a bad definition should fail here with
    // a clear message instead of failing activation. Args per the tool's README.
    const isDdicSource = /^TABL\//i.test(objtype ?? '') || /\/ddic\/(tables|dbtables|structures)\//i.test(objectSourceUrl);
    if ((effectivePolicy.syntaxCheckBeforeWrite || isDdicSource) && effectiveCaps.hasSyntaxCheck !== false) {
      try {
        const syntaxResult = await callTool('syntaxCheckCode', { code: source, url: objectSourceUrl, mainUrl: objectSourceUrl });
        const syntaxText = syntaxResult?.content?.[0]?.text ?? '';
        let hasErrors;
        try {
          const parsed = JSON.parse(syntaxText);
          const msgs = Array.isArray(parsed) ? parsed : (parsed?.messages ?? parsed?.results ?? null);
          hasErrors = Array.isArray(msgs)
            ? msgs.some(m => /^(E|A|X)$/i.test(String(m?.severity ?? m?.type ?? m?.kind ?? '')) || /^error$/i.test(String(m?.severity ?? '')))
            : /error|syntaxError/i.test(syntaxText) && !/no error/i.test(syntaxText);
        } catch {
          hasErrors = /error|syntaxError/i.test(syntaxText) && !/no error/i.test(syntaxText);
        }
        if (hasErrors) {
          if (effectivePolicy.stopOnSyntaxError) {
            return res.json({ ok: false, step: 'syntaxCheck', error: `Syntax errors — source saved in SAP but NOT activated: ${syntaxText.slice(0, 300)}` });
          }
          syntaxErrors = syntaxText.slice(0, 300);
        }
      } catch (e) {
        console.warn(`[bridge] syntaxCheck failed (non-fatal): ${e.message?.slice(0, 100)}`);
      }
    }

    // 5b. activateByName (conditional on policy, non-fatal)
    let activateError = null;
    const activationAttempted = !deferActivation && effectivePolicy.activateAfterWrite !== false && effectiveCaps.hasActivation !== false;
    if (activationAttempted) {
      try {
        await activateOrThrow(callTool, resolvedName, objectUrl);
      } catch (e) {
        activateError = e.message?.slice(0, 400);
      }
    }

    // RAP objects: the R/O server has no reader for them, so the object is read back over HTTP.
    const verifyRapViaHttp = async () => {
      try {
        const _vRes = await sapFetch(`${host}${objectSourceUrl}`, {
          headers: { Authorization: 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64'), 'sap-client': sapClient, Accept: 'text/plain, */*' },
          signal: AbortSignal.timeout(15000),
        });
        return { ok: _vRes.ok, method: 'http-get', status: _vRes.status, ...(_vRes.ok ? {} : { reason: `SAP returned HTTP ${_vRes.status}` }) };
      } catch (e) { return { ok: false, reason: e.message?.slice(0, 100) }; }
    };
    const verify = effectivePolicy.verifyAfterWrite === false
      ? { ok: false, skipped: true, reason: 'verifyAfterWrite disabled in policy' }
      : RAP_OBJTYPE_RE.test(objtype ?? '') ? await verifyRapViaHttp()
      : effectiveCaps.hasRoMcp !== false ? await verifyWithRO(host, username, password, sapClient, objtype, resolvedName)
      : { ok: false, skipped: true, reason: 'verifyAfterWrite disabled in policy' };
    res.json({
      ok: true, status: 200, transport: transport || null, transportSource, verify,
      ...(requestedTransport ? { requestedTransport } : {}),
      steps: {
        updated: true,
        ...(existedBefore === false && autoCreate ? { created: true } : {}),
        ...(existedBefore ? { existed: true } : {}),
        unlocked,
        activated: activationAttempted ? !activateError : null,
        ...(deferActivation ? { activationDeferred: true } : {}),
        verified: verify.skipped ? null : verify.ok === true,
        ...(languageVersion ? { languageVersion: languageVersion.set === true } : {}),
      },
      ...(languageVersion ? { languageVersion } : {}),
      ...(activateError ? { activateError } : {}), ...(syntaxErrors ? { syntaxErrors } : {}),
    });
  } catch (err) {
    console.error('[bridge] /sap-write-mcp error:', err);
    res.status(500).json({ ok: false, error: err.message?.slice(0, 200) || 'Internal error' });
  }
});

// ── MCP endpoint ─────────────────────────────────────────────
// Session store: sessionId → { server, transport }
const sessions = new Map();

// /mcp serves the AI (called from Anthropic's servers). The AI only reads SAP — analysis, checks,
// verification, code generation — while writes go through /sap-write-mcp with a server-validated
// ticket. So /mcp offers only read tools: an instruction injected into a document or SAP data can
// never make the AI create, change, activate, lock, delete or release anything.
// BRIDGE_MCP_ALLOW_WRITE_TOOLS=1 restores the full tool list (not recommended).
const MCP_READ_TOOL = /^(search|get|read|find|list|where|usage|describe|show|info|object(Structure|Types)?$|ddic|table(Contents)?$|runQuery$|abapDocumentation$|class(Components|Includes)$|typeHierarchy$|mainPrograms$|syntaxCheck|codeCompletion|fragmentMappings$|feeds?$|dumps?$|inactiveObjects$|nodeContents$|transportInfo$|userTransports$|transportsByConfig$|transportConfigurations?$|systemUsers$|loadTypes$|annotationDefinitions$|healthcheck$|reentranceTicket$|login$|logout$|dropSession$)/i;
function mcpToolAllowed(name) {
  if (process.env.BRIDGE_MCP_ALLOW_WRITE_TOOLS === '1') return true;
  return MCP_READ_TOOL.test(String(name ?? ''));
}
function buildServer(client) {
  const server = new Server(
    { name: 'abap-adt-bridge', version: '1.0.0' },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const list = await client.listTools();
    return { ...list, tools: (list?.tools ?? []).filter(t => mcpToolAllowed(t.name)) };
  });

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    if (!mcpToolAllowed(req.params.name)) {
      console.warn(`[bridge] /mcp refused write tool: ${req.params.name}`);
      return { isError: true, content: [{ type: 'text', text: `Tool "${req.params.name}" is not available: this connection is read-only.` }] };
    }
    return await client.callTool({
      name: req.params.name,
      arguments: req.params.arguments ?? {},
    });
  });

  return server;
}

// POST /mcp — initialize or handle request
app.post('/mcp', async (req, res) => {
  try {
    const creds = parseSapCreds(req.headers['authorization']);
    // The AI's SAP tools are called from Anthropic's servers (no app login): instead of the
    // password the app sends a 30-minute ticket, resolved here to the password of the user
    // who issued it (sap_mcp_ticket_password).
    let mcpConn = null;
    // Only a platform ticket opens /mcp: a raw SAP user + password (no platform login behind it) is
    // refused, so the public bridge can never be used as a way into a customer's SAP with stolen
    // credentials. BRIDGE_MCP_ALLOW_PASSWORD=1 allows it (local test bridges only).
    if (!creds?.mcp_ticket && process.env.BRIDGE_MCP_ALLOW_PASSWORD !== '1') {
      return res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Platform ticket required — start the SAP check from the platform' }, id: null });
    }
    if (creds?.username && creds.mcp_ticket) {
      const tArgs = { p_ticket: String(creds.mcp_ticket), p_host: String(creds.host ?? ''), p_username: String(creds.username), p_client: creds.client ? String(creds.client) : null };
      for (const [url, key] of APP_AUTH_PROJECTS) {
        try {
          mcpConn = await supabaseRpc(url, key, 'sap_mcp_ticket_connection', tArgs);
        } catch (e) {
          if (/HTTP 404/.test(e.message)) {   // database without per-project VPNs yet
            const pw = await supabaseRpc(url, key, 'sap_mcp_ticket_password', tArgs).catch(() => null);
            mcpConn = typeof pw === 'string' && pw ? { password: pw, vpn: null } : null;
          }
        }
        if (mcpConn) break;
      }
      if (!mcpConn?.password && process.env.BRIDGE_MCP_ALLOW_PASSWORD !== '1') {
        return res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Platform ticket expired or not valid for this SAP system — run the step again' }, id: null });
      }
      // The password always comes from the ticket, never from the caller.
      if (mcpConn?.password) creds.password = mcpConn.password;
    }
    if (mcpConn?.vpn) {
      // Continue this MCP request inside the environment's VPN.
      return runInSapNetwork(mcpConn, res, () => handleMcpRequest(req, res, creds));
    }
    return handleMcpRequest(req, res, creds);
  } catch (err) {
    console.error('[bridge] /mcp error:', err.message);
    if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: err.message }, id: null });
  }
});

async function handleMcpRequest(req, res, creds) {
  try {
    // Require the caller's SAP credentials (no fallback to the VM's .env user).
    if (!creds?.username || !creds?.password) {
      return res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'SAP credentials required in Authorization token' }, id: null });
    }
    const client = await getClient(creds);
    const sessionId = req.headers['mcp-session-id'];

    if (sessionId && sessions.has(sessionId)) {
      // Existing session
      const { transport } = sessions.get(sessionId);
      await transport.handleRequest(req, res, req.body);
      return;
    }

    // New session
    const server = buildServer(client);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
    });

    transport.onclose = () => {
      const id = transport.sessionId;
      if (id) sessions.delete(id);
    };

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);

    if (transport.sessionId) {
      sessions.set(transport.sessionId, { server, transport });
    }
  } catch (err) {
    console.error('[bridge] MCP POST error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: { code: -32603, message: err.message },
      });
    }
  }
}

// GET /mcp — SSE for server-initiated messages
app.get('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'];
  if (!sessionId || !sessions.has(sessionId)) {
    return res.status(400).json({ error: 'Unknown session ID' });
  }
  const { transport } = sessions.get(sessionId);
  await transport.handleRequest(req, res);
});

// DELETE /mcp — close session
app.delete('/mcp', (req, res) => {
  const sessionId = req.headers['mcp-session-id'];
  if (sessionId && sessions.has(sessionId)) {
    const { server } = sessions.get(sessionId);
    server.close().catch(() => {});
    sessions.delete(sessionId);
  }
  res.sendStatus(204);
});

// ── Supabase write-queue poller ──────────────────────────────────────────────
// Cloudflare quick tunnels block inbound requests from Vercel's datacenter IPs.
// Instead of tunneling write requests, the platform enqueues jobs in Supabase
// and the bridge polls every 3s, applies the write to SAP, and writes back the result.
const SB_URL = (process.env.SUPABASE_URL || '').trim();
const SB_KEY = (process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_ANON_KEY || '').trim().replace(/[^\x21-\x7E]/g, '');

// Derive ADT object type and name from the source path.
function parseAdtPath(adtPath) {
  const p = adtPath || '';
  let m;
  if ((m = p.match(/\/sap\/bc\/adt\/programs\/programs\/([^/]+)\/source\/main/)))
    return { type: 'program', name: m[1] };
  if ((m = p.match(/\/sap\/bc\/adt\/oo\/classes\/([^/]+)\/source\/main/)))
    return { type: 'class', name: m[1] };
  if ((m = p.match(/\/sap\/bc\/adt\/functions\/groups\/([^/]+)\/fmodules\/([^/]+)\/source\/main/)))
    return { type: 'function_module', fg: m[1], name: m[2] };
  if ((m = p.match(/\/sap\/bc\/adt\/ddic\/(?:db)?tables\/([^/]+)\/source\/main/)))
    return { type: 'table', name: m[1] };
  return null;
}

// ── RAP / CDS objects (customer Z/Y objects only, created through ADT like Eclipse does) ──────
// CDS views (DDLS), metadata extensions (DDLX), service definitions (SRVD) are created with abap-adt-api's
// createObject in the logon language. abap-adt-api cannot create behavior definitions (BDEF) and creates
// OData V2 bindings only, so those two are created here with the same ADT POST and their own XML.
// Nothing here changes SAP standard objects: the names are checked (Z / Y) before anything is sent.
const RAP_OBJTYPE_RE = /^(DDLS|DDLX|SRVD|BDEF|SRVB)\//i;
const isCustomerName = n => /^(Z|Y)[A-Z0-9_]*$/.test(String(n ?? '').toUpperCase());

async function rapCreateObject({ host, username, password, client, language, objtype, name, parentName, description, transport, props }) {
  const t = String(objtype ?? '').toUpperCase();
  const N = String(name ?? '').toUpperCase();
  if (!isCustomerName(N)) throw new Error(`${N}: only customer objects (Z / Y) are created`);
  const lang = sapLang(language);
  const { ADTClient } = loadAdtApi();
  const c = new ADTClient(host, username, password, client, lang, await adtClientOptions(host));
  try {
    await c.login();
    if (t === 'DDLS/DF' || t === 'DDLX/EX' || t === 'SRVD/SRV') {
      await c.createObject({ objtype: t, name: N, parentName, description, parentPath: `/sap/bc/adt/packages/${encodeURIComponent(parentName)}`,
        responsible: username.toUpperCase(), transport: transport ?? '', language: lang, masterLanguage: lang });
      return { created: true };
    }
    const head = `adtcore:description="${xmlAttr(description || N)}" adtcore:name="${N}" adtcore:type="${t}" adtcore:language="${lang}" adtcore:masterLanguage="${lang}" adtcore:responsible="${xmlAttr(username.toUpperCase())}"`;
    const pkg = `<adtcore:packageRef adtcore:name="${xmlAttr(parentName)}"/>`;
    const post = (path, body) => c.httpClient.request(path, { method: 'POST', body, headers: { 'Content-Type': 'application/*' }, qs: transport ? { corrNr: transport } : {} });
    if (t === 'BDEF/BDO') {
      // Behavior definition: its name is the root CDS entity's. The source (managed / unmanaged …) is written next,
      // so the template only has to be accepted; without it if this release does not know the template property.
      const impl = String(props?.implementationType ?? 'managed').toLowerCase();
      const tpl = `<adtcore:adtTemplate><adtcore:adtProperty adtcore:key="implementation_type">${xmlAttr(impl)}</adtcore:adtProperty></adtcore:adtTemplate>`;
      const xml = inner => `<?xml version="1.0" encoding="UTF-8"?><blue:blueSource xmlns:blue="http://www.sap.com/wbobj/blue" xmlns:adtcore="http://www.sap.com/adt/core" ${head}>${inner}${pkg}</blue:blueSource>`;
      try { await post('/sap/bc/adt/bo/behaviordefinitions', xml(tpl)); }
      catch (e) {
        if (/already exist/i.test(e?.message ?? '')) throw e;
        console.warn(`[bridge] BDEF ${N} with template refused (${String(e?.message ?? e).slice(0, 150)}) — retrying without it`);
        await post('/sap/bc/adt/bo/behaviordefinitions', xml(''));
      }
      return { created: true };
    }
    if (t === 'SRVB/SVB') {
      // Service binding OData V4 (UI or Web API) of a service definition.
      const srvd = String(props?.serviceDefinition ?? '').toUpperCase();
      if (!isCustomerName(srvd)) throw new Error(`${N}: the binding needs its customer service definition (Z / Y), got "${srvd}"`);
      const v2 = String(props?.odataVersion ?? 'V4').toUpperCase() === 'V2';
      const category = String(props?.category ?? 'UI').toUpperCase() === 'API' ? '1' : '0';
      const xml = `<?xml version="1.0" encoding="UTF-8"?><srvb:serviceBinding xmlns:srvb="http://www.sap.com/adt/ddic/ServiceBindings" xmlns:adtcore="http://www.sap.com/adt/core" ${head}>${pkg}`
        + `<srvb:services srvb:name="${N}"><srvb:content srvb:version="0001"><srvb:serviceDefinition adtcore:name="${srvd}"/></srvb:content></srvb:services>`
        + `<srvb:binding srvb:category="${category}" srvb:type="ODATA" srvb:version="${v2 ? 'V2' : 'V4'}"><srvb:implementation adtcore:name=""/></srvb:binding></srvb:serviceBinding>`;
      await post('/sap/bc/adt/businessservices/bindings', xml);
      return { created: true };
    }
    throw new Error(`${t} is not a RAP object type`);
  } finally { try { await c.logout(); } catch {} }
}

// Activates a group of objects in one ADT call (CDS stack + behavior + service depend on each other, so
// one by one they cannot be activated), then publishes the service bindings. Only customer objects (Z / Y).
async function rapActivateGroup({ host, username, password, client, language, objects, publish }) {
  const list = (Array.isArray(objects) ? objects : []).map(o => ({
    name: String(o?.name ?? '').toUpperCase(), objtype: String(o?.objtype ?? ''), url: String(o?.url ?? ''),
  })).filter(o => o.name && o.url.startsWith('/sap/bc/adt/'));
  const bad = list.filter(o => !isCustomerName(o.name));
  if (bad.length) throw new Error(`only customer objects (Z / Y) are activated: ${bad.map(o => o.name).join(', ')}`);
  if (!list.length) throw new Error('no objects to activate');
  const { ADTClient } = loadAdtApi();
  const c = new ADTClient(host, username, password, client, sapLang(language), await adtClientOptions(host));
  try {
    await c.login();
    const r = await c.activate(list.map(o => ({ 'adtcore:uri': o.url, 'adtcore:type': o.objtype || undefined, 'adtcore:name': o.name })), true);
    const msgs = (r?.messages ?? []).map(m => ({ type: m.type, text: String(m.shortText ?? '').trim(), object: m.objDescr ?? '' }));
    const inactive = (r?.inactive ?? []).map(i => i?.object?.['adtcore:name']).filter(Boolean);
    const out = { ok: r?.success === true, activated: r?.success === true ? list.map(o => o.name) : [], inactive, messages: msgs.slice(0, 40), published: [] };
    if (out.ok) {
      for (const p of (Array.isArray(publish) ? publish : [])) {
        const name = String(p?.name ?? '').toUpperCase();
        if (!isCustomerName(name)) continue;
        const v = String(p?.odataVersion ?? 'V4').toUpperCase() === 'V2' ? 'odatav2' : 'odatav4';
        try {
          const resp = await c.httpClient.request(`/sap/bc/adt/businessservices/${v}/publishjobs`, {
            method: 'POST', headers: { Accept: 'application/*', 'Content-Type': 'application/xml' },
            qs: { servicename: name, serviceversion: String(p?.version ?? '0001') },
            body: `<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core"><adtcore:objectReference adtcore:name="${name}"/></adtcore:objectReferences>`,
          });
          const body = String(resp?.body ?? '');
          const sev = (body.match(/<SEVERITY>([^<]*)<\/SEVERITY>/) ?? [])[1] ?? '';
          // Keep every short and long text of SAP's answer: the short text alone ("Local Publish of … failed")
          // does not say why the publication failed.
          const dec = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
          const texts = [...body.matchAll(/<(SHORT_TEXT|LONG_TEXT|MSGTEXT|TEXT)>([^<]*)<\/\1>/g)].map(m => dec(m[2])).filter(Boolean);
          const txt = [...new Set(texts)].join(' · ') || (sev ? '' : body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
          out.published.push({ name, ok: !/ERROR|^E$/i.test(sev), severity: sev, text: txt.slice(0, 1000) });
        } catch (e) {
          // ADT exceptions carry the detail (long text, T100 message) in their properties, not in the message.
          const props = e?.properties && typeof e.properties === 'object' ? Object.entries(e.properties).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join('; ') : '';
          out.published.push({ name, ok: false, text: [String(e?.message ?? e), e?.type ? `(${e.type})` : '', props].filter(Boolean).join(' ').slice(0, 1000) });
        }
      }
    }
    return out;
  } finally { try { await c.logout(); } catch {} }
}

// activateByName returns { success, messages, inactive } instead of throwing when SAP
// refuses the activation (e.g. "Data type ' ' does not exist"). Turn that into an error so
// a refused activation is never reported as activated.
async function activateOrThrow(callTool, objectName, objectUrl) {
  const r = await callTool('activateByName', { objectName, objectUrl });
  const text = r?.content?.[0]?.text ?? '';
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  const msgs = Array.isArray(parsed?.messages) ? parsed.messages : [];
  const errs = msgs.filter(m => /^[EAX]$/i.test(m?.type ?? m?.severity ?? '') || /error/i.test(m?.type ?? ''));
  const inactive = Array.isArray(parsed?.inactive) ? parsed.inactive : [];
  if (parsed && (parsed.success === false || errs.length || inactive.length)) {
    const msgText = v => (v == null ? '' : typeof v === 'string' ? v : Array.isArray(v) ? v.map(msgText).join(' ') : typeof v === 'object' ? msgText(v.text ?? v['#text'] ?? v.value ?? v.shortText ?? JSON.stringify(v)) : String(v));
    const detail = (errs.length ? errs : msgs).map(m => msgText(m.shortText ?? m.text ?? m.message).trim()).filter(Boolean);
    const unique = [...new Set(detail)].slice(0, 4).join(' · ');
    throw new Error(`SAP did not activate ${objectName}${unique ? `: ${unique}` : ''}`);
  }
  return r;
}

// Create an ABAP object in SAP via ADT POST when PUT returns 404 (object not found).
async function createAdtObject(host, baseHeaders, csrfToken, cookieHeader, parsed, transport) {
  const sharedHeaders = {
    ...baseHeaders,
    ...(csrfToken    ? { 'X-CSRF-Token': csrfToken }  : {}),
    ...(cookieHeader ? { Cookie: cookieHeader }         : {}),
    ...(transport    ? { corrNbr: transport }           : {}),
  };
  const pkg = '$TMP'; // default local package; object can be moved to a transport later
  let createUrl, contentType, xmlBody;

  if (parsed.type === 'program') {
    createUrl = `${host}/sap/bc/adt/programs/programs`;
    contentType = 'application/vnd.sap.adt.programs.programs.v2+xml; charset=utf-8';
    xmlBody = `<?xml version="1.0" encoding="UTF-8"?><programs:programProperties xmlns:programs="http://www.sap.com/adt/programs/programs" xmlns:adtcore="http://www.sap.com/adt/core" adtcore:description="${parsed.name}" adtcore:language="EN" adtcore:name="${parsed.name}" programs:programType="1"><adtcore:packageRef adtcore:name="${pkg}"/></programs:programProperties>`;
  } else if (parsed.type === 'class') {
    createUrl = `${host}/sap/bc/adt/oo/classes`;
    contentType = 'application/vnd.sap.adt.oo.classincludes.v2+xml; charset=utf-8';
    xmlBody = `<?xml version="1.0" encoding="UTF-8"?><oo:classDefinition xmlns:oo="http://www.sap.com/adt/oo/classdefinition" xmlns:adtcore="http://www.sap.com/adt/core" adtcore:description="${parsed.name}" adtcore:language="EN" adtcore:name="${parsed.name}"><adtcore:packageRef adtcore:name="${pkg}"/></oo:classDefinition>`;
  } else if (parsed.type === 'function_module') {
    // Function modules require the function group to exist; attempt creation of FM only
    createUrl = `${host}/sap/bc/adt/functions/groups/${parsed.fg}/fmodules`;
    contentType = 'application/vnd.sap.adt.functions.fmodules.v3+xml; charset=utf-8';
    xmlBody = `<?xml version="1.0" encoding="UTF-8"?><fmodules:functionModule xmlns:fmodules="http://www.sap.com/adt/functions/fmodules" xmlns:adtcore="http://www.sap.com/adt/core" adtcore:description="${parsed.name}" adtcore:language="EN" adtcore:name="${parsed.name}"/>`;
  } else {
    return { ok: false, error: `Auto-create not supported for type: ${parsed.type}` };
  }

  const res = await sapFetch(createUrl, {
    method: 'POST',
    headers: { ...sharedHeaders, 'Content-Type': contentType, Accept: 'application/json, */*' },
    body: xmlBody,
    signal: AbortSignal.timeout(15000),
  });
  const txt = await res.text().catch(() => '');
  return { ok: res.ok || res.status === 201, status: res.status, body: txt.slice(0, 200) };
}


async function processSapWriteJob(job) {
  const host = (job.host || '').replace(/\/$/, '');
  const basicAuth = Buffer.from(`${job.username}:${job.password}`).toString('base64');
  const baseHeaders = { Authorization: `Basic ${basicAuth}`, 'sap-client': job.client || '100' };

  // Step 1: CSRF token
  const csrfRes = await sapFetch(`${host}/sap/bc/adt/discovery`, {
    headers: { ...baseHeaders, 'X-CSRF-Token': 'Fetch', Accept: 'application/atomsvc+xml' },
    signal: AbortSignal.timeout(15000),
  });
  const csrfToken = csrfRes.headers.get('x-csrf-token') || '';
  const setCookieRaw2 = csrfRes.headers.get('set-cookie');
  const setCookieArr2 = Array.isArray(setCookieRaw2) ? setCookieRaw2 : (setCookieRaw2 ? [setCookieRaw2] : []);
  const cookieHeader = setCookieArr2.map(c => c.split(';')[0].trim()).filter(Boolean).join('; ');

  if (!csrfRes.ok && csrfRes.status !== 200) {
    return { ok: false, sap_status: csrfRes.status, error: `CSRF fetch failed HTTP ${csrfRes.status}` };
  }

  const putHeaders = {
    ...baseHeaders,
    'Content-Type': 'text/plain; charset=utf-8',
    Accept: 'application/xml',
    ...(csrfToken    ? { 'X-CSRF-Token': csrfToken }  : {}),
    ...(cookieHeader ? { Cookie: cookieHeader }         : {}),
    ...(job.transport ? { corrNbr: job.transport }      : {}),
  };

  // Step 2: PUT source
  let putRes = await sapFetch(`${host}${job.path}`, {
    method: 'PUT', headers: putHeaders, body: job.source, signal: AbortSignal.timeout(30000),
  });

  // Step 3: If 404, auto-create the object in $TMP then retry PUT
  // After creating in $TMP (local package), corrNbr must NOT be sent — SAP returns 400
  // if a transport is assigned to a local-package object.
  if (putRes.status === 404) {
    const parsed = parseAdtPath(job.path);
    if (parsed) {
      console.log(`[queue] 404 — creating ${parsed.type} ${parsed.name || parsed.fg} in SAP ($TMP)...`);
      const created = await createAdtObject(host, baseHeaders, csrfToken, cookieHeader, parsed, null);
      if (created.ok) {
        console.log(`[queue] Created ${parsed.name || parsed.fg} (HTTP ${created.status}) — retrying PUT (no transport for $TMP)...`);
        // Strip corrNbr — object lives in $TMP (local), transport not applicable
        const { corrNbr: _dropped, ...putHeadersNoTransport } = putHeaders;
        putRes = await sapFetch(`${host}${job.path}`, {
          method: 'PUT', headers: putHeadersNoTransport, body: job.source, signal: AbortSignal.timeout(30000),
        });
      } else {
        return { ok: false, sap_status: created.status, error: `Auto-create failed (HTTP ${created.status}): ${created.body}` };
      }
    }
  }

  const body = await putRes.text().catch(() => '');
  const bodySnip = body.slice(0, 400);
  return { ok: putRes.ok, sap_status: putRes.status, body: bodySnip, error: putRes.ok ? null : `HTTP ${putRes.status}` };
}

async function pollWriteQueue() {
  if (!SB_URL || !SB_KEY) return;
  try {
    const headers = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' };
    // Fetch up to 3 pending jobs
    const listRes = await fetch(
      `${SB_URL}/rest/v1/sap_write_queue?status=eq.pending&order=created_at.asc&limit=3`,
      { headers, signal: AbortSignal.timeout(5000) }
    );
    if (!listRes.ok) return;
    const jobs = await listRes.json().catch(() => []);
    if (!Array.isArray(jobs) || jobs.length === 0) return;

    for (const job of jobs) {
      // Claim the job
      await fetch(`${SB_URL}/rest/v1/sap_write_queue?id=eq.${job.id}`, {
        method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' },
        body: JSON.stringify({ status: 'processing', updated_at: new Date().toISOString() }),
        signal: AbortSignal.timeout(5000),
      });

      let patch;
      try {
        const r = await processSapWriteJob(job);
        patch = { status: r.ok ? 'done' : 'error', ok: r.ok, sap_status: r.sap_status, body: r.body || null, error: r.error || null, updated_at: new Date().toISOString() };
        console.log(`[queue] ${r.ok ? '✓' : '✗'} ${job.path?.split('/').pop() || job.path} → HTTP ${r.sap_status}`);
      } catch (e) {
        const msg = e.name === 'AbortError' ? 'Request timed out' : (e.message?.slice(0, 200) || 'Write failed');
        patch = { status: 'error', ok: false, error: msg, updated_at: new Date().toISOString() };
        console.error(`[queue] ✗ ${job.path?.split('/').pop() || job.path}: ${msg}`);
      }

      await fetch(`${SB_URL}/rest/v1/sap_write_queue?id=eq.${job.id}`, {
        method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' },
        body: JSON.stringify(patch),
        signal: AbortSignal.timeout(5000),
      });
    }
  } catch { /* best-effort */ }
}

app.listen(PORT, () => {
  console.log(`[bridge] ABAP ADT bridge listening on port ${PORT}`);
  console.log(`[bridge] MCP endpoint: http://localhost:${PORT}/mcp`);
  console.log(`[bridge] SAP credentials read from Authorization header (sent by the app)`);
  if (process.env.SAP_URL) console.log(`[bridge] .env fallback SAP_URL: ${process.env.SAP_URL}`);
  registerTunnelUrl();
  if (SB_URL && SB_KEY) {
    setInterval(pollWriteQueue, 3000);
    console.log('[bridge] Write queue poller active — polling Supabase every 3s');
  } else {
    console.log('[bridge] Write queue poller DISABLED — no Supabase credentials');
  }
});
