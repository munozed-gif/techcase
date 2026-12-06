// Queued case analysis (analysis_jobs) run by the analysis runner (ops/analysis-runner): the runner opens the
// platform with ?case=<id>&autorun=<job>, the case opens on its Specification tab and runs "Run all analysis" —
// the same code a consultant runs — and reports the result to the job. Also: enqueue / cancel from the platform.
import { supabase } from './supabase.js';

const KEY = 'arena_autorun';

function read() {
  try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { return null; }
}
function write(v) {
  try { v ? sessionStorage.setItem(KEY, JSON.stringify(v)) : sessionStorage.removeItem(KEY); } catch { /* private mode */ }
  if (typeof window !== 'undefined') window.__arenaAutorun = v ?? null;
}

// Kinds of job (analysis_jobs.kind): analysis_all → the Specification tab runs "Run all analysis";
// sap_impl → the SAP implementation tab runs the job's blueprint objects (see SapBlueprintCanvas).
const KINDS = ['analysis_all', 'sap_impl'];
const kindOf = v => v?.kind ?? 'analysis_all';

/** Deep link: keep the job for the case that is about to open. */
export function setAutorun(job, caseId, kind = 'analysis_all') {
  if (!/^[0-9a-f-]{36}$/i.test(String(job)) || !/^[0-9a-f-]{36}$/i.test(String(caseId))) return;
  write({ job, case: caseId, kind: KINDS.includes(kind) ? kind : 'analysis_all', phase: 'pending', at: new Date().toISOString() });
}
/** The job of this kind waiting for this case (not started yet), or null. */
export function pendingAutorun(caseId, kind = 'analysis_all') {
  const v = read();
  return v && v.case === caseId && v.phase === 'pending' && kindOf(v) === kind ? v : null;
}
/** The case is open for a queued job (of this kind, when given). */
export const isAutorunCase = (caseId, kind = null) => { const v = read(); return !!v && v.case === caseId && (!kind || kindOf(v) === kind); };
/** The tab a queued job keeps open. */
export const autorunTab = caseId => { const v = read(); return v && v.case === caseId ? (kindOf(v) === 'sap_impl' ? 'implementation' : 'spec') : null; };
export function markAutorunStarted() { const v = read(); if (v) write({ ...v, phase: 'running' }); }
/** The runner watches window.__arenaAutorun.phase (done | failed). */
export function finishAutorun(phase) { const v = read(); if (v) write({ ...v, phase, finished: new Date().toISOString() }); }

export async function reportAutorun(job, status, step = null, error = null, detail = null) {
  try {
    await supabase.rpc('analysis_job_report', { p_job: job, p_status: status, p_step: step, p_error: error, p_detail: detail });
  } catch { /* the runner closes the job on timeout */ }
}

/** Platform: queue the analysis of these cases (skips cases already queued or running). */
export async function enqueueAnalysis(caseIds, options = {}) {
  // reopen_spec (admins): reopen each approved spec as a new version before its analysis.
  const { data, error } = (options.reopen_spec || options.generate_specs)
    ? await supabase.rpc('analysis_jobs_enqueue_with', { p_cases: caseIds, p_options: { reopen_spec: !!options.reopen_spec, generate_specs: !!options.generate_specs } })
    : await supabase.rpc('analysis_jobs_enqueue', { p_cases: caseIds, p_via: 'platform' });
  if (error) throw error;
  return data ?? [];
}
export async function cancelAnalysisJobs(jobIds) {
  const { data, error } = await supabase.rpc('analysis_jobs_cancel', { p_jobs: jobIds });
  if (error) throw error;
  return data ?? 0;
}
/** Latest job of each case: { [caseId]: job }. */
export async function latestAnalysisJobs(caseIds) {
  if (!caseIds?.length) return {};
  const { data } = await supabase.from('analysis_jobs').select('*').in('case_id', caseIds).order('created_at', { ascending: false }).limit(500);
  const out = {};
  for (const j of data ?? []) if (!out[j.case_id]) out[j.case_id] = j;
  return out;
}
/** The runner is online when it was seen in the last few minutes. */
export async function analysisRunnerStatus() {
  const { data } = await supabase.from('system_settings').select('value').eq('key', 'analysis_runner_status').maybeSingle();
  const v = data?.value ?? null;
  const online = !!v?.last_seen && (Date.now() - new Date(v.last_seen).getTime()) < 3 * 60 * 1000;
  return { ...(v ?? {}), online };
}
