-- Hours in the project and customer status: for each case, the estimate of its plan, the billable hours logged and
-- the progress — computed like the case's Status tab (current plan plus previous-plan activities with billable
-- hours; tests the customer runs carry no hours). Used by the status tabs (case_hours_summaries) and the customer
-- links (project_status_by_token, customer_status_by_token), so the totals per case, per project and per customer
-- are the same everywhere.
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
  select jsonb_build_object('est', round(coalesce(sum(est), 0), 1), 'hours', round(coalesce(sum(bill), 0), 1),
                            'pct', case when count(*) > 0 then round(sum(pct * w) / sum(w)) else 0 end)
    into r from plan;
  return r;
end $$;
revoke execute on function public._case_hours_summary(uuid) from public, anon;
grant execute on function public._case_hours_summary(uuid) to service_role;

-- For the status tabs: the summary of each case the user can access.
create or replace function public.case_hours_summaries(p_case_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.is_approved_user() then return '{}'::jsonb; end if;
  return coalesce((select jsonb_object_agg(c.id, public._case_hours_summary(c.id))
                     from cases c where c.id = any(p_case_ids) and public.user_can_access_case(c.id)), '{}'::jsonb);
end $$;
revoke execute on function public.case_hours_summaries(uuid[]) from public, anon;
grant execute on function public.case_hours_summaries(uuid[]) to authenticated, service_role;

create or replace function public.project_status_by_token(p_token text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  return (select jsonb_build_object(
    'id', l.id, 'title', l.title, 'note', l.note, 'platform', l.platform,
    'created_at', l.created_at, 'sent_at', l.sent_at, 'expires_at', l.expires_at, 'expired', l.expires_at < now(),
    'creator_name', (select u.full_name from users u where u.id = l.created_by),
    'project', (select jsonb_build_object('name', p.name, 'description', p.description, 'start_date', to_jsonb(p) ->> 'start_date',
                                          'end_date', to_jsonb(p) ->> 'end_date',
                                          'customer', (select cu.name from customers cu where cu.id = (to_jsonb(p) ->> 'customer_id')::uuid))
                from projects p where p.id = l.project_id),
    'cases', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'title', c.title, 'case_ref', to_jsonb(c) ->> 'case_ref', 'status', c.status, 'priority', c.priority,
        'area_sap', c.area_sap, 'due_date', c.due_date, 'progress', to_jsonb(c) ->> 'progress_pct', 'hours', public._case_hours_summary(c.id),
        'created_at', c.created_at, 'updated_at', c.updated_at,
        'consultants', (select jsonb_agg(u.full_name order by u.full_name) from case_assignments ca join users u on u.id = ca.consultant_id
                         where ca.case_id = c.id and coalesce(ca.is_active, true)),
        'spec_status', (select s.status from case_specifications s where s.case_id = c.id order by s.created_at desc limit 1),
        'waiting', coalesce((
          select jsonb_agg(w order by w ->> 'since') from (
            select jsonb_build_object('kind', 'questions', 'token', q.token, 'since', coalesce(q.sent_at, q.created_at),
                                      'count', jsonb_array_length(coalesce(q.questions, '[]'::jsonb)), 'expires_at', q.expires_at) w
              from spec_question_links q
             where q.case_id = c.id and q.status = 'pending' and q.sent_at is not null and q.expires_at > now()
            union all
            select jsonb_build_object('kind', 'clean_core', 'token', k.token, 'since', k.sent_at, 'level', k.report ->> 'level', 'expires_at', k.expires_at)
              from clean_core_links k
             where k.case_id = c.id and k.status = 'pending' and k.sent_at is not null and k.expires_at > now()
            union all
            select jsonb_build_object('kind', 'tech_report', 'token', t.token, 'since', t.sent_at, 'expires_at', t.expires_at)
              from tech_test_reports t
             where t.case_id = c.id and t.status = 'sent' and (t.expires_at is null or t.expires_at > now())
            union all
            select * from (
              select jsonb_build_object('kind', 'spec_review', 'token', r.token, 'since', r.created_at, 'expires_at', r.expires_at)
                from spec_review_tokens r
               where r.case_id = c.id and r.status = 'pending' and (r.expires_at is null or r.expires_at > now())
                 and coalesce((select s.status from case_specifications s where s.case_id = c.id order by s.created_at desc limit 1), '') <> 'approved'
               order by r.created_at desc limit 1) sr
            union all
            select jsonb_build_object('kind', 'proposal', 'token', pp.token, 'since', pp.sent_at, 'title', pp.title, 'expires_at', pp.valid_until)
              from project_proposals pp
             where pp.project_id = l.project_id and pp.status in ('sent', 'viewed') and c.id = any(pp.case_ids) and pp.token is not null
               and c.status in ('open', 'new', 'returned', 'estimated', 'proposal_pending')
          ) x), '[]'::jsonb)
      ) order by c.created_at)
      from cases c where c.id = any(l.case_ids) and c.project_id = l.project_id), '[]'::jsonb))
  from project_status_links l
  where l.token::text = p_token and l.status <> 'revoked'
  limit 1);
