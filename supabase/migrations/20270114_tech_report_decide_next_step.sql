-- Customer decision on a technical tests report: the case comment states the next step (update the specification
-- with the chosen alternative, check it in the system and estimate the effort). No DROP / DELETE.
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
            || CASE WHEN coalesce(btrim(p_comment), '') <> '' THEN E'\nComentario: ' || btrim(p_comment) ELSE '' END
            || E'\nSiguiente paso: actualizar la especificación con la alternativa elegida, comprobarla en el sistema y estimar el esfuerzo.';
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
