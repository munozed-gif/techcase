-- Effective role per case on the server too (mirror of src/hooks/useCaseRole.js): inside a case of a partner the
-- role-permission matrix is evaluated with the person's role in that partner (owner/admin → project_manager,
-- area_leader, project_manager, consultant, viewer → final_user). Platform staff (admin / manager) keep theirs.
-- These policies only ADD rights on cases the person can already access (user_can_access_case); the existing
-- platform-role policies stay as they are.
CREATE OR REPLACE FUNCTION public.case_effective_role(p_case uuid, u uuid DEFAULT auth.uid())
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (SELECT role::text AS r FROM users WHERE id = u),
       pr AS (SELECT m.role FROM cases c JOIN partner_members m ON m.partner_id = c.partner_id AND m.user_id = u
               JOIN partners p ON p.id = c.partner_id AND p.status = 'approved'
              WHERE c.id = p_case)
  SELECT CASE
    WHEN (SELECT r FROM me) IN ('admin', 'manager') THEN (SELECT r FROM me)
    WHEN (SELECT role FROM pr) IS NOT NULL THEN
      CASE (SELECT role FROM pr) WHEN 'owner' THEN 'project_manager' WHEN 'admin' THEN 'project_manager'
                                 WHEN 'viewer' THEN 'final_user' ELSE (SELECT role FROM pr) END
    ELSE (SELECT r FROM me) END;
$$;

CREATE OR REPLACE FUNCTION public.has_case_capability(p_case uuid, p_cap text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_role text; v_row jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_case IS NULL THEN RETURN false; END IF;
  v_role := public.case_effective_role(p_case, auth.uid());
  IF v_role IS NULL THEN RETURN false; END IF;
  IF v_role = 'admin' THEN RETURN true; END IF;
  SELECT value -> p_cap INTO v_row FROM system_settings WHERE key = 'role_permissions';
  RETURN coalesce((v_row ->> v_role)::boolean, (role_permission_defaults() -> p_cap ->> v_role)::boolean, false)
     AND public.user_can_access_case(p_case);
END $$;
REVOKE ALL ON FUNCTION public.case_effective_role(uuid, uuid), public.has_case_capability(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.case_effective_role(uuid, uuid), public.has_case_capability(uuid, text) TO authenticated;

DROP POLICY IF EXISTS cact_write_case_role ON public.case_activities;
CREATE POLICY cact_write_case_role ON public.case_activities FOR ALL TO authenticated
  USING (public.has_case_capability(case_id, 'add_activities')) WITH CHECK (public.has_case_capability(case_id, 'add_activities'));
DROP POLICY IF EXISTS ca_write_case_role ON public.case_assignments;
CREATE POLICY ca_write_case_role ON public.case_assignments FOR ALL TO authenticated
  USING (public.has_case_capability(case_id, 'manage_case_consultants')) WITH CHECK (public.has_case_capability(case_id, 'manage_case_consultants'));
DROP POLICY IF EXISTS cm_write_case_role ON public.case_milestones;
CREATE POLICY cm_write_case_role ON public.case_milestones FOR ALL TO authenticated
  USING (public.has_case_capability(case_id, 'manage_milestones')) WITH CHECK (public.has_case_capability(case_id, 'manage_milestones'));
DROP POLICY IF EXISTS cdp_write_case_role ON public.case_dev_plans;
CREATE POLICY cdp_write_case_role ON public.case_dev_plans FOR ALL TO authenticated
  USING (public.has_case_capability(case_id, 'generate_dev_plan') OR public.has_case_capability(case_id, 'add_activities'))
  WITH CHECK (public.has_case_capability(case_id, 'generate_dev_plan') OR public.has_case_capability(case_id, 'add_activities'));
DROP POLICY IF EXISTS cdoc_delete_case_role ON public.case_documents;
CREATE POLICY cdoc_delete_case_role ON public.case_documents FOR DELETE TO authenticated
  USING (public.has_case_capability(case_id, 'delete_docs'));
DROP POLICY IF EXISTS cf_delete_case_role ON public.case_files;
CREATE POLICY cf_delete_case_role ON public.case_files FOR DELETE TO authenticated
  USING (public.has_case_capability(case_id, 'delete_docs'));
DROP POLICY IF EXISTS cases_update_case_role ON public.cases;
CREATE POLICY cases_update_case_role ON public.cases FOR UPDATE TO authenticated
  USING (public.has_case_capability(id, 'bulk_edit_cases') OR public.has_case_capability(id, 'move_kanban_cards'))
  WITH CHECK (public.has_case_capability(id, 'bulk_edit_cases') OR public.has_case_capability(id, 'move_kanban_cards'));
