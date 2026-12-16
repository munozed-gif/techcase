-- Case status report: what is still to bill and the projection at close, by object of the approved proposal.
-- notes.billingPlan = { approved, groups: [{ label, approved, tasks: [task_no] }] } (hours of the approved proposal per
-- object and the plan activities of each). Per object: billable up to its approved hours (a delivered object is billed in
-- full); an object whose activities are all done by the customer's team (customer_run) is not billed. Additional objects
-- are not billable and are not in any group. Only totals are returned (the customer sees no breakdown).
create or replace function public.case_billing_by_token(p_token text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_case uuid; v_plan jsonb; r jsonb;
begin
  select l.case_id into v_case from case_hours_links l where l.token::text = p_token and l.status <> 'revoked' and l.expires_at > now();
  if v_case is null then return null; end if;
  select s.notes::jsonb -> 'billingPlan' into v_plan from case_specifications s where s.case_id = v_case order by s.created_at desc limit 1;
  if v_plan is null or jsonb_typeof(v_plan -> 'groups') <> 'array' then return null; end if;
  with g as (
    select (x ->> 'approved')::numeric as approved,
           array(select jsonb_array_elements_text(x -> 'tasks')::int) as tasks
      from jsonb_array_elements(v_plan -> 'groups') x
  ), gv as (
    select g.approved,
           -- billable hours logged on the object's activities (capped at what was approved for it)
           (select coalesce(sum(t.hours), 0) from time_entries t join case_activities a on a.id = t.activity_id
             where a.case_id = v_case and a.task_no = any(g.tasks) and coalesce(t.is_billable, true)) as billed,
           -- the customer's team does every activity of the object: not billed
           coalesce((select bool_and(coalesce(a.customer_run, false)) from case_activities a
                      where a.case_id = v_case and a.task_no = any(g.tasks)), false) as customer
      from g
  )
  select jsonb_build_object(
           'approved', (v_plan ->> 'approved')::numeric,
           'billed', round(sum(least(billed, approved)), 1),
           'to_bill', round(sum(case when customer then 0 else greatest(approved - billed, 0) end), 1),
           'projected', round(sum(case when customer then least(billed, approved) else greatest(approved, least(billed, approved)) end), 1))
    into r from gv;
  return r;
end $$;
revoke execute on function public.case_billing_by_token(text) from public;
grant execute on function public.case_billing_by_token(text) to anon, authenticated, service_role;
