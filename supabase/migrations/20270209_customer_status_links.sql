-- Customer status for the customer: like the project status (/project-status/:token) but over all the projects of a
-- customer (/customer-status/:token, no login). Opened from the partner's Customers list. The page reads the selected
-- cases as they are now (live), each with its project, and what the team waits for from the customer.
create table if not exists public.customer_status_links (
  id          uuid primary key default gen_random_uuid(),
  token       uuid not null unique default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  case_ids    uuid[] not null default '{}',
  title       text,
  note        text,
  status      text not null default 'pending' check (status in ('pending', 'revoked')),
  recipients  jsonb not null default '[]'::jsonb,
  sent_at     timestamptz,
  platform    jsonb,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default (now() + interval '60 days')
);
create index if not exists customer_status_links_customer_idx on public.customer_status_links(customer_id);

-- The team of a customer: whoever can access at least one of its projects.
create or replace function public.user_can_access_customer_status(p_customer uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from projects p where p.customer_id = p_customer and public.user_can_access_project(p.id));
$$;
revoke execute on function public.user_can_access_customer_status(uuid) from public, anon;
grant execute on function public.user_can_access_customer_status(uuid) to authenticated, service_role;

alter table public.customer_status_links enable row level security;
create policy csl_customer_team on public.customer_status_links for all to authenticated
  using ((select public.is_approved_user()) and public.user_can_access_customer_status(customer_id))
  with check ((select public.is_approved_user()) and public.user_can_access_customer_status(customer_id));
revoke all on public.customer_status_links from anon;

-- Public page: the customer, the selected cases (of any of its projects) as they are now, and what waits for the customer.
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
        'area_sap', c.area_sap, 'due_date', c.due_date, 'progress', to_jsonb(c) ->> 'progress_pct',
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

-- E-mail the link (one per address, not again to the same address within 10 minutes), like clean_core_send.
create or replace function public.customer_status_send(p_link uuid, p_recipients jsonb, p_subject text, p_html text, p_app_url text, p_lang text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare l customer_status_links%rowtype; x jsonb; v_email text; v_n int := 0; v_skip int := 0; v_url text; v_done text[] := '{}';
begin
  select * into l from customer_status_links where id = p_link;
  if not found then raise exception 'Link not found'; end if;
  if not (public.is_approved_user() and public.user_can_access_customer_status(l.customer_id)) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if l.status = 'revoked' then raise exception 'This link was revoked'; end if;
  if coalesce(btrim(p_app_url), '') = '' then raise exception 'Missing app url'; end if;
  v_url := rtrim(btrim(p_app_url), '/') || '/customer-status/' || l.token;
  if jsonb_typeof(p_recipients) = 'array' and coalesce(p_html, '') <> '' then
    for x in select * from jsonb_array_elements(p_recipients) loop
      v_email := lower(btrim(coalesce(x ->> 'email', '')));
      if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or v_email = any(v_done) then continue; end if;
      v_done := v_done || v_email;
      if exists (select 1 from email_outbox o where o.kind = 'customer_status' and lower(o.to_email) = v_email
                  and o.ref ->> 'link_id' = l.id::text and o.created_at > now() - interval '10 minutes') then
        v_skip := v_skip + 1; continue;
      end if;
      insert into email_outbox (to_email, subject, title, body_html, html_full, kind, ref)
      values (v_email, left(coalesce(nullif(p_subject, ''), 'Estatus del cliente'), 250), p_subject, '',
              replace(replace(p_html, '{{link_url}}', v_url), '{{name}}', _html_esc(coalesce(nullif(btrim(x ->> 'name'), ''), ''))),
              'customer_status', jsonb_build_object('link_id', l.id, 'customer_id', l.customer_id));
      v_n := v_n + 1;
    end loop;
  end if;
  update customer_status_links
     set recipients = (select coalesce(jsonb_agg(e), '[]'::jsonb) from (
            select distinct on (lower(e ->> 'email')) e from jsonb_array_elements(coalesce(l.recipients, '[]'::jsonb) || coalesce(p_recipients, '[]'::jsonb)) e
             where coalesce(e ->> 'email', '') <> '') s),
         sent_at = case when v_n > 0 then now() else sent_at end,
         platform = case when coalesce(p_lang, '') <> '' then coalesce(platform, '{}'::jsonb) || jsonb_build_object('lang', p_lang) else platform end
   where id = l.id;
  return jsonb_build_object('ok', true, 'emails', v_n, 'skipped', v_skip, 'url', v_url);
end $$;


revoke execute on function public.customer_status_by_token(text) from public;
revoke execute on function public.customer_status_send(uuid, jsonb, text, text, text, text) from public, anon;
grant execute on function public.customer_status_by_token(text) to anon, authenticated, service_role;
grant execute on function public.customer_status_send(uuid, jsonb, text, text, text, text) to authenticated, service_role;
