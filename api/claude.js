import {
  db, authUser, isPartnerMember, resolveKey, classifyKeyError, setKeyStatus, BILLING_URL,
} from "./_aiKeys.js";

const FREE_MONTHLY_LIMIT_DEFAULT = 10;
const FALLBACK_MODEL = "claude-haiku-5-5";

// ── Arena plan: may this call use the platform key? ──────────
// Admins and Pro users: always. Free users: while they have calls left this month.
async function arenaQuota(userId) {
  const [{ data: user }, { data: planRow }, { data: limitRow }] = await Promise.all([
    db().from("users").select("is_pro, role").eq("id", userId).single(),
    db().from("system_settings").select("value").eq("key", "user_plans").maybeSingle(),
    db().from("system_settings").select("value").eq("key", "ai_free_monthly_limit").maybeSingle(),
  ]);
  const limit = Number(limitRow?.value) || FREE_MONTHLY_LIMIT_DEFAULT;
  if (!user) return { allowed: false, counts: false, used: 0, limit };
  if (user.role === "admin") return { allowed: true, counts: false, unlimited: true };
  const assignedPlan = (planRow?.value ?? {})[userId]?.plan ?? "free";
  if (user.is_pro || assignedPlan !== "free") return { allowed: true, counts: false, unlimited: true };
  const month = new Date().toISOString().slice(0, 7); // 'YYYY-MM'
  const { data: row } = await db().from("ai_usage").select("id, generations_used")
    .eq("user_id", userId).eq("month", month).maybeSingle();
  const used = row?.generations_used ?? 0;
  return { allowed: used < limit, counts: true, used, limit, month, usageId: row?.id ?? null };
}

async function incrementUsage(userId, q) {
  if (!userId || !q?.month) return;
  if (q.usageId) await db().from("ai_usage").update({ generations_used: q.used + 1 }).eq("id", q.usageId);
  else await db().from("ai_usage").insert({ user_id: userId, month: q.month, generations_used: 1 });
}

// The partner a call works for: the case's partner, else the project's.
async function contextPartner(caseId, projectId) {
  if (UUID_RE.test(String(caseId ?? ""))) {
    const { data } = await db().from("cases").select("partner_id, project_id").eq("id", caseId).maybeSingle();
    if (data?.partner_id) return data.partner_id;
    if (!projectId && data?.project_id) projectId = data.project_id;
  }
  if (UUID_RE.test(String(projectId ?? ""))) {
    const { data } = await db().from("projects").select("partner_id").eq("id", projectId).maybeSingle();
    if (data?.partner_id) return data.partner_id;
  }
  return null;
}

// Keys to try, in order (the order is the platform's rule):
//   1. Arena, while the user's plan has calls left.
//   2. The partner's key, in a partner's case or project, when the partner enabled AI.
//   3. The user's own key, only for people outside every partner's team.
async function keyChain(userId, partnerId) {
  const chain = [];
  const quota = await arenaQuota(userId);
  if (quota.allowed) {
    const p = await resolveKey("platform", null, "api");
    if (p.key) chain.push({ source: "platform", ownerType: "platform", ownerId: null, key: p.key, status: p.cred?.status });
  }
  let partnerOff = false;
  if (partnerId) {
    const { data: partner } = await db().from("partners").select("ai_enabled").eq("id", partnerId).maybeSingle();
    if (partner?.ai_enabled) {
      const k = await resolveKey("partner", partnerId, "api");
      if (k.key && k.cred?.status !== "invalid") chain.push({ source: "partner", ownerType: "partner", ownerId: partnerId, key: k.key, status: k.cred?.status });
    } else partnerOff = true;
  }
  const member = await isPartnerMember(userId);
  if (!member) {
    const k = await resolveKey("user", userId, "api");
    if (k.key && k.cred?.status !== "invalid") chain.push({ source: "user", ownerType: "user", ownerId: userId, key: k.key, status: k.cred?.status });
  }
  return { chain, quota, member, partnerOff };
}

function noKeyMessage({ quota, member, partnerId, partnerOff, failed }) {
  const parts = [];
  if (quota?.counts && !quota.allowed) parts.push(`Usaste las ${quota.limit} generaciones de IA de tu plan este mes.`);
  if (failed.length) parts.push(`Llaves sin saldo o no válidas: ${failed.join(", ")}.`);
  if (partnerId && partnerOff) parts.push("El partner de este caso no tiene la IA habilitada.");
  if (member) parts.push("Pide al administrador de tu partner que habilite la IA o recargue su saldo.");
  else parts.push("Agrega tu API key de Anthropic en Perfil → IA o pide al administrador el plan Pro.");
  return parts.join(" ");
}

