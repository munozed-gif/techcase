-- Where an activity's Arena hours come from: 'spec' when they are the Arena hours written in the approved
-- specification (the development plan aligned with it). A recalculation of the Arena estimate (Recalculate
-- button, or a new assigned consultant's seniority) keeps those hours; other activities are recalculated.
ALTER TABLE public.case_activities ADD COLUMN IF NOT EXISTS arena_source text;
