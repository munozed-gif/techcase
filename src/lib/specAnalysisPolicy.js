// Settings of the compiled-context analysis (Spec tab pipeline: request summary, coverage,
// validation / live SAP check, requirements checklist, customer questions, reviews, apply answers,
// fix gaps). Stored in system_settings.spec_analysis_policy, edited in Settings → Spec quality →
// "Análisis del contexto compilado". Every default is the value the code used before it was a setting.
import { DEFAULT_Q_AREAS } from "./questions.js";
import { DEFAULT_REQ_KINDS } from "./requirements.js";
import { VIDEO_DEFAULTS } from "./videoAnalysis.js";

// Sign-off conditions (CaseSubPanels signoffConditions): key → [en, es] label.
export const SIGNOFF_CONDITIONS = {
  coverage:         ['Requirements covered (or gaps accepted)', 'Requerimientos cubiertos (o brechas aceptadas)'],
  rules:            ['Project mandatory rules met (or accepted)', 'Reglas obligatorias del proyecto cumplidas (o aceptadas)'],
  questions:        ['Customer questions answered or acknowledged', 'Preguntas al cliente respondidas o aceptadas como supuesto'],
  analysis_in_spec: ['The spec was generated after the last analysis', 'La spec se generó después del último análisis'],
  answers_in_spec:  ['The spec includes every answer received', 'La spec incluye todas las respuestas recibidas'],
  solution_review:  ['Solution reviewed in SAP on the current spec, no critical findings', 'Solución revisada en SAP sobre la spec actual, sin hallazgos críticos'],
};
// Conditions that only warn unless the configuration makes them required.
const SIGNOFF_WARN_BY_DEFAULT = new Set(['solution_review']);

// Clean Core levels of a solution (most restrictive component decides). Used in the analysis, the SAP review of the
// solution and the customer export (estimate gated for C / D).
export const CLEAN_CORE_LEVELS = {
  A: ['Only released (public) APIs and extension points (C1 / released BAdIs, released CDS, RAP)', 'Solo APIs y puntos de extensión liberados (C1 / BAdIs liberados, CDS liberadas, RAP)'],
  B: ['Also classic APIs and classic extension technologies (CMOD / SMOD exits, classic BAdIs, CI_ includes / appends, customer-namespace indexes on SAP tables, classic APIs of the Cloudification Repository)', 'También APIs clásicas y tecnologías de extensión clásicas (exits CMOD / SMOD, BAdIs clásicos, includes CI_ / appends, índices Z en tablas SAP, APIs clásicas del Cloudification Repository)'],
  C: ['Access to internal SAP objects (not released, not classic APIs): internal function modules / classes / tables read or called directly', 'Acceso a objetos internos de SAP (ni liberados ni APIs clásicas): módulos de función, clases o tablas internas leídas o llamadas directamente'],
  D: ['Modifications (access key), implicit enhancements or direct writes to SAP tables', 'Modificaciones (clave de acceso), ampliaciones implícitas o escrituras directas en tablas SAP'],
};
// Classic API list of SAP's Cloudification Repository (objects usable at level B).
export const CLASSIC_API_URL = 'https://raw.githubusercontent.com/SAP/abap-atc-cr-cv-s4hc/main/src/objectClassifications_SAP.json';

// Model of the project-document summaries when doc_summary.model is empty.
export const DOC_SUMMARY_DEFAULT_MODEL = 'claude-haiku-5-5';

