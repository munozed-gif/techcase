/**
 * ops-upload — stores a file in a platform bucket for an operation that runs without a user session
 * (e.g. creating cases from a customer's e-mail). Authorised by a short-lived token from public.ops_tokens
 * (scope "upload"), whose SHA-256 is inserted by someone with database access. Only the case-documents bucket,
 * only "<uuid>/<file name>" paths, max 15 MB. Returns the public URL.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.47.0";

const BUCKETS = new Set(["case-documents"]);
const MAX_BYTES = 15 * 1024 * 1024;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "POST only" });
  let body: any;
  try { body = await req.json(); } catch { return json(400, { error: "Invalid JSON" }); }
  const { token, bucket, path, content_b64, content_type } = body ?? {};
  if (!token || !bucket || !path || !content_b64) return json(400, { error: "token, bucket, path and content_b64 are required" });
  if (!BUCKETS.has(bucket)) return json(400, { error: "Bucket not allowed" });
  if (!/^[0-9a-f-]{36}\/[A-Za-z0-9._-]{1,200}$/.test(path)) return json(400, { error: "Invalid path" });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: tok } = await db.from("ops_tokens").select("id, used_count")
    .eq("token_hash", await sha256(String(token))).eq("scope", "upload").eq("revoked", false)
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (!tok) return json(401, { error: "Invalid or expired token" });

  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(String(content_b64)), c => c.charCodeAt(0)); } catch { return json(400, { error: "content_b64 is not base64" }); }
  if (bytes.length > MAX_BYTES) return json(413, { error: "File too large" });

  const { error } = await db.storage.from(bucket).upload(path, bytes, { contentType: content_type || "application/octet-stream", upsert: false });
  if (error) return json(500, { error: error.message });
  await db.from("ops_tokens").update({ used_count: (tok.used_count ?? 0) + 1 }).eq("id", tok.id);
  const { data: { publicUrl } } = db.storage.from(bucket).getPublicUrl(path);
  return json(200, { url: publicUrl, size: bytes.length });
});
