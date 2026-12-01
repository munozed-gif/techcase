-- Plan versions: each activity remembers the spec version it was planned from. When a reopened spec is approved
-- again and its plan confirmed, the activities of the previous version are closed as 'superseded' (kept with their
-- hours and time entries, out of the progress and planned hours of the current plan). No DROP / DELETE.
ALTER TABLE public.case_activities ADD COLUMN IF NOT EXISTS plan_version      int;
ALTER TABLE public.case_activities ADD COLUMN IF NOT EXISTS superseded_at     timestamptz;
ALTER TABLE public.case_activities ADD COLUMN IF NOT EXISTS superseded_reason text;
ALTER TABLE public.case_activities ADD COLUMN IF NOT EXISTS superseded_by     uuid;
