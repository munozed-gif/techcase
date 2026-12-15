// Shared server helpers for AI keys (Arena platform, partner, user).
// Files in api/ that start with "_" are not deployed as functions.
import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";

let _db = null;
export function db() {
  if (!_db) _db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  return _db;
}

export const BILLING_URL = "https://console.anthropic.com/settings/billing";

// ── AES-256-GCM (same scheme as the earlier user keys) ───────
function cipherKey() { return crypto.scryptSync(process.env.ENCRYPTION_SECRET, "techcase-ai-salt", 32); }
export function encryptKey(plaintext) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", cipherKey(), iv);
  const enc = Buffer.concat([c.update(plaintext, "utf8"), c.final()]);
  return `${iv.toString("hex")}.${enc.toString("hex")}.${c.getAuthTag().toString("hex")}`;
}
export function decryptKey(enc) {
  if (!enc || !process.env.ENCRYPTION_SECRET) return null;
  try {
    const [ivHex, encHex, tagHex] = enc.split(".");
    const d = crypto.createDecipheriv("aes-256-gcm", cipherKey(), Buffer.from(ivHex, "hex"));
    d.setAuthTag(Buffer.from(tagHex, "hex"));
    return d.update(Buffer.from(encHex, "hex")).toString("utf8") + d.final("utf8");
  } catch { return null; }
}

// ── Caller identity from the Supabase session token ─────────
export async function authUser(req) {
  const token = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  try {
    const { data: { user }, error } = await db().auth.getUser(token);
    if (error || !user) return null;
    return user;
  } catch { return null; }
}

export async function userRole(userId) {
  const { data } = await db().from("users").select("role").eq("id", userId).maybeSingle();
  return data?.role ?? null;
}

// Internal partner users (owner or any team role) never use a personal key.
export async function isPartnerMember(userId) {
  const [{ data: m }, { data: o }] = await Promise.all([
    db().from("partner_members").select("partner_id").eq("user_id", userId).limit(1),
    db().from("partners").select("id").eq("owner_id", userId).limit(1),
  ]);
  return (m?.length ?? 0) > 0 || (o?.length ?? 0) > 0;
}

// Owner and admins of a partner (who manage its AI keys and get its alerts).
export async function partnerManagers(partnerId) {
  const [{ data: p }, { data: m }] = await Promise.all([
    db().from("partners").select("owner_id").eq("id", partnerId).maybeSingle(),
    db().from("partner_members").select("user_id").eq("partner_id", partnerId).in("role", ["owner", "admin"]),
  ]);
  return [...new Set([p?.owner_id, ...(m ?? []).map(r => r.user_id)].filter(Boolean))];
}

export async function platformAdmins() {
  const { data } = await db().from("users").select("id").eq("role", "admin");
  return (data ?? []).map(r => r.id);
}

// May this user manage the keys of this level?
export async function canManageScope(userId, scope, partnerId) {
  const role = await userRole(userId);
  if (scope === "platform") return role === "admin";
  if (scope === "partner") {
    if (!partnerId) return false;
    if (role === "admin") return true;
    return (await partnerManagers(partnerId)).includes(userId);
  }
  if (scope === "user") return !(await isPartnerMember(userId));
  return false;
}

export function ownerOf(scope, partnerId, userId) {
  return scope === "platform" ? null : scope === "partner" ? partnerId : userId;
}

export async function getCredential(ownerType, ownerId, kind) {
  let q = db().from("ai_credentials").select("*").eq("owner_type", ownerType).eq("kind", kind);
  q = ownerId ? q.eq("owner_id", ownerId) : q.is("owner_id", null);
  const { data } = await q.maybeSingle();
  return data ?? null;
}

// The key text for a level. The platform falls back to the Vercel env vars.
export async function resolveKey(ownerType, ownerId, kind) {
  const cred = await getCredential(ownerType, ownerId, kind);
  let key = cred?.key_enc ? decryptKey(cred.key_enc) : null;
  let source = key ? "stored" : null;
  if (!key && ownerType === "platform") {
    key = kind === "api" ? process.env.ANTHROPIC_API_KEY : process.env.ANTHROPIC_ADMIN_KEY;
    source = key ? "env" : null;
  }
  return { cred, key: key || null, source };
}

export async function upsertCredential(ownerType, ownerId, kind, fields) {
  const cur = await getCredential(ownerType, ownerId, kind);
  const row = { ...fields, updated_at: new Date().toISOString() };
  if (cur) {
    const { error } = await db().from("ai_credentials").update(row).eq("id", cur.id);
    if (error) throw new Error(error.message);
    return { ...cur, ...row };
  }
  const { data, error } = await db().from("ai_credentials")
    .insert({ owner_type: ownerType, owner_id: ownerId, kind, ...row }).select().single();
  if (error) throw new Error(error.message);
  return data;
}

