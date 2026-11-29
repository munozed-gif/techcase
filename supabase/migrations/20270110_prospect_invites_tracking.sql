-- Prospect invitations, phase 3: tracking and reminders.
--   • prospect_invites: opened (pixel), delivered / bounced / complained (Resend webhook), reminders.
--     The status column keeps its values: a bounce sets 'failed', a complaint sets 'unsubscribed';
--     "opened" and "delivered" are read from their timestamps.
--   • prospect_campaigns.html: the e-mail as sent, reused by reminders.
--   • _prospect_render(): the per-recipient fill (also adds the open pixel).
--   • prospect_invites_send(): same as phase 2, plus the pixel and the stored html; the daily limit now counts
--     every invitation e-mail queued in 24 h (first send and reminders).
--   • prospect_campaign_remind(): one reminder to those who did not sign up (policy remind_after_days, max_reminders).
--   • prospect_campaign_stats(): funnel per campaign for the Results tab.
--   • Service side: prospect_track_open(token), prospect_provider_event(provider_id, type).
-- No DROP / DELETE.

ALTER TABLE public.prospect_invites ADD COLUMN IF NOT EXISTS opened_at timestamptz;
ALTER TABLE public.prospect_invites ADD COLUMN IF NOT EXISTS open_count int NOT NULL DEFAULT 0;
ALTER TABLE public.prospect_invites ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
ALTER TABLE public.prospect_invites ADD COLUMN IF NOT EXISTS bounced_at timestamptz;
ALTER TABLE public.prospect_invites ADD COLUMN IF NOT EXISTS complained_at timestamptz;
ALTER TABLE public.prospect_invites ADD COLUMN IF NOT EXISTS reminder_count int NOT NULL DEFAULT 0;
ALTER TABLE public.prospect_invites ADD COLUMN IF NOT EXISTS reminded_at timestamptz;
ALTER TABLE public.prospect_campaigns ADD COLUMN IF NOT EXISTS html text;
ALTER TABLE public.prospect_campaigns ADD COLUMN IF NOT EXISTS reminders_sent int NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS email_outbox_provider_idx ON public.email_outbox (provider_id) WHERE provider_id IS NOT NULL;

INSERT INTO system_settings (key, value) VALUES ('prospect_invite_policy', '{}'::jsonb) ON CONFLICT (key) DO NOTHING;
UPDATE system_settings SET value = jsonb_build_object('remind_after_days', 5, 'max_reminders', 1, 'reminder_prefix_es', 'Recordatorio: ', 'reminder_prefix_en', 'Reminder: ') || value
 WHERE key = 'prospect_invite_policy';

-- Per-recipient e-mail: placeholders, links and the open pixel.
CREATE OR REPLACE FUNCTION public._prospect_render(p_html text, p_subject text, p_inv public.prospect_invites,
                                                  p_app text, p_fn_base text, p_cfb text, OUT html text, OUT subject text)
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE v_first text := NULLIF(btrim(coalesce(p_inv.first_name, '')), ''); v_company text := NULLIF(btrim(coalesce(p_inv.company, '')), '');
BEGIN
  html := p_html;
  IF v_first IS NULL THEN html := replace(html, ' {nombre}', ''); END IF;
  html := replace(html, '{nombre}', _html_esc(coalesce(v_first, '')));
  html := replace(html, '{empresa}', _html_esc(coalesce(v_company, p_cfb)));
  html := replace(replace(html, '{{invite_url}}', p_app || '/i/' || p_inv.token), '{{unsubscribe_url}}', p_app || '/unsubscribe/' || p_inv.token);
  IF coalesce(p_fn_base, '') <> '' THEN
    html := replace(html, '</body>', '<img src="' || p_fn_base || '/prospect-track?t=' || p_inv.token || '" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0"></body>');
  END IF;
  subject := p_subject;
  IF v_first IS NULL THEN subject := replace(subject, ' {nombre}', ''); END IF;
  subject := left(replace(replace(subject, '{nombre}', coalesce(v_first, '')), '{empresa}', coalesce(v_company, p_cfb)), 250);
END $$;
REVOKE ALL ON FUNCTION public._prospect_render(text, text, public.prospect_invites, text, text, text) FROM public, anon, authenticated;

