-- Basis activities (roles / authorizations, RFC destinations, SOAMANAGER, transports, jobs…): who does them is set per
-- project (default for its cases) and can be changed per case, like the test phases:
--   projects.test_execution / cases.test_execution = { …, "basis": "team" | "partner" | "customer" }
--   team     → the project team (Arena) does them: billable, normal activities with hours;
--   partner  → a third party's Basis team (end customer, another vendor) does them: not billable;
--   customer → the customer's Basis team does them: not billable.
-- An activity marked basis_task that someone else does is customer_run: no hours (not in the estimate, the progress,
-- the costs or the pending work of the team), no time entries; the team only verifies it and records the result.
alter table public.case_activities add column if not exists basis_task boolean not null default false;

create or replace function public.case_activity_customer_run()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.test_scenario and new.phase in ('functional_test', 'user_test') then
    new.customer_run := public.case_test_executor(new.case_id, new.phase) = 'customer';
  elsif new.basis_task then
    new.customer_run := public.case_test_executor(new.case_id, 'basis') in ('partner', 'customer');
  elsif not new.test_scenario then
    new.customer_run := false;
  end if;
  return new;
end $$;
create or replace trigger case_activity_customer_run before insert or update of test_scenario, phase, basis_task on public.case_activities
  for each row execute function public.case_activity_customer_run();

create or replace function public.time_entry_not_customer_run()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare b boolean;
begin
  if new.activity_id is not null then
    select a.basis_task into b from case_activities a where a.id = new.activity_id and a.customer_run;
    if found then
      if b then raise exception 'This Basis activity is done by another team: record its verification, not hours' using errcode = '22023'; end if;
      raise exception 'This test is run by the customer: record its result, not hours' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;

