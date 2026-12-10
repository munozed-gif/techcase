// Real effort report (admin): turns effort_events into hours per case / activity / object type.
// Machine time is the UNION of overlapping intervals (an AI call inside a job is not counted twice);
// each instant goes to the most specific event covering it (activity > object > phase only).
// Consultant time is summed per person (two people working at once are two person-hours).

const H = 3600;

// Object type of an activity, from its title or the object name (ABAP naming).
const TYPE_RULES = [
  [/\bBO RAP\b|\bZR_/i, 'rap_bo'],
  [/\bFiori\b|\bZUI_/i, 'fiori'],
  [/\bWeb API\b|\bservice binding\b|_O4\b|_O2\b|\bZAPI_/i, 'service'],
  [/\bvista CDS\b|\bCDS\b|\bZI_|\bZC_/i, 'cds'],
  [/\bclase de mensajes\b|\bmessage class\b/i, 'message_class'],
  [/\bclase\b|\bclass\b|\bZCL_/i, 'class'],
  [/\btabla\b|\btable\b/i, 'table'],
  [/\bdominio|\belemento de datos|\bdomain|\bdata element/i, 'ddic'],
  [/\breporte\b|\bprograma\b|\breport\b|\bprogram\b/i, 'program'],
  [/\btransacci[oó]n\b|\btransaction\b/i, 'transaction'],
  [/\bobjeto de log\b|\bapplication log\b/i, 'app_log'],
  [/\bautorizaci[oó]n\b|\bauthori[sz]ation\b/i, 'authorization'],
  [/\bjob\b/i, 'job'],
  [/\bconfigura|\bSOAMANAGER\b|\bPPF\b|\bapp de configuraci/i, 'configuration'],
];
function objectType(text, phase) {
  const s = String(text ?? '');
  if (phase === 'design') return 'design';
  if (/test/.test(String(phase ?? ''))) return 'test';
  for (const [re, k] of TYPE_RULES) if (re.test(s)) return k;
  if (phase === 'design') return 'design';
  if (/test/.test(String(phase ?? ''))) return 'test';
  return 'other';
}

// Activity phase → effort phase bucket.
function bucketPhase(p) {
  const s = String(p ?? '');
  if (s === 'design') return 'design';
  if (s === 'development') return 'development';
  if (/test/.test(s)) return 'test';
  return 'other';
}

// The activity an event belongs to: its own activity_id, else the activity whose title names the object
// or a related object of the same stem.
function matchActivity(ev, acts) {
  if (ev.activity_id && acts.some(a => a.id === ev.activity_id)) return ev.activity_id;
  const o = String(ev.object_name ?? '').toUpperCase();
  if (!o) return null;
  const direct = acts.find(a => String(a.title ?? '').toUpperCase().includes(o));
  if (direct) return direct.id;
  // Titles naming a family with a wildcard (ZE26TMDE_* / ZE26TMDO_*).
  const wild = acts.find(a => (String(a.title ?? '').toUpperCase().match(/\bZ[A-Z0-9_]+\*/g) ?? []).some(w => o.startsWith(w.slice(0, -1))));
  if (wild) return wild.id;
  // Related objects (ZC_X / ZI_X / ZR_X, *_O4 bindings) go to the activity naming the same stem.
  const stem = o.replace(/^Z[A-Z]{1,2}_/, '').replace(/_O[24]$/, '');
  if (stem.length >= 6) for (const a of acts) if (String(a.title ?? '').toUpperCase().includes(stem)) return a.id;
  return null;
}

// Partition the union of machine intervals: each elementary slice goes to the most specific covering event.
function machinePartition(events, keyOf, rank) {
  const pts = [];
  events.forEach((e, i) => { pts.push([+new Date(e.started_at), 1, i]); pts.push([+new Date(e.ended_at), -1, i]); });
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const open = new Set();
  const out = new Map();
  let prev = null;
  for (const [t, d, i] of pts) {
    if (prev !== null && t > prev && open.size) {
      let bestI = null;
      for (const j of open) if (bestI === null || rank(events[j]) > rank(events[bestI]) || (rank(events[j]) === rank(events[bestI]) && +new Date(events[j].started_at) > +new Date(events[bestI].started_at))) bestI = j;
      const k = keyOf(events[bestI]);
      out.set(k, (out.get(k) ?? 0) + (t - prev) / 1000);
    }
    if (d === 1) open.add(i); else open.delete(i);
    prev = t;
  }
  return out; // key → seconds
}

