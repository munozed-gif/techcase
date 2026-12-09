// ── Form-based ADT objects (no ABAP source) ──────────────────────────────────────────────────
// Objects Eclipse creates with a form editor instead of a source editor, verified against an
// S/4HANA 2025 system (ADT discovery + create / write / activate / read back):
//   APLO/TYP  application log object        /sap/bc/adt/applicationlog/objects   blue source, JSON content
//   AUTH      authorization field           /sap/bc/adt/aps/iam/auth             XML, content sent on create
//   SUSO/B    authorization object          /sap/bc/adt/aps/iam/suso             XML, fields / activities written after create
//   SMBC/TYP  Business Configuration object /sap/bc/adt/bct/smbctyp              blue source, JSON content, activated
//   ENHO/XHB  BAdI implementation           /sap/bc/adt/enhancements/enhoxhb     XML, content sent on create, activated
// Only customer objects (Z / Y) are created. The HTTP calls go through `http` (abap-adt-api's
// httpClient.request in the bridge: it throws on non-2xx), so this module has no SAP session of its own.

export const BLUES = 'application/vnd.sap.adt.blues.v1+xml';
export const ENHO_XHB = 'application/vnd.sap.adt.enh.enhoxhb.v4+xml';

export const FORM_TYPES = {
  'APLO/TYP': { collection: '/sap/bc/adt/applicationlog/objects', ctype: BLUES, content: 'json' },
  'AUTH':     { collection: '/sap/bc/adt/aps/iam/auth',           ctype: BLUES, content: 'inline' },
  'SUSO/B':   { collection: '/sap/bc/adt/aps/iam/suso',           ctype: BLUES, content: 'xml' },
  'SMBC/TYP': { collection: '/sap/bc/adt/bct/smbctyp',            ctype: BLUES, content: 'json', activate: true },
  'ENHO/XHB': { collection: '/sap/bc/adt/enhancements/enhoxhb',   ctype: ENHO_XHB, content: 'inline', activate: true },
};
export const FORM_OBJTYPE_RE = /^(APLO\/TYP|AUTH|SUSO\/B|SMBC\/TYP|ENHO\/XHB)$/i;
export const isFormObjtype = t => FORM_OBJTYPE_RE.test(String(t ?? '').trim());

const up = s => String(s ?? '').trim().toUpperCase();
const isCustomer = n => /^(Z|Y)[A-Z0-9_]*$/.test(up(n));
export const xmlEsc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const short = (s, max = 60) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function formTypeOf(objtype) { return FORM_TYPES[up(objtype)] ?? null; }
export function formObjectUrl(objtype, name) {
  const t = formTypeOf(objtype);
  return t ? `${t.collection}/${encodeURIComponent(String(name ?? '').trim().toLowerCase())}` : null;
}