-- Shared settings for sending: app url, functions base url, company fallback, daily count.
CREATE OR REPLACE FUNCTION public._prospect_send_ctx(p_lang text, OUT pol jsonb, OUT app text, OUT fn_base text, OUT cfb text, OUT sent_today int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  SELECT coalesce((SELECT value FROM system_settings WHERE key = 'prospect_invite_policy'), '{}'::jsonb) INTO pol;
  app := rtrim(coalesce(NULLIF(pol ->> 'app_url', ''),
                        (SELECT NULLIF(value ->> 'app_url', '') FROM system_settings WHERE key = 'sla_alerts'),
                        'https://www.arenasolutionsplatform.com'), '/');
  fn_base := regexp_replace(coalesce((SELECT value ->> 'function_url' FROM system_settings WHERE key = 'email_sender'), ''), '/send-queued-emails/?$', '');
  cfb := CASE WHEN p_lang = 'en' THEN coalesce(pol ->> 'company_fallback_en', 'your company') ELSE coalesce(pol ->> 'company_fallback_es', 'tu empresa') END;
  SELECT count(*) INTO sent_today FROM email_outbox WHERE kind = 'prospect_invite' AND created_at > now() - interval '24 hours';
END $$;
REVOKE ALL ON FUNCTION public._prospect_send_ctx(text) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public._prospect_queue(p_inv public.prospect_invites, p_html text, p_subject text, p_fn_base text, p_kind_ref jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_out uuid;
BEGIN
  INSERT INTO email_outbox (to_email, subject, title, body_html, html_full, headers, kind, ref)
  VALUES (p_inv.email, p_subject, p_subject, '', p_html,
          CASE WHEN coalesce(p_fn_base, '') <> '' THEN jsonb_build_object(
            'List-Unsubscribe', '<' || p_fn_base || '/prospect-unsubscribe?t=' || p_inv.token || '>',
            'List-Unsubscribe-Post', 'List-Unsubscribe=One-Click') END,
          'prospect_invite', p_kind_ref)
  RETURNING id INTO v_out;
  RETURN v_out;
END $$;
REVOKE ALL ON FUNCTION public._prospect_queue(public.prospect_invites, text, text, text, jsonb) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.prospect_invites_send(p_role text, p_lang text, p_subject text, p_html text,
                                                       p_template jsonb, p_recipients jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c record; v_daily int; v_max int; v_resend int; v_skip_users boolean; v_sent_today int; v_camp uuid; r jsonb;
  v_email text; v_seen text[] := '{}'; v_skipped jsonb := '[]'::jsonb; v_queued int := 0; v_total int := 0;
  v_inv prospect_invites%ROWTYPE; v_r record; v_out uuid;
BEGIN
  IF NOT public.has_capability('send_prospect_invites') THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_role NOT IN ('client','consultant','headhunter','seller','partner') THEN RAISE EXCEPTION 'Unknown role'; END IF;
  IF coalesce(p_subject, '') = '' OR coalesce(p_html, '') = '' THEN RAISE EXCEPTION 'Subject and content are required'; END IF;
  IF position('{{invite_url}}' in p_html) = 0 THEN RAISE EXCEPTION 'The e-mail has no invitation link'; END IF;
  IF position('{{unsubscribe_url}}' in p_html) = 0 THEN RAISE EXCEPTION 'The e-mail has no unsubscribe link'; END IF;

  SELECT * INTO c FROM _prospect_send_ctx(coalesce(p_lang, 'es'));
  v_daily := coalesce((c.pol ->> 'daily_limit')::int, 200);
  v_max := coalesce((c.pol ->> 'max_per_send')::int, 500);
  v_resend := coalesce((c.pol ->> 'resend_after_days')::int, 30);
  v_skip_users := coalesce((c.pol ->> 'skip_existing_users')::boolean, true);
  v_sent_today := c.sent_today;

  IF jsonb_typeof(p_recipients) <> 'array' OR jsonb_array_length(p_recipients) = 0 THEN RAISE EXCEPTION 'No recipients'; END IF;
  IF jsonb_array_length(p_recipients) > v_max THEN RAISE EXCEPTION 'Too many recipients in one send (max %)', v_max; END IF;

  INSERT INTO prospect_campaigns (role, lang, subject, template, recipients, html)
  VALUES (p_role, coalesce(p_lang, 'es'), p_subject, p_template, jsonb_array_length(p_recipients), p_html) RETURNING id INTO v_camp;

  FOR r IN SELECT * FROM jsonb_array_elements(p_recipients) LOOP
    v_total := v_total + 1;
    v_email := lower(btrim(coalesce(r ->> 'email', '')));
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
    VALUES (v_camp, p_role, coalesce(p_lang, 'es'), v_email, NULLIF(btrim(coalesce(r ->> 'first_name', '')), ''),
            NULLIF(btrim(coalesce(r ->> 'last_name', '')), ''), NULLIF(btrim(coalesce(r ->> 'company', '')), ''))
    RETURNING * INTO v_inv;
    SELECT * INTO v_r FROM _prospect_render(p_html, p_subject, v_inv, c.app, c.fn_base, c.cfb);
    v_out := _prospect_queue(v_inv, v_r.html, v_r.subject, c.fn_base, jsonb_build_object('invite_id', v_inv.id, 'campaign_id', v_camp));
    UPDATE prospect_invites SET outbox_id = v_out WHERE id = v_inv.id;
    v_queued := v_queued + 1; v_sent_today := v_sent_today + 1;
  END LOOP;

  UPDATE prospect_campaigns SET queued = v_queued, skipped = v_skipped WHERE id = v_camp;
  RETURN jsonb_build_object('campaign_id', v_camp, 'queued', v_queued, 'total', v_total, 'skipped', v_skipped);
END $$;

-- Who can get a reminder: sent (or opened the link) at least remind_after_days ago, no account, no unsubscribe,
-- no bounce, under max_reminders, and the last e-mail (first or reminder) also remind_after_days ago.
CREATE OR REPLACE FUNCTION public._prospect_remind_eligible(p_inv public.prospect_invites, p_pol jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT p_inv.status IN ('sent','clicked') AND p_inv.registered_at IS NULL AND p_inv.unsubscribed_at IS NULL
     AND p_inv.bounced_at IS NULL AND p_inv.complained_at IS NULL
     AND p_inv.reminder_count < coalesce((p_pol ->> 'max_reminders')::int, 1)
     AND coalesce(p_inv.reminded_at, p_inv.sent_at, p_inv.created_at) < now() - make_interval(days => coalesce((p_pol ->> 'remind_after_days')::int, 5))
     AND NOT EXISTS (SELECT 1 FROM email_suppressions s WHERE s.email = lower(p_inv.email))
     AND NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.email) = lower(p_inv.email));
$$;
REVOKE ALL ON FUNCTION public._prospect_remind_eligible(public.prospect_invites, jsonb) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.prospect_campaign_remind(p_campaign uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cp prospect_campaigns%ROWTYPE; c record; v_daily int; v_sent int; v_inv prospect_invites%ROWTYPE; v_r record;
        v_prefix text; v_n int := 0; v_left int := 0;
BEGIN
  IF NOT public.has_capability('send_prospect_invites') THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO cp FROM prospect_campaigns WHERE id = p_campaign;
  IF NOT FOUND THEN RAISE EXCEPTION 'Campaign not found'; END IF;
  IF coalesce(cp.html, '') = '' THEN RAISE EXCEPTION 'This send has no stored e-mail (sent before reminders existed)'; END IF;
  SELECT * INTO c FROM _prospect_send_ctx(cp.lang);
  v_daily := coalesce((c.pol ->> 'daily_limit')::int, 200);
  v_sent := c.sent_today;
  v_prefix := CASE WHEN cp.lang = 'en' THEN coalesce(c.pol ->> 'reminder_prefix_en', 'Reminder: ') ELSE coalesce(c.pol ->> 'reminder_prefix_es', 'Recordatorio: ') END;
  FOR v_inv IN SELECT * FROM prospect_invites WHERE campaign_id = p_campaign ORDER BY created_at LOOP
    IF NOT _prospect_remind_eligible(v_inv, c.pol) THEN CONTINUE; END IF;
    IF v_sent >= v_daily THEN v_left := v_left + 1; CONTINUE; END IF;
    SELECT * INTO v_r FROM _prospect_render(cp.html, v_prefix || cp.subject, v_inv, c.app, c.fn_base, c.cfb);
    PERFORM _prospect_queue(v_inv, v_r.html, v_r.subject, c.fn_base,
                            jsonb_build_object('invite_id', v_inv.id, 'campaign_id', p_campaign, 'reminder', v_inv.reminder_count + 1));
    UPDATE prospect_invites SET reminder_count = reminder_count + 1, reminded_at = now() WHERE id = v_inv.id;
    v_n := v_n + 1; v_sent := v_sent + 1;
  END LOOP;
  UPDATE prospect_campaigns SET reminders_sent = reminders_sent + v_n WHERE id = p_campaign;
  RETURN jsonb_build_object('queued', v_n, 'over_daily_limit', v_left);
END $$;
REVOKE ALL ON FUNCTION public.prospect_campaign_remind(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.prospect_campaign_remind(uuid) TO authenticated;

-- Funnel per campaign (last p_days days).
CREATE OR REPLACE FUNCTION public.prospect_campaign_stats(p_days int DEFAULT 90)
RETURNS TABLE (campaign_id uuid, role text, lang text, subject text, created_at timestamptz, created_by_name text,
               recipients int, skipped int, invited int, sent int, delivered int, opened int, clicked int, registered int,
               unsubscribed int, bounced int, failed int, reminders_sent int, remind_eligible int, has_html boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE pol jsonb;
BEGIN
  IF NOT public.has_capability('send_prospect_invites') THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT coalesce((SELECT value FROM system_settings WHERE key = 'prospect_invite_policy'), '{}'::jsonb) INTO pol;
  RETURN QUERY
  SELECT cp.id, cp.role, cp.lang, cp.subject, cp.created_at, (SELECT u.full_name FROM users u WHERE u.id = cp.created_by),
         cp.recipients, jsonb_array_length(cp.skipped),
         count(i.id)::int,
         count(i.id) FILTER (WHERE i.sent_at IS NOT NULL OR i.status IN ('sent','clicked','registered'))::int,
         count(i.id) FILTER (WHERE i.delivered_at IS NOT NULL)::int,
         count(i.id) FILTER (WHERE i.opened_at IS NOT NULL OR i.clicked_at IS NOT NULL)::int,
         count(i.id) FILTER (WHERE i.clicked_at IS NOT NULL)::int,
         count(i.id) FILTER (WHERE i.registered_at IS NOT NULL)::int,
         count(i.id) FILTER (WHERE i.unsubscribed_at IS NOT NULL OR i.complained_at IS NOT NULL)::int,
         count(i.id) FILTER (WHERE i.bounced_at IS NOT NULL)::int,
         count(i.id) FILTER (WHERE i.status = 'failed' AND i.bounced_at IS NULL)::int,
         cp.reminders_sent,
         count(i.id) FILTER (WHERE _prospect_remind_eligible(i, pol))::int,
         coalesce(cp.html, '') <> ''
    FROM prospect_campaigns cp LEFT JOIN prospect_invites i ON i.campaign_id = cp.id
   WHERE cp.created_at > now() - make_interval(days => greatest(1, least(p_days, 3650)))
   GROUP BY cp.id
   ORDER BY cp.created_at DESC;
END $$;
REVOKE ALL ON FUNCTION public.prospect_campaign_stats(int) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.prospect_campaign_stats(int) TO authenticated;

-- Service side (edge functions): open pixel and provider events (Resend webhook).
CREATE OR REPLACE FUNCTION public.prospect_track_open(p_token text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE prospect_invites SET opened_at = coalesce(opened_at, now()), open_count = open_count + 1 WHERE token = p_token;
$$;

CREATE OR REPLACE FUNCTION public.prospect_provider_event(p_provider_id text, p_type text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o email_outbox%ROWTYPE; v_inv uuid; v_email text;
BEGIN
  SELECT * INTO o FROM email_outbox WHERE provider_id = p_provider_id LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('matched', false); END IF;
  v_email := lower(o.to_email);
  -- Bounces and complaints stop all future invitations to the address, whatever e-mail caused them.
  IF p_type = 'email.bounced' THEN
    INSERT INTO email_suppressions (email, reason, source) VALUES (v_email, 'bounced', o.kind) ON CONFLICT (email) DO NOTHING;
  ELSIF p_type = 'email.complained' THEN
    INSERT INTO email_suppressions (email, reason, source) VALUES (v_email, 'complained', o.kind)
    ON CONFLICT (email) DO UPDATE SET reason = 'complained';
  END IF;
  IF o.kind <> 'prospect_invite' THEN RETURN jsonb_build_object('matched', true, 'kind', o.kind); END IF;
  v_inv := (o.ref ->> 'invite_id')::uuid;
  IF p_type = 'email.delivered' THEN
    UPDATE prospect_invites SET delivered_at = coalesce(delivered_at, now()) WHERE id = v_inv;
  ELSIF p_type = 'email.opened' THEN
    UPDATE prospect_invites SET opened_at = coalesce(opened_at, now()), open_count = open_count + 1 WHERE id = v_inv;
  ELSIF p_type = 'email.clicked' THEN
    UPDATE prospect_invites SET clicked_at = coalesce(clicked_at, now()),
           status = CASE WHEN status IN ('queued','sent') THEN 'clicked' ELSE status END WHERE id = v_inv;
  ELSIF p_type = 'email.bounced' THEN
    UPDATE prospect_invites SET bounced_at = coalesce(bounced_at, now()),
           status = CASE WHEN status IN ('queued','sent') THEN 'failed' ELSE status END WHERE id = v_inv;
  ELSIF p_type = 'email.complained' THEN
    UPDATE prospect_invites SET complained_at = coalesce(complained_at, now()), unsubscribed_at = coalesce(unsubscribed_at, now()),
           status = CASE WHEN status = 'registered' THEN status ELSE 'unsubscribed' END WHERE id = v_inv;
  END IF;
  RETURN jsonb_build_object('matched', true, 'invite_id', v_inv);
END $$;
REVOKE ALL ON FUNCTION public.prospect_track_open(text), public.prospect_provider_event(text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prospect_track_open(text), public.prospect_provider_event(text, text) TO service_role;
