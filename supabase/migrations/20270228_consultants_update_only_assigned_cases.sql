-- Consultants (platform role 'consultant') could update ANY case without client_id — and they see every public
-- (Arena) case, so in practice cases of any partner. Now a consultant updates only the cases they are assigned to
-- (or created). Internal consultants and platform project managers (staff) keep their previous rights.
DROP POLICY IF EXISTS consultant_can_update_assigned_cases ON public.cases;
CREATE POLICY consultant_can_update_assigned_cases ON public.cases FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM case_assignments ca WHERE ca.case_id = cases.id AND ca.consultant_id = auth.uid())
         OR cases.created_by = auth.uid()
         OR (cases.client_id IS NULL AND EXISTS (SELECT 1 FROM users
               WHERE users.id = auth.uid() AND users.role = ANY (ARRAY['internal_consultant', 'project_manager']))));
