-- Real effort tracking: machine time (AI calls, SAP writes, jobs), consultant active time, wait time.
-- Separate from billable time_entries. Read by admins only.
create table if not exists public.effort_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  case_id uuid references public.cases(id) on delete cascade,
  project_id uuid,
  activity_id uuid,
  object_name text,
  phase text not null default 'other' check (phase in ('design','development','test','other')),
  category text not null check (category in ('machine','consultant','wait')),
  source text not null default 'platform' check (source in ('platform','session','job')),
  kind text not null,
  user_id uuid default auth.uid(),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  duration_s numeric not null check (duration_s >= 0 and duration_s < 86400),
  model text,
  tokens integer,
  cost_usd numeric,
  job_id uuid,
  meta jsonb not null default '{}'::jsonb,
  reconstructed boolean not null default false
);
create index if not exists effort_events_case_idx on public.effort_events(case_id, started_at);
create index if not exists effort_events_user_idx on public.effort_events(user_id, started_at);
create unique index if not exists effort_events_job_uq on public.effort_events(job_id) where job_id is not null and category = 'machine' and kind like 'job:%';

alter table public.effort_events enable row level security;
drop policy if exists effort_events_insert_own on public.effort_events;
create policy effort_events_insert_own on public.effort_events for insert to authenticated
  with check (user_id = auth.uid() and reconstructed = false);
drop policy if exists effort_events_admin_read on public.effort_events;
create policy effort_events_admin_read on public.effort_events for select to authenticated
  using (get_my_role() = 'admin');
drop policy if exists effort_events_admin_write on public.effort_events;
create policy effort_events_admin_write on public.effort_events for all to authenticated
  using (get_my_role() = 'admin') with check (get_my_role() = 'admin');

-- Finished background jobs become machine time.
create or replace function public.effort_from_job() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.finished_at is not null and new.started_at is not null
     and (old.finished_at is null) and new.finished_at > new.started_at
     and new.finished_at - new.started_at < interval '24 hours' then
    insert into public.effort_events(case_id, project_id, phase, category, source, kind, user_id,
                                     started_at, ended_at, duration_s, job_id, meta)
    values (new.case_id, new.project_id,
            case when new.kind like 'sap_impl%' then 'development' else 'design' end,
            'machine', 'job', 'job:' || new.kind, coalesce(new.requested_by, new.runner_user),
            new.started_at, new.finished_at, extract(epoch from new.finished_at - new.started_at),
            new.id, jsonb_build_object('status', new.status, 'requested_via', new.requested_via, 'runner', new.runner))
    on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists trg_effort_from_job on public.analysis_jobs;
create trigger trg_effort_from_job after update of finished_at on public.analysis_jobs
  for each row execute function public.effort_from_job();

insert into public.system_settings(key, value)
select 'effort_tracking', '{"enabled":true,"slice_s":30,"idle_s":120,"daily_flag_h":10}'::jsonb
where not exists (select 1 from public.system_settings where key = 'effort_tracking');

-- Real time saved per activity (admin "Save to activities" in the Real time view). Admin only.
create table if not exists public.activity_real_time (
  activity_id uuid primary key references public.case_activities(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  real_h numeric not null default 0,
  machine_h numeric not null default 0,
  consultant_h numeric not null default 0,
  spread_h numeric not null default 0,
  object_type text,
  computed_at timestamptz not null default now(),
  computed_by uuid default auth.uid()
);
create index if not exists activity_real_time_case_idx on public.activity_real_time(case_id);
alter table public.activity_real_time enable row level security;
drop policy if exists activity_real_time_admin on public.activity_real_time;
create policy activity_real_time_admin on public.activity_real_time for all to authenticated
  using (get_my_role() = 'admin') with check (get_my_role() = 'admin');