// Base rules of the read-only SAP checks of the requirements and the questions: generic SAP / ABAP
// facts (mistakes seen in real runs), maintained here so improvements reach every installation.
// Shown (read only) and switchable in Settings → Spec quality; vertical- or customer-specific rules
// go in the configuration (live_check.verify_rules for all projects, sap_verify_project_rules per project).
export const SAP_VERIFY_BASE_RULES = `ABAP facts to get right:
- A method missing from SEOCOMPO of a class is NOT proof that the class lacks it: SEOCOMPO lists only the class's own components. Before saying a method does not exist, check the superclasses (SEOMETAREL RELTYPE 2, follow the chain), the interfaces it implements (SEOMETAREL RELTYPE 1 → SEOCOMPO of each interface, called as intf~method) and its aliases (SEOALIASES). Search by CMPNAME across ALL classes AND interfaces (no name filter such as /XXX/CL_*). If it is still not found, say exactly where you looked.
- Classic exception numbers (sy-subrc) are assigned by the CALLER in its EXCEPTIONS clause (e.g. order_not_relevant = 3), not by the declaration order of the method or function module. Never "correct" a sy-subrc value from SEOSUBCODF / FUPARAREF order; only check that the exception exists.
- Function exits: the include of EXIT_<PROG>_<NNN> is NOT derived from <NNN>. TFDIR gives the include number of the function module (LX<GRP>U<nn>); read the function module source (getObjectSource) to see the INCLUDE Z… it really calls. Report the real include and flag any requirement that names another.
- Check EVERY SMOD enhancement, function exit, class and method named in the requirements, one by one (e.g. if CATS0002, CATS0005 and CATS0006 are named, all three: MODSAP components, the include of each function exit, and whether a CMOD project uses it in MODACT). When a requirement creates a CMOD project, check that it assigns every enhancement the other requirements use and say which are missing.
- When a method of a delivered class already implements a rule the requirements describe (e.g. an approval status check), read its source and report which values / logic it uses, so the requirement can rely on it.
- Do not confuse existing standard code with NEW logic the documents describe for the customer's own Z includes / classes. If the delivered code does something else (other status values, other messages), that is a point for the customer to decide, not a correction of the requirement: verdict "not_verifiable" (requirements) or "customer" (questions), with the finding in "answer".
- The TOP include of a customer-exit function group (ZX<grp>TOP, included by LX<grp>TOP of function group X<grp>, e.g. ZXCATTOP of XCAT) is also imposed by SAP, like the ZX<grp>U<nn> includes of its function exits: read LX<grp>TOP to confirm, never treat its name as free.
- Before saying a name (status, indicator, field) does not exist, search it as a FIELD of tables / structures (DD03L FIELDNAME) and as a class attribute, not only as a fixed value of a domain (DD07L).
- Existence: an object exists only if TADIR (or DD02L for tables / structures, TFDIR for function modules, SEOCLASS for classes) returns it. Never infer that an include or structure exists (e.g. CI_CATSDB) from DD03L rows or from a .INCLUDE line: query TADIR / DD02L and say which. A customer include offered by an enhancement does not exist until it is created.
- Behaviour of reused code: when the solution calls a standard or add-on method / function module (including the private methods it calls), read its source and state its entry conditions (what it checks first and returns on), the data it reads and writes, and every MESSAGE type E / A / X and RAISE it can reach. If it can stop the user (error message, exception) in a case the spec describes as "no error", say so.
- Test feasibility: for each test scenario, check that the configuration and data it needs exist (customizing rows, order types, users, master data): count the rows with a read-only query and report the empty ones as a prerequisite.
- Impact: for every include, structure, append or table the solution changes, find where it is used (DD03L PRECFIELD = the include for .INCLUDE lines, WBCROSSI / D010INC for programs, CROSS for function modules) and report the tables / programs affected.
- Clean Core level per component: A = released APIs / extension points only (ARS_W_API_STATE or the object's release state C1); B = also classic APIs (SAP Cloudification Repository classic list) and classic extension technologies (CMOD / SMOD exits, classic BAdIs, CI_ includes, appends, customer-namespace indexes on SAP tables); C = access to internal SAP objects that are neither released nor classic APIs; D = modifications (access key), implicit enhancements or direct writes to SAP tables. The solution's level is the most restrictive of its components whose level is certain; give the evidence of each.
- Add-ons with their own namespace (/XXX/) keep their own customizing tables (order types, statuses, categories…). Before saying a value does not exist, search the add-on's tables (DD02L TABNAME LIKE '/XXX/C%' or the add-on's package), not only the SAP standard ones (e.g. T003O, TJ30).
`;
export const DEFAULT_SAP_VERIFY_RULES = SAP_VERIFY_BASE_RULES;   // previous name

