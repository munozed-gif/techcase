/**
 * Supabase Edge Function — download of an Excel report attached to a project / customer status link
 *
 *   GET .../functions/v1/status-report-file?t=<link token>&i=<index>
 *     → 302 to a 2-minute signed URL of the file (private bucket "status-reports"), only while the status link is
 *       valid (not revoked, not expired) and only for a file listed in that link (platform.downloads[i].path).
 * Deployed without JWT verification: the customer opens it from the e-mail or the status page with no session; the
 * link's random token is the credential, as for the status page itself.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.47.0";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const page = (status: number, es: string, en: string) => new Response(
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${es}</title>
   <body style="font-family:system-ui,sans-serif;background:#0B0F1A;color:#e2e8f0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
   <div style="text-align:center;max-width:420px;padding:24px"><h2>${es}</h2><p style="color:#94a3b8">${en}</p></div></body>`,
  { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const token = (url.searchParams.get("t") ?? "").trim();
  const index = Number(url.searchParams.get("i") ?? "-1");
  const gone = () => page(404, "El archivo ya no está disponible", "El enlace venció, fue revocado o el archivo no existe. / The link expired, was revoked or the file does not exist.");
  if (!UUID.test(token) || !Number.isInteger(index) || index < 0) return gone();
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const now = new Date().toISOString();
    let link: { platform: { downloads?: { name?: string; path?: string }[] } | null } | null = null;
    for (const table of ["project_status_links", "customer_status_links"]) {
      const { data } = await db.from(table).select("platform").eq("token", token).neq("status", "revoked").gt("expires_at", now).maybeSingle();
      if (data) { link = data; break; }
    }
    const file = link?.platform?.downloads?.[index];
    if (!file?.path || !file.path.startsWith("status-reports/")) return gone();
    const key = file.path.slice("status-reports/".length);
    const { data: signed, error } = await db.storage.from("status-reports").createSignedUrl(key, 120, { download: file.name ?? true });
    if (error || !signed?.signedUrl) return gone();
    return new Response(null, { status: 302, headers: { Location: signed.signedUrl, "Cache-Control": "no-store" } });
  } catch (_) {
    return gone();
  }
});
