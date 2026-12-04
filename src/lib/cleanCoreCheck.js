// Clean Core verification of the request (compiled context, between the requirements checklist and the
// questions for the customer): what the customer asks about Clean Core, the level the requested solution
// reaches in the connected SAP system (per component, with the basis), whether it complies, and the
// alternatives with their level. Stored in notes.cleanCoreCheck; sent to the customer by link
// (clean_core_links, /clean-core/:token), who accepts it and gets the pending questions.
import { CLEAN_CORE_LEVELS } from "./specAnalysisPolicy.js";
import { extractJsonObject } from "./solutionReview.js";

const LEVELS = ['A', 'B', 'C', 'D'];
const lvl = v => (LEVELS.includes(String(v ?? '').trim().toUpperCase()) ? String(v).trim().toUpperCase() : null);
const worst = list => list.reduce((w, l) => (l && (!w || LEVELS.indexOf(l) > LEVELS.indexOf(w)) ? l : w), null);
const str = (v, n = 2000) => String(v ?? '').trim().slice(0, n);

export function cleanCoreCheckPrompt({ caseTitle, description, summary, requirements, rules, classic, live, lang }) {
  const levels = Object.entries(CLEAN_CORE_LEVELS).map(([k, [en]]) => `${k} = ${en}`).join('\n');
  return `${live ? "You have READ-ONLY access to the customer's SAP system through the SAP tools. " : ''}Verify the CLEAN CORE side of this SAP request before the questions for the customer are prepared. The result is sent to the customer in a short report they must accept, so it must be exact, justified and understandable by a customer IT manager.

Do this:
1. REQUEST — what the customer documents ask or imply about Clean Core: a required level, "no modifications", "only released APIs", an extension technology they name (CMOD exit, BAdI, append, CI_ include, implicit enhancement, Z table…). Quote the source. If they say nothing, say so ("requested": "").
2. COMPONENTS — only what the solution creates, changes or calls (objects used only for regression tests or for context go in the summary, not here). The components of the solution the request describes (each enhancement, include, append, index, class / method, function module, table it reads or writes). ${live ? 'Check each one in the system: it exists or must be created (TADIR, DD02L, MODSAP / MODACT, TFDIR, SEOCLASS, DD12L), its release state (ARS_W_API_STATE) and, for SAP objects, the CLASSIC API LIST below.' : 'There is no live SAP access: classify from the documents and mark every component certain=false.'}
3. LEVEL of each component and of the solution:
${levels}
The customer reads each "basis": keep it about that component only (no notes about other components or other enhancements), and do not write that a check was not done — if a check could not be done the component is certain=false.
A customer include (CI_*), an append and a secondary index in the customer namespace (Z* / Y*) on an SAP table are extensions created without an access key: B. A CMOD / SMOD exit is B. Calling an internal SAP function module / class that is neither released nor a classic API is C even inside an exit. D only with evidence of a modification (SMODILOG / ADIRACCESS, a change to an SAP object), an implicit enhancement or a direct write to an SAP table. The solution's level is the most restrictive CERTAIN component; "possible" is a worse level a not-certain component could reach.
4. COMPLIES — whether the level meets what the customer asked: "yes", "no", or "not_stated" when they asked nothing.
5. ALTERNATIVES — other ways to meet the same need with a better (or different) Clean Core level: released BAdIs / APIs / CDS / RAP of the same area (look them up${live ? ' in ARS_W_API_STATE / the enhancement spots of the area' : ''}), side-by-side extensions, standard configuration. For each: what it is, its level, what it changes for the customer (pros / cons) — no hours or prices.
   - When the solution does not meet the requested level, give at least TWO viable alternatives; never leave as the only one an option you yourself consider possibly unviable.
   - When the level comes from a PARTNER / ADD-ON object (a /XXX/ namespace of a vendor, e.g. a vendor's sample or internal class), always include the vendor route: ask the vendor to deliver or confirm as released and supported an API / BAdI for the same need (level B subject to the vendor's written confirmation and an ATC Clean Core check), and say what of the solution stays the same.
${rules ? `\n${rules}` : ''}${classic?.length ? `\nCLASSIC API LIST — SAP Cloudification Repository entries for SAP names of the request (state "classicAPI" = usable at level B):\n${classic.join('\n')}\n` : ''}
${live ? 'Verify, never guess: base each component\'s "basis" on what a tool returned (tool, object or query → result). An authorization error means "not verifiable" (certain=false). Never create, change, activate, lock or release anything.' : ''}

CASE: ${caseTitle}
${description ? `Description: ${String(description).slice(0, 1500)}\n` : ''}${summary ? `Request summary:\n${String(summary).slice(0, 6000)}\n` : ''}${requirements?.length ? `Requirements checklist:\n${requirements.join('\n')}\n` : ''}
Respond with ONLY a JSON object, no markdown fences, in ${lang === 'es' ? 'Spanish' : lang === 'pt' ? 'Portuguese' : 'English'}. Short fields (one or two sentences):
{ "requested": "what the customer asks about Clean Core, with its source (empty if nothing)", "requested_level": "A" | "B" | "C" | "D" | "",
  "level": "A" | "B" | "C" | "D", "possible": "" | "A" | "B" | "C" | "D", "complies": "yes" | "no" | "not_stated",
  "summary": "3–5 sentences for the customer: the level, why, and what it means for upgrades",
  "components": [ { "name": "object", "type": "exit | include | append | index | class | function | table | badi | other", "action": "create | change | use", "level": "A" | "B" | "C" | "D", "basis": "why, with the query result", "certain": true | false } ],
  "alternatives": [ { "id": "ALT-1", "title": "short name", "level": "A" | "B" | "C" | "D", "description": "what it is", "pros": "…", "cons": "…" } ],
  "conclusion": "one sentence the customer accepts",
  "public": { "requested": "…", "summary": "…", "conclusion": "…",
    "components": [ { "label": "…", "level": "A" | "B" | "C" | "D", "reason": "…" } ],
    "alternatives": [ { "id": "ALT-1", "title": "…", "level": "A" | "B" | "C" | "D", "benefit": "…" } ] } }

"public" is the LIMITED version of the same result, for a customer that has not assigned the requirement to us yet: same level, compliance and alternatives, but it must not reveal how to build the solution. In it: NO object, table, structure, include, class, method, function module, exit, enhancement, BAdI, index, transaction or package names, no namespaces (/XXX/), no SAP release states, queries or tools, no field names, no steps. Group the components by kind in plain business language (e.g. "Classic extension of the time recording table", "Use of a sample component of the add-on vendor without support"), one line of reason each. Alternatives: a plain name and the benefit in one line, without saying how they are built. Same language as the rest.`;
}

