// SAP review of the generated solution (Spec tab → "Review in SAP"): the AI reads, read-only, the code the
// solution reuses and the system around it, and reports what the spec gets wrong before the customer sees it:
// behaviour / blocking messages of the reused code, objects that do not exist, test prerequisites, impact of
// what the solution changes and the Clean Core level A/B/C/D of every component (the most restrictive decides).
// Stored in case_specifications.notes.solutionReview = { at, env, key, specHash, summary, clean_core, findings }.
import { CLEAN_CORE_LEVELS } from "./specAnalysisPolicy.js";

export const SEVERITIES = ['critical', 'medium', 'minor'];
export const AREAS = {
  behaviour:    ['Behaviour of reused code', 'Comportamiento del código reutilizado'],
  blocking:     ['Blocking messages / exceptions', 'Mensajes o excepciones que bloquean'],
  existence:    ['Existence of objects', 'Existencia de objetos'],
  prerequisite: ['Configuration / data prerequisites', 'Prerrequisitos de configuración / datos'],
  test:         ['Test scenarios', 'Escenarios de prueba'],
  impact:       ['Impact on other objects', 'Impacto en otros objetos'],
  clean_core:   ['Clean Core', 'Clean Core'],
  naming:       ['Naming', 'Nomenclatura'],
};
const LEVEL_RANK = { A: 1, B: 2, C: 3, D: 4 };

// ── Classic API list (SAP Cloudification Repository) ────────────────
// The JSON is large: it is read once per page load and only the names the spec mentions are kept in the prompt.
let classicCache = { url: null, map: null, promise: null };
function collectEntries(node, out, depth = 0) {
  if (!node || depth > 4) return;
  if (Array.isArray(node)) { for (const x of node) collectEntries(x, out, depth + 1); return; }
  if (typeof node !== 'object') return;
  // objectKey is the object itself (a function module: its name; tadirObjName is then its function group).
  const name = node.objectKey ?? node.tadirObjName ?? node.objectName ?? node.name;
  const state = node.state ?? node.releaseState ?? node.classification;
  if (typeof name === 'string' && typeof state === 'string') {
    const succ = node.successors?.[0];
    out.set(name.toUpperCase(), { state, type: node.objectType ?? node.tadirObject ?? '', successor: succ?.objectKey ?? succ?.tadirObjName ?? '' });
    return;
  }
  for (const v of Object.values(node)) if (v && typeof v === 'object') collectEntries(v, out, depth + 1);
}
export async function loadClassicApis(url) {
  if (!url) return null;
  if (classicCache.url === url && classicCache.map) return classicCache.map;
  if (classicCache.url === url && classicCache.promise) return classicCache.promise;
  classicCache = { url, map: null, promise: null };
  classicCache.promise = fetch(url).then(r => (r.ok ? r.json() : null)).then(j => {
    if (!j) return null;
    const m = new Map(); collectEntries(j, m);
    classicCache.map = m.size ? m : null;
    return classicCache.map;
  }).catch(() => null);
  return classicCache.promise;
}

