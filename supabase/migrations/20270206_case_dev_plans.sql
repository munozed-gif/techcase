-- Development plan document of a case, kept in the case like the specification: the narrative (markdown) and
-- the activities it was confirmed with, one row per plan version. The page and its PDF are built from this row
-- when someone asks for them (Activities tab → Plan), instead of uploading an HTML file to the documents.
CREATE TABLE IF NOT EXISTS public.case_dev_plans (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id       uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  plan_version  int,
  spec_key      text,
  lang          text,
  markdown      text,
  items         jsonb NOT NULL DEFAULT '[]'::jsonb,   -- confirmed activities: title, description, acceptance_criteria, phase, est_hours, est_hours_manual, impl_mode, seniority
  totals        jsonb,                                -- { manual, arena, saved }
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS case_dev_plans_case_idx ON public.case_dev_plans (case_id, created_at DESC);

ALTER TABLE public.case_dev_plans ENABLE ROW LEVEL SECURITY;

-- Same access as the case activities: anyone who can open the case reads it; staff who plan write it.
DROP POLICY IF EXISTS cdp_read ON public.case_dev_plans;
CREATE POLICY cdp_read ON public.case_dev_plans FOR SELECT USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS cdp_write_staff ON public.case_dev_plans;
CREATE POLICY cdp_write_staff ON public.case_dev_plans FOR ALL
  USING (has_capability('generate_dev_plan') OR has_capability('add_activities'))
  WITH CHECK (has_capability('generate_dev_plan') OR has_capability('add_activities'));
DROP POLICY IF EXISTS zz_sec_approved_only ON public.case_dev_plans;
CREATE POLICY zz_sec_approved_only ON public.case_dev_plans AS RESTRICTIVE FOR ALL
  USING ((SELECT is_approved_user())) WITH CHECK ((SELECT is_approved_user()));
DROP POLICY IF EXISTS zz_sec_case_access ON public.case_dev_plans;
CREATE POLICY zz_sec_case_access ON public.case_dev_plans AS RESTRICTIVE FOR ALL
  USING (user_can_access_case(case_id)) WITH CHECK (user_can_access_case(case_id));
