-- Technical tests report: the consultant sends the conclusions of the technical tests to the customer by link
-- (/tech-report/:token, no login). When there are alternatives the customer chooses one; while the decision is
-- pending the case is on standby (with a comment), and the decision takes it back to its previous status.
-- No DROP / DELETE.

CREATE TABLE IF NOT EXISTS public.tech_test_reports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token            uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  case_id          uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  run_id           text,
  content          jsonb NOT NULL DEFAULT '{}'::jsonb,   -- summary, dev_status, alternatives, discarded, pending, run snapshot
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','decided','revoked')),
  recipients       jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{ name, email, role }]
  decision         jsonb,                                -- { alternative_id, title, comment, name, email, at }
  prev_case_status text,
  standby_applied  boolean NOT NULL DEFAULT false,
  platform         jsonb,
  created_by       uuid DEFAULT auth.uid(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz,
  decided_at       timestamptz,
  expires_at       timestamptz NOT NULL DEFAULT (now() + interval '30 days')
);
CREATE INDEX IF NOT EXISTS tech_test_reports_case_idx ON public.tech_test_reports(case_id, created_at DESC);
ALTER TABLE public.tech_test_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tech_test_reports FROM anon;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='tech_test_reports' AND policyname='ttr_case_team') THEN
    CREATE POLICY ttr_case_team ON public.tech_test_reports FOR ALL TO authenticated
      USING ((SELECT public.is_approved_user()) AND public.user_can_access_case(case_id))
      WITH CHECK ((SELECT public.is_approved_user()) AND public.user_can_access_case(case_id));
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON public.tech_test_reports TO authenticated;

