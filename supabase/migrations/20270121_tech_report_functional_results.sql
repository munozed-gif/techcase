-- Functional test results on the technical tests report: checklist answers, incidents, comments, tester, attachments.
ALTER TABLE public.tech_test_reports ADD COLUMN IF NOT EXISTS test_results jsonb;
ALTER TABLE public.tech_test_reports ADD COLUMN IF NOT EXISTS tested_at timestamptz;
ALTER TABLE public.tech_test_reports ADD COLUMN IF NOT EXISTS moved_to_status text;

-- Send with an optional move of the case to another status (e.g. functional_test when no decision is needed).
CREATE OR REPLACE FUNCTION public.tech_report_send_v2(p_id uuid, p_recipients jsonb, p_subject text, p_html text, p_app_url text,
  p_standby boolean, p_comment text, p_to_status text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r tech_test_reports%ROWTYPE; c cases%ROWTYPE; res jsonb; v_moved text;
BEGIN
  SELECT * INTO r FROM tech_test_reports WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Report not found'; END IF;
  IF NOT (public.is_approved_user() AND public.user_can_access_case(r.case_id)) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  res := public.tech_report_send(p_id, p_recipients, p_subject, p_html, p_app_url, p_standby, p_comment);
  IF NOT coalesce(p_standby, false) AND coalesce(btrim(p_to_status), '') <> '' THEN
    SELECT * INTO c FROM cases WHERE id = r.case_id;
    IF c.status::text NOT IN ('standby', 'completed', 'cancelled', 'terminated') AND c.status::text <> p_to_status
       AND EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'case_status' AND e.enumlabel = p_to_status) THEN
      UPDATE cases SET status = p_to_status::case_status, updated_at = now() WHERE id = c.id;
      UPDATE tech_test_reports SET prev_case_status = coalesce(prev_case_status, c.status::text), moved_to_status = p_to_status WHERE id = r.id;
      v_moved := p_to_status;
    END IF;
  END IF;
  RETURN res || jsonb_build_object('moved_to', v_moved);
END $function$;
GRANT EXECUTE ON FUNCTION public.tech_report_send_v2(uuid, jsonb, text, text, text, boolean, text, text) TO authenticated;