export const SPEC_ANALYSIS_DEFAULTS = {
  signoff: {
    coverage_min_pct: 100,            // 100 = no open gaps
    partial_counts_as_gap: true,
    conditions: Object.fromEntries(Object.keys(SIGNOFF_CONDITIONS).map(k => [k, SIGNOFF_WARN_BY_DEFAULT.has(k) ? 'warn' : 'required'])),   // 'required' | 'warn'
  },
  auto_steps: {
    review_after_questions: true, verify_requirements_in_sap: true, clean_core_check: true, verify_questions_in_sap: true, coverage_after_answers: true,
    coverage_after_fix_gaps: true, review_after_fix_gaps: true,
    coverage_after_generation: true, review_after_generation: true,
    solution_review_after_generation: true,    // SAP review of the generated solution (behaviour, prerequisites, impact, Clean Core); only with the live check on
    solution_review_after_fix_gaps: true,      // the same after Fix gaps
  },
  doc_limits: {
    per_file_chars: 120000,           // per customer document
    total_chars: 240000,              // all customer documents of one AI call
    project_doc_chars: 60000,         // per project document
    standards_chars: 40000,           // per ABAP standards document
    combined_extra_chars: 60000,      // room added to total_chars when project docs + ABAP standards join the case docs
    images_per_call: 16,              // images sent to the AI in one call (attached images + screenshots inside Word documents)
    images_per_word_doc: 10,          // screenshots taken from one Word document
    image_max_px: 1568,               // longest side of an image sent to the AI (larger ones are scaled down)
    project_doc_images: 8,            // images taken from one project document / ABAP standard
    media_kb_per_call: 3000,          // base64 of PDFs + images in one AI call, in KB (the server body limit is 4.5 MB)
  },
  max_tokens: {
    summary: 3000, sap_coverage: 4000, validation: 4000, live_check_objects: 8000, live_check_data: 4000, live_check_existing: 6000,
    requirements: 24000, questions: 8000, question_verify: 8000, requirement_verify: 12000, review: 8000, coverage: 8000, generation_review: 8000, solution_review: 24000, clean_core_check: 16000,
  },
  apply_answers: { batch_size: 15, max_tokens: 16000 },
  review_spec_chars: 30000,
  question_areas: DEFAULT_Q_AREAS,
  requirement_kinds: DEFAULT_REQ_KINDS,
  live_check: {
    modification_keywords: 'modif, updat, enhanc, extend, fix, correct, adjust',
    max_objects: 3,
    source_chars: 3000,
    badi_search: true,   // search the released BAdIs / enhancement spots of the requirement's area
    existing_dev: true,  // find the case's existing development (case transports, package, texts) to reuse or modify
    verify_batch: 8,   // requirements per AI call in the SAP check of the checklist
    verify_base_rules: true,   // send SAP_VERIFY_BASE_RULES in the SAP checks of requirements / questions
    verify_rules: '',          // additional rules for every project (vertical / customer specific)
    classic_api_url: CLASSIC_API_URL,
    reconnect_attempts: 3,   // with the live check on: reconnections when SAP drops during a step, then the step stops   // classic API list (Cloudification Repository) for Clean Core level B; '' = not used
  },
  // What the customer copy of Specs C / D leaves out (lib/customerSpec.js).
  customer_export: { strip_preamble: true, hide_arena: false, gate_estimate_on_clean_core: true },
  doc_summary: { enabled: true, model: '', max_tokens: 200, input_chars: 3000 },   // model '' = DOC_SUMMARY_DEFAULT_MODEL; 'analysis' = analysis_model
  video: { ...VIDEO_DEFAULTS },   // max_frames 40, batch_frames 12, batch_mb 3, max_mb 200, max_tokens 4000, summary_max_tokens 1500
};

const num = (v, d, min = 1) => { const n = Number(v); return v !== '' && v !== null && Number.isFinite(n) && n >= min ? n : d; };
const bool = (v, d) => (typeof v === 'boolean' ? v : d);
const nums = (stored, defs, min) => Object.fromEntries(Object.entries(defs).map(([k, d]) => [k, num(stored?.[k], d, min)]));
const bools = (stored, defs) => Object.fromEntries(Object.entries(defs).map(([k, d]) => [k, bool(stored?.[k], d)]));
const keyed = (list, defs) => {
  const ok = Array.isArray(list) ? list.filter(x => x && String(x.key ?? '').trim()) : [];
  const seen = new Set();
  const clean = ok.filter(x => { const k = String(x.key).trim(); if (seen.has(k)) return false; seen.add(k); return true; })
    .map(x => ({ ...x, key: String(x.key).trim(), label_en: String(x.label_en ?? ''), label_es: String(x.label_es ?? '') }));
  return clean.length ? clean : defs;
};

