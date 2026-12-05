/**
 * Supabase Edge Function — Send Queued Emails
 *
 * Sends the rows waiting in public.email_outbox (e.g. SLA alerts, prospect invitations) through Resend,
 * with the Arena branded template, or the row's own complete e-mail (html_full) and headers. Called every minute by the pg_cron job "send-queued-emails" when mail is
 * waiting. Takes no input: calling it only processes what the database already queued, so it needs
 * no caller authentication. It uses the service role to claim rows and record the result
 * (retries: up to 3 attempts with back-off, then "failed").
 *
 * Secrets: RESEND_API_KEY, RESEND_FROM_EMAIL, RESEND_FROM_NAME (same as send-email).
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.47.0";

const LOGO = Deno.env.get("EMAIL_LOGO_URL") ?? "https://www.arenasolutionsplatform.com/email/arena-logo.png";   // PNG on the sending domain (data: / SVG images are blocked or flagged by mail clients)

function buildEmailHtml(title: string, bodyHtml: string, ctaText = "", ctaUrl = ""): string {
  const cta = ctaText && ctaUrl
    ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin:28px 0 20px"><tr><td align="center">
         <a href="${ctaUrl}" style="display:inline-block;background:#4F6EF7;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:10px;font-size:15px;font-weight:700;font-family:'Plus Jakarta Sans',Arial,sans-serif">${ctaText}</a>
       </td></tr></table>`
    : "";
  return `<!DOCTYPE html>
<html lang="en" style="color-scheme:dark"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><title>${title}</title>
<style>:root { color-scheme: dark; } body { background-color: #0B0F1A !important; }</style></head>
<body style="margin:0;padding:0;background:#0B0F1A !important;font-family:'Plus Jakarta Sans',Arial,sans-serif;color-scheme:dark">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#0B0F1A;min-height:100vh"><tr><td align="center" style="padding:40px 16px">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin-bottom:28px">
    <tr><td align="center" style="padding-bottom:10px"><img src="${LOGO}" width="72" height="72" alt="Arena" style="display:block;margin:0 auto"></td></tr>
    <tr><td align="center"><span style="font-size:26px;font-weight:800;color:#4F6EF7;letter-spacing:-0.04em">Arena</span>
      <span style="font-size:14px;font-weight:600;color:#94a3b8;margin-left:6px;vertical-align:middle">Solutions Platform<sup style="font-size:.55em;vertical-align:super;line-height:0;margin-left:1px;font-weight:600">&trade;</sup></span></td></tr>
  </table>
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#0f1826;border-radius:18px;border:1px solid rgba(79,110,247,0.25);overflow:hidden">
    <tr><td style="background:linear-gradient(90deg,#4F6EF7 0%,#3b55d4 100%);height:4px;font-size:0;line-height:0">&nbsp;</td></tr>
    <tr><td style="padding:36px 36px 28px">
      <h1 style="margin:0 0 20px;font-size:22px;font-weight:800;color:#f1f5f9;line-height:1.3">${title}</h1>
      <div style="font-size:15px;line-height:1.7;color:#94a3b8">${bodyHtml}</div>
      ${cta}
    </td></tr>
    <tr><td style="background:#080d16;border-top:1px solid rgba(79,110,247,0.15);padding:16px 36px;text-align:center">
      <p style="margin:0;font-size:12px;color:#334155">You received this because you have an account on <span style="color:#4F6EF7">Arena Solutions Platform<sup style="font-size:.55em;vertical-align:super;line-height:0;margin-left:1px;font-weight:600">&trade;</sup></span>.
      You can turn SLA emails off in Notifications → preferences.</p>
    </td></tr>
  </table>
</td></tr></table></body></html>`;
}

// Sender of the platform e-mails: Settings → E-mail (system_settings.email_config: from_email, from_name, reply_to),
// else the RESEND_FROM_* secrets. A real reply-to mailbox and a sender that is not "no-reply" help deliverability.
async function senderConfig(db: any) {
  let cfg: Record<string, string> = {};
  try { const { data } = await db.from("system_settings").select("value").eq("key", "email_config").maybeSingle(); cfg = data?.value ?? {}; } catch { /* secrets below */ }
  const fromEmail = String(cfg.from_email || Deno.env.get("RESEND_FROM_EMAIL") || "notificaciones@arenasolutionsplatform.com").trim();
  const fromName = String(cfg.from_name || Deno.env.get("RESEND_FROM_NAME") || "Arena Solutions Platform").trim();
  const replyTo = String(cfg.reply_to || Deno.env.get("RESEND_REPLY_TO") || "").trim();
  return { from: `${fromName} <${fromEmail}>`, replyTo: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(replyTo) ? replyTo : null,
           legal: String(cfg.legal_company || "Solution Factory LLC").trim() };
}

