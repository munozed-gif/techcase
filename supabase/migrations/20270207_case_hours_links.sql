-- Hours report of a case for the customer (/case-hours/:token, no login), sent from the case's Status tab like the
-- other reports. The page reads the hours live (estimated per phase and activity of the current plan, billable hours
-- logged, the results of the tests the customer runs); the milestones of the case (Clean Core, estimate, consultant,
-- spec, SAP implementation, test reports…) come as a snapshot taken when the link is created or sent again.
create table if not exists public.case_hours_links (
  id          uuid primary key default gen_random_uuid(),
  token       uuid not null unique default gen_random_uuid(),
  case_id     uuid not null references public.cases(id) on delete cascade,
  case_title  text,
  note        text,
  snapshot    jsonb not null default '{}'::jsonb,           -- { milestones: [...], phases: [...], progress, at }
  status      text not null default 'pending' check (status in ('pending', 'revoked')),
  recipients  jsonb not null default '[]'::jsonb,
  sent_at     timestamptz,
  platform    jsonb,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default (now() + interval '60 days')
);
create index if not exists case_hours_links_case_idx on public.case_hours_links(case_id);

alter table public.case_hours_links enable row level security;
create policy chl_case_team on public.case_hours_links for all to authenticated
  using ((select public.is_approved_user()) and public.user_can_access_case(case_id))
  with check ((select public.is_approved_user()) and public.user_can_access_case(case_id));
revoke all on public.case_hours_links from anon;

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
    -- those hours count in their phase like the current plan's ("previous", no estimate).
    'activities', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'no', a.task_no, 'title', a.title, 'phase', a.phase, 'status', a.status,
               'previous', coalesce(a.status, '') in ('superseded', 'cancelled'),
               'est_hours', case when a.customer_run or coalesce(a.status, '') in ('superseded', 'cancelled') then null else a.est_hours end,
               'customer_run', a.customer_run, 'test_outcome', a.test_outcome, 'progress', a.progress_pct,
               'logged', case when a.customer_run then null else (select coalesce(sum(t.hours), 0) from time_entries t where t.activity_id = a.id and coalesce(t.is_billable, true)) end)
             order by (coalesce(a.status, '') in ('superseded', 'cancelled')), a.sort_order, a.task_no)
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

create or replace function public.case_hours_send(p_link uuid, p_recipients jsonb, p_subject text, p_html text, p_app_url text, p_lang text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare l case_hours_links%rowtype; x jsonb; v_email text; v_n int := 0; v_skip int := 0; v_url text; v_done text[] := '{}';
begin
  select * into l from case_hours_links where id = p_link;
  if not found then raise exception 'Link not found'; end if;
  if not (public.is_approved_user() and public.user_can_access_case(l.case_id)) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if l.status = 'revoked' then raise exception 'This link was revoked'; end if;
  if coalesce(btrim(p_app_url), '') = '' then raise exception 'Missing app url'; end if;
  v_url := rtrim(btrim(p_app_url), '/') || '/case-hours/' || l.token;
  if jsonb_typeof(p_recipients) = 'array' and coalesce(p_html, '') <> '' then
    for x in select * from jsonb_array_elements(p_recipients) loop
      v_email := lower(btrim(coalesce(x ->> 'email', '')));
      if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or v_email = any(v_done) then continue; end if;
      v_done := v_done || v_email;
      if exists (select 1 from email_outbox o where o.kind = 'case_hours' and lower(o.to_email) = v_email
                  and o.ref ->> 'link_id' = l.id::text and o.created_at > now() - interval '10 minutes') then
        v_skip := v_skip + 1; continue;
      end if;
      insert into email_outbox (to_email, subject, title, body_html, html_full, kind, ref)
      values (v_email, left(coalesce(nullif(p_subject, ''), 'Informe de horas'), 250), p_subject, '',
              replace(replace(p_html, '{{link_url}}', v_url), '{{name}}', _html_esc(coalesce(nullif(btrim(x ->> 'name'), ''), ''))),
              'case_hours', jsonb_build_object('link_id', l.id, 'case_id', l.case_id));
      v_n := v_n + 1;
    end loop;
  end if;
  update case_hours_links
     set recipients = (select coalesce(jsonb_agg(e), '[]'::jsonb) from (
            select distinct on (lower(e ->> 'email')) e from jsonb_array_elements(coalesce(l.recipients, '[]'::jsonb) || coalesce(p_recipients, '[]'::jsonb)) e
             where coalesce(e ->> 'email', '') <> '') s),
         sent_at = case when v_n > 0 then now() else sent_at end,
         platform = case when coalesce(p_lang, '') <> '' then coalesce(platform, '{}'::jsonb) || jsonb_build_object('lang', p_lang) else platform end
   where id = l.id;
  return jsonb_build_object('ok', true, 'emails', v_n, 'skipped', v_skip, 'url', v_url);
end $$;

revoke execute on function public.case_hours_by_token(text) from public;
revoke execute on function public.case_hours_send(uuid, jsonb, text, text, text, text) from public, anon;
grant execute on function public.case_hours_by_token(text) to anon, authenticated, service_role;
grant execute on function public.case_hours_send(uuid, jsonb, text, text, text, text) to authenticated, service_role;