// events: effort_events rows; acts: case_activities rows (current plan); entries: time_entries rows.
// spread: distribute time without an activity over the case's activities of the same phase, by Arena hours.
// Platform actions (create a request, approve a spec, log hours…) → estimated consultant time.
const ACTION_PHASE = [[/^(case\.created|spec\.|devplan\.)/, 'design'], [/^transport\./, 'development'], [/^test_report\./, 'test']];
function actionPhase(a) { for (const [re, p] of ACTION_PHASE) if (re.test(a)) return p; return 'other'; }

// Estimated minutes of each action; an action is skipped when the same person already has measured
// active time around it (it is part of that time) or is an excluded (automation) account.
// excludeRefs: source rows ('table:id') left out on purpose (e.g. hours loaded in bulk, not entered on screen).
function estimateActions(actions, { minutes = {}, exclude = [], excludeRefs = [], measured = [], sliceS = 30 } = {}) {
  const skip = new Set(excludeRefs);
  const byUser = new Map();
  measured.forEach(e => { if (e.category !== 'consultant' || !e.user_id) return; (byUser.get(e.user_id) ?? byUser.set(e.user_id, []).get(e.user_id)).push([+new Date(e.started_at) - sliceS * 1000, +new Date(e.ended_at) + sliceS * 1000]); });
  return (actions ?? []).flatMap(a => {
    const min = Number(minutes[a.action]) || 0;
    if (!min || (a.user_id && exclude.includes(a.user_id)) || (a.ref && skip.has(a.ref))) return [];
    const t = +new Date(a.at);
    if (a.user_id && (byUser.get(a.user_id) ?? []).some(([s, e]) => t >= s && t <= e)) return [];
    return [{ ...a, seconds: min * 60, phase: actionPhase(a.action) }];
  });
}

function buildCaseReport(events, acts, entries, { spread = true, estimated = [], includeEst = true } = {}) {
  const byAct = new Map(acts.map(a => [a.id, { id: a.id, task_no: a.task_no, title: a.title, phase: bucketPhase(a.phase), type: objectType(a.title, bucketPhase(a.phase)),
    std: Number(a.est_hours_manual ?? 0) || 0, arena: Number(a.est_hours ?? 0) || 0, logged: 0,
    machine_s: 0, consultant_s: 0, wait_s: 0, spread_s: 0, events: 0, status: a.status, progress: a.progress_pct, impl_mode: a.impl_mode ?? null }]));
  const unassigned = { design: 0, development: 0, test: 0, other: 0 };
  const unassignedCons = { design: 0, development: 0, test: 0, other: 0 };

  (entries ?? []).forEach(e => { const r = byAct.get(e.activity_id); if (r) r.logged += Number(e.hours) || 0; });

  const tagged = events.map(e => ({ ...e, _act: matchActivity(e, acts) }));
  tagged.forEach(e => { if (e._act) byAct.get(e._act).events++; });
  const machine = tagged.filter(e => e.category === 'machine');
  const part = machinePartition(machine,
    e => e._act ? 'a:' + e._act : 'p:' + (e.phase ?? 'other'),
    e => (e._act ? 2 : 0) + (e.object_name ? 1 : 0));
  let machineTotal = 0;
  for (const [k, s] of part) {
    machineTotal += s;
    if (k.startsWith('a:')) byAct.get(k.slice(2)).machine_s += s;
    else unassigned[k.slice(2)] = (unassigned[k.slice(2)] ?? 0) + s;
  }
  let consultantTotal = 0, waitTotal = 0;
  tagged.forEach(e => {
    const s = Number(e.duration_s) || 0;
    if (e.category === 'consultant') {
      consultantTotal += s;
      if (e._act) byAct.get(e._act).consultant_s += s; else unassignedCons[e.phase ?? 'other'] = (unassignedCons[e.phase ?? 'other'] ?? 0) + s;
    } else if (e.category === 'wait') {
      waitTotal += s;
      if (e._act) byAct.get(e._act).wait_s += s;
    }
  });

  // Estimated consultant time of platform actions: case-level, by phase.
  let estTotal = 0;
  const unassignedEst = { design: 0, development: 0, test: 0, other: 0 };
  (estimated ?? []).forEach(a => { estTotal += a.seconds; unassignedEst[a.phase] = (unassignedEst[a.phase] ?? 0) + a.seconds; });

  // Spread phase-level time (design AI calls, consultant time on the Spec tab, jobs) over the phase's activities.
  const leftover = { design: 0, development: 0, test: 0, other: 0 };
  for (const ph of Object.keys(leftover)) {
    const pool = (unassigned[ph] ?? 0) + (unassignedCons[ph] ?? 0) + (includeEst ? (unassignedEst[ph] ?? 0) : 0);
    if (!pool) continue;
    const targets = [...byAct.values()].filter(r => r.phase === ph && r.arena > 0);
    const w = targets.reduce((s, r) => s + r.arena, 0);
    if (spread && w > 0) targets.forEach(r => { r.spread_s += pool * r.arena / w; });
    else leftover[ph] += pool;
  }

  const rows = [...byAct.values()].sort((a, b) => (a.task_no ?? 0) - (b.task_no ?? 0)).map(r => ({
    ...r, real_h: (r.machine_s + r.consultant_s + r.spread_s) / H,
  }));
  const sum = f => rows.reduce((s, r) => s + f(r), 0);
  return {
    rows,
    leftover_h: Object.fromEntries(Object.entries(leftover).map(([k, v]) => [k, v / H])),
    totals: {
      std: sum(r => r.std), arena: sum(r => r.arena), logged: sum(r => r.logged) + (entries ?? []).filter(e => !byAct.has(e.activity_id)).reduce((s, e) => s + (Number(e.hours) || 0), 0),
      machine_h: machineTotal / H, consultant_h: consultantTotal / H, wait_h: waitTotal / H,
      consultant_est_h: estTotal / H, actions: (estimated ?? []).length,
      real_h: (machineTotal + consultantTotal + (includeEst ? estTotal : 0)) / H, events: events.length,
      reconstructed: events.filter(e => e.reconstructed).length,
    },
  };
}

