/**
 * Supabase Edge Function — Send Email
 *
 * General-purpose transactional email sender using the Arena Solutions Platform
 * branded template (same design as auth-email-hook).
 *
 * Accepts two calling conventions:
 *
 *   Structured (preferred — template built here):
 *     { to, subject, title, bodyHtml, ctaText?, ctaUrl?, footerNote? }
 *
 *   Legacy (pre-built HTML passed from client):
 *     { to, subject, html, text? }
 *
 * Access: only signed-in platform users (their Supabase JWT in Authorization). Anonymous calls are
 * refused so the function cannot be used to send mail on the platform's behalf. Max 10 recipients.
 * Server-side mail (e.g. SLA alerts) goes through the email_outbox and send-queued-emails instead.
 *
 * Required secrets (Edge Functions → Secrets):
 *   RESEND_API_KEY       — your Resend API key
 *   RESEND_FROM_EMAIL    — e.g. noreply@arenasolutionsplatform.com
 *   RESEND_FROM_NAME     — e.g. Arena Solutions Platform
 */

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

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

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.47.0";

const EMAIL_LOGO = Deno.env.get("EMAIL_LOGO_URL") ?? "https://www.arenasolutionsplatform.com/email/arena-logo.png";   // PNG on the sending domain

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// ── Branded email template — matches Arena Solutions Platform auth-email-hook ──
function buildEmailHtml({
  title,
  bodyHtml,
  ctaText = "",
  ctaUrl = "",
  footerNote = "",
}: {
  title: string;
  bodyHtml: string;
  ctaText?: string;
  ctaUrl?: string;
  footerNote?: string;
}): string {
  const cta =
    ctaText && ctaUrl
      ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin:28px 0 20px">
           <tr><td align="center">
             <a href="${ctaUrl}" style="display:inline-block;background:#4F6EF7;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:10px;font-size:15px;font-weight:700;letter-spacing:0.01em;font-family:'Plus Jakarta Sans',Arial,sans-serif">${ctaText}</a>
           </td></tr>
         </table>`
      : "";
  const footer = footerNote
    ? `<p style="font-size:12px;color:#4a5568;margin:20px 0 0;line-height:1.6;text-align:center">${footerNote}</p>`
    : "";
  return `<!DOCTYPE html>
<html lang="en" style="color-scheme:dark">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>${title}</title>
<style>
:root { color-scheme: dark; }
body { background-color: #0B0F1A !important; }
</style>
</head>
<body style="margin:0;padding:0;background:#0B0F1A !important;font-family:'Plus Jakarta Sans',Arial,sans-serif;color-scheme:dark">
<!--[if mso]><table width="100%" bgcolor="#0B0F1A" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table width="100%" cellpadding="0" cellspacing="0" style="background:#0B0F1A;min-height:100vh">
  <tr><td align="center" style="padding:40px 16px">

    <!-- Logo row -->
    <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin-bottom:28px">
      <tr><td align="center" style="padding-bottom:10px">
        <img src="${EMAIL_LOGO}" width="72" height="72" alt="Arena" style="display:block;margin:0 auto">
      </td></tr>
      <tr><td align="center">
        <div style="display:inline-block">
          <span style="font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:26px;font-weight:800;color:#4F6EF7;letter-spacing:-0.04em">Arena</span>
          <span style="font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:14px;font-weight:600;color:#94a3b8;letter-spacing:0.01em;margin-left:6px;vertical-align:middle">Solutions Platform<sup style="font-size:.55em;vertical-align:super;line-height:0;margin-left:1px;font-weight:600">&trade;</sup></span>
        </div>
      </td></tr>
    </table>

    <!-- Card -->
    <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#0f1826;border-radius:18px;border:1px solid rgba(79,110,247,0.25);overflow:hidden">

      <!-- Blue accent top bar -->
      <tr><td style="background:linear-gradient(90deg,#4F6EF7 0%,#3b55d4 100%);height:4px;font-size:0;line-height:0">&nbsp;</td></tr>

      <!-- Body -->
      <tr><td style="padding:36px 36px 28px">

        <!-- Title -->
        <h1 style="margin:0 0 20px;font-size:22px;font-weight:800;color:#f1f5f9;line-height:1.3;letter-spacing:-0.02em;font-family:'Plus Jakarta Sans',Arial,sans-serif">${title}</h1>

        <!-- Content -->
        <div style="font-size:15px;line-height:1.7;color:#94a3b8;font-family:'Plus Jakarta Sans',Arial,sans-serif">${bodyHtml}</div>

        ${cta}
        ${footer}

      </td></tr>

      <!-- Footer -->
      <tr><td style="background:#080d16;border-top:1px solid rgba(79,110,247,0.15);padding:16px 36px;text-align:center">
        <p style="margin:0;font-size:12px;color:#334155;font-family:'Plus Jakarta Sans',Arial,sans-serif">
          You received this because you have an account on <span style="color:#4F6EF7">Arena Solutions Platform<sup style="font-size:.55em;vertical-align:super;line-height:0;margin-left:1px;font-weight:600">&trade;</sup></span>.
        </p>
      </td></tr>

    </table>

  </td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</body></html>`;
}

// ── Main handler ──────────────────────────────────────────────────────────────
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const deny = (status: number, error: string) =>
    new Response(JSON.stringify({ error }), { status, headers: { ...CORS, "Content-Type": "application/json" } });

  // Only signed-in users of the platform may send.
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return deny(401, "Sign-in required");
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: authData } = await admin.auth.getUser(token);
  const user = authData?.user;
  if (!user) return deny(401, "Sign-in required");
  const { data: profile } = await admin.from("users").select("is_active").eq("id", user.id).maybeSingle();
  if (!profile || profile.is_active === false) return deny(403, "Not allowed");

  try {
    const body = await req.json();
    const { to, subject, text } = body;

    const recipients = Array.isArray(to) ? to : [to];
    if (recipients.length > 10) return deny(400, "Too many recipients");
    if (!to || !subject) {
      return new Response(JSON.stringify({ error: "Missing required fields: to, subject" }), {
        status: 400, headers: { ...CORS, "Content-Type": "application/json" },
      });
    }

    const apiKey = Deno.env.get("RESEND_API_KEY");
    if (!apiKey) throw new Error("RESEND_API_KEY secret not configured in Supabase Edge Functions");

    const { from: fromHeader, replyTo, legal } = await senderConfig(admin);

    // Structured call: build the branded template here
    // Legacy call: full HTML passed as-is; bare snippets get the branded template
    let html: string;
    if (body.title && body.bodyHtml) {
      html = buildEmailHtml({
        title:      body.title,
        bodyHtml:   body.bodyHtml,
        ctaText:    body.ctaText  ?? "",
        ctaUrl:     body.ctaUrl   ?? "",
        footerNote: body.footerNote ?? "",
      });
    } else if (body.html) {
      // Legacy: the app's buildEmailHtml() already sends a complete branded email —
      // use it as-is (wrapping it again showed the logo and card twice). Only wrap
      // bare HTML snippets that have no <html> document of their own.
      html = /<html[\s>]/i.test(body.html)
        ? body.html
        : buildEmailHtml({ title: subject, bodyHtml: body.html });
    } else {
      return new Response(JSON.stringify({ error: "Provide either {title, bodyHtml} or {html}" }), {
        status: 400, headers: { ...CORS, "Content-Type": "application/json" },
      });
    }

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from:    fromHeader,
        ...(replyTo ? { reply_to: replyTo } : {}),
        to:      Array.isArray(to) ? to : [to],
        subject,
        html: withLegalFooter(html, legal),
        ...(text ? { text } : {}),
      }),
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.message ?? `Resend error ${res.status}`);

    return new Response(JSON.stringify({ success: true, id: data.id }), {
      headers: { ...CORS, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("send-email error:", err.message);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...CORS, "Content-Type": "application/json" },
    });
  }
});
