-- Project / customer status links: the activities of one case of the link, with their billable and total hours logged,
-- so the page can show the progress per phase with the activity detail like the case's Status tab. Only for a case
-- of a valid (not revoked, not expired) link.
create or replace function public.status_case_activities_by_token(p_token text, p_case uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not exists (select 1 from project_status_links l where l.token::text = p_token and l.status <> 'revoked' and l.expires_at > now() and p_case = any(l.case_ids))
     and not exists (select 1 from customer_status_links l where l.token::text = p_token and l.status <> 'revoked' and l.expires_at > now() and p_case = any(l.case_ids)) then
    return null;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'no', a.task_no, 'title', a.title, 'phase', a.phase, 'status', a.status,
             'est_hours', case when a.customer_run then null else a.est_hours end, 'progress', a.progress_pct,
             'customer_run', a.customer_run, 'test_outcome', a.test_outcome,
             'billable', (select coalesce(sum(t.hours), 0) from time_entries t where t.activity_id = a.id and coalesce(t.is_billable, true)),
             'logged', (select coalesce(sum(t.hours), 0) from time_entries t where t.activity_id = a.id))
           order by a.task_no, a.sort_order)
      from case_activities a
     where a.case_id = p_case
       and (coalesce(a.status, '') not in ('superseded', 'cancelled')
            or (not a.customer_run and exists (select 1 from time_entries t where t.activity_id = a.id and coalesce(t.is_billable, true) and t.hours > 0)))), '[]'::jsonb);
end $$;
revoke execute on function public.status_case_activities_by_token(text, uuid) from public;
grant execute on function public.status_case_activities_by_token(text, uuid) to anon, authenticated, service_role;
