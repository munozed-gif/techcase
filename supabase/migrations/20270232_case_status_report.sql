-- Case status report for the customer (/case-hours/:token, formerly the hours report), and the hours of the project /
-- customer status aligned with it:
--   * the hours shown to the customer are those of the approved proposal (Arena hours of the case in its totals) when
--     there is one, against the billable hours logged — in the case link and in the project / customer status totals;
--   * the case link brings the questions to the customer (all, by category), the functional view of the process, what
--     the team waits for from the customer (with its links) and the Clean Core result in customer language.
create or replace function public._case_approved_hours(p_case uuid)
returns numeric language sql stable security definer set search_path to 'public' as $$
  select nullif(p.totals -> 'cases' -> p_case::text ->> 'hoursArena', '')::numeric
    from project_proposals p
   where p_case = any(p.case_ids) and p.status not in ('draft', 'superseded', 'rejected')
     and coalesce(nullif(p.totals -> 'cases' -> p_case::text ->> 'hoursArena', '')::numeric, 0) > 0
   order by p.created_at desc limit 1
$$;
revoke execute on function public._case_approved_hours(uuid) from public, anon;
grant execute on function public._case_approved_hours(uuid) to service_role;

create or replace function public._case_waiting(p_case uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare c cases%rowtype;
begin
  select * into c from cases where id = p_case;
  if not found then return '[]'::jsonb; end if;
  return coalesce((
          select jsonb_agg(w order by w ->> 'since') from (
            select jsonb_build_object('kind', 'questions', 'token', q.token, 'since', coalesce(q.sent_at, q.created_at),
                                      'count', jsonb_array_length(coalesce(q.questions, '[]'::jsonb)), 'expires_at', q.expires_at) w
              from spec_question_links q
             where q.case_id = p_case and q.status = 'pending' and q.sent_at is not null and q.expires_at > now()
            union all
            select jsonb_build_object('kind', 'clean_core', 'token', k.token, 'since', k.sent_at, 'level', k.report ->> 'level', 'expires_at', k.expires_at)
              from clean_core_links k
             where k.case_id = p_case and k.status = 'pending' and k.sent_at is not null and k.expires_at > now()
            union all
            select jsonb_build_object('kind', 'tech_report', 'token', t.token, 'since', t.sent_at, 'expires_at', t.expires_at)
              from tech_test_reports t
             where t.case_id = p_case and t.status = 'sent' and (t.expires_at is null or t.expires_at > now())
            union all
            select * from (
              select jsonb_build_object('kind', 'spec_review', 'token', r.token, 'since', r.created_at, 'expires_at', r.expires_at)
                from spec_review_tokens r
               where r.case_id = p_case and r.status = 'pending' and (r.expires_at is null or r.expires_at > now())
                 and coalesce((select s.status from case_specifications s where s.case_id = p_case order by s.created_at desc limit 1), '') <> 'approved'
               order by r.created_at desc limit 1) sr
            union all
            select jsonb_build_object('kind', 'proposal', 'token', pp.token, 'since', pp.sent_at, 'title', pp.title, 'expires_at', pp.valid_until)
              from project_proposals pp
             where pp.project_id = c.project_id and pp.status in ('sent', 'viewed') and p_case = any(pp.case_ids) and pp.token is not null
               and c.status in ('open', 'new', 'returned', 'estimated', 'proposal_pending')
          ) x), '[]'::jsonb);
end $$;
revoke execute on function public._case_waiting(uuid) from public, anon;
grant execute on function public._case_waiting(uuid) to service_role;

create or replace function public._case_hours_summary(p_case uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare r jsonb;
begin
  with acts as (
    select a.status, coalesce(a.est_hours, 0)::numeric as est, coalesce(a.progress_pct, 0)::numeric as prog,
           (select coalesce(sum(t.hours), 0) from time_entries t where t.activity_id = a.id and coalesce(t.is_billable, true)) as bill,
           (select coalesce(sum(t.hours), 0) from time_entries t where t.activity_id = a.id) as logged,
           coalesce(a.status, '') in ('superseded', 'cancelled') as prev
      from case_activities a
     where a.case_id = p_case and not coalesce(a.customer_run, false)
  ), plan as (
    select est, bill,
           case when prev then (case when est > 0 then least(100, round(bill / est * 100)) else 100 end)
                when status = 'completed' then 100
                else greatest(prog, case when est > 0 then least(100, round(logged / est * 100)) else 0 end) end as pct,
           case when est > 0 then est else 1 end as w
      from acts
     where not prev or bill > 0
  )
  -- The estimate the customer sees is the approved proposal's when there is one (the plan's otherwise); the progress
  -- stays the plan's.
  select jsonb_build_object('est', coalesce(public._case_approved_hours(p_case), round(coalesce(sum(est), 0), 1)),
                            'plan_est', round(coalesce(sum(est), 0), 1), 'hours', round(coalesce(sum(bill), 0), 1),
                            'pct', case when count(*) > 0 then round(sum(pct * w) / sum(w)) else 0 end)
    into r from plan;
  return r;
end $$;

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
    'non_billable_hours', (select coalesce(sum(t.hours), 0) from time_entries t where t.case_id = c.id and not coalesce(t.is_billable, true)),
    -- Hours of the case in the proposal the customer approved (Arena hours of the case in its totals): the report shows
    -- these, not the estimate of the current plan.
    'approved_hours', public._case_approved_hours(c.id),
    -- What the team waits for from the customer on this case, each with its link (same rules as the project status).
    'waiting', public._case_waiting(c.id),
    -- Clean Core result in customer language (no technical detail) and the link to its report, if one was sent.
    'clean_core', (select case when s.notes::jsonb -> 'cleanCoreCheck' ->> 'level' is not null then jsonb_build_object(
                     'level', s.notes::jsonb -> 'cleanCoreCheck' ->> 'level',
                     'requested_level', s.notes::jsonb -> 'cleanCoreCheck' ->> 'requested_level',
                     'complies', s.notes::jsonb -> 'cleanCoreCheck' -> 'complies',
                     'summary', s.notes::jsonb -> 'cleanCoreCheck' -> 'public' ->> 'summary',
                     'requested', s.notes::jsonb -> 'cleanCoreCheck' -> 'public' ->> 'requested',
                     'components', coalesce(s.notes::jsonb -> 'cleanCoreCheck' -> 'public' -> 'components', '[]'::jsonb),
                     'alternatives', coalesce(s.notes::jsonb -> 'cleanCoreCheck' -> 'public' -> 'alternatives', '[]'::jsonb),
                     'link', (select jsonb_build_object('token', k.token, 'status', k.status, 'sent_at', k.sent_at, 'decided_at', k.decided_at, 'customer_name', k.customer_name)
                                from clean_core_links k where k.case_id = c.id and k.status <> 'revoked' and k.sent_at is not null
                               order by k.created_at desc limit 1)) end
                     from case_specifications s where s.case_id = c.id order by s.created_at desc limit 1),
    -- Questions to the customer (all but the discarded ones), grouped by category on the page.
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object('id', q ->> 'id', 'area', coalesce(nullif(q ->> 'area', ''), 'functional'), 'status', q ->> 'status',
               'text', q ->> 'text', 'answer', q ->> 'answer', 'assumption', q ->> 'assumption'))
        from (select s.notes from case_specifications s where s.case_id = c.id order by s.created_at desc limit 1) s,
             jsonb_array_elements(case when jsonb_typeof(s.notes::jsonb -> 'questions') = 'array' then s.notes::jsonb -> 'questions' else '[]'::jsonb end) q
       where coalesce(q ->> 'status', '') <> 'discarded' and btrim(coalesce(q ->> 'text', '')) <> ''), '[]'::jsonb),
    -- Functional view of the process (process blueprint of the case): lanes and stages, without the technical objects.
    'process', (select case when jsonb_typeof(v -> 'stages') = 'array' and jsonb_array_length(v -> 'stages') > 0 then jsonb_build_object(
                  'lanes', coalesce(v -> 'lanes', '[]'::jsonb),
                  'stages', (select jsonb_agg(jsonb_build_object('id', st ->> 'id', 'title', st ->> 'title', 'summary', st ->> 'summary',
                               'steps', coalesce(st -> 'steps', '{}'::jsonb), 'external', coalesce((st ->> 'external')::boolean, false),
                               'requirements', coalesce(st -> 'requirements', '[]'::jsonb)) order by o)
                               from jsonb_array_elements(v -> 'stages') with ordinality x(st, o))) end
                 from (select ss.value -> c.id::text as v from system_settings ss where ss.key = 'sap_process_blueprint') pv))
  from case_hours_links l join cases c on c.id = l.case_id
  where l.token::text = p_token and l.status <> 'revoked'
  limit 1);
end $$;