-- Results of the functional tests sent from the report link (no login). Can be sent again while the link is valid.
CREATE OR REPLACE FUNCTION public.tech_report_submit_results(p_token text, p_result text, p_items jsonb, p_incidents text,
  p_comment text, p_name text, p_email text, p_files jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r tech_test_reports%ROWTYPE; c cases%ROWTYPE; v_items jsonb := '[]'::jsonb; v_files jsonb := '[]'::jsonb; x jsonb; v_label text; v_body text; u record; v_fail int := 0;
BEGIN
  SELECT * INTO r FROM tech_test_reports WHERE token::text = p_token;
  IF NOT FOUND OR r.status = 'revoked' THEN RAISE EXCEPTION 'Link not found' USING errcode = '42501'; END IF;
  IF r.expires_at < now() THEN RAISE EXCEPTION 'This link has expired' USING errcode = '42501'; END IF;
  IF r.status NOT IN ('sent', 'decided') THEN RAISE EXCEPTION 'This report has not been sent yet' USING errcode = '42501'; END IF;
  IF coalesce(btrim(p_name), '') = '' THEN RAISE EXCEPTION 'Your name is required' USING errcode = '22023'; END IF;
  IF lower(btrim(coalesce(p_email, ''))) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'A valid e-mail is required' USING errcode = '22023'; END IF;
  IF p_result NOT IN ('ok', 'incidents', 'failed') THEN RAISE EXCEPTION 'Choose the result of the tests' USING errcode = '22023'; END IF;
  IF jsonb_typeof(p_items) = 'array' THEN
    FOR x IN SELECT * FROM jsonb_array_elements(p_items) LIMIT 60 LOOP
      IF coalesce(x ->> 'result', '') NOT IN ('ok', 'fail', 'na') THEN RAISE EXCEPTION 'Answer every point of the checklist' USING errcode = '22023'; END IF;
      IF x ->> 'result' = 'fail' AND coalesce(btrim(x ->> 'comment'), '') = '' THEN RAISE EXCEPTION 'Explain each point that is not satisfactory' USING errcode = '22023'; END IF;
      IF x ->> 'result' = 'fail' THEN v_fail := v_fail + 1; END IF;
      v_items := v_items || jsonb_build_object('id', left(coalesce(x ->> 'id', ''), 40), 'item', left(coalesce(x ->> 'item', ''), 500),
                   'result', x ->> 'result', 'comment', left(coalesce(x ->> 'comment', ''), 2000));
    END LOOP;
  END IF;
  IF p_result <> 'ok' AND coalesce(btrim(p_incidents), '') = '' AND v_fail = 0 THEN
    RAISE EXCEPTION 'Describe the incidents' USING errcode = '22023';
  END IF;
  -- Only files uploaded under this report's folder.
  IF jsonb_typeof(p_files) = 'array' THEN
    FOR x IN SELECT * FROM jsonb_array_elements(p_files) LIMIT 10 LOOP
      IF split_part(coalesce(x ->> 'path', ''), '/', 1) = r.token::text
         AND EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'tech-report-files' AND o.name = x ->> 'path') THEN
        v_files := v_files || jsonb_build_object('path', x ->> 'path', 'name', left(coalesce(x ->> 'name', ''), 200), 'size', (x ->> 'size')::bigint);
      END IF;
    END LOOP;
  END IF;
  UPDATE tech_test_reports SET tested_at = now(),
    test_results = jsonb_build_object('result', p_result, 'items', v_items, 'incidents', left(coalesce(p_incidents, ''), 6000),
      'comment', left(coalesce(p_comment, ''), 6000), 'name', left(btrim(p_name), 200), 'email', left(lower(btrim(p_email)), 200),
      'files', v_files, 'at', now(), 'previous', CASE WHEN r.test_results IS NULL THEN NULL ELSE r.test_results - 'previous' END)
   WHERE id = r.id;
  SELECT * INTO c FROM cases WHERE id = r.case_id;
  v_label := CASE p_result WHEN 'ok' THEN 'satisfactorias' WHEN 'incidents' THEN 'con incidencias' ELSE 'no satisfactorias' END;
  v_body := 'Resultado de las pruebas funcionales: ' || v_label || ' — ' || btrim(p_name) || ' (' || lower(btrim(p_email)) || ')'
    || CASE WHEN v_fail > 0 THEN E'\nPuntos no satisfactorios: ' || v_fail ELSE '' END
    || CASE WHEN coalesce(btrim(p_incidents), '') <> '' THEN E'\nIncidencias: ' || btrim(p_incidents) ELSE '' END
    || CASE WHEN coalesce(btrim(p_comment), '') <> '' THEN E'\nComentarios: ' || btrim(p_comment) ELSE '' END
    || CASE WHEN jsonb_array_length(v_files) > 0 THEN E'\nAdjuntos: ' || jsonb_array_length(v_files) ELSE '' END;
  IF r.created_by IS NOT NULL THEN
    INSERT INTO case_comments (case_id, author_id, body, hours_logged, is_internal) VALUES (c.id, r.created_by, v_body, 0, false);
  END IF;
  FOR u IN SELECT DISTINCT x2.uid FROM (
      SELECT c.manager_id AS uid UNION SELECT r.created_by
      UNION SELECT ca.consultant_id FROM case_assignments ca WHERE ca.case_id = c.id AND coalesce(ca.is_active, true)) x2
    WHERE x2.uid IS NOT NULL LOOP
    INSERT INTO notifications (user_id, type, title, body, payload, event_type, case_id)
    VALUES (u.uid, 'case', 'Pruebas funcionales ' || v_label || ': ' || coalesce(to_jsonb(c) ->> 'case_ref', c.title), v_body,
            jsonb_build_object('case_id', c.id, 'report_id', r.id), 'tech_report', c.id);
  END LOOP;
  RETURN jsonb_build_object('ok', true);
