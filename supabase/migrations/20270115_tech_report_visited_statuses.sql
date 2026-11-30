-- Technical tests report page: visited_statuses = the statuses the case has been in (from its status changes in
-- audit_logs, plus the current one and the one before a standby), so the roadmap shows detour stages such as
-- "Returned" or "Standby" only when the case went through them. No DROP / DELETE.
CREATE OR REPLACE FUNCTION public.tech_report_by_token(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', r.id, 'status', r.status, 'content', r.content, 'decision', r.decision, 'platform', r.platform,
    'sent_at', r.sent_at, 'decided_at', r.decided_at, 'expires_at', r.expires_at, 'expired', r.expires_at < now(),
    'prev_case_status', r.prev_case_status,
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
$$;