-- Customer page: the report by its token (drafts too, for the consultant's preview).
CREATE OR REPLACE FUNCTION public.tech_report_by_token(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', r.id, 'status', r.status, 'content', r.content, 'decision', r.decision, 'platform', r.platform,
    'sent_at', r.sent_at, 'decided_at', r.decided_at, 'expires_at', r.expires_at, 'expired', r.expires_at < now(),
    'case_ref', to_jsonb(c) ->> 'case_ref', 'case_title', c.title,
    'project', (SELECT p.name FROM projects p WHERE p.id = c.project_id),
    'creator_name', (SELECT u.full_name FROM users u WHERE u.id = r.created_by))
  FROM tech_test_reports r JOIN cases c ON c.id = r.case_id
  WHERE r.token::text = p_token AND r.status <> 'revoked'
  LIMIT 1;
$$;

-- Send: e-mails to the recipients (p_html = the complete e-mail with {{report_url}}), the case on standby with a
-- comment when the report asks for a decision. Case team only.
CREATE OR REPLACE FUNCTION public.tech_report_send(p_id uuid, p_recipients jsonb, p_subject text, p_html text,
                                                  p_app_url text, p_standby boolean, p_comment text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r tech_test_reports%ROWTYPE; c cases%ROWTYPE; x jsonb; v_email text; v_n int := 0; v_url text; v_prev text;
BEGIN
  SELECT * INTO r FROM tech_test_reports WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Report not found'; END IF;
  IF NOT (public.is_approved_user() AND public.user_can_access_case(r.case_id)) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF r.status NOT IN ('draft','sent') THEN RAISE EXCEPTION 'This report was already decided or revoked'; END IF;
  SELECT * INTO c FROM cases WHERE id = r.case_id;
  v_url := rtrim(coalesce(NULLIF(p_app_url, ''), 'https://www.arenasolutionsplatform.com'), '/') || '/tech-report/' || r.token;
  IF jsonb_typeof(p_recipients) = 'array' AND coalesce(p_html, '') <> '' THEN
    FOR x IN SELECT * FROM jsonb_array_elements(p_recipients) LOOP
      v_email := lower(btrim(coalesce(x ->> 'email', '')));
      IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN CONTINUE; END IF;
      INSERT INTO email_outbox (to_email, subject, title, body_html, html_full, kind, ref)
      VALUES (v_email, left(coalesce(NULLIF(p_subject, ''), 'Informe de pruebas técnicas'), 250), p_subject, '',
              replace(replace(p_html, '{{report_url}}', v_url), '{{name}}', _html_esc(coalesce(NULLIF(btrim(x ->> 'name'), ''), ''))),
              'tech_report', jsonb_build_object('report_id', r.id, 'case_id', r.case_id));
      v_n := v_n + 1;
    END LOOP;
  END IF;
  v_prev := r.prev_case_status;
  IF p_standby AND NOT r.standby_applied AND c.status NOT IN ('standby','completed','cancelled') THEN
    v_prev := c.status;
    UPDATE cases SET status = 'standby', updated_at = now() WHERE id = c.id;
  END IF;
  IF coalesce(btrim(p_comment), '') <> '' AND auth.uid() IS NOT NULL THEN
    INSERT INTO case_comments (case_id, author_id, body, hours_logged, is_internal) VALUES (c.id, auth.uid(), p_comment, 0, false);
  END IF;
  UPDATE tech_test_reports SET status = 'sent', recipients = coalesce(p_recipients, '[]'::jsonb), sent_at = now(),
         prev_case_status = v_prev, standby_applied = standby_applied OR (p_standby AND v_prev IS NOT NULL)
   WHERE id = r.id;
  RETURN jsonb_build_object('ok', true, 'emails', v_n, 'url', v_url);
END $$;
REVOKE ALL ON FUNCTION public.tech_report_send(uuid, jsonb, text, text, text, boolean, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.tech_report_send(uuid, jsonb, text, text, text, boolean, text) TO authenticated;

-- Customer decision (no login): records it, comments the case, notifies the team, ends the standby.
CREATE OR REPLACE FUNCTION public.tech_report_decide(p_token text, p_alternative text, p_comment text, p_name text, p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r tech_test_reports%ROWTYPE; c cases%ROWTYPE; v_alt jsonb; v_title text; v_body text; u record;
BEGIN
  SELECT * INTO r FROM tech_test_reports WHERE token::text = p_token;
  IF NOT FOUND OR r.status = 'revoked' THEN RAISE EXCEPTION 'Link not found' USING errcode = '42501'; END IF;
  IF r.expires_at < now() THEN RAISE EXCEPTION 'This link has expired' USING errcode = '42501'; END IF;
  IF r.status = 'decided' THEN RAISE EXCEPTION 'The decision was already sent' USING errcode = '42501'; END IF;
  IF r.status <> 'sent' THEN RAISE EXCEPTION 'This report has not been sent yet' USING errcode = '42501'; END IF;
  IF coalesce(btrim(p_name), '') = '' THEN RAISE EXCEPTION 'Your name is required' USING errcode = '22023'; END IF;
  SELECT a INTO v_alt FROM jsonb_array_elements(coalesce(r.content -> 'alternatives', '[]'::jsonb)) a WHERE a ->> 'id' = p_alternative LIMIT 1;
  IF jsonb_array_length(coalesce(r.content -> 'alternatives', '[]'::jsonb)) > 0 AND v_alt IS NULL THEN
    RAISE EXCEPTION 'Choose one of the alternatives' USING errcode = '22023';
  END IF;
  v_title := coalesce(v_alt ->> 'title', 'Informe recibido');
  UPDATE tech_test_reports SET status = 'decided', decided_at = now(),
         decision = jsonb_build_object('alternative_id', p_alternative, 'title', v_title, 'comment', left(coalesce(p_comment, ''), 4000),
                                       'name', left(btrim(p_name), 200), 'email', left(coalesce(btrim(p_email), ''), 200), 'at', now())
   WHERE id = r.id;
  SELECT * INTO c FROM cases WHERE id = r.case_id;
  v_body := 'Decisión del cliente sobre el informe de pruebas técnicas: ' || v_title || ' — ' || btrim(p_name)
            || CASE WHEN coalesce(btrim(p_comment), '') <> '' THEN E'\nComentario: ' || btrim(p_comment) ELSE '' END;
  IF r.created_by IS NOT NULL THEN
    INSERT INTO case_comments (case_id, author_id, body, hours_logged, is_internal) VALUES (c.id, r.created_by, v_body, 0, false);
  END IF;
  IF r.standby_applied AND c.status = 'standby' THEN
    UPDATE cases SET status = coalesce(NULLIF(r.prev_case_status, ''), 'in_progress'), updated_at = now() WHERE id = c.id;
  END IF;
  FOR u IN SELECT DISTINCT x.uid FROM (
      SELECT c.manager_id AS uid UNION SELECT r.created_by
      UNION SELECT ca.consultant_id FROM case_assignments ca WHERE ca.case_id = c.id AND coalesce(ca.is_active, true)) x
    WHERE x.uid IS NOT NULL LOOP
    INSERT INTO notifications (user_id, type, title, body, payload, event_type, case_id)
    VALUES (u.uid, 'case', 'Decisión del cliente: ' || coalesce(to_jsonb(c) ->> 'case_ref', c.title), v_body,
            jsonb_build_object('case_id', c.id, 'report_id', r.id), 'tech_report', c.id);
  END LOOP;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.tech_report_by_token(text), public.tech_report_decide(text, text, text, text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.tech_report_by_token(text), public.tech_report_decide(text, text, text, text, text) TO anon, authenticated;