end $$;

create or replace function public.customer_status_by_token(p_token text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  return (select jsonb_build_object(
    'id', l.id, 'title', l.title, 'note', l.note, 'platform', l.platform,
    'created_at', l.created_at, 'sent_at', l.sent_at, 'expires_at', l.expires_at, 'expired', l.expires_at < now(),
    'creator_name', (select u.full_name from users u where u.id = l.created_by),
    'scope', 'customer',
    'project', (select jsonb_build_object('name', cu.name, 'customer', cu.name, 'scope', 'customer',
                                          'projects', (select jsonb_agg(p.name order by p.name) from projects p
                                                        where p.customer_id = l.customer_id and p.id in (select c2.project_id from cases c2 where c2.id = any(l.case_ids))))
                from customers cu where cu.id = l.customer_id),
    'cases', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'title', c.title, 'project_name', (select p.name from projects p where p.id = c.project_id), 'case_ref', to_jsonb(c) ->> 'case_ref', 'status', c.status, 'priority', c.priority,
        'area_sap', c.area_sap, 'due_date', c.due_date, 'progress', to_jsonb(c) ->> 'progress_pct', 'hours', public._case_hours_summary(c.id),
        'created_at', c.created_at, 'updated_at', c.updated_at,
        'consultants', (select jsonb_agg(u.full_name order by u.full_name) from case_assignments ca join users u on u.id = ca.consultant_id
                         where ca.case_id = c.id and coalesce(ca.is_active, true)),
        'spec_status', (select s.status from case_specifications s where s.case_id = c.id order by s.created_at desc limit 1),
        'waiting', coalesce((
          select jsonb_agg(w order by w ->> 'since') from (
            select jsonb_build_object('kind', 'questions', 'token', q.token, 'since', coalesce(q.sent_at, q.created_at),
                                      'count', jsonb_array_length(coalesce(q.questions, '[]'::jsonb)), 'expires_at', q.expires_at) w
              from spec_question_links q
             where q.case_id = c.id and q.status = 'pending' and q.sent_at is not null and q.expires_at > now()
            union all
            select jsonb_build_object('kind', 'clean_core', 'token', k.token, 'since', k.sent_at, 'level', k.report ->> 'level', 'expires_at', k.expires_at)
              from clean_core_links k
             where k.case_id = c.id and k.status = 'pending' and k.sent_at is not null and k.expires_at > now()
            union all
            select jsonb_build_object('kind', 'tech_report', 'token', t.token, 'since', t.sent_at, 'expires_at', t.expires_at)
              from tech_test_reports t
             where t.case_id = c.id and t.status = 'sent' and (t.expires_at is null or t.expires_at > now())
            union all
            select * from (
              select jsonb_build_object('kind', 'spec_review', 'token', r.token, 'since', r.created_at, 'expires_at', r.expires_at)
                from spec_review_tokens r
               where r.case_id = c.id and r.status = 'pending' and (r.expires_at is null or r.expires_at > now())
                 and coalesce((select s.status from case_specifications s where s.case_id = c.id order by s.created_at desc limit 1), '') <> 'approved'
               order by r.created_at desc limit 1) sr
            union all
            select jsonb_build_object('kind', 'proposal', 'token', pp.token, 'since', pp.sent_at, 'title', pp.title, 'expires_at', pp.valid_until)
              from project_proposals pp
             where pp.project_id = c.project_id and pp.status in ('sent', 'viewed') and c.id = any(pp.case_ids) and pp.token is not null
               and c.status in ('open', 'new', 'returned', 'estimated', 'proposal_pending')
          ) x), '[]'::jsonb)
      ) order by c.created_at)
      from cases c where c.id = any(l.case_ids) and c.project_id in (select p.id from projects p where p.customer_id = l.customer_id)), '[]'::jsonb))
  from customer_status_links l
  where l.token::text = p_token and l.status <> 'revoked'
  limit 1);
end $$;