/** Normalizes the definition sent by the app; throws with a readable list of what is missing. */
export function normalizeFormProps(objtype, name, rawProps = {}) {
  const t = up(objtype), N = up(name), p = rawProps && typeof rawProps === 'object' ? rawProps : {};
  const errors = [];
  if (!isCustomer(N)) errors.push(`${N || '(no name)'}: only customer objects (Z / Y) are created`);
  let out;
  if (t === 'APLO/TYP') {
    if (N.length > 20) errors.push(`application log object names have at most 20 characters (${N.length})`);
    const subs = (Array.isArray(p.subobjects) ? p.subobjects : []).map(s => typeof s === 'string' ? { name: s } : s)
      .map(s => ({ name: up(s?.name).slice(0, 20), ...(s?.description ? { description: short(s.description) } : {}) }))
      .filter(s => s.name);
    out = { subobjects: [...new Map(subs.map(s => [s.name, s])).values()] };
  } else if (t === 'AUTH') {
    if (N.length > 10) errors.push(`authorization field names have at most 10 characters (${N.length})`);
    const dataElement = up(p.dataElement ?? p.rollName);
    if (!dataElement) errors.push('the authorization field needs its data element (dataElement)');
    out = { dataElement, checkTable: up(p.checkTable) };
  } else if (t === 'SUSO/B') {
    if (N.length > 10) errors.push(`authorization object names have at most 10 characters (${N.length})`);
    let fields = (Array.isArray(p.fields) ? p.fields : []).map(f => up(typeof f === 'string' ? f : f?.name)).filter(Boolean);
    const activities = (Array.isArray(p.activities) ? p.activities : [])
      .map(a => String(typeof a === 'string' || typeof a === 'number' ? a : a?.code ?? '').replace(/\D/g, '').padStart(2, '0').slice(-2))
      .filter(a => /^\d\d$/.test(a));
    if (activities.length && !fields.includes('ACTVT')) fields = ['ACTVT', ...fields];
    fields = [...new Set(fields)];
    if (!fields.length) errors.push('the authorization object needs its fields (fields)');
    if (fields.length > 10) errors.push(`an authorization object has at most 10 fields (${fields.length})`);
    out = { objectClass: up(p.objectClass) || 'CPAE', fields, activities: [...new Set(activities)] };
  } else if (t === 'SMBC/TYP') {
    const sc = p.serviceConfiguration && typeof p.serviceConfiguration === 'object' ? p.serviceConfiguration : p;
    const serviceBinding = up(sc.serviceBinding);
    const rootEntitySet = String(sc.rootEntitySet ?? '').trim();
    if (!serviceBinding) errors.push('the Business Configuration object needs its service binding (serviceBinding)');
    if (!rootEntitySet) errors.push('the Business Configuration object needs the root entity set of the service (rootEntitySet)');
    out = {
      serviceConfiguration: {
        serviceBinding, serviceName: up(sc.serviceName) || serviceBinding,
        serviceVersion: String(sc.serviceVersion ?? '0001').replace(/\D/g, '').padStart(4, '0').slice(-4),
        rootEntitySet, name: short(sc.name ?? p.title ?? '', 60), configurationGroup: String(sc.configurationGroup ?? ''),
        skipRootEntity: sc.skipRootEntity === true,
      },
      ...(p.appConfiguration && typeof p.appConfiguration === 'object' ? { appConfiguration: p.appConfiguration } : {}),
    };
  } else if (t === 'ENHO/XHB') {
    const spot = up(p.enhancementSpot), badi = up(p.badiDefinition ?? p.badi), cls = up(p.implementingClass);
    if (!spot) errors.push('the BAdI implementation needs its enhancement spot (enhancementSpot)');
    if (!badi) errors.push('the BAdI implementation needs the BAdI definition (badiDefinition)');
    if (!cls) errors.push('the BAdI implementation needs its implementing class (implementingClass)');
    else if (!isCustomer(cls)) errors.push(`implementing class ${cls}: only customer classes (Z / Y)`);
    out = { enhancementSpot: spot, badiDefinition: badi, implementingClass: cls,
      implementationName: up(p.implementationName) || N, shortText: short(p.shortText ?? ''), active: p.active !== false };
    if (out.implementationName.length > 30) errors.push(`BAdI implementation names have at most 30 characters (${out.implementationName})`);
  } else {
    errors.push(`${t} is not a form-based object type`);
  }
  if (errors.length) throw new Error(errors.join('; '));
  return out;
}

const headAttrs = ({ objtype, name, description, language, responsible }) =>
  `adtcore:description="${xmlEsc(short(description || name))}" adtcore:language="${xmlEsc(language)}" adtcore:name="${xmlEsc(up(name))}" adtcore:type="${xmlEsc(up(objtype))}" adtcore:masterLanguage="${xmlEsc(language)}" adtcore:responsible="${xmlEsc(up(responsible))}"`;
const pkgRef = pkg => `<adtcore:packageRef adtcore:name="${xmlEsc(up(pkg) || '$TMP')}"/>`;
const NS = 'xmlns:adtcore="http://www.sap.com/adt/core"';

