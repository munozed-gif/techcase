-- Clean Core verification sent to the customer: the result of the Clean Core check of the request (level,
-- justification per component, alternatives), e-mailed with a link to a short report (/clean-core/:token,
-- no login). The customer accepts the result and says whether they want the estimate of the alternatives;
-- on acceptance they get access to the pending questions (a spec_question_links row is opened for them).
create table if not exists public.clean_core_links (
  id                uuid primary key default gen_random_uuid(),
  token             uuid not null unique default gen_random_uuid(),
  case_id           uuid not null references public.cases(id) on delete cascade,
  case_title        text,
  report            jsonb not null default '{}'::jsonb,   -- snapshot: { level, possible, requested, complies, summary, conclusion, components[], alternatives[], env, at, live }
  pending_questions jsonb not null default '[]'::jsonb,   -- snapshot of the open questions: [{ id, kind, area, text, sources, assumption }]
  status            text not null default 'pending' check (status in ('pending', 'accepted', 'revoked')),
  want_estimates    boolean,
  estimate_alternatives jsonb not null default '[]'::jsonb,   -- ids of the alternatives the customer wants estimated
  customer_comment  text,
  customer_name     text,
  customer_email    text,
  decided_at        timestamptz,
  questions_link_id uuid references public.spec_question_links(id) on delete set null,
  recipients        jsonb not null default '[]'::jsonb,
  sent_at           timestamptz,
  created_by        uuid default auth.uid(),
  created_at        timestamptz not null default now(),
  expires_at        timestamptz not null default (now() + interval '30 days'),
  platform          jsonb
);
create index if not exists clean_core_links_case_idx on public.clean_core_links(case_id);

alter table public.clean_core_links enable row level security;
drop policy if exists ccl_case_team on public.clean_core_links;
create policy ccl_case_team on public.clean_core_links for all to authenticated
  using ((select public.is_approved_user()) and public.user_can_access_case(case_id))
  with check ((select public.is_approved_user()) and public.user_can_access_case(case_id));
revoke all on public.clean_core_links from anon;

-- Public page: read by token (with the case information of the side bar and, once accepted, the questions link).
create or replace function public.clean_core_by_token(p_token text)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'id', l.id, 'case_title', l.case_title, 'report', l.report,
    'pending_questions', jsonb_array_length(l.pending_questions),
    'status', l.status, 'want_estimates', l.want_estimates, 'estimate_alternatives', l.estimate_alternatives,
    'customer_comment', l.customer_comment, 'customer_name', l.customer_name, 'decided_at', l.decided_at,
    'expires_at', l.expires_at, 'expired', l.expires_at < now(), 'platform', l.platform,
    'created_at', l.created_at, 'sent_at', l.sent_at,
    'questions_token', (select q.token from spec_question_links q where q.id = l.questions_link_id and q.status <> 'revoked'),
    'questions_status', (select q.status from spec_question_links q where q.id = l.questions_link_id),
    'case_ref', to_jsonb(c) ->> 'case_ref', 'priority', c.priority, 'area_sap', c.area_sap,
    'project', (select p.name from projects p where p.id = c.project_id),
    'consultants', (select jsonb_agg(u.full_name order by u.full_name) from case_assignments ca join users u on u.id = ca.consultant_id
                     where ca.case_id = c.id and coalesce(ca.is_active, true)),
    'creator_name', (select u.full_name from users u where u.id = l.created_by))
  from clean_core_links l left join cases c on c.id = l.case_id
  where l.token::text = p_token and l.status <> 'revoked'
  limit 1;
$$;

