// Reuse between cases (admin analysis, read only). For a case's spec objects, finds what other related
// cases already built in SAP or plan to build, and recalculates the standard hours as if those objects
// were reused. Levels:
//   built      — the object was written to SAP by another case: the new spec revises it (modify %) instead of building it
//   planned    — another case's spec builds it too and has not built it yet: saved only by the case that goes second
//   pattern    — same object family and type already built by a related case (e.g. another RAP config app): a % less
//   in_spec    — the spec itself already counts it as existing (Modify / Reuse): nothing more to save
//   none       — new work
import { computeEstimate } from './specHours.js';

export const DEFAULT_REUSE = { pattern_saving_pct: 20, min_shared_for_relation: 3 };

// Z names in an object cell ("ZR_E26TM_VEHMTR / ZBP_E26TM_VEHMTR", "ZC_E26TM_PLANMON (+ DDLX)").
export function objectNames(cell) {
  return [...new Set((String(cell ?? '').toUpperCase().match(/\b(?:Z|Y|\/[A-Z0-9]+\/)[A-Z0-9_]{2,}\b/g) ?? []))];
}

// Naming family of an object: its prefix up to the project namespace (ZR_, ZBP_, ZE26TMTT_, ZCL_…_PPF).
export function familyOf(name) {
  const n = String(name ?? '').toUpperCase();
  let m = n.match(/^(Z[A-Z]{1,4}_)[A-Z0-9]*?E26TM_/);
  if (m) {
    if (m[1] === 'ZCL_') { const s = n.match(/_(PPF|QRY|LOG|COND|JOB|DET[A-Z_]*)\b/); return 'ZCL_*' + (s ? '_' + s[1] : ''); }
    return m[1];
  }
  m = n.match(/^(ZE26TM[A-Z]{2})_/);
  return m ? m[1] + '_' : null;
}

export const caseRef = c => (String(c?.title ?? '').match(/^[A-Z]{1,6}-[A-Z0-9-]*\d+/) ?? [c?.case_ref ?? c?.id?.slice(0, 8)])[0];

/**
 * cases: [{ id, title, project_id, description, status, specObjects: readObjects().objects, built: Set<Z name> }]
 * Returns the relation of each other case to the target (reasons, shared objects).
 */
export function relatedCases(target, cases, cfg = DEFAULT_REUSE) {
  const tNames = new Set(target.specObjects.flatMap(o => objectNames(o.name)));
  const tRef = caseRef(target);
  return cases.filter(c => c.id !== target.id).map(c => {
    const ref = caseRef(c);
    const cNames = new Set([...c.specObjects.flatMap(o => objectNames(o.name)), ...c.built]);
    const shared = [...tNames].filter(n => cNames.has(n));
    const reasons = [];
    if (c.project_id && c.project_id === target.project_id) reasons.push('same_project');
    if (ref && new RegExp(`\\b${ref.replace(/[-]/g, '\\-')}\\b`).test(target.description ?? '')) reasons.push('mentioned');
    if (tRef && new RegExp(`\\b${tRef.replace(/[-]/g, '\\-')}\\b`).test(c.description ?? '')) reasons.push('mentions_target');
    if (shared.length >= cfg.min_shared_for_relation) reasons.push('shared_objects');
    return { ...c, ref, shared, reasons, related: reasons.includes('shared_objects') || reasons.includes('mentioned') || reasons.includes('mentions_target') };
  }).sort((a, b) => b.shared.length - a.shared.length);
}

/**
 * Object-level reuse of the target spec against the related cases.
 * settings: system_settings map (spec_hours, estimation_factors) for the catalog hours.
 */
