-- Job title of a person (asked in the short welcome of people invited to a customer).
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS job_title text;
