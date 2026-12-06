/**
 * ops-analysis — the analysis runner's door to the platform (ops/analysis-runner).
 *
 * The runner (a headless browser on the VM or an operator's machine) runs the queued case analyses with the SAME code
 * as the case screen, signed in as the platform automation user. It authenticates with a long-lived runner key whose
 * SHA-256 is in public.ops_tokens; the key itself never leaves the runner's machine. The key's scope decides the
 * jobs it can see: "analysis" → analysis_all (case analysis), "implementation" → sap_impl (blueprint objects written
 * to SAP through /api/adt-write, with the same validation as a consultant).
 *
 * POST { key, action, runner?, job?, status?, error? }
 *   claim     → retries stale jobs, claims the oldest queued job and returns it with a session of the automation user
 *   heartbeat → keeps a running job alive (and records the runner as online)
 *   finish    → the runner closes a job the screen could not report (crash, timeout)
 *   status    → the job row (to see whether the screen reported the result)
 *   ping      → records the runner as online
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.47.0";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

const KINDS_BY_SCOPE: Record<string, string[]> = { analysis: ["analysis_all"], implementation: ["sap_impl"] };

const AUTOMATION_EMAIL = (Deno.env.get("OPS_AUTOMATION_EMAIL") ?? "automatizacion@arenasolutionsplatform.com").toLowerCase();
const AUTOMATION_NAME = "Arena Automatización";

async function automationUser(db: any): Promise<string> {
  const { data: row } = await db.from("users").select("id").eq("email", AUTOMATION_EMAIL).maybeSingle();
  let id = row?.id as string | undefined;
  if (!id) {
    const { data, error } = await db.auth.admin.createUser({ email: AUTOMATION_EMAIL, email_confirm: true, user_metadata: { full_name: AUTOMATION_NAME } });
    if (error && !/already/i.test(error.message)) throw new Error(`automation user: ${error.message}`);
    id = data?.user?.id;
    if (!id) {
      const { data: list } = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
      id = list?.users?.find((u: any) => String(u.email).toLowerCase() === AUTOMATION_EMAIL)?.id;
    }
    if (!id) throw new Error("automation user could not be created");
  }
  // Admin: reads every case of the analysis and has no AI usage limit. Kept approved and active.
  await db.from("users").upsert({ id, email: AUTOMATION_EMAIL, full_name: AUTOMATION_NAME, role: "admin", is_active: true, verification_status: "approved", profile_complete: true }, { onConflict: "id" });
  // The platform's own service account: the current published terms / privacy versions are recorded for it
  // (context "automation"), so the sign-in gate does not stop the queued analyses.
  const { data: docs } = await db.from("legal_documents").select("kind, version").eq("status", "published");
  const cur = (k: string) => Math.max(0, ...(docs ?? []).filter((d: any) => d.kind === k).map((d: any) => d.version));
  const t = cur("terms"), p = cur("privacy");
  if (t || p) {
    const { data: acc } = await db.from("legal_acceptances").select("terms_version, privacy_version").eq("user_id", id);
    const has = (k: "terms_version" | "privacy_version") => Math.max(0, ...(acc ?? []).map((a: any) => a[k] ?? 0));
    if (has("terms_version") < t || has("privacy_version") < p) {
      await db.from("legal_acceptances").insert({ user_id: id, terms_version: t || null, privacy_version: p || null, context: "automation", user_agent: "ops-analysis (platform service account)" });
    }
  }
  return id;
}

async function automationSession(db: any) {
  const { data, error } = await db.auth.admin.generateLink({ type: "magiclink", email: AUTOMATION_EMAIL });
  if (error) throw new Error(`session link: ${error.message}`);
  const anon = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });
  const { data: v, error: vErr } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: data.properties.hashed_token });
  if (vErr || !v?.session) throw new Error(`session: ${vErr?.message ?? "no session"}`);
  const s = v.session;
  return { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at, expires_in: s.expires_in, token_type: s.token_type, user: s.user };
}

async function markOnline(db: any, runner: string, extra: Record<string, unknown> = {}) {
  await db.from("system_settings").upsert({ key: "analysis_runner_status", value: { runner, last_seen: new Date().toISOString(), ...extra } }, { onConflict: "key" });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "POST only" });
  let b: any;
  try { b = await req.json(); } catch { return json(400, { error: "Invalid JSON" }); }
  const { key, action } = b ?? {};
  const runner = String(b?.runner ?? "runner").slice(0, 80);
  if (!key || !action) return json(400, { error: "key and action are required" });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: tok } = await db.from("ops_tokens").select("id, scope")
    .eq("token_hash", await sha256(String(key))).in("scope", Object.keys(KINDS_BY_SCOPE)).eq("revoked", false)
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (!tok) return json(401, { error: "Invalid or expired runner key" });
  const kinds = KINDS_BY_SCOPE[tok.scope as string];

  try {
    if (action === "ping") { await markOnline(db, runner); return json(200, { ok: true }); }

    if (action === "claim") {
      const userId = await automationUser(db);
      await markOnline(db, runner);
      const { data: jobs, error } = await db.rpc("analysis_job_claim", { p_runner: runner, p_user: userId, p_stale_minutes: Number(b?.stale_minutes) || 30, p_kinds: kinds });
      if (error) return json(500, { error: error.message });
      const job = (jobs ?? [])[0];
      if (!job) return json(200, { job: null });
      const session = await automationSession(db);
      await markOnline(db, runner, { job: job.id, case_id: job.case_id });
      return json(200, { job, session });
    }

    const jobId = String(b?.job ?? "");
    if (!/^[0-9a-f-]{36}$/.test(jobId)) return json(400, { error: "job is required" });
    // A key only acts on the jobs of its own kind.
    const { data: own } = await db.from("analysis_jobs").select("kind").eq("id", jobId).maybeSingle();
    if (!own || !kinds.includes(own.kind)) return json(404, { error: "Job not found for this key" });

    if (action === "heartbeat") {
      await db.from("analysis_jobs").update({ heartbeat_at: new Date().toISOString() }).eq("id", jobId).eq("status", "running");
      await markOnline(db, runner, { job: jobId });
      return json(200, { ok: true });
    }
    if (action === "status") {
      const { data } = await db.from("analysis_jobs").select("*").eq("id", jobId).maybeSingle();
      return json(200, { job: data });
    }
    if (action === "finish") {
      const status = b?.status === "done" ? "done" : "failed";
      await db.from("analysis_jobs").update({ status, error: status === "failed" ? String(b?.error ?? "failed").slice(0, 2000) : null, finished_at: new Date().toISOString() })
        .eq("id", jobId).eq("status", "running");
      await markOnline(db, runner);
      return json(200, { ok: true });
    }
    return json(400, { error: "Unknown action" });
  } catch (e) {
    return json(500, { error: (e as Error).message });
  }
});
