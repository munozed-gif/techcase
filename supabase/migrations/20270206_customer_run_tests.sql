-- Functional / user tests run by the customer (an external person, or a platform role of the customer).
-- Who runs each test phase is set per project (default for its cases) and can be changed per case:
--   projects.test_execution / cases.test_execution = { "functional_test": "customer" | "team", "user_test": ... }
-- When the customer runs a phase:
--   • the scenario activities of the test plan (test_scenario) are marked customer_run: they carry no hours (no time
--     entries on them, not in the estimate, the progress or the costs) — only their result (passed / needs adjustment);
--   • the SLA clock is paused while the case is in that stage (like the waiting statuses);
--   • the developer's accompaniment stays as its own activity (the "UAT support" of the estimate), unchanged.
alter table public.projects add column if not exists test_execution jsonb not null default '{}'::jsonb;
alter table public.cases add column if not exists test_execution jsonb;
alter table public.case_activities add column if not exists test_scenario boolean not null default false;
alter table public.case_activities add column if not exists customer_run boolean not null default false;

-- Who runs a test phase of a case: the case's choice, else its project's, else the team.
create or replace function public.case_test_executor(p_case uuid, p_phase text)
returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce(nullif(c.test_execution ->> p_phase, ''), nullif(p.test_execution ->> p_phase, ''), 'team')
  from cases c left join projects p on p.id = c.project_id where c.id = p_case;
$$;

-- New scenario activities take the executor of their phase.
create or replace function public.case_activity_customer_run()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.test_scenario and new.phase in ('functional_test', 'user_test') then
    new.customer_run := public.case_test_executor(new.case_id, new.phase) = 'customer';
  elsif not new.test_scenario then
    new.customer_run := false;
  end if;
  return new;
end $$;
create or replace trigger case_activity_customer_run before insert or update of test_scenario, phase on public.case_activities
  for each row execute function public.case_activity_customer_run();

-- No hours on a test the customer runs.
create or replace function public.time_entry_not_customer_run()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.activity_id is not null and exists (select 1 from case_activities a where a.id = new.activity_id and a.customer_run) then
    raise exception 'This test is run by the customer: record its result, not hours' using errcode = '22023';
  end if;
  return new;
end $$;
create or replace trigger time_entry_not_customer_run before insert or update of activity_id on public.time_entries
  for each row execute function public.time_entry_not_customer_run();

