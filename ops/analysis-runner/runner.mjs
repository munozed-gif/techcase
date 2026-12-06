#!/usr/bin/env node
// Arena analysis runner — runs the queued case analyses (public.analysis_jobs) with the platform's own code.
//
// For each job it signs in as the platform automation user (session issued by the ops-analysis edge function),
// opens the platform in a headless browser at ?case=<id>&autorun=<job>, and waits while the case screen runs
// "Run all analysis" and reports the result. Nothing of the analysis logic lives here.
//
//   node runner.mjs --new-key            create the runner key (kept in ./runner.key) and print its SHA-256
//   node runner.mjs                      run forever (poll the queue)
//   node runner.mjs --once               process the queue until it is empty, then exit
//
// The key's scope (ops_tokens.scope) decides the jobs it claims: "analysis" → case analyses (analysis_all);
// "implementation" → SAP implementation jobs (sap_impl: the SAP implementation tab runs the job's blueprint objects,
// writing to SAP through /api/adt-write). Keep each key in its own file (RUNNER_KEY_FILE), e.g. runner-impl.key.
//
// Settings (environment or ./runner.env, KEY=value lines):
//   ARENA_SUPABASE_REF   project ref (prod xwiduokkkoaxrhfyuwye, preprod chtqtuishqtypnknofmi)
//   ARENA_APP_URL        platform URL for that project (prod https://www.arenasolutionsplatform.com)
//   RUNNER_NAME          name shown in the platform (default: host name)
//   JOB_TIMEOUT_MIN      max minutes per case (default 45)
//   POLL_SECONDS         seconds between queue checks when idle (default 30)
//   CHROMIUM_PATH        optional Chromium binary
//   AI_MODE              "session" (or the flag --ai=session): the AI calls of the screen are not sent to the
//                        platform's AI proxy; they wait in AI_QUEUE_DIR for the operator session to answer them
//                        (see ai-session.mjs). Default: the platform's AI proxy, as in the UI.
//   AI_QUEUE_DIR         folder of the AI session queue (default ./ai-queue; keep it private: requests hold tokens)
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { enableSessionAi } from './ai-session.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = new Set(process.argv.slice(2));
const KEY_FILE = process.env.RUNNER_KEY_FILE || join(HERE, 'runner.key');

if (args.has('--new-key')) {
  if (existsSync(KEY_FILE)) { console.error(`${KEY_FILE} already exists — delete it first to create another key.`); process.exit(1); }
  const key = randomBytes(32).toString('hex');
  writeFileSync(KEY_FILE, key, { mode: 0o600 });
  console.log(`Key saved in ${KEY_FILE} (keep it private).`);
  console.log(`SHA-256 to register in the platform (ops_tokens, scope "analysis" or "implementation"):\n${createHash('sha256').update(key).digest('hex')}`);
  process.exit(0);
}

// ./runner.env (optional)
const envFile = join(HERE, 'runner.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
const REF = process.env.ARENA_SUPABASE_REF;
const APP = (process.env.ARENA_APP_URL || '').replace(/\/$/, '');
const RUNNER = process.env.RUNNER_NAME || hostname();
const AI_SESSION = args.has('--ai=session') || process.env.AI_MODE === 'session';
const AI_QUEUE_DIR = process.env.AI_QUEUE_DIR || join(HERE, 'ai-queue');
// Answered by the operator session, an AI step takes minutes instead of seconds: a longer default per case.
const JOB_TIMEOUT = (Number(process.env.JOB_TIMEOUT_MIN) || (AI_SESSION ? 240 : 45)) * 60_000;
const POLL = (Number(process.env.POLL_SECONDS) || 30) * 1000;
if (!REF || !APP) { console.error('Set ARENA_SUPABASE_REF and ARENA_APP_URL (environment or runner.env).'); process.exit(1); }
if (!existsSync(KEY_FILE)) { console.error('No runner.key — run: node runner.mjs --new-key'); process.exit(1); }
const KEY = readFileSync(KEY_FILE, 'utf8').trim();
const FN = `https://${REF}.supabase.co/functions/v1/ops-analysis`;
const LOG_DIR = join(HERE, 'logs');
mkdirSync(LOG_DIR, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), ...a);

async function ops(action, extra = {}) {
  const r = await fetch(FN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: KEY, action, runner: RUNNER, ...extra }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body?.error || `ops-analysis ${r.status}`);
  return body;
}

