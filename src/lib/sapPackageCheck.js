// Package check of the case's SAP objects (read-only, no AI): which package each blueprint object is in.
// Uses the ADT repository search (GET /sap/bc/adt/repository/informationsystem/search), whose results carry
// adtcore:packageName — through the same SAP proxy the rest of the app uses (the ADT bridge for ADT environments).
// Key-user custom fields (ZZ1_ / YY1_) are found by their generated objects (data element, extension include…),
// whose names start with the field name.
// A local package ($TMP, $…, TEST_YY_KEY_USER_LOCAL or the configured list) cannot be transported:
// the release of the case's transport is blocked or warned (sap_impl_policy.package_check_on_release).
import { bridgeAuthHeaders } from "./bridgeAuth.js";

export const PACKAGE_CHECK_DEFAULTS = {
  package_check: "on",                                    // 'on' | 'off'
  package_check_on_release: "block",                      // 'block' | 'warn' | 'off'
  package_check_local_packages: "$TMP, TEST_YY_KEY_USER_LOCAL",
};

export function packageCheckPolicy(settings) {
  const p = { ...PACKAGE_CHECK_DEFAULTS, ...((settings ?? {}).sap_impl_policy ?? {}) };
  const locals = String(p.package_check_local_packages ?? "").split(/[,\s;]+/).map(s => s.trim().toUpperCase()).filter(Boolean);
  return {
    on: p.package_check !== "off",
    onRelease: ["block", "warn", "off"].includes(p.package_check_on_release) ? p.package_check_on_release : "block",
    locals,
  };
}

export const isKeyUserField = name => /^(ZZ1_|YY1_)/i.test(String(name ?? ""));
export const isLocalPackage = (pkg, locals) => {
  const p = String(pkg ?? "").toUpperCase();
  return !p || p.startsWith("$") || (locals ?? []).includes(p);
};

// Blueprint objects that live in the SAP repository (skipped / merged / package objects are left out;
// config objects only when they are key-user fields).
export function packageCheckTargets(objects) {
  return (objects ?? []).filter(o => o?.name && o.status !== "skipped" && !o.mergedInto && o.type !== "package"
    && !/^TRANSPORT_PKG_/i.test(o.name) && (o.type !== "config" || isKeyUserField(o.name))
    && /^[A-Z0-9_/]+$/i.test(o.name));
}

async function adtGet(env, path) {
  let proxyUrl = env.proxyUrl?.trim() || env._vpnProxyUrl?.trim();
  if (!proxyUrl && ["abap-adt", "abap-adt-readonly", "abap-adt-both"].includes(env.mcp_type) && env.adt_mcp_url?.trim()) {
    proxyUrl = `${env.adt_mcp_url.trim().replace(/\/mcp\/?$/, "").replace(/\/$/, "")}/sap-proxy`;
  }
  if (proxyUrl && /\/api\/sap-proxy\b/.test(proxyUrl)) proxyUrl = `${window.location.origin}/api/sap-proxy`;
  const base = (proxyUrl || env.host.trim()).replace(/\/$/, "");
  const headers = {
    Authorization: `Basic ${btoa(`${env.username ?? ""}:${env.password ?? ""}`)}`,
    Accept: "application/xml",
    "sap-client": String(env.client || "100"),
    ...(proxyUrl ? { "X-Sap-Target": env.host.trim().replace(/\/$/, "") } : {}),
    ...(proxyUrl ? await bridgeAuthHeaders(/\/api\/sap-proxy\b/.test(proxyUrl) ? null : base) : {}),
  };
  return fetch(`${base}${path}`, { method: "GET", headers, credentials: proxyUrl ? "same-origin" : "omit", signal: AbortSignal.timeout(30000) });
}

async function adtSearch(env, query, max) {
  const res = await adtGet(env, `/sap/bc/adt/repository/informationsystem/search?operation=quickSearch&query=${encodeURIComponent(query)}&maxResults=${max}`);
  if (!res.ok) throw new Error(`SAP search HTTP ${res.status}`);
  const doc = new DOMParser().parseFromString(await res.text(), "application/xml");
  return [...doc.getElementsByTagNameNS("*", "objectReference")].map(r => ({
    name: (r.getAttribute("adtcore:name") ?? "").toUpperCase(),
    type: r.getAttribute("adtcore:type") ?? "",
    pkg: (r.getAttribute("adtcore:packageName") ?? "").toUpperCase(),
  })).filter(o => !/^DEVC/.test(o.type));
}

// A key-user field's name carries the suffix of its business context / node (ZZ1_DEST_TZ2_TOR on the freight
// order root), while its generated objects (data element, code list…) use the base name (ZZ1_DEST_TZ2).
const fieldBase = n => n.replace(/_[A-Z0-9]{2,4}$/, "");

// Objects in SAP named `name` (key-user fields: their generated objects), with their package.
// `otherNames`: the other key-user fields checked, so a field does not take the objects of a longer one
// (ZZ1_DEST_TZ2_TXT belongs to ZZ1_DEST_TZ2_TXT_TOR, not to ZZ1_DEST_TZ2_TOR).
export async function sapObjectsWithPackage(env, name, otherNames = []) {
  const n = String(name).toUpperCase();
  if (!isKeyUserField(n)) return (await adtSearch(env, n, 10)).filter(o => o.name === n);
  let found = (await adtSearch(env, `${n}*`, 50)).filter(o => o.name.startsWith(n));
  const base = fieldBase(n);
  if (!found.length && base !== n) {
    const others = otherNames.map(x => String(x).toUpperCase()).filter(x => x !== n).map(fieldBase).filter(b => b !== base && b.startsWith(base));
    found = (await adtSearch(env, `${base}*`, 50))
      .filter(o => o.name.startsWith(base) && !others.some(b => o.name.startsWith(b)));
  }
  return found;
}

// Checks every target object. status: ok | local | other (another package than the case's) | missing | unknown (key-user field not found by the search) | error.
export async function checkBlueprintPackages(env, objects, { expectedPackage = "", locals = [] } = {}) {
  const exp = String(expectedPackage ?? "").toUpperCase();
  const results = [];
  const targets = packageCheckTargets(objects);
  for (const o of targets) {
    try {
      const found = await sapObjectsWithPackage(env, o.name, targets.filter(t => isKeyUserField(t.name)).map(t => t.name));
      const pkgs = [...new Set(found.map(f => f.pkg).filter(Boolean))];
      const local = pkgs.filter(p => isLocalPackage(p, locals));
      // A key-user field whose generated objects the search does not return: its package is unknown (not "missing").
      const status = !found.length ? (isKeyUserField(o.name) ? "unknown" : "missing")
        : local.length ? "local"
        // Key-user fields go to the package the Adaptation Transport Organizer sets, not the case's.
        : exp && !isKeyUserField(o.name) && pkgs.some(p => p !== exp) ? "other" : "ok";
      results.push({ id: o.id, name: o.name, type: o.type, status, packages: pkgs, objects: found.slice(0, 12) });
    } catch (e) {
      results.push({ id: o.id, name: o.name, type: o.type, status: "error", error: e?.message ?? String(e), packages: [], objects: [] });
    }
  }
  return {
    at: new Date().toISOString(), expectedPackage: exp || null, results,
    local: results.filter(r => r.status === "local").length,
    other: results.filter(r => r.status === "other").length,
    missing: results.filter(r => r.status === "missing").length,
    unknown: results.filter(r => r.status === "unknown").length,
    errors: results.filter(r => r.status === "error").length,
  };
}