/** Normalized notes.cleanCoreCheck from the AI answer (null when it cannot be read). */
export function parseCleanCoreCheck(raw, extra = {}) {
  const got = extractJsonObject(raw);
  const j = got?.json;
  if (!j || typeof j !== 'object') return null;
  const components = (Array.isArray(j.components) ? j.components : []).filter(c => c && str(c.name)).slice(0, 40).map(c => ({
    name: str(c.name, 200), type: str(c.type, 40), action: str(c.action, 20), level: lvl(c.level), basis: str(c.basis, 1200), certain: c.certain !== false,
  }));
  const alternatives = (Array.isArray(j.alternatives) ? j.alternatives : []).filter(a => a && str(a.title)).slice(0, 8).map((a, i) => ({
    id: str(a.id, 20) || `ALT-${i + 1}`, title: str(a.title, 200), level: lvl(a.level), description: str(a.description, 1500), pros: str(a.pros, 800), cons: str(a.cons, 800),
  }));
  const certain = worst(components.filter(c => c.certain).map(c => c.level));
  const level = certain ?? lvl(j.level);
  const unc = worst(components.filter(c => !c.certain).map(c => c.level));
  const possibleRaw = worst([lvl(j.possible), unc]);
  const possible = possibleRaw && level && LEVELS.indexOf(possibleRaw) > LEVELS.indexOf(level) ? possibleRaw : null;
  if (!level) return null;
  const reqLevel = lvl(j.requested_level);
  let complies = ['yes', 'no', 'not_stated'].includes(j.complies) ? j.complies : 'not_stated';
  if (reqLevel) complies = LEVELS.indexOf(level) <= LEVELS.indexOf(reqLevel) ? 'yes' : 'no';
  const p = j.public && typeof j.public === 'object' ? j.public : null;
  const pub = p ? {
    requested: str(p.requested, 1000), summary: str(p.summary, 2000), conclusion: str(p.conclusion, 500),
    components: (Array.isArray(p.components) ? p.components : []).filter(c => c && str(c.label)).slice(0, 12).map(c => ({ label: str(c.label, 200), level: lvl(c.level), reason: str(c.reason, 500) })),
    alternatives: (Array.isArray(p.alternatives) ? p.alternatives : []).filter(a => a && str(a.title)).slice(0, 8).map((a, i) => ({
      id: str(a.id, 20) || alternatives[i]?.id || `ALT-${i + 1}`, title: str(a.title, 200), benefit: str(a.benefit, 500),
      level: lvl(a.level) ?? alternatives.find(x => x.id === str(a.id, 20))?.level ?? null })),
  } : null;
  return {
    at: new Date().toISOString(), ...extra, public: pub,
    requested: str(j.requested, 1500), requested_level: reqLevel, level, possible, complies,
    summary: str(j.summary, 2500), conclusion: str(j.conclusion, 600), components, alternatives, truncated: !!got.truncated,
  };
}

