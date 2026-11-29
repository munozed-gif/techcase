-- Prospect invitations, phase 2: recipients, personal links, unsubscribe and sending.
--   • prospect_campaigns: one row per send (role, subject, template used, counts).
--   • prospect_invites:   one row per recipient, with a personal token (/i/<token>) and its status.
--   • email_suppressions: addresses that asked not to be contacted (never e-mailed again by invitations).
--   • email_outbox gets html_full (a complete e-mail built in the app) and headers (List-Unsubscribe).
--   • prospect_invites_send(): permission send_prospect_invites; skips suppressed addresses, existing
--     accounts, recent invitations and anything over the daily limit; queues one e-mail per recipient.
--   • Public RPCs (no login): prospect_invite_info, prospect_invite_unsubscribe. Signed in: prospect_invite_claim.
--   • system_settings.prospect_invite_policy { daily_limit, max_per_send, resend_after_days, skip_existing_users,
--     app_url, company_fallback_en, company_fallback_es }.
-- No DROP / DELETE.

ALTER TABLE public.email_outbox ADD COLUMN IF NOT EXISTS html_full text;
ALTER TABLE public.email_outbox ADD COLUMN IF NOT EXISTS headers jsonb;

CREATE TABLE IF NOT EXISTS public.email_suppressions (
  email      text PRIMARY KEY,
  reason     text NOT NULL DEFAULT 'unsubscribed',
  source     text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.email_suppressions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_suppressions FROM anon;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='email_suppressions' AND policyname='email_suppressions_read') THEN
    CREATE POLICY email_suppressions_read ON public.email_suppressions FOR SELECT TO authenticated USING (public.has_capability('send_prospect_invites'));
  END IF;
END $$;
GRANT SELECT ON public.email_suppressions TO authenticated;