/** SAP object names the spec mentions (standard / add-on, not Z / Y): candidates for the classic API lookup. */
export function sapObjectNames(md) {
  const found = new Set();
  const re = /(?:\/[A-Z0-9]{2,10}\/)?[A-Z][A-Z0-9_]{3,40}/g;
  for (const m of String(md ?? '').matchAll(re)) {
    const n = m[0];
    if (/^[ZY]/.test(n) || /^(REQ|SAP|ABAP|JSON|HTML|NULL|TRUE|FALSE|SELECT|FROM|WHERE|INTO|TABLE|NOTE|UAT|CMOD|SMOD|BADI|CDS|RAP|API|APIS|OK)$/.test(n)) continue;
    if (!/_|\d|^\//.test(n) && n.length < 5) continue;
    found.add(n);
    if (found.size > 400) break;
  }
  return [...found];
}
export function classicLookup(map, names) {
  if (!map) return [];
  return names.map(n => [n, map.get(n)]).filter(([, v]) => v).map(([n, v]) => `- ${n}${v.type ? ` (${v.type})` : ''}: ${v.state}${v.successor ? ` → successor ${v.successor}` : ''}`);
}

// ── Prompt ─────────────────────────────────────────────────────────
export function solutionReviewPrompt({ caseTitle, specKey, md, rules, classic, classicUsed, requirements, assumptions, lang }) {
  const levels = Object.entries(CLEAN_CORE_LEVELS).map(([k, [en]]) => `${k} = ${en}`).join('\n');
  return `You have READ-ONLY access to the customer's SAP system through the SAP tools. Below is Spec ${specKey.toUpperCase()}, the solution about to be sent to the customer. Review the SOLUTION against the real system, like a senior SAP architect doing the technical validation before the customer sees it. Do not review the writing; review whether what it says will work in this system.

Do these checks, with the tools, for every object the solution creates, changes, calls or relies on:
1. EXISTENCE — each object the spec treats as existing (tables, structures, customer includes, function modules, classes, methods, enhancements, CMOD projects, indexes, transactions) really exists: TADIR, DD02L (tables / structures / includes), TFDIR, SEOCLASS / SEOCOMPO, MODSAP / MODACT, DD12L. Never infer existence from DD03L rows. A customer include (CI_*) offered by an enhancement does not exist until created: if the spec says "add X to CI_…", say whether CI_… must be created.
2. BEHAVIOUR — read the source (getObjectSource) of every standard or add-on method / function module the solution calls, and of the private / protected methods it calls in turn. State its entry conditions (what it checks first and when it returns or stops), what it reads and writes, and every MESSAGE type E / A / X and RAISE / RAISE EXCEPTION it can reach. Compare with what the spec says it does (e.g. "leaves the fields empty", "does not produce errors") and with the test scenarios. A blocking message in a case the spec calls normal is CRITICAL.
3. PREREQUISITES AND TESTS — for each test scenario, the configuration and data it needs (customizing rows such as order types / categories of an add-on, number ranges, users, master data): count the rows with a read-only query (runQuery / tableContents) and report the empty ones. A scenario that cannot run in this system is a finding.
4. IMPACT — for each include, structure, append or table the solution changes: where it is used (DD03L with FIELDNAME = '.INCLUDE' and PRECFIELD = the include, WBCROSSI / D010INC, the tables and programs affected). Report other tables that receive the new fields.
5. CLEAN CORE — classify EACH component with one level:
${levels}
Use the release state (ARS_W_API_STATE or the object's API state) and the CLASSIC API LIST below. A component calling an internal SAP function module / class that is neither released nor in the classic list is C even when it is called from a CMOD exit. A customer include (CI_*), an append and a secondary index in the customer namespace (Z* / Y*) on an SAP table are extensions created without an access key, not modifications: B. Classify D only with evidence of a modification (SMODILOG / ADIRACCESS entry, a change to an SAP object), an implicit enhancement or a direct write to an SAP table. Before settling on B or C, look for the level-A way: released APIs / BAdIs / CDS / BDEF of the same area (ARS_W_API_STATE) and say in the basis why they do (or do not) cover the need. The solution's level is the most restrictive CERTAIN component. Say for each component the basis (query result) and whether it is certain (certain=false when the level is an inference, not a query result).
6. NAMING — the names of the new objects follow the project rules below (e.g. the CMOD project name).
7. SIGNATURES — for every call the spec describes (method, function module, BAPI, exit), compare the parameters the spec names with the real signature (SEOSUBCODF / SEOSUBCO for methods, FUPARAREF for function modules, or the source): a mandatory parameter the spec omits, a parameter that does not exist or a wrong type is a finding.
8. SAMPLE / VENDOR CODE — when the solution calls or copies an object whose name or source marks it as a sample (EXAMPLE, DEMO, TEST, TEMPLATE, comments such as "you must adapt this code"), report the risk of using it in production and what must be adapted.
9. DATA FLOW STATEMENTS — every sentence of the spec about where data comes from or goes to (e.g. "orders are not posted in AUFNR", "the field is filled from …") must match the customizing and the source read above (e.g. the add-on's order type customizing and the CO order type it links to): a contradiction is a finding even when the related behaviour is reported elsewhere.

OBJECTS OF THIS CASE'S OWN DEVELOPMENT — the Z / Y objects and the customizing the spec creates may already exist in the system because this case's development (its transport orders) already built them from this spec. They are still new objects of this requirement: never recommend changing them to "modify" / "reuse" nor re-estimating them because they exist. When the spec says such an object "does not exist yet" and it now exists, report it at most as a minor finding that only asks to update that sentence (e.g. "created in this case's order …"); then check that what was built matches the spec, like any other object.

${rules}${classic.length ? `CLASSIC API LIST — SAP Cloudification Repository entries for the SAP names the spec mentions (state "classicAPI" = usable at level B; others are not classic APIs):\n${classic.join('\n')}\nSAP names of the spec that are not in this list are not classic APIs. Add-on objects (/XXX/ namespaces) are not in SAP's list: classify them from the add-on's own release information, and as C when they are internal.\n\n` : classicUsed ? 'CLASSIC API LIST: none of the SAP names in the spec is in the Cloudification Repository list (not classic APIs).\n\n' : ''}${assumptions?.length ? `ACCEPTED ASSUMPTIONS (decisions already taken; check they work in the system, do not question the decision):\n${assumptions.join('\n')}\n\n` : ''}${requirements?.length ? `REQUIREMENTS (context):\n${requirements.join('\n')}\n\n` : ''}READING THE SPEC: in Spanish specs \"cliente\" usually means the business customer (KUNNR / business partner), not the SAP client — the SAP client is \"mandante\"; a 10-digit number is a document or master-data key, never a client. A name that is not a table may be a transaction (TSTC), program, function module or class: check the object type the spec context implies (e.g. \"en /DBE/ORDER01\", \"layouts de …\" = a transaction) before reporting that it does not exist. An authorization error from a tool means the check could not be done: say so (\"not verifiable with the read user\"), do not conclude that the data is missing. A customer include (CI_*) referenced by SAP structures but not yet created is the normal state before the first enhancement (not a defect); the structures and tables that receive its fields are the regression scope: report them once under IMPACT with what must be retested.\n\nVerify, never guess: base every finding on what a tool returned and quote it in "evidence" (tool, object or query → result). If a check cannot be done, say so in the summary; do not invent a finding. Never create, change, activate, lock or release anything.

CASE: ${caseTitle}

SPEC ${specKey.toUpperCase()}:
${md}

Respond with ONLY a JSON object, no markdown fences, in ${lang === 'es' ? 'Spanish' : 'English'}. Keep every field short (one or two sentences; evidence: the query and its result, not whole source listings) so the whole object fits in the answer:
{ "summary": "3–6 sentences: is the solution viable in this system, the main risks",
  "clean_core": { "level": "A" | "B" | "C" | "D", "components": [ { "name": "object", "level": "A" | "B" | "C" | "D", "basis": "why, with the query result", "certain": true | false } ] },
  "findings": [ { "id": "F-01", "severity": "critical" | "medium" | "minor", "area": "behaviour" | "blocking" | "existence" | "prerequisite" | "test" | "impact" | "clean_core" | "naming",
    "object": "object concerned", "spec_says": "what the spec states (short quote)", "system_shows": "what the system shows", "evidence": "tool + object or query → result", "fix": "what the spec must say or do instead" } ] }`;
}

/** Parses the AI answer (a JSON object, possibly with text or fences around it). */
// Closes a JSON object cut off by the token limit: keeps everything up to the last complete value inside an
// object / array and closes what is still open (a half-written last finding is dropped).
function repairTruncated(s) {
  const stack = [];
  let inStr = false, esc = false, cut = -1, cutStack = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') stack.push(c === '{' ? '}' : ']');
    else if (c === '}' || c === ']') {
      stack.pop();
      if (!stack.length) return null;          // the object is complete: not a truncation
      cut = i + 1; cutStack = [...stack];
    }
  }
  if (cut < 0) return null;
  return s.slice(0, cut) + cutStack.reverse().join('');
}