// Object type summary over several case reports (only activities with real time).
function typeSummary(reports) {
  const m = new Map();
  reports.forEach(rep => rep.rows.forEach(r => {
    if (!(r.real_h > 0)) return;
    const x = m.get(r.type) ?? { type: r.type, n: 0, std: 0, arena: 0, real_h: 0 };
    x.n++; x.std += r.std; x.arena += r.arena; x.real_h += r.real_h;
    m.set(r.type, x);
  }));
  return [...m.values()].map(x => ({ ...x, factor_std: x.std ? x.real_h / x.std : null, factor_arena: x.arena ? x.real_h / x.arena : null }))
    .sort((a, b) => b.real_h - a.real_h);
}

// Consultant days above the threshold (for review).
function longDays(events, limitH) {
  const m = new Map();
  events.filter(e => e.category === 'consultant').forEach(e => {
    const k = (e.user_id ?? '') + '|' + String(e.started_at).slice(0, 10);
    m.set(k, (m.get(k) ?? 0) + (Number(e.duration_s) || 0));
  });
  return [...m.entries()].map(([k, s]) => { const [user_id, day] = k.split('|'); return { user_id, day, hours: s / H }; })
    .filter(x => x.hours > limitH).sort((a, b) => b.day.localeCompare(a.day));
}

// Proposed Arena automation factors (estimation_factors.automation), from completed activities:
// measured real hours ÷ standard hours, per implementation mode. A proposal needs consultant time
// measured on at least `minActs` completed activities of the mode: machine time alone leaves out the
// consultant's review and test work, and would give a factor far too low.
function factorProposals(reports, current, { minActs = 3 } = {}) {
  const m = new Map();
  reports.forEach(rep => rep.rows.forEach(r => {
    const done = r.status === 'completed' || Number(r.progress) >= 100;
    if (!done || !(r.std > 0) || !r.impl_mode) return;
    const x = m.get(r.impl_mode) ?? { mode: r.impl_mode, n: 0, withCons: 0, std: 0, stdCons: 0, real: 0, realCons: 0, machine: 0 };
    x.n++; x.std += r.std; x.real += r.real_h; x.machine += (r.machine_s + r.spread_s) / H;
    if (r.consultant_s > 0) { x.withCons++; x.stdCons += r.std; x.realCons += r.real_h; }
    m.set(r.impl_mode, x);
  }));
  const step = v => Math.round(v * 20) / 20;
  return [...m.values()].map(x => {
    const cur = Number(current?.[x.mode]) || null;
    const measured = x.std ? x.real / x.std : null;
    const ok = x.withCons >= minActs && x.stdCons > 0;
    const proposed = ok ? Math.min(1.5, Math.max(0.05, step(x.realCons / x.stdCons))) : null;
    return { ...x, current: cur, measured, machine_ratio: x.std ? x.machine / x.std : null, proposed, ok };
  }).sort((a, b) => a.mode.localeCompare(b.mode));
}

export { estimateActions, factorProposals, buildCaseReport, typeSummary, longDays, objectType, matchActivity, machinePartition };
