// AI keys per level: Arena (platform), partner, user.
// Every request needs the caller's Supabase session (Authorization: Bearer <token>).
//   GET  ?scope=platform|partner|user[&partner_id=]   → status of the two keys, partner switch, spend
//   GET  ?action=alerts                                → keys with a problem that the caller manages
//   POST { action: "save",   scope, partner_id, kind, key }
//   POST { action: "test",   scope, partner_id, kind }
//   POST { action: "delete", scope, partner_id, kind }
//   POST { action: "toggle", partner_id, enabled }    → partner uses its key in its cases
//   POST { action: "cost",   scope, partner_id }      → spend reported by Anthropic (Admin key)
import {
  db, authUser, userRole, isPartnerMember, canManageScope, ownerOf, getCredential, resolveKey,
  upsertCredential, encryptKey, testApiKey, testAdminKey, anthropicMonthCost, setKeyStatus, BILLING_URL,
} from "./_aiKeys.js";

const OWNER_TYPE = { platform: "platform", partner: "partner", user: "user" };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function keyView(cred, source) {
  return {
    configured: !!source,
    source,                                   // stored | env | null
    last4: cred?.key_enc ? cred.key_last4 : (source === "env" ? "env" : null),
    status: cred?.status ?? "unknown",
    status_message: cred?.status_message ?? null,
    status_at: cred?.status_at ?? null,
  };
}

function monthStart() {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
}

