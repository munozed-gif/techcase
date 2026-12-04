-- Queue of case analyses ("Run all analysis" of the Specification tab) executed without a person at the screen.
-- Anyone who may work on the case enqueues it (project batch button, or an operator with database access); the
-- analysis runner (headless browser, see ops/analysis-runner) claims the next job through the ops-analysis edge
-- function and runs the SAME code as the case screen, signed in as the platform automation user.
create table if not exists public.analysis_jobs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  project_id uuid,
  kind text not null default 'analysis_all' check (kind in ('analysis_all')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  batch_id uuid,
  requested_by uuid,
  requested_via text not null default 'platform' check (requested_via in ('platform', 'ops')),
  runner text,
  runner_user uuid,
  attempts integer not null default 0,
  max_attempts integer not null default 2,
  stopped_at_step text,
  error text,
  detail jsonb,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  heartbeat_at timestamptz,
  finished_at timestamptz
);
create index if not exists analysis_jobs_status_idx on public.analysis_jobs (status, created_at);
create index if not exists analysis_jobs_case_idx on public.analysis_jobs (case_id, created_at desc);
alter table public.analysis_jobs enable row level security;

-- Who may run the analysis of a case: staff, the case's active consultants, or the owners/admins of its partner.
create or replace function public.can_run_case_analysis(p_case uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    public.is_staff()
    or exists (select 1 from case_assignments a where a.case_id = p_case and a.consultant_id = auth.uid() and coalesce(a.is_active, true))
    or exists (select 1 from cases c where c.id = p_case and c.partner_id is not null and public.is_partner_member(c.partner_id, array['owner','admin']))
    or exists (select 1 from cases c where c.id = p_case and c.created_by = auth.uid())
  );
$$;

create policy analysis_jobs_read on public.analysis_jobs for select to authenticated
  using (public.can_run_case_analysis(case_id) or runner_user = auth.uid());

-- Enqueue cases (skips a case that already has a queued or running job). Returns the jobs created.
create or replace function public.analysis_jobs_enqueue(p_cases uuid[], p_via text default 'platform')
returns setof public.analysis_jobs language plpgsql security definer set search_path = public as $$
declare v_batch uuid := gen_random_uuid(); v_case uuid;
begin
  if auth.uid() is null then raise exception 'Sign-in required'; end if;
  foreach v_case in array coalesce(p_cases, '{}') loop
    if not public.can_run_case_analysis(v_case) then raise exception 'Not allowed to analyze case %', v_case; end if;
    if exists (select 1 from analysis_jobs j where j.case_id = v_case and j.status in ('queued', 'running')) then continue; end if;
    return query insert into analysis_jobs (case_id, project_id, batch_id, requested_by, requested_via)
      select c.id, c.project_id, v_batch, auth.uid(), case when p_via = 'ops' then 'ops' else 'platform' end
      from cases c where c.id = v_case returning *;
  end loop;
end $$;

-- Cancel queued jobs (running ones finish or time out).
create or replace function public.analysis_jobs_cancel(p_jobs uuid[])
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update analysis_jobs j set status = 'cancelled', finished_at = now()
   where j.id = any(p_jobs) and j.status = 'queued' and public.can_run_case_analysis(j.case_id);
  get diagnostics n = row_count;
  return n;
end $$;

-- The case screen running a job (signed in as the runner's automation user) reports its progress and result.
create or replace function public.analysis_job_report(p_job uuid, p_status text, p_step text default null, p_error text default null, p_detail jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('running', 'done', 'failed') then raise exception 'Invalid status'; end if;
  update analysis_jobs set
    status = p_status,
    stopped_at_step = coalesce(p_step, stopped_at_step),
    error = case when p_status = 'failed' then left(coalesce(p_error, error, 'failed'), 2000) else error end,
    detail = coalesce(p_detail, detail),
    heartbeat_at = now(),
    finished_at = case when p_status in ('done', 'failed') then now() else finished_at end
   where id = p_job and status = 'running' and (runner_user = auth.uid() or public.is_staff());
end $$;

revoke all on function public.analysis_jobs_enqueue(uuid[], text) from public, anon;
revoke all on function public.analysis_jobs_cancel(uuid[]) from public, anon;
revoke all on function public.analysis_job_report(uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.analysis_jobs_enqueue(uuid[], text) to authenticated;
grant execute on function public.analysis_jobs_cancel(uuid[]) to authenticated;
grant execute on function public.analysis_job_report(uuid, text, text, text, jsonb) to authenticated;
grant execute on function public.can_run_case_analysis(uuid) to authenticated;

-- Runner side (service role only, through the ops-analysis edge function): a running job whose heartbeat stopped
-- is retried (or failed after max_attempts); then the oldest queued job is claimed.
create or replace function public.analysis_job_claim(p_runner text, p_user uuid, p_stale_minutes integer default 30)
returns setof public.analysis_jobs language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  update analysis_jobs set
    status = case when attempts >= max_attempts then 'failed' else 'queued' end,
    error = case when attempts >= max_attempts then coalesce(error, 'The runner stopped answering (timeout).') else error end,
    finished_at = case when attempts >= max_attempts then now() else null end
   where status = 'running' and coalesce(heartbeat_at, started_at) < now() - make_interval(mins => greatest(p_stale_minutes, 5));
  select id into v_id from analysis_jobs where status = 'queued' order by created_at for update skip locked limit 1;
  if v_id is null then return; end if;
  return query update analysis_jobs set status = 'running', runner = p_runner, runner_user = p_user,
      attempts = attempts + 1, started_at = now(), heartbeat_at = now(), error = null, stopped_at_step = null
    where id = v_id returning *;
end $$;
revoke all on function public.analysis_job_claim(text, uuid, integer) from public, anon, authenticated;
