// Real effort tracking (admin-only reporting). Records three kinds of time in effort_events:
//  - machine:    AI calls, SAP writes/activations/publishing, background jobs (jobs come from a DB trigger)
//  - consultant: active time in a case, only while the person is really interacting with the page
//  - wait:       reserved (shown apart in reports)
// This is separate from billable time_entries.
import { supabase } from './supabase.js';

let _ctx = { caseId: null, projectId: null, phase: null, activityId: null, objectName: null, tab: null };
let _cfg = { enabled: true, slice_s: 30, idle_s: 120, daily_flag_h: 10 };
let _cfgLoaded = false;
let _buf = [];
let _flushTimer = null;

async function loadCfg() {
  if (_cfgLoaded) return _cfg;
  _cfgLoaded = true;
  try {
    const { data } = await supabase.from('system_settings').select('value').eq('key', 'effort_tracking').maybeSingle();
    if (data?.value) _cfg = { ..._cfg, ...data.value };
  } catch (_) {}
  return _cfg;
}

const TAB_PHASE = {
  spec: 'design', lifecycle: 'design', hh_proposals: 'design', documents: 'design',
  implementation: 'development', transport: 'development',
};

function phaseForTab(tab) { return TAB_PHASE[tab] ?? 'other'; }

function phaseForFeature(feature) {
  const f = String(feature ?? '');
  if (/^(sap_implementation|dev_plan|migration|prototype|sap_diagnostics)$/.test(f)) return 'development';
  if (/^sap_live_check$/.test(f)) return 'test';
  if (/^(spec|context_analyze|blueprint|sap_coverage|video_analysis|as_built_spec|user_manual|activities_ai)/.test(f)) return 'design';
  return 'other';
}

// Context of what is on screen: case, tab and (in the implementation loop) the object being worked on.
function setEffortContext(patch) {
  const next = { ..._ctx, ...patch };
  if (patch && 'tab' in patch && !('phase' in patch)) next.phase = phaseForTab(patch.tab);
  const changed = next.caseId !== _ctx.caseId || next.tab !== _ctx.tab || next.objectName !== _ctx.objectName;
  if (changed) closeSegment(Date.now());
  _ctx = next;
}
function getEffortContext() { return { ..._ctx }; }

function scheduleFlush() {
  if (_flushTimer) return;
  _flushTimer = setTimeout(flushEffort, 10000);
}

async function flushEffort() {
  clearTimeout(_flushTimer); _flushTimer = null;
  if (!_buf.length) return;
  const rows = _buf; _buf = [];
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (!uid) return;
    await supabase.from('effort_events').insert(rows.map(r => ({ ...r, user_id: uid })));
  } catch (_) {}
}

function recordEffort(ev) {
  if (!_cfg.enabled) return;
  const start = new Date(ev.started_at ?? Date.now());
  const end = new Date(ev.ended_at ?? Date.now());
  const dur = Math.max(0, (end - start) / 1000);
  if (!(dur > 0) || dur >= 86400) return;
  const caseId = ev.case_id ?? _ctx.caseId ?? null;
  const projectId = ev.project_id ?? _ctx.projectId ?? null;
  if (!caseId && !projectId) return;
  _buf.push({
    case_id: caseId, project_id: projectId,
    activity_id: ev.activity_id ?? _ctx.activityId ?? null,
    object_name: ev.object_name ?? _ctx.objectName ?? null,
    phase: ev.phase ?? _ctx.phase ?? 'other',
    category: ev.category ?? 'machine',
    source: ev.source ?? 'platform',
    kind: ev.kind,
    started_at: start.toISOString(), ended_at: end.toISOString(),
    duration_s: Math.round(dur * 10) / 10,
    model: ev.model ?? null, tokens: ev.tokens ?? null, cost_usd: ev.cost_usd ?? null,
    meta: ev.meta ?? {},
  });
  if (_buf.length >= 20) flushEffort(); else scheduleFlush();
}

