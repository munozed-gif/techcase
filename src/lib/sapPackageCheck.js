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

// Objects in SAP named `name` (or starting with it, for key-user fields), with their package.
export async function sapObjectsWithPackage(env, name) {
  const n = String(name).toUpperCase();
  const field = isKeyUserField(n);
  const q = encodeURIComponent(field ? `${n}*` : n);
  const res = await adtGet(env, `/sap/bc/adt/repository/informationsystem/search?operation=quickSearch&query=${q}&maxResults=${field ? 50 : 10}`);
  if (!res.ok) throw new Error(`SAP search HTTP ${res.status}`);
  const xml = await res.text();
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const refs = [...doc.getElementsByTagNameNS("*", "objectReference")];
  return refs.map(r => ({
    name: (r.getAttribute("adtcore:name") ?? "").toUpperCase(),
    type: r.getAttribute("adtcore:type") ?? "",
    pkg: (r.getAttribute("adtcore:packageName") ?? "").toUpperCase(),
  })).filter(o => (field ? o.name.startsWith(n) : o.name === n) && !/^DEVC/.test(o.type));
}

// Checks every target object. status: ok | local | other (another package than the case's) | missing | error.
export async function checkBlueprintPackages(env, objects, { expectedPackage = "", locals = [] } = {}) {
  const exp = String(expectedPackage ?? "").toUpperCase();
  const results = [];
  for (const o of packageCheckTargets(objects)) {
    try {
      const found = await sapObjectsWithPackage(env, o.name);
      const pkgs = [...new Set(found.map(f => f.pkg).filter(Boolean))];
      const local = pkgs.filter(p => isLocalPackage(p, locals));
      const status = !found.length ? "missing"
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
    errors: results.filter(r => r.status === "error").length,
  };
}