/** The stored policy merged over the defaults; invalid numbers fall back to the default. */
export function specAnalysisPolicy(settings) {
  const s = settings?.spec_analysis_policy ?? {};
  const D = SPEC_ANALYSIS_DEFAULTS;
  const conds = s.signoff?.conditions ?? {};
  return {
    signoff: {
      coverage_min_pct: Math.min(100, num(s.signoff?.coverage_min_pct, D.signoff.coverage_min_pct, 0)),
      partial_counts_as_gap: bool(s.signoff?.partial_counts_as_gap, D.signoff.partial_counts_as_gap),
      conditions: Object.fromEntries(Object.keys(SIGNOFF_CONDITIONS).map(k => [k, conds[k] === 'warn' || conds[k] === 'required' ? conds[k] : D.signoff.conditions[k]])),
    },
    auto_steps: bools(s.auto_steps, D.auto_steps),
    doc_limits: nums(s.doc_limits, D.doc_limits, 0),
    max_tokens: nums(s.max_tokens, D.max_tokens, 100),
    apply_answers: nums(s.apply_answers, D.apply_answers, 1),
    review_spec_chars: num(s.review_spec_chars, D.review_spec_chars, 1000),
    question_areas: keyed(s.question_areas, D.question_areas).map(a => ({ ...a, hints: String(a.hints ?? ''), order: num(a.order, 0, 0) })),
    requirement_kinds: keyed(s.requirement_kinds, D.requirement_kinds),
    live_check: {
      modification_keywords: typeof s.live_check?.modification_keywords === 'string' ? s.live_check.modification_keywords : D.live_check.modification_keywords,
      max_objects: num(s.live_check?.max_objects, D.live_check.max_objects, 0),
      source_chars: num(s.live_check?.source_chars, D.live_check.source_chars, 0),
      badi_search: s.live_check?.badi_search === false ? false : D.live_check.badi_search,
      existing_dev: s.live_check?.existing_dev === false ? false : D.live_check.existing_dev,
      verify_batch: num(s.live_check?.verify_batch, D.live_check.verify_batch, 1),
      verify_base_rules: s.live_check?.verify_base_rules === false ? false : D.live_check.verify_base_rules,
      // An older version stored the base rules themselves here: those are now built in, keep only what was added.
      verify_rules: typeof s.live_check?.verify_rules === 'string' ? s.live_check.verify_rules.replace(SAP_VERIFY_BASE_RULES, '').trim() : D.live_check.verify_rules,
      reconnect_attempts: Math.min(10, num(s.live_check?.reconnect_attempts, D.live_check.reconnect_attempts, 0)),
      classic_api_url: typeof s.live_check?.classic_api_url === 'string' ? s.live_check.classic_api_url.trim() : D.live_check.classic_api_url,
    },
    customer_export: bools(s.customer_export, D.customer_export),
    doc_summary: {
      enabled: bool(s.doc_summary?.enabled, D.doc_summary.enabled),
      model: typeof s.doc_summary?.model === 'string' ? s.doc_summary.model : D.doc_summary.model,
      max_tokens: num(s.doc_summary?.max_tokens, D.doc_summary.max_tokens, 50),
      input_chars: num(s.doc_summary?.input_chars, D.doc_summary.input_chars, 100),
    },
    video: nums(s.video, D.video, 1),
  };
}

/** Regex of the live-check "modification case" words (comma-separated words or regex parts). */
export function modificationRegex(words) {
  const src = String(words ?? '').split(',').map(w => w.trim()).filter(Boolean).join('|');
  if (!src) return null;
  try { return new RegExp(src, 'i'); } catch { return new RegExp(src.split('|').map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i'); }
}

/** Model of the project-document summaries: '' = the fixed default, 'analysis' = analysis_model. */
export function docSummaryModel(policy, settings) {
  const m = policy?.doc_summary?.model ?? '';
  if (m === 'analysis') return settings?.analysis_model || DOC_SUMMARY_DEFAULT_MODEL;
  return m || DOC_SUMMARY_DEFAULT_MODEL;
}

/** Amber note text for an AI JSON answer that was cut off (parseJsonArray → truncated). */
export const truncatedNote = (n, L) => L(
  `The answer was cut off; ${n} items were kept. Raise the token limit in Settings → Spec quality.`,
  `La respuesta se cortó; se conservaron ${n} elementos. Sube el límite de tokens en Configuración → Calidad de spec.`);

/** Rules of the read-only SAP checks for a case: base rules (unless switched off) + rules for every
 *  project + the case project's own rules (system_settings.sap_verify_project_rules[projectId]). */
export function sapVerifyRulesText(pol, settings, projectId) {
  const parts = [];
  if (pol?.live_check?.verify_base_rules !== false) parts.push(SAP_VERIFY_BASE_RULES.trim());
  const extra = String(pol?.live_check?.verify_rules ?? '').trim();
  if (extra) parts.push(`Rules of this installation:\n${extra}`);
  const own = projectId ? String(settings?.sap_verify_project_rules?.[projectId] ?? '').trim() : '';
  if (own) parts.push(`Rules of this project (its solutions / customer system):\n${own}`);
  return parts.length ? `${parts.join('\n')}\n` : '';
}
