-- Standby: the case keeps the reason and the detail chosen in the Standby dialog (Case detail → Standby).
-- The dialog has always sent these two fields with the status change; without the columns the update failed.
alter table public.cases add column if not exists standby_reason text;
alter table public.cases add column if not exists standby_notes text;
notify pgrst, 'reload schema';