// Spend this month from Arena's own log of AI calls (no Admin key needed).
async function arenaSpend(scope, ownerId) {
  let q = db().from("ai_usage_events").select("cost_usd, key_source").gte("created_at", monthStart()).limit(50000);
  if (scope === "partner") q = q.eq("partner_id", ownerId).eq("key_source", "partner");
  else if (scope === "user") q = q.eq("user_id", ownerId).eq("key_source", "user");
  else q = q.or("key_source.is.null,key_source.eq.platform");
  const { data } = await q;
  const rows = data ?? [];
  return { calls: rows.length, usd: Math.round(rows.reduce((s, r) => s + Number(r.cost_usd || 0), 0) * 100) / 100 };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!["GET", "POST"].includes(req.method)) return res.status(405).json({ error: "Method not allowed" });
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return res.status(500).json({ error: "Server not configured" });

  const me = await authUser(req);
  if (!me) return res.status(401).json({ error: "Sesión no válida. Vuelve a iniciar sesión." });

  const input = req.method === "GET" ? (req.query ?? {}) : (req.body ?? {});
  const action = input.action ?? (req.method === "GET" ? "get" : null);

  try {
    // ── Alerts: keys with a problem that this user manages ──
    if (action === "alerts") {
      const role = await userRole(me.id);
      const out = [];
      const bad = ["no_credit", "invalid"];
      if (role === "admin") {
        const { data } = await db().from("ai_credentials").select("owner_type, owner_id, kind, status, status_message, status_at")
          .eq("owner_type", "platform").in("status", bad);
        out.push(...(data ?? []).map(r => ({ ...r, label: "Arena" })));
      }
      const { data: mem } = await db().from("partner_members").select("partner_id").eq("user_id", me.id).in("role", ["owner", "admin"]);
      const { data: own } = await db().from("partners").select("id").eq("owner_id", me.id);
      const pids = [...new Set([...(mem ?? []).map(r => r.partner_id), ...(own ?? []).map(r => r.id)])];
      if (pids.length) {
        const [{ data }, { data: names }] = await Promise.all([
          db().from("ai_credentials").select("owner_type, owner_id, kind, status, status_message, status_at")
            .eq("owner_type", "partner").in("owner_id", pids).in("status", bad),
          db().from("partners").select("id, name, ai_enabled").in("id", pids),
        ]);
        const nm = Object.fromEntries((names ?? []).map(p => [p.id, p]));
        // A disabled partner does not use its key: no alert.
        out.push(...(data ?? []).filter(r => r.kind === "admin" || nm[r.owner_id]?.ai_enabled).map(r => ({ ...r, label: nm[r.owner_id]?.name ?? "Partner" })));
      }
      const { data: mine } = await db().from("ai_credentials").select("owner_type, owner_id, kind, status, status_message, status_at")
        .eq("owner_type", "user").eq("owner_id", me.id).in("status", bad);
      out.push(...(mine ?? []).map(r => ({ ...r, label: "personal" })));
      return res.status(200).json({ alerts: out, billing_url: BILLING_URL });
    }

    // ── Partner switch ──
    if (action === "toggle") {
      const pid = input.partner_id;
      if (!UUID_RE.test(String(pid ?? ""))) return res.status(400).json({ error: "partner_id requerido" });
      if (!(await canManageScope(me.id, "partner", pid))) return res.status(403).json({ error: "Sin permiso" });
      const { error } = await db().from("partners").update({ ai_enabled: !!input.enabled }).eq("id", pid);
      if (error) throw new Error(error.message);
      return res.status(200).json({ ok: true, ai_enabled: !!input.enabled });
    }

    const scope = OWNER_TYPE[input.scope];
    if (!scope) return res.status(400).json({ error: "scope inválido" });
    const partnerId = scope === "partner" ? input.partner_id : null;
    if (scope === "partner" && !UUID_RE.test(String(partnerId ?? ""))) return res.status(400).json({ error: "partner_id requerido" });
    const ownerId = ownerOf(scope, partnerId, me.id);

    // A partner's internal user: no personal key, the partner handles AI.
    if (scope === "user" && await isPartnerMember(me.id)) {
      if (action === "get") return res.status(200).json({ can_manage: false, blocked: "partner_member", billing_url: BILLING_URL });
      return res.status(403).json({ error: "Los usuarios internos de un partner no configuran una llave propia: la IA la gestiona el partner." });
    }
    if (!(await canManageScope(me.id, scope, partnerId))) return res.status(403).json({ error: "Sin permiso" });

    if (action === "get") {
      const [api, admin] = await Promise.all([resolveKey(scope, ownerId, "api"), resolveKey(scope, ownerId, "admin")]);
      const out = {
        can_manage: true, billing_url: BILLING_URL,
        keys: { api: keyView(api.cred, api.source), admin: keyView(admin.cred, admin.source) },
        spend: await arenaSpend(scope, ownerId),
      };
      if (scope === "partner") {
        const { data: p } = await db().from("partners").select("ai_enabled").eq("id", partnerId).maybeSingle();
        out.ai_enabled = !!p?.ai_enabled;
      }
      return res.status(200).json(out);
    }

    const kind = input.kind === "admin" ? "admin" : input.kind === "api" ? "api" : null;

    if (action === "cost") {
      const { key } = await resolveKey(scope, ownerId, "admin");
      if (!key) return res.status(200).json({ error: "No hay llave Admin configurada." });
      return res.status(200).json(await anthropicMonthCost(key));
    }

    if (!kind) return res.status(400).json({ error: "kind inválido" });

    if (action === "save") {
      if (!process.env.ENCRYPTION_SECRET) return res.status(500).json({ error: "ENCRYPTION_SECRET no está configurado en el servidor." });
      const key = String(input.key ?? "").trim();
      const okFormat = kind === "admin" ? key.startsWith("sk-ant-admin") : (key.startsWith("sk-ant-") && !key.startsWith("sk-ant-admin"));
      if (!okFormat) return res.status(400).json({ error: kind === "admin" ? "La llave Admin debe empezar con sk-ant-admin" : "La API key debe empezar con sk-ant-api" });
      const test = kind === "admin" ? await testAdminKey(key) : await testApiKey(key);
      if (test.status === "invalid") return res.status(400).json({ error: `Anthropic rechazó la llave: ${test.message ?? ""}`.trim() });
      await upsertCredential(scope, ownerId, kind, {
        key_enc: encryptKey(key), key_last4: key.slice(-4), status: test.status, status_message: test.message,
        status_at: new Date().toISOString(), created_by: me.id,
      });
      return res.status(200).json({ ok: true, status: test.status, message: test.message });
    }

    if (action === "test") {
      const { key } = await resolveKey(scope, ownerId, kind);
      if (!key) return res.status(400).json({ error: "No hay llave configurada." });
      const test = kind === "admin" ? await testAdminKey(key) : await testApiKey(key);
      await setKeyStatus(scope, ownerId, kind, test.status, test.message);
      return res.status(200).json(test);
    }

    if (action === "delete") {
      const cur = await getCredential(scope, ownerId, kind);
      if (cur) {
        if (scope === "platform") await upsertCredential(scope, null, kind, { key_enc: null, key_last4: null, status: "unknown", status_message: null, status_at: null });
        else await db().from("ai_credentials").delete().eq("id", cur.id);
      }
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: "action inválida" });
  } catch (e) {
    return res.status(500).json({ error: e.message || "Error interno" });
  }
}
