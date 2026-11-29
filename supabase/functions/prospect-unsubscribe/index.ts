/**
 * Supabase Edge Function — Prospect unsubscribe (one-click)
 *
 * Target of the List-Unsubscribe header in prospect invitation e-mails:
 *   POST/GET  .../functions/v1/prospect-unsubscribe?t=<token>
 * Adds the address to email_suppressions through prospect_invite_unsubscribe(). Deployed without JWT
 * verification: mail clients call it with no credentials; the random token is the only input.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.47.0";

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const token = (url.searchParams.get("t") ?? "").trim();
  if (!/^[a-f0-9]{16,64}$/.test(token)) return new Response("Invalid link", { status: 400 });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data, error } = await db.rpc("prospect_invite_unsubscribe", { p_token: token });
  if (error) return new Response("Error", { status: 500 });
  const es = (data?.lang ?? "es") !== "en";
  const msg = data?.ok
    ? (es ? "Listo. No volverás a recibir invitaciones." : "Done. You will not receive invitations again.")
    : (es ? "Este enlace no es válido." : "This link is not valid.");
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:Arial,sans-serif;background:#0B0F1A;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0"><p>${msg}</p></body>`,
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
});