// Legal footer of every e-mail: the platform is a product of the company (system_settings.email_config.legal_company,
// default Solution Factory LLC), with the terms and privacy links. Added before </body> unless already present.
const APP_URL = (Deno.env.get("PUBLIC_APP_URL") ?? "https://www.arenasolutionsplatform.com").replace(/\/$/, "");
function withLegalFooter(html: string, company: string): string {
  if (!html || html.includes("data-legal-footer")) return html;
  const text = html.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").toLowerCase();
  const count = (re: RegExp) => (text.match(re) ?? []).length;
  const es = count(/\b(de|para|que|el|los|las|su|una|por)\b/g) > count(/\b(the|and|to|your|you|of|for|with)\b/g);
  const year = new Date().getFullYear();
  const line = es
    ? `Arena Solutions Platform&trade; es un producto de ${company}. &copy; ${year} ${company}. &middot; <a href="${APP_URL}/terminos" style="color:#64748b">Términos</a> &middot; <a href="${APP_URL}/privacidad" style="color:#64748b">Privacidad</a>`
    : `Arena Solutions Platform&trade; is a product of ${company}. &copy; ${year} ${company}. &middot; <a href="${APP_URL}/terms" style="color:#64748b">Terms</a> &middot; <a href="${APP_URL}/privacy" style="color:#64748b">Privacy</a>`;
  const block = `<table data-legal-footer="1" width="100%" cellpadding="0" cellspacing="0" style="background:#0B0F1A"><tr><td align="center" style="padding:0 16px 28px;font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:11px;line-height:1.6;color:#64748b">${line}</td></tr></table>`;
  const i = html.toLowerCase().lastIndexOf("</body>");
  return i >= 0 ? html.slice(0, i) + block + html.slice(i) : html + block;
}

Deno.serve(async () => {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const { from, replyTo, legal } = await senderConfig(db);

  const { data: rows, error } = await db.rpc("email_outbox_claim", { p_limit: 25 });
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });

  let sent = 0, failed = 0;
  for (const r of rows ?? []) {
    try {
      if (!apiKey) throw new Error("RESEND_API_KEY not configured");
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from, to: [r.to_email], subject: r.subject, ...(replyTo ? { reply_to: replyTo } : {}),
          // html_full: a complete e-mail built in the app (e.g. prospect invitations); otherwise the SLA template.
          html: withLegalFooter(r.html_full || buildEmailHtml(r.title ?? r.subject, r.body_html, r.cta_text ?? "", r.cta_url ?? ""), legal),
          ...(r.headers && typeof r.headers === "object" ? { headers: r.headers } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message ?? `Resend error ${res.status}`);
      await db.rpc("email_outbox_result", { p_id: r.id, p_ok: true, p_error: null, p_provider_id: data?.id ?? null });
      sent++;
    } catch (e) {
      await db.rpc("email_outbox_result", { p_id: r.id, p_ok: false, p_error: String((e as Error).message ?? e), p_provider_id: null });
      failed++;
    }
  }
  return new Response(JSON.stringify({ claimed: rows?.length ?? 0, sent, failed }), { headers: { "Content-Type": "application/json" } });
});
