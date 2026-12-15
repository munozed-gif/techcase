-- "Public" cases (is_public) are published to the Arena so consultants can apply. People on the customer side
-- (key_user, final_user, invited_client, client) must not see other customers' / other projects' cases through it:
-- they see only their own cases, the ones they work on, and their customer's assigned projects (cases_partner_read).
DROP POLICY IF EXISTS cases_select ON public.cases;
CREATE POLICY cases_select ON public.cases FOR SELECT TO authenticated
  USING (((is_public = true) AND get_my_role() <> ALL (ARRAY['key_user', 'final_user', 'invited_client', 'client']))
         OR (client_id = auth.uid()) OR (created_by = auth.uid()) OR (manager_id = auth.uid())
         OR (area_leader_id = auth.uid()) OR (head_hunter_id = auth.uid()) OR (reviewer_user_id = auth.uid())
         OR EXISTS (SELECT 1 FROM case_assignments ca WHERE ca.case_id = cases.id AND ca.consultant_id = auth.uid())
         OR EXISTS (SELECT 1 FROM case_key_users k WHERE k.case_id = cases.id AND k.user_id = auth.uid())
         OR ((project_id IS NOT NULL) AND user_owns_project(project_id))
         OR (get_my_role() = ANY (ARRAY['admin', 'manager', 'project_manager', 'dispatch'])));