async function runJob(browser, job, session) {
  const logFile = join(LOG_DIR, `${job.id}.log`);
  const jlog = msg => appendFileSync(logFile, `${new Date().toISOString()} ${msg}\n`);
  jlog(`job ${job.id} case ${job.case_id} attempt ${job.attempts}`);
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'es-ES' });
  // Signed in as the automation user before the app loads (supabase-js keeps the session in localStorage).
  await context.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); localStorage.setItem('arena_returning', '1'); } catch {} },
    [`sb-${REF}-auth-token`, JSON.stringify(session)]);
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error') jlog(`console: ${m.text().slice(0, 500)}`); });
  page.on('pageerror', e => jlog(`pageerror: ${e.message}`));
  // The console only says "status 400": log the URL and the start of the body of each failed request.
  page.on('response', async r => {
    if (r.status() < 400 || /favicon/.test(r.url())) return;
    let b = ''; try { b = (await r.text()).slice(0, 400); } catch {}
    jlog(`HTTP ${r.status()} ${r.request().method()} ${r.url().split('?')[0].slice(0, 160)} :: ${b}`);
  });
  if (AI_SESSION) await enableSessionAi(page, { app: APP, dir: AI_QUEUE_DIR, log: m => { jlog(m); log(m); } });
  page.on('dialog', async d => { jlog(`dialog (${d.type()}): ${d.message().slice(0, 300)} → accepted`); await d.accept().catch(() => {}); });

  const started = Date.now();
  let lastBeat = 0, final = null;
  try {
    // Protected preview deployments: a Vercel share link sets the access cookie first.
    if (process.env.ARENA_APP_SHARE_URL) await page.goto(process.env.ARENA_APP_SHARE_URL, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    const kindParam = job.kind && job.kind !== 'analysis_all' ? `&autorun_kind=${encodeURIComponent(job.kind)}` : '';
    await page.goto(`${APP}/?case=${job.case_id}&autorun=${job.id}${kindParam}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    while (Date.now() - started < JOB_TIMEOUT) {
      await sleep(10_000);
      if (Date.now() - lastBeat > 60_000) { await ops('heartbeat', { job: job.id }).catch(e => jlog(`heartbeat: ${e.message}`)); lastBeat = Date.now(); }
      const phase = await page.evaluate(() => window.__arenaAutorun?.phase ?? null).catch(() => null);
      if (process.env.DEBUG_SHOTS) {
        const n = Math.round((Date.now() - started) / 1000);
        await page.screenshot({ path: join(LOG_DIR, `${job.id}-t${String(n).padStart(4, '0')}.png`) }).catch(() => {});
        jlog(`debug t=${n}s phase=${phase} url=${page.url()}`);
      }
      const { job: row } = await ops('status', { job: job.id }).catch(() => ({ job: null }));
      if (row && row.status !== 'running') { final = row; break; }
      if (phase === 'done' || phase === 'failed') {
        // The screen finished but its report did not arrive: close the job from here.
        await sleep(5000);
        const again = (await ops('status', { job: job.id }).catch(() => ({}))).job;
        if (again && again.status !== 'running') { final = again; break; }
        await ops('finish', { job: job.id, status: phase, error: phase === 'failed' ? 'The job stopped (see the case screen).' : null });
        final = { status: phase }; break;
      }
    }
    if (!final) {
      await page.screenshot({ path: join(LOG_DIR, `${job.id}-timeout.png`), fullPage: false }).catch(() => {});
      await ops('finish', { job: job.id, status: 'failed', error: `Timeout after ${Math.round(JOB_TIMEOUT / 60000)} min` });
      final = { status: 'failed', error: 'timeout' };
    }
  } catch (e) {
    jlog(`error: ${e.message}`);
    await ops('finish', { job: job.id, status: 'failed', error: `Runner: ${e.message}` }).catch(() => {});
    final = { status: 'failed', error: e.message };
  } finally {
    if (final?.status === 'failed') await page.screenshot({ path: join(LOG_DIR, `${job.id}-end.png`) }).catch(() => {});
    await context.close().catch(() => {});
  }
  jlog(`end: ${final?.status} ${final?.stopped_at_step ?? ''} ${final?.error ?? ''}`);
  log(`job ${job.id} → ${final?.status}${final?.error ? ` (${String(final.error).slice(0, 160)})` : ''}`);
}

async function main() {
  log(`runner "${RUNNER}" → ${APP} (${REF})${AI_SESSION ? ` · AI: session (queue ${AI_QUEUE_DIR})` : ''}`);
  const { chromium } = await import('playwright');   // loaded here so --new-key works before npm install
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  try {
    for (;;) {
      let claimed = null;
      try { claimed = await ops('claim'); } catch (e) { log(`claim: ${e.message}`); }
      if (claimed?.job) { await runJob(browser, claimed.job, claimed.session); continue; }
      if (args.has('--once')) break;
      await sleep(POLL);
    }
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exit(1); });
