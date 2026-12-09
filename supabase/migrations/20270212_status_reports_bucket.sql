-- Excel reports in the customer's format attached to a status link: kept in a private bucket. The team uploads them;
-- the customer downloads them only through the status-report-file function, while the status link is valid.
insert into storage.buckets (id, name, public) values ('status-reports', 'status-reports', false) on conflict (id) do nothing;

create policy status_reports_team_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'status-reports' and (select public.is_approved_user()));
create policy status_reports_team_read on storage.objects for select to authenticated
  using (bucket_id = 'status-reports' and (select public.is_approved_user()));