create or replace function public._case_refresh_customer_run(p_case uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_basis boolean := public.case_test_executor(p_case, 'basis') in ('partner', 'customer');
begin
  update case_activities a set customer_run = (public.case_test_executor(a.case_id, a.phase) = 'customer')
   where a.case_id = p_case and a.test_scenario and a.phase in ('functional_test', 'user_test')
     and a.customer_run is distinct from (public.case_test_executor(a.case_id, a.phase) = 'customer');
  update case_activities a set customer_run = v_basis
   where a.case_id = p_case and a.basis_task and not (a.test_scenario and a.phase in ('functional_test', 'user_test'))
     and a.customer_run is distinct from v_basis;
  if exists (select 1 from sla_tracking where case_id = p_case) then perform public._sla_sync(p_case); end if;
end $$;

create or replace function public.case_set_test_execution(p_case uuid, p_phase text, p_executor text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if p_phase not in ('functional_test', 'user_test', 'basis') then raise exception 'Invalid phase' using errcode = '22023'; end if;
  if p_executor is not null and not (p_executor in ('customer', 'team') or (p_phase = 'basis' and p_executor = 'partner')) then
    raise exception 'Invalid executor' using errcode = '22023'; end if;
  if not (public.is_approved_user() and public.user_can_access_case(p_case)) then raise exception 'Not allowed' using errcode = '42501'; end if;
  update cases set test_execution = case when p_executor is null then coalesce(test_execution, '{}'::jsonb) - p_phase
                                         else coalesce(test_execution, '{}'::jsonb) || jsonb_build_object(p_phase, p_executor) end
   where id = p_case;
  perform public._case_refresh_customer_run(p_case);
  return jsonb_build_object('ok', true, 'executor', public.case_test_executor(p_case, p_phase));
end $$;

create or replace function public.project_set_test_execution(p_project uuid, p_phase text, p_executor text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare r record;
begin
  if p_phase not in ('functional_test', 'user_test', 'basis') then raise exception 'Invalid phase' using errcode = '22023'; end if;
  if not (p_executor in ('customer', 'team') or (p_phase = 'basis' and p_executor = 'partner')) then
    raise exception 'Invalid executor' using errcode = '22023'; end if;
  if not (public.is_approved_user() and public.user_can_access_project(p_project)) then raise exception 'Not allowed' using errcode = '42501'; end if;
  update projects set test_execution = coalesce(test_execution, '{}'::jsonb) || jsonb_build_object(p_phase, p_executor) where id = p_project;
  for r in select id from cases where project_id = p_project loop perform public._case_refresh_customer_run(r.id); end loop;
  return jsonb_build_object('ok', true);
end $$;

-- Hours report and status links: the activities carry basis_task, so a Basis activity another team does is shown as
-- such (verification), not as a test scenario.

create or replace function public.case_hours_by_token(p_token text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  return (select jsonb_build_object(
    'id', l.id, 'case_title', coalesce(c.title, l.case_title), 'note', l.note, 'snapshot', l.snapshot, 'platform', l.platform,
    'created_at', l.created_at, 'sent_at', l.sent_at, 'expires_at', l.expires_at, 'expired', l.expires_at < now(),
    'creator_name', (select u.full_name from users u where u.id = l.created_by),
    'status', c.status, 'priority', c.priority, 'area_sap', c.area_sap, 'due_date', c.due_date,
    'project', (select p.name from projects p where p.id = c.project_id),
    'customer', (select cu.name from projects p join customers cu on cu.id = (to_jsonb(p) ->> 'customer_id')::uuid where p.id = c.project_id),
    'consultants', (select jsonb_agg(u.full_name order by u.full_name) from case_assignments ca join users u on u.id = ca.consultant_id
                     where ca.case_id = c.id and coalesce(ca.is_active, true)),
    -- The current plan, plus activities of a previous version of the plan (or cancelled) with billable hours logged:
    -- they count in their phase like the current plan's (estimate, hours and progress) and come first.
    'activities', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'no', a.task_no, 'title', a.title, 'phase', a.phase, 'status', a.status,
               'previous', coalesce(a.status, '') in ('superseded', 'cancelled'),
               'est_hours', case when a.customer_run then null else a.est_hours end,
               'customer_run', a.customer_run, 'basis_task', a.basis_task, 'test_outcome', a.test_outcome, 'progress', a.progress_pct,
               'logged', case when a.customer_run then null else (select coalesce(sum(t.hours), 0) from time_entries t where t.activity_id = a.id and coalesce(t.is_billable, true)) end)
             order by (coalesce(a.status, '') not in ('superseded', 'cancelled')), a.task_no, a.sort_order)
        from case_activities a
       where a.case_id = c.id
         and (coalesce(a.status, '') not in ('superseded', 'cancelled')
              or (not a.customer_run and exists (select 1 from time_entries t where t.activity_id = a.id and coalesce(t.is_billable, true) and t.hours > 0)))), '[]'::jsonb),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object('date', t.date, 'hours', t.hours, 'description', t.description,
               'consultant', (select u.full_name from users u where u.id = t.consultant_id),
               'activity', (select a.title from case_activities a where a.id = t.activity_id),
               'previous', exists (select 1 from case_activities a where a.id = t.activity_id and a.status = 'superseded')) order by t.date desc, t.created_at desc)
        from time_entries t where t.case_id = c.id and coalesce(t.is_billable, true)), '[]'::jsonb),
    -- Billable hours logged on a previous version of the plan (replaced activities).
    'previous_plan_hours', (select coalesce(sum(t.hours), 0) from time_entries t join case_activities a on a.id = t.activity_id
                             where t.case_id = c.id and a.status = 'superseded' and coalesce(t.is_billable, true)),
    'non_billable_hours', (select coalesce(sum(t.hours), 0) from time_entries t where t.case_id = c.id and not coalesce(t.is_billable, true)))
  from case_hours_links l join cases c on c.id = l.case_id
  where l.token::text = p_token and l.status <> 'revoked'
  limit 1);
end $$;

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
             'customer_run', a.customer_run, 'basis_task', a.basis_task, 'test_outcome', a.test_outcome,
             'billable', (select coalesce(sum(t.hours), 0) from time_entries t where t.activity_id = a.id and coalesce(t.is_billable, true)),
             'logged', (select coalesce(sum(t.hours), 0) from time_entries t where t.activity_id = a.id))
           order by a.task_no, a.sort_order)
      from case_activities a
     where a.case_id = p_case
       and (coalesce(a.status, '') not in ('superseded', 'cancelled')
            or (not a.customer_run and exists (select 1 from time_entries t where t.activity_id = a.id and coalesce(t.is_billable, true) and t.hours > 0)))), '[]'::jsonb);
end $$;