/** The snapshot sent to the customer. version 'full': the whole analysis (committed service); 'limited': the same
 *  result without how to build it (evaluation only) — null when the check has no customer-facing texts yet. */
export function cleanCoreReport(cc, version = 'full') {
  if (!cc) return null;
  const { at, env, client, live, requested, requested_level, level, possible, complies, summary, conclusion, components, alternatives } = cc;
  if (version !== 'limited') return { version: 'full', at, env, client, live, requested, requested_level, level, possible, complies, summary, conclusion, components, alternatives };
  const p = cc.public;
  if (!p?.summary) return null;
  return { version: 'limited', at, live, requested: p.requested, requested_level, level, possible, complies, summary: p.summary, conclusion: p.conclusion,
    components: p.components.map(c => ({ name: c.label, level: c.level, basis: c.reason, certain: true })),
    alternatives: p.alternatives.map(a => ({ id: a.id, title: a.title, level: a.level, description: a.benefit })) };
}
/** Areas of the questions left out of the limited version (technical: how it is built). */
export const LIMITED_HIDDEN_Q_AREAS = ['abap', 'basis'];

// Same content (keys in any order — jsonb reorders them; undefined / null treated alike).
const stable = v => (Array.isArray(v) ? v.map(stable) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).filter(k => v[k] !== undefined && v[k] !== null).sort().map(k => [k, stable(v[k])])) : v);
export const sameReport = (a, b) => JSON.stringify(stable(a ?? null)) === JSON.stringify(stable(b ?? null));

export const CC_LEVEL_CLS = {
  A: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  B: 'bg-blue-500/15 text-blue-300 border-blue-500/40',
  C: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  D: 'bg-red-500/15 text-red-300 border-red-500/40',
};
export const CC_LEVEL_CLS_APP = {
  A: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  B: 'bg-blue-50 text-blue-700 border-blue-200',
  C: 'bg-amber-50 text-amber-700 border-amber-200',
  D: 'bg-red-50 text-red-700 border-red-200',
};
