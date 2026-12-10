-- Objects each case wrote to SAP (from the write tickets), for the reuse analysis. Admin only.
create or replace function public.case_built_objects()
returns table(case_id uuid, object_name text, last_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(public.get_my_role(), '') <> 'admin' then raise exception 'admin only'; end if;
  return query
    select t.case_id, upper(t.object_name), max(t.created_at)
    from sap_action_tickets t
    where t.case_id is not null and t.object_name is not null and coalesce(t.action, '') not ilike '%delete%'
    group by 1, 2;
end $$;
revoke all on function public.case_built_objects() from public, anon;
grant execute on function public.case_built_objects() to authenticated;