// ── Anthropic error → key problem ────────────────────────────
// no_credit: balance used up or a spend limit reached; invalid: wrong / revoked key.
export function classifyKeyError(status, data) {
  const msg = String(data?.error?.message ?? "");
  if (/credit balance|billing|usage limits|spend limit|purchase credits/i.test(msg)) return "no_credit";
  if (status === 401 || data?.error?.type === "authentication_error") return "invalid";
  if (status === 403 && /api key|disabled/i.test(msg)) return "invalid";
  return null;
}

const LEVEL_NAME = { platform: "Arena", partner: "del partner", user: "personal" };

// Record a key's status; notify its owners when it changes to a problem.
export async function setKeyStatus(ownerType, ownerId, kind, status, message) {
  try {
    const cur = await getCredential(ownerType, ownerId, kind);
    if (cur?.status === status && status === "ok") return;
    if (!cur && status === "ok" && ownerType !== "platform") return;
    await upsertCredential(ownerType, ownerId, kind, {
      status, status_message: message ? String(message).slice(0, 300) : null, status_at: new Date().toISOString(),
    });
    if (cur?.status === status || !["no_credit", "invalid"].includes(status)) return;
    let to = [], label = LEVEL_NAME[ownerType];
    if (ownerType === "platform") to = await platformAdmins();
    else if (ownerType === "partner") {
      to = await partnerManagers(ownerId);
      const { data: p } = await db().from("partners").select("name").eq("id", ownerId).maybeSingle();
      if (p?.name) label = `del partner ${p.name}`;
    } else to = [ownerId];
    const title = status === "no_credit" ? `La llave de IA ${label} no tiene saldo` : `La llave de IA ${label} no es válida`;
    const body = status === "no_credit"
      ? `Anthropic rechazó una llamada por falta de saldo. Recarga en ${BILLING_URL} (Settings → Billing) y activa la recarga automática.`
      : `Anthropic rechazó la llave configurada. Revisa o reemplaza la llave en la sección IA.`;
    if (to.length) {
      await db().from("notifications").insert(to.map(uid => ({
        user_id: uid, title, body, is_read: false, event_type: "ai_key_status",
        payload: { owner_type: ownerType, owner_id: ownerId, kind, status, link: BILLING_URL },
      })));
    }
  } catch (e) { console.warn("[ai-keys] status:", e.message); }
}

const ANTHROPIC_VERSION = "2023-06-01";

// Small real call: checks that the key works and has balance.
export async function testApiKey(key) {
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION },
      body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 16, messages: [{ role: "user", content: "ok" }] }),
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok) return { status: "ok", message: null };
    return { status: classifyKeyError(r.status, data) ?? "unknown", message: data?.error?.message ?? `HTTP ${r.status}` };
  } catch (e) { return { status: "unknown", message: e.message }; }
}

export async function testAdminKey(key) {
  try {
    const r = await fetch("https://api.anthropic.com/v1/organizations/me", {
      headers: { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION },
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok) return { status: "ok", message: data?.name ? `Organización: ${data.name}` : null };
    return { status: r.status === 401 || r.status === 403 ? "invalid" : "unknown", message: data?.error?.message ?? `HTTP ${r.status}` };
  } catch (e) { return { status: "unknown", message: e.message }; }
}

// Sum every "amount" field (decimal strings in cents) in a cost response.
function sumAmounts(node) {
  if (Array.isArray(node)) return node.reduce((s, n) => s + sumAmounts(n), 0);
  if (node && typeof node === "object") {
    let s = 0;
    for (const [k, v] of Object.entries(node)) {
      if (k === "amount" && (typeof v === "string" || typeof v === "number")) s += Number(v) || 0;
      else if (k === "amount" && v && typeof v === "object" && "value" in v) s += Number(v.value) || 0;
      else if (typeof v === "object") s += sumAmounts(v);
    }
    return s;
  }
  return 0;
}

// Spend reported by Anthropic for the organization of an Admin API key, this month (USD).
export async function anthropicMonthCost(adminKey) {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const headers = { "x-api-key": adminKey, "anthropic-version": ANTHROPIC_VERSION, "anthropic-beta": "analytics-usage-cost-2026-08-24" };
  async function pages(url) {
    let total = 0, page = null, refreshed = null;
    for (let i = 0; i < 10; i++) {
      const r = await fetch(url + (page ? `&page=${encodeURIComponent(page)}` : ""), { headers });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(data?.error?.message ?? `HTTP ${r.status}`), { status: r.status });
      total += sumAmounts(data?.data ?? []);
      refreshed = data?.data_refreshed_at ?? refreshed;
      if (!data?.has_more || !data?.next_page) break;
      page = data.next_page;
    }
    return { usd: Math.round(total) / 100, refreshed_at: refreshed };
  }
  try {
    return { ...(await pages(`https://api.anthropic.com/v1/organizations/analytics/cost?starting_at=${encodeURIComponent(start)}&limit=1000`)), source: "analytics" };
  } catch (e) {
    if (e.status === 401) return { error: "La llave Admin no es válida." };
    try {
      return { ...(await pages(`https://api.anthropic.com/v1/organizations/cost_report?starting_at=${encodeURIComponent(start)}&limit=31`)), source: "cost_report" };
    } catch (e2) { return { error: e2.message }; }
  }
}