CREATE TABLE IF NOT EXISTS public.prospect_campaigns (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role            text NOT NULL,
  lang            text NOT NULL DEFAULT 'es',
  subject         text NOT NULL,
  template        jsonb,
  recipients      int NOT NULL DEFAULT 0,
  queued          int NOT NULL DEFAULT 0,
  skipped         jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by      uuid DEFAULT auth.uid(),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.prospect_invites (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id        uuid REFERENCES public.prospect_campaigns(id),
  role               text NOT NULL,
  lang               text NOT NULL DEFAULT 'es',
  email              text NOT NULL,
  first_name         text,
  last_name          text,
  company            text,
  token              text NOT NULL UNIQUE DEFAULT encode(extensions.gen_random_bytes(18), 'hex'),
  status             text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','clicked','registered','unsubscribed')),
  outbox_id          uuid,
  created_by         uuid DEFAULT auth.uid(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  sent_at            timestamptz,
  clicked_at         timestamptz,
  registered_at      timestamptz,
  registered_user_id uuid,
  unsubscribed_at    timestamptz
);
CREATE INDEX IF NOT EXISTS prospect_invites_email_idx ON public.prospect_invites (lower(email), created_at DESC);
CREATE INDEX IF NOT EXISTS prospect_invites_campaign_idx ON public.prospect_invites (campaign_id);
ALTER TABLE public.prospect_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prospect_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prospect_campaigns, public.prospect_invites FROM anon;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='prospect_campaigns' AND policyname='prospect_campaigns_read') THEN
    CREATE POLICY prospect_campaigns_read ON public.prospect_campaigns FOR SELECT TO authenticated USING (public.has_capability('send_prospect_invites'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='prospect_invites' AND policyname='prospect_invites_read') THEN
    CREATE POLICY prospect_invites_read ON public.prospect_invites FOR SELECT TO authenticated USING (public.has_capability('send_prospect_invites'));
  END IF;
END $$;
GRANT SELECT ON public.prospect_campaigns, public.prospect_invites TO authenticated;

-- Keeps the invitation status in step with its e-mail (sent / failed).
CREATE OR REPLACE FUNCTION public._prospect_invite_outbox_sync()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.kind = 'prospect_invite' AND NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('sent','failed') THEN
    UPDATE prospect_invites SET status = NEW.status, sent_at = CASE WHEN NEW.status = 'sent' THEN NEW.sent_at ELSE sent_at END
     WHERE outbox_id = NEW.id AND status = 'queued';
  END IF;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'prospect_invite_outbox_sync') THEN
    CREATE TRIGGER prospect_invite_outbox_sync AFTER UPDATE OF status ON public.email_outbox
      FOR EACH ROW EXECUTE FUNCTION public._prospect_invite_outbox_sync();
  END IF;
END $$;

-- p_html: the complete e-mail built in the app. Placeholders replaced per recipient:
--   {nombre} {empresa} (HTML-escaped), {{invite_url}}, {{unsubscribe_url}}. The subject accepts {nombre} {empresa}.
-- p_recipients: [{ email, first_name, last_name, company }]
CREATE OR REPLACE FUNCTION public.prospect_invites_send(p_role text, p_lang text, p_subject text, p_html text,
                                                       p_template jsonb, p_recipients jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  pol jsonb; v_daily int; v_max int; v_resend int; v_skip_users boolean; v_app text; v_unsub_fn text;
  v_sent_today int; v_camp uuid; r jsonb; v_email text; v_first text; v_last text; v_company text;
  v_seen text[] := '{}'; v_skipped jsonb := '[]'::jsonb; v_queued int := 0; v_total int := 0;
  v_inv prospect_invites%ROWTYPE; v_url text; v_unsub text; v_html text; v_subj text; v_out uuid; v_cfb text;
BEGIN
  IF NOT public.has_capability('send_prospect_invites') THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_role NOT IN ('client','consultant','headhunter','seller','partner') THEN RAISE EXCEPTION 'Unknown role'; END IF;
  IF coalesce(p_subject, '') = '' OR coalesce(p_html, '') = '' THEN RAISE EXCEPTION 'Subject and content are required'; END IF;
  IF position('{{invite_url}}' in p_html) = 0 THEN RAISE EXCEPTION 'The e-mail has no invitation link'; END IF;
  IF position('{{unsubscribe_url}}' in p_html) = 0 THEN RAISE EXCEPTION 'The e-mail has no unsubscribe link'; END IF;

  SELECT value INTO pol FROM system_settings WHERE key = 'prospect_invite_policy';
  pol := coalesce(pol, '{}'::jsonb);
  v_daily := coalesce((pol ->> 'daily_limit')::int, 200);
  v_max := coalesce((pol ->> 'max_per_send')::int, 500);
  v_resend := coalesce((pol ->> 'resend_after_days')::int, 30);
  v_skip_users := coalesce((pol ->> 'skip_existing_users')::boolean, true);
  v_app := rtrim(coalesce(NULLIF(pol ->> 'app_url', ''),
                          (SELECT NULLIF(value ->> 'app_url', '') FROM system_settings WHERE key = 'sla_alerts'),
                          'https://www.arenasolutionsplatform.com'), '/');
  v_unsub_fn := replace((SELECT value ->> 'function_url' FROM system_settings WHERE key = 'email_sender'), 'send-queued-emails', 'prospect-unsubscribe');
  v_cfb := CASE WHEN p_lang = 'en' THEN coalesce(pol ->> 'company_fallback_en', 'your company') ELSE coalesce(pol ->> 'company_fallback_es', 'tu empresa') END;

  IF jsonb_typeof(p_recipients) <> 'array' OR jsonb_array_length(p_recipients) = 0 THEN RAISE EXCEPTION 'No recipients'; END IF;
  IF jsonb_array_length(p_recipients) > v_max THEN RAISE EXCEPTION 'Too many recipients in one send (max %)', v_max; END IF;

  SELECT count(*) INTO v_sent_today FROM prospect_invites WHERE created_at > now() - interval '24 hours';

  INSERT INTO prospect_campaigns (role, lang, subject, template, recipients)
  VALUES (p_role, coalesce(p_lang, 'es'), p_subject, p_template, jsonb_array_length(p_recipients)) RETURNING id INTO v_camp;

  FOR r IN SELECT * FROM jsonb_array_elements(p_recipients) LOOP
    v_total := v_total + 1;
    v_email := lower(btrim(coalesce(r ->> 'email', '')));
    v_first := NULLIF(btrim(coalesce(r ->> 'first_name', '')), '');
    v_last := NULLIF(btrim(coalesce(r ->> 'last_name', '')), '');
    v_company := NULLIF(btrim(coalesce(r ->> 'company', '')), '');
    IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
      v_skipped := v_skipped || jsonb_build_object('email', v_email, 'reason', 'invalid'); CONTINUE; END IF;
    IF v_email = ANY (v_seen) THEN
      v_skipped := v_skipped || jsonb_build_object('email', v_email, 'reason', 'duplicate'); CONTINUE; END IF;
    v_seen := v_seen || v_email;
    IF EXISTS (SELECT 1 FROM email_suppressions WHERE email = v_email) THEN
      v_skipped := v_skipped || jsonb_build_object('email', v_email, 'reason', 'unsubscribed'); CONTINUE; END IF;
    IF v_skip_users AND EXISTS (SELECT 1 FROM users WHERE lower(email) = v_email) THEN
      v_skipped := v_skipped || jsonb_build_object('email', v_email, 'reason', 'has_account'); CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM prospect_invites WHERE lower(email) = v_email AND created_at > now() - make_interval(days => v_resend)) THEN
      v_skipped := v_skipped || jsonb_build_object('email', v_email, 'reason', 'recent_invite'); CONTINUE; END IF;
    IF v_sent_today >= v_daily THEN
      v_skipped := v_skipped || jsonb_build_object('email', v_email, 'reason', 'daily_limit'); CONTINUE; END IF;

    INSERT INTO prospect_invites (campaign_id, role, lang, email, first_name, last_name, company)
    VALUES (v_camp, p_role, coalesce(p_lang, 'es'), v_email, v_first, v_last, v_company) RETURNING * INTO v_inv;
    v_url := v_app || '/i/' || v_inv.token;
    v_unsub := v_app || '/unsubscribe/' || v_inv.token;
    v_html := p_html;
    IF v_first IS NULL THEN v_html := replace(v_html, ' {nombre}', ''); END IF;
    v_html := replace(v_html, '{nombre}', _html_esc(coalesce(v_first, '')));
    v_html := replace(v_html, '{empresa}', _html_esc(coalesce(v_company, v_cfb)));
    v_html := replace(replace(v_html, '{{invite_url}}', v_url), '{{unsubscribe_url}}', v_unsub);
    v_subj := p_subject;
    IF v_first IS NULL THEN v_subj := replace(v_subj, ' {nombre}', ''); END IF;
    v_subj := replace(replace(v_subj, '{nombre}', coalesce(v_first, '')), '{empresa}', coalesce(v_company, v_cfb));

    INSERT INTO email_outbox (to_email, subject, title, body_html, html_full, headers, kind, ref)
    VALUES (v_email, left(v_subj, 250), v_subj, '', v_html,
            CASE WHEN coalesce(v_unsub_fn, '') <> '' THEN jsonb_build_object(
              'List-Unsubscribe', '<' || v_unsub_fn || '?t=' || v_inv.token || '>',
              'List-Unsubscribe-Post', 'List-Unsubscribe=One-Click') END,
            'prospect_invite', jsonb_build_object('invite_id', v_inv.id, 'campaign_id', v_camp))
    RETURNING id INTO v_out;
    UPDATE prospect_invites SET outbox_id = v_out WHERE id = v_inv.id;
    v_queued := v_queued + 1; v_sent_today := v_sent_today + 1;
  END LOOP;

  UPDATE prospect_campaigns SET queued = v_queued, skipped = v_skipped WHERE id = v_camp;
  RETURN jsonb_build_object('campaign_id', v_camp, 'queued', v_queued, 'total', v_total, 'skipped', v_skipped);
END $$;
REVOKE ALL ON FUNCTION public.prospect_invites_send(text, text, text, text, jsonb, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.prospect_invites_send(text, text, text, text, jsonb, jsonb) TO authenticated;

-- Landing page (/i/<token>): who is invited and as what. Marks the link as clicked.
CREATE OR REPLACE FUNCTION public.prospect_invite_info(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v prospect_invites%ROWTYPE; v_tpl jsonb;
BEGIN
  SELECT * INTO v FROM prospect_invites WHERE token = p_token;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v.status IN ('queued','sent','failed') THEN
    UPDATE prospect_invites SET status = 'clicked', clicked_at = coalesce(clicked_at, now()) WHERE id = v.id;
  END IF;
  SELECT template INTO v_tpl FROM prospect_campaigns WHERE id = v.campaign_id;
  RETURN jsonb_build_object('role', v.role, 'lang', v.lang, 'email', v.email, 'first_name', v.first_name,
    'last_name', v.last_name, 'company', v.company, 'status', v.status,
    'sender', v_tpl ->> 'sender', 'cta_text', v_tpl ->> 'ctaText',
    'account_exists', EXISTS (SELECT 1 FROM users WHERE lower(email) = lower(v.email)));
END $$;

-- Unsubscribe (footer link page and the one-click List-Unsubscribe function).
CREATE OR REPLACE FUNCTION public.prospect_invite_unsubscribe(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v prospect_invites%ROWTYPE;
BEGIN
  SELECT * INTO v FROM prospect_invites WHERE token = p_token;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;
  INSERT INTO email_suppressions (email, reason, source) VALUES (lower(v.email), 'unsubscribed', 'prospect_invite')
  ON CONFLICT (email) DO NOTHING;
  UPDATE prospect_invites SET status = CASE WHEN status = 'registered' THEN status ELSE 'unsubscribed' END,
         unsubscribed_at = coalesce(unsubscribed_at, now())
   WHERE lower(email) = lower(v.email);
  RETURN jsonb_build_object('ok', true, 'email', v.email, 'lang', v.lang);
END $$;

-- After sign-up: links the new account to its invitation (by token, else the latest one for its e-mail).
CREATE OR REPLACE FUNCTION public.prospect_invite_claim(p_token text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_email text; v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  SELECT lower(email) INTO v_email FROM auth.users WHERE id = auth.uid();
  SELECT id INTO v_id FROM prospect_invites
   WHERE registered_user_id IS NULL
     AND ((p_token IS NOT NULL AND token = p_token) OR lower(email) = v_email)
   ORDER BY (token = coalesce(p_token, '')) DESC, created_at DESC LIMIT 1;
  IF v_id IS NULL THEN RETURN NULL; END IF;
  UPDATE prospect_invites SET status = 'registered', registered_at = now(), registered_user_id = auth.uid() WHERE id = v_id;
  RETURN jsonb_build_object('invite_id', v_id);
END $$;
REVOKE ALL ON FUNCTION public.prospect_invite_info(text), public.prospect_invite_unsubscribe(text), public.prospect_invite_claim(text) FROM public;
GRANT EXECUTE ON FUNCTION public.prospect_invite_info(text), public.prospect_invite_unsubscribe(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prospect_invite_claim(text) TO authenticated;

INSERT INTO system_settings (key, value)
VALUES ('prospect_invite_policy', '{"daily_limit": 200, "max_per_send": 500, "resend_after_days": 30, "skip_existing_users": true, "app_url": "", "company_fallback_en": "your company", "company_fallback_es": "tu empresa"}'::jsonb)
ON CONFLICT (key) DO NOTHING;