// Times an async SAP/AI step as machine time.
async function timeEffort(kind, fn, extra = {}) {
  const started = Date.now();
  let ok = true;
  try { return await fn(); }
  catch (e) { ok = false; throw e; }
  finally {
    recordEffort({ kind, category: 'machine', started_at: started, ended_at: Date.now(), ...extra, meta: { ok, ...(extra.meta ?? {}) } });
  }
}

// fetch() timed as machine time (SAP writes, activations, publishing, releases).
// `what` is a kind string, or { kind, object_name, case_id, ... }.
async function effortFetch(what, url, init) {
  const { kind, ...extra } = typeof what === 'string' ? { kind: what } : what;
  const started = Date.now();
  let status = 0;
  try { const r = await fetch(url, init); status = r.status; return r; }
  finally {
    recordEffort({ kind, category: 'machine', phase: 'development', started_at: started, ended_at: Date.now(), ...extra, meta: { status, ...(extra.meta ?? {}) } });
  }
}

// ── Consultant active time ───────────────────────────────────
// Counts only trusted input (keys, clicks/selection, wheel scroll, touch) while the tab is visible and focused.
// A segment ends one slice after the last interaction; idle time after that is never counted.
let _seg = null;            // { start, ctx }
let _lastInput = 0;
let _tick = null;
let _started = false;

function closeSegment(now) {
  if (!_seg) return;
  const end = Math.min(now, _lastInput + _cfg.slice_s * 1000);
  if (end - _seg.start >= 1000) {
    const c = _seg.ctx;
    recordEffort({
      kind: 'active:' + (c.tab ?? 'case'), category: 'consultant', source: 'platform',
      case_id: c.caseId, project_id: c.projectId, activity_id: c.activityId, object_name: c.objectName,
      phase: c.phase ?? phaseForTab(c.tab), started_at: _seg.start, ended_at: end,
    });
  }
  _seg = null;
}

function pageActive() {
  return document.visibilityState === 'visible' && (typeof document.hasFocus !== 'function' || document.hasFocus());
}

function onInput(e) {
  if (e && e.isTrusted === false) return;
  const now = Date.now();
  if (!pageActive() || !_ctx.caseId) return;
  // A long gap since the last input closes the previous segment (gap not counted).
  if (_seg && now - _lastInput > _cfg.idle_s * 1000) closeSegment(now);
  _lastInput = now;
  if (!_seg) _seg = { start: now, ctx: { ..._ctx } };
}

// Explicit actions (save, approve, write to SAP) confirm activity even without other input.
function markStrongAction() { onInput({ isTrusted: true }); }

function onTick() {
  const now = Date.now();
  if (!_seg) return;
  if (!pageActive() || now - _lastInput > _cfg.idle_s * 1000) { closeSegment(now); return; }
  // Persist long segments in pieces so a closed browser loses at most a few minutes.
  if (now - _seg.start > 10 * 60 * 1000) {
    const ctx = _seg.ctx; closeSegment(now);
    if (now - _lastInput <= _cfg.slice_s * 1000) _seg = { start: Math.min(now, _lastInput + _cfg.slice_s * 1000), ctx };
  }
}

function onHide() { closeSegment(Date.now()); flushEffort(); }

async function startActivityTracker() {
  if (_started || typeof window === 'undefined') return;
  // Automated browsers (the analysis runner) click with trusted events: that is machine time, not a person.
  if (navigator.webdriver) return;
  _started = true;
  await loadCfg();
  if (!_cfg.enabled) return;
  const opts = { capture: true, passive: true };
  ['keydown', 'pointerdown', 'wheel', 'touchstart'].forEach(t => window.addEventListener(t, onInput, opts));
  window.addEventListener('blur', () => closeSegment(Date.now()));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') onHide(); });
  window.addEventListener('pagehide', onHide);
  _tick = setInterval(onTick, _cfg.slice_s * 1000);
}

export { effortFetch, setEffortContext, getEffortContext, recordEffort, timeEffort, flushEffort, startActivityTracker, markStrongAction, phaseForFeature, phaseForTab, loadCfg as loadEffortConfig };