-- Public page: the customer accepts the result (name required), says whether they want the estimate of the
-- alternatives, and gets the pending questions: an open questions link of the case is reused, else one is
-- created from the snapshot. The team (who sent it and the active consultants) is notified in the app.
create or replace function public.clean_core_respond(p_token text, p_name text, p_email text default null,
                                                     p_want_estimates boolean default false, p_alternatives jsonb default '[]'::jsonb,
                                                     p_comment text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v clean_core_links%rowtype; v_q uuid; v_qtoken uuid; v_alts jsonb; r record;
begin
  select * into v from clean_core_links where token::text = p_token for update;
  if not found or v.status = 'revoked' then raise exception 'Link not found' using errcode = '42501'; end if;
  if v.expires_at < now() then raise exception 'This link has expired' using errcode = '42501'; end if;
  if v.status = 'accepted' then raise exception 'The result was already accepted' using errcode = '42501'; end if;
  if coalesce(btrim(p_name), '') = '' then raise exception 'Your name is required' using errcode = '22023'; end if;
  -- Only ids of alternatives of this report.
  select coalesce(jsonb_agg(a ->> 'id'), '[]'::jsonb) into v_alts
    from jsonb_array_elements(coalesce(v.report -> 'alternatives', '[]'::jsonb)) a
   where coalesce(p_want_estimates, false) and jsonb_typeof(p_alternatives) = 'array' and p_alternatives ? (a ->> 'id');
  if coalesce(p_want_estimates, false) and jsonb_array_length(v_alts) = 0 then
    select coalesce(jsonb_agg(a ->> 'id'), '[]'::jsonb) into v_alts from jsonb_array_elements(coalesce(v.report -> 'alternatives', '[]'::jsonb)) a;
  end if;

  -- Pending questions: reuse an open link of the whole case, else open one with the snapshot.
  if jsonb_array_length(v.pending_questions) > 0 then
    select q.id into v_q from spec_question_links q
     where q.case_id = v.case_id and q.status = 'pending' and q.expires_at > now() and coalesce(q.platform ->> 'area', '') = ''
     order by q.created_at desc limit 1;
    if v_q is null then
      insert into spec_question_links (case_id, case_title, questions, platform, created_by, recipients)
      values (v.case_id, v.case_title, v.pending_questions,
              coalesce(v.platform, '{}'::jsonb) - 'kind' || jsonb_build_object('area', null, 'via', 'clean_core'), v.created_by,
              jsonb_build_array(jsonb_build_object('name', btrim(p_name), 'email', nullif(btrim(coalesce(p_email, '')), ''))))
      returning id into v_q;
    end if;
  end if;

  update clean_core_links
     set status = 'accepted', decided_at = now(), customer_name = left(btrim(p_name), 200),
         customer_email = nullif(left(btrim(coalesce(p_email, '')), 200), ''),
         want_estimates = coalesce(p_want_estimates, false), estimate_alternatives = v_alts,
         customer_comment = nullif(left(btrim(coalesce(p_comment, '')), 4000), ''),
         questions_link_id = coalesce(v_q, questions_link_id)
   where id = v.id;
  select token into v_qtoken from spec_question_links where id = v_q;

  for r in select distinct x.uid from (
             select v.created_by as uid
             union select ca.consultant_id from case_assignments ca where ca.case_id = v.case_id and coalesce(ca.is_active, true)) x
           where x.uid is not null loop
    insert into notifications (user_id, title, body, is_read, event_type, case_id)
    values (r.uid, 'Clean Core aceptado por el cliente',
            format('%s aceptó el resultado Clean Core (nivel %s) de "%s"%s%s.', btrim(p_name), coalesce(v.report ->> 'level', '?'), coalesce(v.case_title, 'el caso'),
                   case when coalesce(p_want_estimates, false) then ' y pide la estimación de las alternativas' else '' end,
                   case when v_q is not null then ' — tiene acceso a las preguntas pendientes' else '' end),
            false, 'clean_core', v.case_id);
  end loop;
  return jsonb_build_object('ok', true, 'questions_token', v_qtoken);
end $$;

-- E-mail the link (one per address, not again to the same address within 10 minutes), like spec_questions_send.
create or replace function public.clean_core_send(p_link uuid, p_recipients jsonb, p_subject text, p_html text, p_app_url text, p_lang text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare l clean_core_links%rowtype; x jsonb; v_email text; v_n int := 0; v_skip int := 0; v_url text; v_done text[] := '{}';
begin
  select * into l from clean_core_links where id = p_link;
  if not found then raise exception 'Link not found'; end if;
  if not (public.is_approved_user() and public.user_can_access_case(l.case_id)) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if l.status in ('revoked', 'accepted') then raise exception 'This link was already accepted or revoked'; end if;
  if coalesce(btrim(p_app_url), '') = '' then raise exception 'Missing app url'; end if;
  v_url := rtrim(btrim(p_app_url), '/') || '/clean-core/' || l.token;
  if jsonb_typeof(p_recipients) = 'array' and coalesce(p_html, '') <> '' then
    for x in select * from jsonb_array_elements(p_recipients) loop
      v_email := lower(btrim(coalesce(x ->> 'email', '')));
      if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or v_email = any(v_done) then continue; end if;
      v_done := v_done || v_email;
      if exists (select 1 from email_outbox o where o.kind = 'clean_core' and lower(o.to_email) = v_email
                  and o.ref ->> 'link_id' = l.id::text and o.created_at > now() - interval '10 minutes') then
        v_skip := v_skip + 1; continue;
      end if;
      insert into email_outbox (to_email, subject, title, body_html, html_full, kind, ref)
      values (v_email, left(coalesce(nullif(p_subject, ''), 'Verificación Clean Core'), 250), p_subject, '',
              replace(replace(p_html, '{{link_url}}', v_url), '{{name}}', _html_esc(coalesce(nullif(btrim(x ->> 'name'), ''), ''))),
              'clean_core', jsonb_build_object('link_id', l.id, 'case_id', l.case_id));
      v_n := v_n + 1;
    end loop;
  end if;
  update clean_core_links
     set recipients = (select coalesce(jsonb_agg(e), '[]'::jsonb) from (
            select distinct on (lower(e ->> 'email')) e from jsonb_array_elements(coalesce(l.recipients, '[]'::jsonb) || coalesce(p_recipients, '[]'::jsonb)) e
             where coalesce(e ->> 'email', '') <> '') s),
         sent_at = case when v_n > 0 then now() else sent_at end,
         platform = case when coalesce(p_lang, '') <> '' then coalesce(platform, '{}'::jsonb) || jsonb_build_object('lang', p_lang) else platform end
   where id = l.id;
  return jsonb_build_object('ok', true, 'emails', v_n, 'skipped', v_skip, 'url', v_url);
end $$;

revoke execute on function public.clean_core_by_token(text) from public;
revoke execute on function public.clean_core_respond(text, text, text, boolean, jsonb, text) from public;
revoke execute on function public.clean_core_send(uuid, jsonb, text, text, text, text) from public, anon;
grant execute on function public.clean_core_by_token(text) to anon, authenticated, service_role;
grant execute on function public.clean_core_respond(text, text, text, boolean, jsonb, text) to anon, authenticated, service_role;
grant execute on function public.clean_core_send(uuid, jsonb, text, text, text, text) to authenticated, service_role;
