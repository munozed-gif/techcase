-- SAP implementation jobs on the runner queue (analysis_jobs, kind 'sap_impl').
--
-- The runner opens the case with ?case=<id>&autorun=<job>&autorun_kind=sap_impl; the SAP implementation tab runs
-- the blueprint objects listed in options.objects with the same code (and the same /api/adt-write validation) as a
-- consultant pressing "Run selected", signed in as the platform automation user.
--
-- A runner key now has a scope per kind of job: "analysis" claims only analysis_all jobs, "implementation" only
-- sap_impl jobs (SAP writes), so the analysis key can never start a SAP write.

alter table public.analysis_jobs drop constraint if exists analysis_jobs_kind_check;
alter table public.analysis_jobs add constraint analysis_jobs_kind_check check (kind in ('analysis_all', 'sap_impl'));

alter table public.ops_tokens drop constraint if exists ops_tokens_scope_check;
alter table public.ops_tokens add constraint ops_tokens_scope_check check (scope in ('upload', 'analysis', 'implementation'));

-- Claim the oldest queued job of the given kinds.
create or replace function public.analysis_job_claim(p_runner text, p_user uuid, p_stale_minutes integer, p_kinds text[])
returns setof public.analysis_jobs
language plpgsql security definer set search_path = public
as $$
declare v_id uuid;
begin
  update analysis_jobs set
    status = case when attempts >= max_attempts then 'failed' else 'queued' end,
    error = case when attempts >= max_attempts then coalesce(error, 'The runner stopped answering (timeout).') else error end,
    finished_at = case when attempts >= max_attempts then now() else null end
   where status = 'running' and kind = any(p_kinds)
     and coalesce(heartbeat_at, started_at) < now() - make_interval(mins => greatest(p_stale_minutes, 5));
  select id into v_id from analysis_jobs where status = 'queued' and kind = any(p_kinds)
   order by created_at for update skip locked limit 1;
  if v_id is null then return; end if;
  return query update analysis_jobs set status = 'running', runner = p_runner, runner_user = p_user,
      attempts = attempts + 1, started_at = now(), heartbeat_at = now(), error = null, stopped_at_step = null
    where id = v_id returning *;
end $$;

-- The original signature (older edge function): analyses only.
create or replace function public.analysis_job_claim(p_runner text, p_user uuid, p_stale_minutes integer default 30)
returns setof public.analysis_jobs
language sql security definer set search_path = public
as $$ select * from public.analysis_job_claim(p_runner, p_user, p_stale_minutes, array['analysis_all']) $$;

revoke all on function public.analysis_job_claim(text, uuid, integer, text[]) from public, anon, authenticated;
revoke all on function public.analysis_job_claim(text, uuid, integer) from public, anon, authenticated;
grant execute on function public.analysis_job_claim(text, uuid, integer, text[]) to service_role;
grant execute on function public.analysis_job_claim(text, uuid, integer) to service_role;

-- A SAP implementation job never retries by itself: a second attempt could write the objects twice.
-- Admins only (writes to SAP). p_objects: blueprint object ids (sap_blueprint[case].objects[].id).
create or replace function public.sap_impl_enqueue(p_case uuid, p_objects text[])
returns setof public.analysis_jobs
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null or coalesce(public.get_my_role(), '') <> 'admin' then raise exception 'Admins only'; end if;
  if coalesce(array_length(p_objects, 1), 0) = 0 then raise exception 'No blueprint objects'; end if;
  if exists (select 1 from analysis_jobs where case_id = p_case and kind = 'sap_impl' and status in ('queued', 'running')) then
    raise exception 'A SAP implementation job of this case is already queued or running';
  end if;
  return query insert into analysis_jobs (case_id, project_id, kind, requested_by, requested_via, options, max_attempts)
    select c.id, c.project_id, 'sap_impl', auth.uid(), 'platform', jsonb_build_object('objects', to_jsonb(p_objects)), 1
      from cases c where c.id = p_case returning *;
end $$;

revoke all on function public.sap_impl_enqueue(uuid, text[]) from public, anon;
grant execute on function public.sap_impl_enqueue(uuid, text[]) to authenticated;
