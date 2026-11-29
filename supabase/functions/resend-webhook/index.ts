/**
 * Supabase Edge Function — Resend webhook (delivery events)
 *
 * Resend → Webhooks → endpoint .../functions/v1/resend-webhook, events: email.delivered, email.bounced,
 * email.complained (optional: email.opened, email.clicked when tracking is on in Resend).
 * Checks the Svix signature with the secret RESEND_WEBHOOK_SECRET (Edge Functions → Secrets, the "whsec_…"
 * value Resend shows for the endpoint) and refuses everything when it is missing. Bounces and complaints
 * add the address to email_suppressions; prospect invitations get their status updated.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.47.0";

const EVENTS = new Set(["email.delivered", "email.bounced", "email.complained", "email.opened", "email.clicked"]);

function b64ToBytes(s: string) { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
function bytesToB64(b: ArrayBuffer) { return btoa(String.fromCharCode(...new Uint8Array(b))); }
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function verify(secret: string, id: string, ts: string, body: string, sigHeader: string) {
  const age = Math.abs(Date.now() / 1000 - Number(ts));
  if (!id || !ts || !Number.isFinite(age) || age > 300) return false;
  const key = await crypto.subtle.importKey("raw", b64ToBytes(secret.replace(/^whsec_/, "")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = bytesToB64(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${ts}.${body}`)));
  return sigHeader.split(" ").some(p => { const [v, s] = p.split(","); return v === "v1" && !!s && safeEqual(s, expected); });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const secret = Deno.env.get("RESEND_WEBHOOK_SECRET");
  if (!secret) return new Response("Webhook secret not configured", { status: 503 });
  const body = await req.text();
  const ok = await verify(secret, req.headers.get("svix-id") ?? "", req.headers.get("svix-timestamp") ?? "", body, req.headers.get("svix-signature") ?? "")
    .catch(() => false);
  if (!ok) return new Response("Invalid signature", { status: 401 });

  let evt: { type?: string; data?: { email_id?: string } };
  try { evt = JSON.parse(body); } catch { return new Response("Bad request", { status: 400 }); }
  const type = String(evt?.type ?? ""), id = String(evt?.data?.email_id ?? "");
  if (!EVENTS.has(type) || !id) return new Response(JSON.stringify({ ignored: true }), { headers: { "Content-Type": "application/json" } });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data, error } = await db.rpc("prospect_provider_event", { p_provider_id: id, p_type: type });
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  return new Response(JSON.stringify(data ?? {}), { headers: { "Content-Type": "application/json" } });
});