export function reuseAnalysis(target, related, settings, cfg = DEFAULT_REUSE) {
  const est = computeEstimate(target.specObjects, { settings });
  const full = computeEstimate(target.specObjects.map(o => ({ ...o, action: 'new' })), { settings });
  const modifyPct = Number(est.cfg.modify_pct) || 0;
  const rel = related.filter(c => c.related);
  const builtBy = new Map(), plannedBy = new Map(), famBuilt = new Map();
  rel.forEach(c => {
    c.built.forEach(n => { (builtBy.get(n) ?? builtBy.set(n, []).get(n)).push(c.ref); });
    c.specObjects.forEach(o => objectNames(o.name).forEach(n => { if (!c.built.has(n)) (plannedBy.get(n) ?? plannedBy.set(n, []).get(n)).push(c.ref); }));
    // Families built by the case, per object kind (from its spec), for the pattern level.
    c.specObjects.forEach(o => objectNames(o.name).forEach(n => {
      if (!c.built.has(n)) return;
      const f = familyOf(n); if (!f) return;
      const k = f + '|' + o.kind; (famBuilt.get(k) ?? famBuilt.set(k, []).get(k)).push({ ref: c.ref, name: n });
    }));
  });

  const rows = est.rows.map((r, i) => {
    const names = objectNames(r.name);
    const fullStd = full.rows[i].std;
    const built = [...new Set(names.flatMap(n => builtBy.get(n) ?? []))];
    const planned = [...new Set(names.flatMap(n => plannedBy.get(n) ?? []))];
    const pattern = names.flatMap(n => famBuilt.get(familyOf(n) + '|' + r.kind) ?? []).filter(p => !names.includes(p.name));
    let level = 'none', reuseStd = r.std, evidence = [];
    if (built.length) {
      evidence = built;
      if (r.action === 'new') { level = 'built'; reuseStd = Math.min(r.std, fullStd * modifyPct / 100); }
      else level = 'in_spec';
    } else if (r.action !== 'new') {
      level = 'in_spec';
    } else if (planned.length) {
      level = 'planned'; evidence = planned; reuseStd = Math.min(r.std, fullStd * modifyPct / 100);
    } else if (pattern.length) {
      level = 'pattern'; evidence = [...new Set(pattern.map(p => `${p.ref}: ${p.name}`))].slice(0, 3);
      reuseStd = r.std * (1 - (Number(cfg.pattern_saving_pct) || 0) / 100);
    }
    const round = v => Math.round(v * 2) / 2;
    reuseStd = round(reuseStd);
    return { name: r.name, kind: r.kind, complexity: r.complexity, action: r.action, description: r.description,
      fullStd, specStd: r.std, reuseStd, saving: Math.max(0, r.std - reuseStd), level, evidence };
  });
  const sum = (f, pred = () => true) => rows.filter(pred).reduce((s, r) => s + f(r), 0);
  const byLevel = {};
  rows.forEach(r => { const x = byLevel[r.level] ?? (byLevel[r.level] = { n: 0, specStd: 0, saving: 0, fullStd: 0 }); x.n++; x.specStd += r.specStd; x.saving += r.saving; x.fullStd += r.fullStd; });
  const fullDev = sum(r => r.fullStd), specDev = sum(r => r.specStd), reuseDev = sum(r => r.reuseStd);
  const sure = sum(r => r.saving, r => r.level === 'built' || r.level === 'pattern');
  return {
    rows, byLevel,
    totals: {
      objects: rows.length, fullDev, specDev, reuseDev,
      inSpecSaving: fullDev - specDev,                 // already in the spec (objects that existed in SAP)
      newSaving: specDev - reuseDev,                   // found by this analysis
      sureSaving: sure,                                // built / pattern: available now
      conditionalSaving: specDev - reuseDev - sure,    // planned: only if the other case goes first
      pctVsSpec: specDev ? (specDev - reuseDev) / specDev : 0,
      pctVsFull: fullDev ? (fullDev - reuseDev) / fullDev : 0,
      specTotal: est.total.std,
    },
  };
}

// Fingerprint of a spec's content: an approval only applies while the spec is unchanged.
export function specHash(s) {
  s = String(s ?? '');
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + ':' + s.length;
}

const evidenceRefs = r => r.evidence.map(e => String(e).split(':')[0].trim()).filter(Boolean);

/** Row to store in case_reuse_approvals for the target's analysis (sure saving, plus the conditional one if chosen). */
export function approvalPayload(target, an, related, includeConditional) {
  const idOf = Object.fromEntries(related.map(c => [c.ref, c.id]));
  const rows = an.rows.filter(r => r.saving > 0 && (includeConditional || r.level !== 'planned'));
  const ids = refs => [...new Set(refs.map(r => idOf[r]).filter(Boolean))];
  const sure = an.totals.sureSaving, cond = an.totals.conditionalSaving;
  return {
    case_id: target.id, include_conditional: !!includeConditional,
    after_case_ids: includeConditional ? ids(rows.filter(r => r.level === 'planned').flatMap(evidenceRefs)) : [],
    source_case_ids: ids(rows.flatMap(evidenceRefs)),
    std_saving: sure + (includeConditional ? cond : 0), spec_dev: an.totals.specDev,
    sure_saving: sure, conditional_saving: cond, spec_hash: specHash(target.specContent),
    detail: rows.map(r => ({ name: r.name, kind: r.kind, level: r.level, spec_std: r.specStd, saving: r.saving, evidence: r.evidence })),
  };
}