function authXml(a, props) {
  return `<?xml version="1.0" encoding="UTF-8"?><auth:auth xmlns:auth="http://www.sap.com/iam/auth" ${NS} ${headAttrs(a)}>${pkgRef(a.pkg)}`
    + `<auth:content><auth:fieldName>${xmlEsc(up(a.name))}</auth:fieldName><auth:rollName>${xmlEsc(props.dataElement)}</auth:rollName>`
    + `${props.checkTable ? `<auth:checkTable>${xmlEsc(props.checkTable)}</auth:checkTable>` : '<auth:checkTable/>'}</auth:content></auth:auth>`;
}
function susoXml(a, props) {
  const fields = props.fields.map(f => `<suso:authField><suso:name>${xmlEsc(f)}</suso:name></suso:authField>`).join('');
  const acts = props.activities.map(c => `<suso:activity><suso:code>${c}</suso:code></suso:activity>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><suso:suso xmlns:suso="http://www.sap.com/iam/suso" ${NS} ${headAttrs(a)}>${pkgRef(a.pkg)}`
    + `<suso:content><suso:objectClassName>${xmlEsc(props.objectClass)}</suso:objectClassName>`
    + (a.full ? `<suso:criticality>N</suso:criticality><suso:privileged>A</suso:privileged><suso:ownContext>A</suso:ownContext><suso:authFields>${fields}</suso:authFields><suso:activities>${acts}</suso:activities>` : '')
    + `</suso:content></suso:suso>`;
}
function enhoXml(a, props) {
  const spotU = `/sap/bc/adt/enhancements/enhsxsb/${encodeURIComponent(props.enhancementSpot.toLowerCase())}`;
  const spotRef = `adtcore:uri="${spotU}" adtcore:type="ENHS/XSB" adtcore:name="${xmlEsc(props.enhancementSpot)}"`;
  return `<?xml version="1.0" encoding="UTF-8"?><enho:objectData xmlns:enho="http://www.sap.com/adt/enhancements/enho" xmlns:enhcore="http://www.sap.com/abapsource/enhancementscore" ${NS} ${headAttrs(a)}>${pkgRef(a.pkg)}`
    // The spot must be named in the usages (EXTO), or SAP refuses the create with "I::000".
    + `<enho:contentCommon enho:toolType="BADI_IMPL" enho:adjustmentStatus="adjusted" enho:upgradeFlag="false" enho:switchSupported="false"><enho:usages>`
    + `<enhcore:referencedObject enhcore:program_id="R3TR" enhcore:element_usage="EXTO" enhcore:upgrade="false" enhcore:automatic_transport="false"><enhcore:objectReference ${spotRef}/><enhcore:mainObjectReference ${spotRef}/></enhcore:referencedObject>`
    + `</enho:usages></enho:contentCommon><enho:contentSpecific><enho:badiTechnology><enho:badiImplementations>`
    + `<enho:badiImplementation enho:name="${xmlEsc(props.implementationName)}" enho:shortText="${xmlEsc(props.shortText || short(a.description || a.name))}" enho:example="false" enho:default="false" enho:active="${props.active ? 'true' : 'false'}">`
    + `<enho:enhancementSpot ${spotRef}/>`
    + `<enho:badiDefinition adtcore:uri="${spotU}#type=enhs%2fxb;name=${encodeURIComponent(props.badiDefinition.toLowerCase())}" adtcore:type="ENHS/XB" adtcore:name="${xmlEsc(props.badiDefinition)}"/>`
    + `<enho:implementingClass adtcore:uri="/sap/bc/adt/oo/classes/${encodeURIComponent(props.implementingClass.toLowerCase())}" adtcore:type="CLAS/OC" adtcore:name="${xmlEsc(props.implementingClass)}"/>`
    + `</enho:badiImplementation></enho:badiImplementations></enho:badiTechnology></enho:contentSpecific></enho:objectData>`;
}
const blueXml = a => `<?xml version="1.0" encoding="UTF-8"?><blue:blueSource xmlns:blue="http://www.sap.com/wbobj/blue" ${NS} ${headAttrs(a)}>${pkgRef(a.pkg)}</blue:blueSource>`;

/** XML of the create POST. a = { objtype, name, description, language, responsible, pkg }. */
export function buildCreateBody(a, props) {
  const t = up(a.objtype);
  if (t === 'AUTH') return authXml(a, props);
  if (t === 'SUSO/B') return susoXml({ ...a, full: false }, props);
  if (t === 'ENHO/XHB') return enhoXml(a, props);
  return blueXml(a);
}

/** JSON content of a blue source object, keeping what SAP put in the header (language version …). */
export function buildJsonContent(objtype, current, props, description) {
  let cur = {};
  try { cur = JSON.parse(current || '{}'); } catch { cur = {}; }
  const header = { ...(cur.header ?? {}), description: short(description || cur.header?.description || '') };
  if (up(objtype) === 'APLO/TYP') return JSON.stringify({ formatVersion: cur.formatVersion ?? '1', header, subobjects: props.subobjects }, null, 2);
  return JSON.stringify({ formatVersion: cur.formatVersion ?? '1', header,
    serviceConfiguration: { ...(cur.serviceConfiguration ?? {}), ...props.serviceConfiguration },
    appConfiguration: props.appConfiguration ?? cur.appConfiguration ?? { listReport: {} } }, null, 2);
}

/** What the object read back from SAP lacks compared with the definition ([] = all there). */
export function missingInSap(objtype, text, props) {
  const t = up(objtype), s = String(text ?? ''), miss = [];
  if (t === 'APLO/TYP') {
    let have = new Set();
    try { have = new Set((JSON.parse(s).subobjects ?? []).map(x => up(x.name))); } catch {}
    for (const x of props.subobjects) if (!have.has(x.name)) miss.push(`subobject ${x.name}`);
  } else if (t === 'AUTH') {
    if (up((s.match(/<auth:rollName>([^<]*)/) ?? [])[1]) !== props.dataElement) miss.push(`data element ${props.dataElement}`);
  } else if (t === 'SUSO/B') {
    const fields = new Set([...s.matchAll(/<suso:authField>\s*<suso:name>([^<]*)/g)].map(m => up(m[1])));
    const acts = new Set([...s.matchAll(/<suso:activity>\s*<suso:code>([^<]*)/g)].map(m => m[1].trim()));
    for (const f of props.fields) if (!fields.has(f)) miss.push(`field ${f}`);
    for (const a of props.activities) if (!acts.has(a)) miss.push(`activity ${a}`);
    const cls = up((s.match(/<suso:objectClassName>([^<]*)/) ?? [])[1]);
    if (cls !== props.objectClass) miss.push(`object class ${props.objectClass}`);
  } else if (t === 'SMBC/TYP') {
    let sc = {};
    try { sc = JSON.parse(s).serviceConfiguration ?? {}; } catch {}
    if (up(sc.serviceBinding) !== props.serviceConfiguration.serviceBinding) miss.push(`service binding ${props.serviceConfiguration.serviceBinding}`);
    if (String(sc.rootEntitySet ?? '') !== props.serviceConfiguration.rootEntitySet) miss.push(`root entity set ${props.serviceConfiguration.rootEntitySet}`);
  } else if (t === 'ENHO/XHB') {
    const cls = up((s.match(/<enho:implementingClass[^>]*adtcore:name="([^"]*)"/) ?? [])[1]);
    const badi = up((s.match(/<enho:badiDefinition[^>]*adtcore:name="([^"]*)"/) ?? [])[1]);
    if (cls !== props.implementingClass) miss.push(`implementing class ${props.implementingClass}`);
    if (badi !== props.badiDefinition) miss.push(`BAdI ${props.badiDefinition}`);
  }
  return miss;
}

/**
 * Creates (or, with overwrite, updates) a form-based object and writes its definition.
 * io = {
 *   http(path, { method, body, headers, qs }) → { status, body }   (throws on HTTP errors, like abap-adt-api)
 *   lock(url) → handle;  unlock(url, handle);  activate(name, url) → { success, messages:[{type,text}] }
 * }
 * a = { objtype, name, description, language, responsible, pkg, transport, overwrite }
 * Returns { created, existed, contentWritten, activated, activateError, verified, missing, readBack }.
 */
export async function createFormObject(io, a, rawProps) {
  const t = up(a.objtype), cfg = formTypeOf(t);
  if (!cfg) throw new Error(`${t} is not a form-based object type`);
  const props = normalizeFormProps(t, a.name, rawProps);
  const url = formObjectUrl(t, a.name);
  const qs = a.transport ? { corrNr: a.transport } : {};
  const accept = cfg.ctype;
  const status = (e) => Number(e?.status ?? e?.err ?? e?.response?.status ?? (String(e?.message ?? '').match(/\b(404|409|423)\b/) ?? [])[1] ?? 0);
  const read = async (path, acc) => {
    try { return String((await io.http(path, { headers: { Accept: acc } }))?.body ?? ''); }
    catch (e) { if (status(e) === 404 || /not found|does not exist/i.test(e?.message ?? '')) return null; throw e; }
  };
  const out = { url, created: false, existed: false, contentWritten: false, activated: null, activateError: null, verified: false, missing: [] };

  out.existed = (await read(url, accept)) !== null;
  if (!out.existed) {
    await io.http(cfg.collection, { method: 'POST', body: buildCreateBody(a, props), headers: { 'Content-Type': cfg.ctype, Accept: cfg.ctype }, qs });
    out.created = true;
  }
  // Definition after the create (AUTH / ENHO: sent with it), or over an existing object when asked.
  const writeContent = cfg.content !== 'inline' ? (out.created || a.overwrite) : (out.existed && a.overwrite);
  if (writeContent) {
    const handle = await io.lock(url);
    if (!handle) throw new Error(`could not lock ${up(a.name)} to write its definition`);
    try {
      if (cfg.content === 'json') {
        const current = await read(`${url}/source/main`, 'application/json');
        await io.http(`${url}/source/main`, { method: 'PUT', body: buildJsonContent(t, current, props, a.description),
          headers: { 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json' }, qs: { lockHandle: handle, ...qs } });
      } else {
        const body = t === 'SUSO/B' ? susoXml({ ...a, full: true }, props) : t === 'AUTH' ? authXml(a, props) : enhoXml(a, props);
        await io.http(url, { method: 'PUT', body, headers: { 'Content-Type': cfg.ctype, Accept: cfg.ctype }, qs: { lockHandle: handle, ...qs } });
      }
      out.contentWritten = true;
    } finally {
      await Promise.resolve(io.unlock(url, handle)).catch(() => {});
    }
  } else if (cfg.content === 'inline' && out.created) {
    out.contentWritten = true;
  }
  if (cfg.activate && (out.contentWritten || out.created) && a.activate !== false) {
    try {
      const r = await io.activate(up(a.name), url);
      const errs = (r?.messages ?? []).filter(m => /^[EAX]$/i.test(m?.type ?? ''));
      out.activated = r?.success !== false && !errs.length;
      if (!out.activated) out.activateError = (errs.length ? errs : r?.messages ?? []).map(m => m.text).filter(Boolean).slice(0, 4).join(' · ') || 'SAP did not activate the object';
    } catch (e) { out.activated = false; out.activateError = String(e?.message ?? e).slice(0, 400); }
  }
  const back = cfg.content === 'json' ? await read(`${url}/source/main`, 'application/json') : await read(url, accept);
  out.verified = back !== null;
  out.missing = back === null ? ['object not found after the write'] : missingInSap(t, back, props);
  out.definition = props;
  return out;
}