/** The JSON object of an AI answer: fences / text around it tolerated; a truncated one is closed. */
export function extractJsonObject(raw) {
  const s = String(raw ?? '').replace(/```(?:json)?/gi, '');
  const a = s.indexOf('{');
  if (a < 0) return null;
  const b = s.lastIndexOf('}');
  if (b > a) { try { return { json: JSON.parse(s.slice(a, b + 1)), truncated: false }; } catch { /* repaired below */ } }
  const fixed = repairTruncated(s.slice(a));
  if (fixed) { try { return { json: JSON.parse(fixed), truncated: true }; } catch { /* unreadable */ } }
  return null;
}

export function parseSolutionReview(raw) {
  const got = extractJsonObject(raw);
  const j = got?.json;
  if (!j || typeof j !== 'object' || (!('findings' in j) && !('summary' in j) && !('clean_core' in j))) return null;
  const lv = x => (LEVEL_RANK[String(x ?? '').trim().toUpperCase()] ? String(x).trim().toUpperCase() : null);
  const components = (Array.isArray(j.clean_core?.components) ? j.clean_core.components : [])
    .filter(c => c?.name).map(c => ({ name: String(c.name), level: lv(c.level), basis: String(c.basis ?? ''), certain: c.certain !== false }));
  // The solution level is the most restrictive component (the AI's own figure only when it gave no components).
  // An uncertain component (an inference, not a query result) does not set the level: it is shown as "possible".
  const worstOf = list => list.reduce((w, c) => (c.level && (!w || LEVEL_RANK[c.level] > LEVEL_RANK[w]) ? c.level : w), null);
  const worstCertain = worstOf(components.filter(c => c.certain));
  const worstAll = worstOf(components);
  const worst = worstCertain ?? worstAll;
  const possible = worstAll && worst && LEVEL_RANK[worstAll] > LEVEL_RANK[worst] ? worstAll : null;
  const findings = (Array.isArray(j.findings) ? j.findings : []).filter(f => f && (f.system_shows || f.spec_says)).map((f, i) => ({
    id: String(f.id ?? `F-${String(i + 1).padStart(2, '0')}`),
    severity: SEVERITIES.includes(f.severity) ? f.severity : 'medium',
    area: AREAS[f.area] ? f.area : 'behaviour',
    object: String(f.object ?? ''), spec_says: String(f.spec_says ?? ''), system_shows: String(f.system_shows ?? ''),
    evidence: String(f.evidence ?? ''), fix: String(f.fix ?? ''),
  }));
  findings.sort((x, y) => SEVERITIES.indexOf(x.severity) - SEVERITIES.indexOf(y.severity));
  return { summary: String(j.summary ?? ''), clean_core: { level: worst ?? lv(j.clean_core?.level), ...(possible ? { possible } : {}), components }, findings, ...(got.truncated ? { truncated: true } : {}) };
}

/** Second chance when the review answer was not valid JSON: turn the text the AI wrote (from its SAP reads) into
 *  the JSON, without new SAP queries and without adding anything that is not in the text. */
export function solutionReviewReformatPrompt(raw, lang = 'es') {
  return `The text below is a review of an SAP solution written from live read-only checks in the system, but it is not valid JSON (it may be cut off). Rewrite it as ONLY the JSON object below, in ${lang === 'es' ? 'Spanish' : 'English'}. Keep every finding and its evidence as written; add nothing that is not in the text; drop a finding that was cut off before its evidence. No markdown fences.\n{ "summary": "…", "clean_core": { "level": "A|B|C|D", "components": [ { "name": "…", "level": "A|B|C|D", "basis": "…", "certain": true } ] },\n  "findings": [ { "id": "F-01", "severity": "critical|medium|minor", "area": "${Object.keys(AREAS).join('|')}", "object": "…", "spec_says": "…", "system_shows": "…", "evidence": "…", "fix": "…" } ] }\n\nTEXT:\n${String(raw ?? '').slice(-80000)}`;
}

/** Block of the review findings for the "Fix gaps" / generation prompts. */
export function solutionReviewPromptBlock(review) {
  if (!review?.findings?.length && !review?.clean_core?.level) return '';
  const f = (review.findings ?? []).filter(x => !x.dismissed);
  return `\nSAP REVIEW OF THE SOLUTION (read-only checks in the customer system — correct the spec where it contradicts them):${review.clean_core?.level ? `\n- Clean Core level of the solution: ${review.clean_core.level} (${(review.clean_core.components ?? []).map(c => `${c.name}: ${c.level ?? '?'}`).join(', ')}). ${review.clean_core.possible ? ` It could be ${review.clean_core.possible} if the uncertain component(s) are confirmed at that level: say so as a point to confirm (ATC Clean Core check), not as the level.` : ''} State this level and its basis in the spec.` : ''}
${f.map(x => `- ${x.id} [${x.severity}/${x.area}] ${x.object ? `${x.object}: ` : ''}spec says "${x.spec_says}" — system shows: ${x.system_shows}${x.evidence ? ` (evidence: ${x.evidence})` : ''}${x.fix ? ` → ${x.fix}` : ''}`).join('\n')}`;
}

/** Second part of the review when the test data is in another environment (Uses of the environments):
 *  only the data each test scenario needs, counted in the test client. Same JSON as the main review. */
export function solutionTestDataPrompt({ caseTitle, specKey, md, env, client, lang, maxRows = 50 }) {
  return `You have READ-ONLY access to the customer's SAP TEST environment ${env} (client ${client}) through the SAP tools. Spec ${specKey.toUpperCase()} below is about to be sent to the customer. Objects and configuration were already reviewed in another environment; here check ONLY the APPLICATION DATA the test scenarios need in this test client.

READING THE SPEC: in Spanish specs \"cliente\" usually means the business customer (KUNNR / business partner), not the SAP client — the SAP client is \"mandante\"; a 10-digit number is a document or master-data key, never a client. A name that is not a table may be a transaction (TSTC), program, function module or class: check the object type the spec context implies (e.g. \"en /DBE/ORDER01\", \"layouts de …\" = a transaction) before reporting that it does not exist. An authorization error from a tool means the check could not be done: say so (\"not verifiable with the read user\"), do not conclude that the data is missing. A customer include (CI_*) referenced by SAP structures but not yet created is the normal state before the first enhancement (not a defect); the structures and tables that receive its fields are the regression scope: report them once under IMPACT with what must be retested.\n\nFor each test scenario of the spec: list the data it needs (documents such as orders of a given type, records of the tables the solution reads, master data such as customers / employees / technicians, time events, etc.) and count it with read-only queries (runQuery with SELECT COUNT(*) or tableContents, at most ${maxRows} rows). Write keys in their internal format. Do not read personal data unless the case is about it. Report as a finding every scenario whose data does not exist (it must be created before the tests) and every key the spec names that is not found, quoting the query and its result. Never create, change or delete anything.

CASE: ${caseTitle}

SPEC ${specKey.toUpperCase()}:
${md}

Respond with ONLY a JSON object, no markdown fences, in ${lang === 'es' ? 'Spanish' : 'English'}:
{ "summary": "2–4 sentences: is the test data in client ${client} ready for the scenarios",
  "findings": [ { "id": "D-01", "severity": "critical" | "medium" | "minor", "area": "test" | "prerequisite", "object": "scenario / data", "spec_says": "what the scenario needs", "system_shows": "what client ${client} has", "evidence": "query → result", "fix": "data to create or what the spec must say" } ] }`;
}
