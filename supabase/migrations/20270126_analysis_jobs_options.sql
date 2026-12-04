-- Options of a queued analysis, e.g. {"reopen_spec": true}: reopen the approved spec as a new version before the
-- analysis (the admin "Reopen spec" action; the approved version is kept in Documents, the case stage does not change).
alter table public.analysis_jobs add column if not exists options jsonb not null default '{}'::jsonb;
