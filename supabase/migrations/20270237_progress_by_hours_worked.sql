-- Progress by the hours worked: each activity's % is the hours worked on it (billable or not) against its estimate,
-- capped at 100; a completed activity is 100. The manual progress no longer counts (case detail, case status report,
-- project / customer status).
create or replace function public._case_hours_summary(p_case uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare r jsonb;
begin
  with acts as (
    select a.status, coalesce(a.est_hours, 0)::numeric as est,
           (select coalesce(sum(t.hours), 0) from time_entries t where t.activity_id = a.id and coalesce(t.is_billable, true)) as bill,
           (select coalesce(sum(t.hours), 0) from time_entries t where t.activity_id = a.id) as logged,
           coalesce(a.status, '') in ('superseded', 'cancelled') as prev
      from case_activities a
     where a.case_id = p_case and not coalesce(a.customer_run, false)
  ), plan as (
    select est, bill,
           case when prev then (case when est > 0 then least(100, round(bill / est * 100)) else 100 end)
                when status = 'completed' then 100
                when est > 0 then least(100, round(logged / est * 100))
                else 0 end as pct,
           case when est > 0 then est else 1 end as w
      from acts
     where not prev or bill > 0
  )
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
               -- Progress of the activity by the hours worked (billable or not) against its estimate; completed = 100.
               -- Only the % goes out: the customer still sees only the billable hours.
               'pct', case when a.customer_run then null when a.status = 'completed' then 100
                           when coalesce(a.est_hours, 0) > 0 then least(100, round((select coalesce(sum(t.hours), 0) from time_entries t where t.activity_id = a.id) / a.est_hours * 100))
                           else 0 end,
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
    -- Questions link the customer can answer from this report: the latest one still open (sent or not).
    'answer_link', (select jsonb_build_object('token', ql.token, 'count', jsonb_array_length(coalesce(ql.questions, '[]'::jsonb)), 'expires_at', ql.expires_at)
                      from spec_question_links ql
                     where ql.case_id = c.id and ql.status = 'pending' and ql.expires_at > now()
                     order by ql.created_at desc limit 1),
    -- Clean Core result in customer language (no technical detail), the most recent one (what is implemented once the
    -- solution review checked it), and the link to its report, if one was sent.
    'clean_core', (select case when cc ->> 'level' is not null then jsonb_build_object(
                     'level', cc ->> 'level', 'requested_level', cc ->> 'requested_level', 'complies', cc -> 'complies',
                     'at', cc ->> 'at', 'implemented', cc ->> 'source' = 'solutionReview',
                     'summary', cc -> 'public' ->> 'summary', 'requested', cc -> 'public' ->> 'requested',
                     'components', coalesce(cc -> 'public' -> 'components', '[]'::jsonb),
                     'alternatives', coalesce(cc -> 'public' -> 'alternatives', '[]'::jsonb),
                     'link', (select jsonb_build_object('token', k.token, 'status', k.status, 'sent_at', k.sent_at, 'decided_at', k.decided_at, 'customer_name', k.customer_name)
                                from clean_core_links k where k.case_id = c.id and k.status <> 'revoked' and k.sent_at is not null
                               order by k.created_at desc limit 1)) end
                     from (select public._case_clean_core(s.notes::jsonb) cc from case_specifications s where s.case_id = c.id order by s.created_at desc limit 1) ccs),
    -- Questions to the customer (all but the discarded ones), grouped by category on the page.
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object('id', q ->> 'id', 'area', coalesce(nullif(q ->> 'area', ''), 'functional'), 'status', q ->> 'status',
               'text', q ->> 'text', 'answer', q ->> 'answer', 'assumption', q ->> 'assumption',
               -- What the customer sent through a questions link and the team has not applied yet.
               'customer_answer', case when coalesce(q ->> 'status', '') <> 'answered' then (
                  select ql.answers -> (q ->> 'id') ->> 'answer' from spec_question_links ql
                   where ql.case_id = c.id and ql.status = 'answered' and ql.answers ? (q ->> 'id')
                   order by ql.answered_at desc nulls last limit 1) end))
        from (select s.notes from case_specifications s where s.case_id = c.id order by s.created_at desc limit 1) s,
             jsonb_array_elements(case when jsonb_typeof(s.notes::jsonb -> 'questions') = 'array' then s.notes::jsonb -> 'questions' else '[]'::jsonb end) q
       where coalesce(q ->> 'status', '') <> 'discarded' and btrim(coalesce(q ->> 'text', '')) <> ''), '[]'::jsonb),
    -- Functional view of the process (process blueprint of the case): lanes and stages, without the technical objects.
    'process', (select case when jsonb_typeof(v -> 'stages') = 'array' and jsonb_array_length(v -> 'stages') > 0 then jsonb_build_object(
                  'lanes', coalesce(v -> 'lanes', '[]'::jsonb),
                  'stages', (select jsonb_agg(jsonb_build_object('id', st ->> 'id', 'title', st ->> 'title', 'summary', st ->> 'summary',
                               'steps', coalesce(st -> 'steps', '{}'::jsonb), 'external', coalesce((st ->> 'external')::boolean, false),
                               'requirements', coalesce(st -> 'requirements', '[]'::jsonb)) order by o)
                               from jsonb_array_elements(v -> 'stages') with ordinality x(st, o)),
                  -- Text of the requirements the stages name (the stage detail lists them, as in the case's Process tab).
                  'req_texts', coalesce((select jsonb_object_agg(r ->> 'id', r ->> 'text')
                                 from (select s.notes from case_specifications s where s.case_id = c.id order by s.created_at desc limit 1) sn,
                                      jsonb_array_elements(case when jsonb_typeof(sn.notes::jsonb -> 'requirements') = 'array' then sn.notes::jsonb -> 'requirements' else '[]'::jsonb end) r
                                where r ->> 'id' in (select jsonb_array_elements_text(st2 -> 'requirements') from jsonb_array_elements(v -> 'stages') st2
                                                      where jsonb_typeof(st2 -> 'requirements') = 'array')), '{}'::jsonb)) end
                 from (select ss.value -> c.id::text as v from system_settings ss where ss.key = 'sap_process_blueprint') pv))
  from case_hours_links l join cases c on c.id = l.case_id
  where l.token::text = p_token and l.status <> 'revoked'
  limit 1);
end $$;