// ── AI cost per call (case Costs tab) ─────────────────────────
// USD per million tokens. Overridable in system_settings.cost_config.ai_prices.
const DEFAULT_AI_PRICES = {
  'claude-haiku-5-5':  { input: 0.10, output: 0.50, cache_read: 0.01,  cache_write: 0.125 },
  'claude-sonnet-5-5': { input: 2.00, output: 10.0, cache_read: 0.10,  cache_write: 2.50 },
  'claude-opus-5-5':   { input: 4.00, output: 20.0, cache_read: 0.20,  cache_write: 5.00 },
};
let _pricesCache = { at: 0, prices: DEFAULT_AI_PRICES };
async function aiPrices() {
  if (Date.now() - _pricesCache.at < 10 * 60 * 1000) return _pricesCache.prices;
  let custom = {};
  try {
    const { data } = await db().from("system_settings").select("value").eq("key", "cost_config").maybeSingle();
    custom = data?.value?.ai_prices ?? {};
  } catch { /* defaults */ }
  _pricesCache = { at: Date.now(), prices: { ...DEFAULT_AI_PRICES, ...custom } };
  return _pricesCache.prices;
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function logAiUsage({ userId, caseId, projectId, feature, model, usage, mcp, keySource, partnerId }) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !usage) return;
  try {
    const p = (await aiPrices())[model] ?? DEFAULT_AI_PRICES['claude-haiku-5-5'];
    const inp = Number(usage.input_tokens) || 0, out = Number(usage.output_tokens) || 0;
    const cr = Number(usage.cache_read_input_tokens) || 0, cw = Number(usage.cache_creation_input_tokens) || 0;
    const cost = (inp * p.input + out * p.output + cr * (p.cache_read ?? p.input * 0.1) + cw * (p.cache_write ?? p.input * 1.25)) / 1e6;
    await db().from("ai_usage_events").insert({
      user_id: UUID_RE.test(String(userId ?? '')) ? userId : null,
      case_id: UUID_RE.test(String(caseId ?? '')) ? caseId : null,
      project_id: UUID_RE.test(String(projectId ?? '')) ? projectId : null,
      feature: String(feature ?? 'other').slice(0, 60), model,
      input_tokens: inp, output_tokens: out, cache_read_tokens: cr, cache_write_tokens: cw,
      mcp: !!mcp, cost_usd: Math.round(cost * 1e6) / 1e6,
      key_source: keySource ?? null, partner_id: UUID_RE.test(String(partnerId ?? '')) ? partnerId : null,
    });
  } catch (e) { console.warn("[claude] usage log:", e.message); }
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: { message: "Method not allowed" } });

  const { model, system, messages, max_tokens = 2048, mcp_servers, case_id, project_id, feature } = req.body ?? {};

  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: { message: "messages array is required" } });
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(500).json({ error: { message: "Server not configured" } });
  }

  // ── Who is calling: from the session token, never from the request body ──
  const me = await authUser(req);
  if (!me) {
    return res.status(401).json({ error: { code: "auth_required", message: "Tu sesión expiró. Recarga la página e inicia sesión de nuevo." } });
  }
  const userId = me.id;

  // ── Which keys may pay for this call ──
  let partnerId = null, plan;
  try {
    partnerId = await contextPartner(case_id, project_id);
    plan = await keyChain(userId, partnerId);
  } catch (e) {
    return res.status(503).json({ error: { message: "No se pudo verificar el acceso a la IA. Intenta de nuevo." } });
  }
  if (!plan.chain.length) {
    return res.status(402).json({
      error: {
        code: plan.quota?.counts && !plan.quota.allowed ? "ai_limit_reached" : "ai_no_key",
        message: noKeyMessage({ ...plan, partnerId, failed: [] }),
        used: plan.quota?.used, limit: plan.quota?.limit, billing_url: BILLING_URL,
      },
    });
  }

  // ── Build Anthropic request ──────────────────────────────
  const betaFeatures = [];
  if (mcp_servers?.length) betaFeatures.push("mcp-client-2025-04-04");
  const hasPdfDocument = Array.isArray(messages) && messages.some(m =>
    Array.isArray(m.content) && m.content.some(b =>
      b?.type === 'document' && b?.source?.media_type === 'application/pdf'
    )
  );
  if (hasPdfDocument) betaFeatures.push('pdfs-2024-09-25');

  const SAFE_MODEL = 'claude-haiku-5-5';
  // Older model names stored in settings keep running on the safe model (as before). The current models chosen in
  // Settings (Sonnet 5.5, Opus 5.5, Fable 5.2) are used as configured; if the account cannot use one, the call falls
  // back to the safe model below.
  const MODEL_ALIASES = {
    'claude-haiku-4-5':          SAFE_MODEL,
    'claude-haiku-4-5-20251001': SAFE_MODEL,
    'claude-haiku-5-5':          SAFE_MODEL,
    'claude-sonnet-4-5':         SAFE_MODEL,
    'claude-sonnet-4-6':         SAFE_MODEL,
    'claude-sonnet-5':           SAFE_MODEL,
    'claude-fable-5-1':          SAFE_MODEL,
  };
  const resolvedModel = MODEL_ALIASES[model] ?? (model?.startsWith('claude-') ? model : SAFE_MODEL);

  // The current models think by default (adaptive thinking), and thinking counts against
  // max_tokens. Small limits set by the app (800, 2000…) could be used up by thinking before
  // any answer text — "the AI response was cut (max_tokens)". max_tokens is only a ceiling,
  // so give every call room; short answers cost the same.
  const MIN_MAX_TOKENS = 16000;
  const effectiveMaxTokens = Math.max(Number(max_tokens) || 2048, MIN_MAX_TOKENS);
  const body = { model: resolvedModel, system, messages, max_tokens: effectiveMaxTokens };
  if (mcp_servers?.length) body.mcp_servers = mcp_servers;

  async function callAnthropicApi(requestBody, headers) {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers,
      body: JSON.stringify(requestBody),
    });
    const data = await response.json();
    return { response, data };
  }

  async function runWithKey(apiKey) {
    const headers = {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    };
    if (betaFeatures.length) headers["anthropic-beta"] = betaFeatures.join(",");
    let { response, data } = await callAnthropicApi(body, headers);

    // The configured model is not available to this account (unknown model, no access): run it on the safe model.
    const modelUnavailable = d => ['not_found_error', 'permission_error'].includes(d?.error?.type) || /model/i.test(d?.error?.message ?? '') && /not.?found|not available|access|invalid|does not exist/i.test(d?.error?.message ?? '');
    if (!response.ok && (data.error?.message?.includes("did not match the expected pattern") || modelUnavailable(data)) && body.model !== FALLBACK_MODEL) {
      body.model = FALLBACK_MODEL;   // the continuations below (pause_turn, retry) use it too
      const fallback = await callAnthropicApi(body, headers);
      response = fallback.response;
      data = fallback.data;
    }

    // Long tool use (live SAP checks over MCP) can pause the answer: stop_reason "pause_turn".
    // Send the partial answer back so the model continues, a few times at most, and return the
    // whole answer (all content blocks, usage added up).
    if (response.ok && data?.stop_reason === "pause_turn") {
      let msgs = [...(body.messages ?? [])];
      let allContent = [...(data.content ?? [])];
      const usageSum = { ...(data.usage ?? {}) };
      for (let round = 0; round < 4 && data?.stop_reason === "pause_turn"; round++) {
        msgs = [...msgs, { role: "assistant", content: data.content }];
        const next = await callAnthropicApi({ ...body, messages: msgs }, headers);
        if (!next.response.ok) break;
        response = next.response; data = next.data;
        allContent = [...allContent, ...(data.content ?? [])];
        for (const [k, v] of Object.entries(data.usage ?? {})) if (typeof v === "number") usageSum[k] = (usageSum[k] ?? 0) + v;
      }
      data = { ...data, content: allContent, usage: usageSum };
    }

    // Still no answer text because thinking used the whole limit: retry once with thinking off
    // (accepted on Haiku 5.5 at the default effort).
    const hasText = (d) => Array.isArray(d?.content) && d.content.some(b => b.type === "text" && b.text);
    if (response.ok && data?.stop_reason === "max_tokens" && !hasText(data)) {
      const retry = await callAnthropicApi({ ...body, thinking: { type: "disabled" } }, headers);
      if (retry.response.ok) { response = retry.response; data = retry.data; }
    }
    return { response, data };
  }

  const LABEL = { platform: "Arena", partner: "partner", user: "personal" };
  const failed = [];
  try {
    for (const cand of plan.chain) {
      const { response, data } = await runWithKey(cand.key);
      const problem = !response.ok ? classifyKeyError(response.status, data) : null;
      if (problem) {
        // This key cannot pay (no balance, revoked): mark it, alert its owners, try the next one.
        failed.push(LABEL[cand.source]);
        await setKeyStatus(cand.ownerType, cand.ownerId, "api", problem, data?.error?.message);
        continue;
      }
      if (!response.ok) {
        return res.status(response.status).json({ error: data.error ?? { message: "Anthropic API error" } });
      }
      if (cand.status && cand.status !== "ok") setKeyStatus(cand.ownerType, cand.ownerId, "api", "ok", null).catch(() => {});
      else if (!cand.status && cand.source === "platform") setKeyStatus("platform", null, "api", "ok", null).catch(() => {});

      // ── Cost of this call, by case and step (Costs tab) and by who paid ──
      await logAiUsage({
        userId, caseId: case_id, projectId: project_id, feature, model: data?.model ?? body.model,
        usage: data?.usage, mcp: !!mcp_servers?.length, keySource: cand.source, partnerId,
      });

      // Arena's free calls count only when Arena's key paid.
      if (cand.source === "platform" && plan.quota.counts) {
        await incrementUsage(userId, plan.quota).catch(() => {});
        res.setHeader("X-AI-Generations-Used", String((plan.quota.used ?? 0) + 1));
        res.setHeader("X-AI-Generations-Limit", String(plan.quota.limit ?? FREE_MONTHLY_LIMIT_DEFAULT));
      }
      res.setHeader("X-AI-Key-Source", cand.source);
      return res.status(200).json(data);
    }
    // Every key failed for lack of balance or validity.
    const after = await keyChain(userId, partnerId).catch(() => plan);
    return res.status(402).json({
      error: { code: "ai_no_credit", message: noKeyMessage({ ...after, partnerId, failed }), billing_url: BILLING_URL },
    });
  } catch (err) {
    return res.status(500).json({ error: { message: err.message || "Internal server error" } });
  }
}
