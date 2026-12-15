-- Capability-based policies (has_capability) are global. Most case tables already carry restrictive zz_sec_case_*
-- policies requiring access to the case; case_assignments and time_logs did not. Add them.
-- case_assignments: writes need access to the case (reads stay as they are: the Arena shows assignment state).
DROP POLICY IF EXISTS zz_sec_case_insert ON public.case_assignments;
CREATE POLICY zz_sec_case_insert ON public.case_assignments AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (case_id IS NULL OR public.user_can_access_case(case_id));
DROP POLICY IF EXISTS zz_sec_case_update ON public.case_assignments;
CREATE POLICY zz_sec_case_update ON public.case_assignments AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (case_id IS NULL OR public.user_can_access_case(case_id))
  WITH CHECK (case_id IS NULL OR public.user_can_access_case(case_id));
DROP POLICY IF EXISTS zz_sec_case_delete ON public.case_assignments;
CREATE POLICY zz_sec_case_delete ON public.case_assignments AS RESTRICTIVE FOR DELETE TO authenticated
  USING (case_id IS NULL OR public.user_can_access_case(case_id));
-- time_logs: own logs always; others only on cases the person can access (read and write).
DROP POLICY IF EXISTS zz_sec_case_access ON public.time_logs;
CREATE POLICY zz_sec_case_access ON public.time_logs AS RESTRICTIVE FOR ALL TO authenticated
  USING (user_id = auth.uid() OR case_id IS NULL OR public.user_can_access_case(case_id))
  WITH CHECK (user_id = auth.uid() OR case_id IS NULL OR public.user_can_access_case(case_id));
