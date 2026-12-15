-- AI keys per level (Arena platform, partner, user) and per kind:
--   api   = Anthropic API key used for the platform's AI calls
--   admin = Anthropic Admin API key, only to read spend (cost reports)
-- Keys are stored encrypted by the server (api/ai-keys.js). The table has RLS on and no
-- policies: only the service role (server) reads or writes it. The browser sees only the
-- metadata the server returns (last 4 characters, status).

CREATE TABLE IF NOT EXISTS public.ai_credentials (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_type    text NOT NULL CHECK (owner_type IN ('platform','partner','user')),
  owner_id      uuid,                       -- partner id or user id; null for platform
  kind          text NOT NULL CHECK (kind IN ('api','admin')),
  key_enc       text,                       -- null = platform row that only tracks the Vercel env key's status
  key_last4     text,
  status        text NOT NULL DEFAULT 'unknown' CHECK (status IN ('ok','no_credit','invalid','unknown')),
  status_message text,
  status_at     timestamptz,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((owner_type = 'platform') = (owner_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_credentials_owner_kind_uq
  ON public.ai_credentials (owner_type, coalesce(owner_id, '00000000-0000-0000-0000-000000000000'::uuid), kind);

ALTER TABLE public.ai_credentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_credentials FROM anon, authenticated;

-- Partner setting: the partner pays for AI in its cases with its own key.
ALTER TABLE public.partners ADD COLUMN IF NOT EXISTS ai_enabled boolean NOT NULL DEFAULT false;

-- Which key paid for each AI call, and for which partner (spend per level).
ALTER TABLE public.ai_usage_events ADD COLUMN IF NOT EXISTS key_source text;
ALTER TABLE public.ai_usage_events ADD COLUMN IF NOT EXISTS partner_id uuid;
CREATE INDEX IF NOT EXISTS ai_usage_events_partner_idx ON public.ai_usage_events (partner_id, created_at);
CREATE INDEX IF NOT EXISTS ai_usage_events_user_idx ON public.ai_usage_events (user_id, created_at);

-- Old single-key column: move any stored key to the new table (none today), keep the column unused.
INSERT INTO public.ai_credentials (owner_type, owner_id, kind, key_enc, status)
SELECT 'user', id, 'api', anthropic_api_key_enc, 'unknown'
FROM public.users WHERE anthropic_api_key_enc IS NOT NULL
ON CONFLICT DO NOTHING;
