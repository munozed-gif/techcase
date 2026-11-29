/**
 * Supabase Edge Function — Prospect invitation open pixel
 *
 *   GET .../functions/v1/prospect-track?t=<token>  → 1x1 transparent GIF, records the open.
 * Deployed without JWT verification (mail clients load images with no credentials); the random token is
 * the only input. Opens are approximate: some clients block images, others (Apple Mail) load them ahead.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.47.0";

const GIF = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"), c => c.charCodeAt(0));
const HEADERS = { "Content-Type": "image/gif", "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0" };

Deno.serve(async (req) => {
  const token = (new URL(req.url).searchParams.get("t") ?? "").trim();
  if (/^[a-f0-9]{16,64}$/.test(token)) {
    try {
      const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
      await db.rpc("prospect_track_open", { p_token: token });
    } catch (_) { /* the image is returned anyway */ }
  }
  return new Response(GIF, { status: 200, headers: HEADERS });
});