END $function$;
GRANT EXECUTE ON FUNCTION public.tech_report_submit_results(text, text, jsonb, text, text, text, text, jsonb) TO anon, authenticated;

-- The report page also returns the results already sent.
CREATE OR REPLACE FUNCTION public.tech_report_by_token(p_token text)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'id', r.id, 'status', r.status, 'content', r.content, 'decision', r.decision, 'platform', r.platform,
    'sent_at', r.sent_at, 'decided_at', r.decided_at, 'expires_at', r.expires_at, 'expired', r.expires_at < now(),
    'prev_case_status', r.prev_case_status, 'test_results', r.test_results - 'previous', 'tested_at', r.tested_at,
    'visited_statuses', (SELECT jsonb_agg(DISTINCT s) FROM (
        SELECT a.old_value ->> 'status' AS s FROM audit_logs a
         WHERE a.entity_type = 'case' AND a.entity_id = c.id::text AND a.event_type IN ('case.status_changed', 'case.reopened')
        UNION SELECT a.new_value ->> 'status' FROM audit_logs a
         WHERE a.entity_type = 'case' AND a.entity_id = c.id::text AND a.event_type IN ('case.status_changed', 'case.reopened')
        UNION SELECT c.status::text UNION SELECT r.prev_case_status
        UNION SELECT CASE WHEN r.standby_applied THEN 'standby' END) v WHERE s IS NOT NULL),
    'case_ref', to_jsonb(c) ->> 'case_ref', 'case_title', c.title, 'case_status', c.status, 'priority', c.priority,
    'area_sap', c.area_sap, 'case_created_at', c.created_at, 'due_date', c.due_date,
    'project', (SELECT p.name FROM projects p WHERE p.id = c.project_id),
    'consultants', (SELECT jsonb_agg(u.full_name ORDER BY u.full_name) FROM case_assignments ca JOIN users u ON u.id = ca.consultant_id
                     WHERE ca.case_id = c.id AND coalesce(ca.is_active, true)),
    'creator_name', (SELECT u.full_name FROM users u WHERE u.id = r.created_by),
    'can_full', auth.uid() IS NOT NULL AND (auth.uid() = c.created_by OR auth.uid() = c.manager_id
                OR EXISTS (SELECT 1 FROM users u WHERE u.id = auth.uid() AND u.role = 'admin')))
  FROM tech_test_reports r JOIN cases c ON c.id = r.case_id
  WHERE r.token::text = p_token AND r.status <> 'revoked'
  LIMIT 1;
$function$;

-- Attachments of the functional tests: private bucket, one folder per report token.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('tech-report-files', 'tech-report-files', false, 10485760,
  ARRAY['image/png','image/jpeg','image/gif','image/webp','application/pdf','text/plain','text/csv',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/msword',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.tech_report_upload_ok(p_folder text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM tech_test_reports r WHERE r.token::text = p_folder AND r.status IN ('sent', 'decided') AND r.expires_at > now());
$function$;
CREATE OR REPLACE FUNCTION public.tech_report_file_access(p_folder text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT public.is_approved_user() AND EXISTS (SELECT 1 FROM tech_test_reports r WHERE r.token::text = p_folder AND public.user_can_access_case(r.case_id));
$function$;
GRANT EXECUTE ON FUNCTION public.tech_report_upload_ok(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tech_report_file_access(text) TO authenticated;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'tech_report_files_upload') THEN
    CREATE POLICY tech_report_files_upload ON storage.objects FOR INSERT TO anon, authenticated
      WITH CHECK (bucket_id = 'tech-report-files' AND public.tech_report_upload_ok((storage.foldername(name))[1]));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'tech_report_files_read') THEN
    CREATE POLICY tech_report_files_read ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id = 'tech-report-files' AND public.tech_report_file_access((storage.foldername(name))[1]));
  END IF;
END $$;
