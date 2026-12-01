-- Technical tests report: test e-mail to the signed-in user only. The report stays a draft (or as it is), the case
-- status is not changed and no comment is added; the link opens the report as a preview. No DROP / DELETE.
CREATE OR REPLACE FUNCTION public.tech_report_send_test(p_id uuid, p_subject text, p_html text, p_app_url text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r tech_test_reports%ROWTYPE; v_email text; v_name text; v_url text;
BEGIN
  SELECT * INTO r FROM tech_test_reports WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Report not found'; END IF;
  IF NOT (public.is_approved_user() AND public.user_can_access_case(r.case_id)) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT lower(btrim(u.email)), u.full_name INTO v_email, v_name FROM users u WHERE u.id = auth.uid();
  IF coalesce(v_email, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Your user has no valid e-mail'; END IF;
  IF coalesce(p_html, '') = '' THEN RAISE EXCEPTION 'Empty e-mail'; END IF;
  v_url := rtrim(coalesce(NULLIF(p_app_url, ''), 'https://www.arenasolutionsplatform.com'), '/') || '/tech-report/' || r.token;
  INSERT INTO email_outbox (to_email, subject, title, body_html, html_full, kind, ref)
  VALUES (v_email, left('[Prueba] ' || coalesce(NULLIF(p_subject, ''), 'Informe de pruebas técnicas'), 250), p_subject, '',
          replace(replace(p_html, '{{report_url}}', v_url), '{{name}}', _html_esc(coalesce(v_name, ''))),
          'tech_report_test', jsonb_build_object('report_id', r.id, 'case_id', r.case_id, 'test', true));
  RETURN jsonb_build_object('ok', true, 'email', v_email, 'url', v_url);
END $$;
REVOKE ALL ON FUNCTION public.tech_report_send_test(uuid, text, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.tech_report_send_test(uuid, text, text, text) TO authenticated;