-- Re-marks the scenario activities of a case after a change of executor.
create or replace function public._case_refresh_customer_run(p_case uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update case_activities a set customer_run = (public.case_test_executor(a.case_id, a.phase) = 'customer')
   where a.case_id = p_case and a.test_scenario and a.phase in ('functional_test', 'user_test')
     and a.customer_run is distinct from (public.case_test_executor(a.case_id, a.phase) = 'customer');
  if exists (select 1 from sla_tracking where case_id = p_case) then perform public._sla_sync(p_case); end if;
end $$;

-- Case: who runs a test phase ('customer' | 'team' | null = as the project).
create or replace function public.case_set_test_execution(p_case uuid, p_phase text, p_executor text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if p_phase not in ('functional_test', 'user_test') then raise exception 'Invalid phase' using errcode = '22023'; end if;
  if p_executor is not null and p_executor not in ('customer', 'team') then raise exception 'Invalid executor' using errcode = '22023'; end if;
  if not (public.is_approved_user() and public.user_can_access_case(p_case)) then raise exception 'Not allowed' using errcode = '42501'; end if;
  update cases set test_execution = case when p_executor is null then coalesce(test_execution, '{}'::jsonb) - p_phase
                                         else coalesce(test_execution, '{}'::jsonb) || jsonb_build_object(p_phase, p_executor) end
   where id = p_case;
  perform public._case_refresh_customer_run(p_case);
  return jsonb_build_object('ok', true, 'executor', public.case_test_executor(p_case, p_phase));
end $$;

-- Project: default for its cases (cases with their own choice keep it).
create or replace function public.project_set_test_execution(p_project uuid, p_phase text, p_executor text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare r record;
begin
  if p_phase not in ('functional_test', 'user_test') then raise exception 'Invalid phase' using errcode = '22023'; end if;
  if p_executor not in ('customer', 'team') then raise exception 'Invalid executor' using errcode = '22023'; end if;
  if not (public.is_approved_user() and public.user_can_access_project(p_project)) then raise exception 'Not allowed' using errcode = '42501'; end if;
  update projects set test_execution = coalesce(test_execution, '{}'::jsonb) || jsonb_build_object(p_phase, p_executor) where id = p_project;
  for r in select id from cases where project_id = p_project loop perform public._case_refresh_customer_run(r.id); end loop;
  return jsonb_build_object('ok', true);
end $$;

revoke execute on function public.case_set_test_execution(uuid, text, text) from public, anon;
revoke execute on function public.project_set_test_execution(uuid, text, text) from public, anon;
grant execute on function public.case_set_test_execution(uuid, text, text) to authenticated, service_role;
grant execute on function public.project_set_test_execution(uuid, text, text) to authenticated, service_role;
grant execute on function public.case_test_executor(uuid, text) to authenticated, service_role;

-- SLA: the clock also pauses while the case is in a test stage the customer runs.
CREATE OR REPLACE FUNCTION public._sla_sync(p_case uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c cases%ROWTYPE; t sla_tracking%ROWTYPE; eff jsonb; pol jsonb; v_prio text; v_pair jsonb; v_resp numeric; v_sol numeric;
        v_start timestamptz; v_rdue timestamptz; v_sdue timestamptz; v_resolved timestamptz; v_status text; v_first timestamptz;
        v_paused_at timestamptz; v_paused numeric; v_pause_on boolean;
BEGIN
  SELECT * INTO c FROM cases WHERE id = p_case;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO t FROM sla_tracking WHERE case_id = p_case;
  IF c.sla_type IS NULL THEN
    IF FOUND AND t.status IN ('running','paused') THEN UPDATE sla_tracking SET status = 'off', paused_at = NULL, updated_at = now() WHERE id = t.id; END IF;
    RETURN;
  END IF;
  eff := public._sla_effective(c.customer_id, c.partner_id, c.project_id);
  pol := eff -> 'policy';
  v_prio := public._sla_priority_key(c.priority::text);
  v_pair := pol -> 'matrix' -> c.sla_type -> v_prio;
  IF jsonb_typeof(v_pair) <> 'array' THEN v_pair := pol -> 'matrix' -> 'info' -> v_prio; END IF;
  v_resp := NULLIF(v_pair ->> 0, '')::numeric; v_sol := NULLIF(v_pair ->> 1, '')::numeric;
  v_start := coalesce(t.assigned_at, c.created_at, now());
  v_pause_on := c.status::text IN (SELECT jsonb_array_elements_text(coalesce(pol -> 'pause_statuses', '[]'::jsonb)))
             OR (c.status::text IN ('functional_test', 'user_test') AND public.case_test_executor(c.id, c.status::text) = 'customer');
  v_paused := coalesce(t.paused_hours, 0);
  v_paused_at := t.paused_at;
  IF v_paused_at IS NOT NULL AND NOT v_pause_on THEN
    v_paused := v_paused + public._sla_bhours_between(v_paused_at, now(), pol -> 'calendar');
    v_paused_at := NULL;
  ELSIF v_paused_at IS NULL AND v_pause_on THEN
    v_paused_at := now();
  END IF;
  v_rdue := public._sla_add_bhours(v_start, v_resp + v_paused, pol -> 'calendar');
  v_sdue := public._sla_add_bhours(v_start, v_sol + v_paused, pol -> 'calendar');
  v_first := t.first_response_at;
  v_resolved := t.resolved_at;
  IF public._sla_is_resolved(c.status::text) THEN
    v_resolved := coalesce(v_resolved, now()); v_first := coalesce(v_first, v_resolved);
    v_status := CASE WHEN v_resolved > v_sdue OR v_first > v_rdue THEN 'breached' ELSE 'met' END;
  ELSIF public._sla_is_cancelled(c.status::text) THEN
    v_status := 'cancelled';
  ELSIF v_paused_at IS NOT NULL THEN
    v_resolved := NULL; v_status := 'paused';
  ELSE
    v_resolved := NULL; v_status := 'running';
  END IF;
  INSERT INTO sla_tracking (case_id, assigned_at, sla_type, priority, source, contract_id, calendar, response_hours, resolution_hours,
                            response_due, resolution_due, first_response_at, resolved_at, first_response_breached, resolution_breached,
                            status, paused_at, paused_hours, updated_at)
  VALUES (p_case, v_start, c.sla_type, v_prio, eff ->> 'source', NULLIF(eff ->> 'contract_id', '')::uuid, pol -> 'calendar', v_resp, v_sol,
          v_rdue, v_sdue, v_first, v_resolved,
          coalesce(v_first > v_rdue, false),
          coalesce(v_resolved > v_sdue, false),
          v_status, v_paused_at, v_paused, now())
  ON CONFLICT (case_id) DO UPDATE SET
    sla_type = EXCLUDED.sla_type, priority = EXCLUDED.priority, source = EXCLUDED.source, contract_id = EXCLUDED.contract_id,
    calendar = EXCLUDED.calendar, response_hours = EXCLUDED.response_hours, resolution_hours = EXCLUDED.resolution_hours,
    response_due = EXCLUDED.response_due, resolution_due = EXCLUDED.resolution_due, first_response_at = EXCLUDED.first_response_at,
    resolved_at = EXCLUDED.resolved_at, paused_at = EXCLUDED.paused_at, paused_hours = EXCLUDED.paused_hours,
    first_response_breached = CASE WHEN EXCLUDED.first_response_at IS NOT NULL OR EXCLUDED.status NOT IN ('running','paused') THEN EXCLUDED.first_response_breached
                                   WHEN sla_tracking.response_due = EXCLUDED.response_due THEN sla_tracking.first_response_breached ELSE false END,
    resolution_breached = CASE WHEN EXCLUDED.status NOT IN ('running','paused') THEN EXCLUDED.resolution_breached
                               WHEN sla_tracking.resolution_due = EXCLUDED.resolution_due THEN sla_tracking.resolution_breached ELSE false END,
    status = EXCLUDED.status, updated_at = now(),
    response_warned = CASE WHEN sla_tracking.response_due IS DISTINCT FROM EXCLUDED.response_due THEN false ELSE sla_tracking.response_warned END,
    resolution_warned = CASE WHEN sla_tracking.resolution_due IS DISTINCT FROM EXCLUDED.resolution_due THEN false ELSE sla_tracking.resolution_warned END,
    breach_notified_at = sla_tracking.breach_notified_at;
END $function$;

-- Existing scenario activities of the test plans ("ESC-nn · …").
update public.case_activities set test_scenario = true
 where not test_scenario and phase in ('functional_test', 'user_test') and title ~ '^(ESC|SC|ESCENARIO)-?[0-9]+ ·';
