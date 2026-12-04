-- Service commitment of a case: whether the requirement is ours to serve (it decides the version of the
-- customer reports — full or limited — and whether specs can be generated / estimated).
--   committed when: the current lifecycle stage has rules.commits_service, or the project has an active hours plan,
--   or a manager / admin marked it; service_commitment.mode = 'evaluation' forces "evaluation only".
alter table public.cases add column if not exists service_commitment jsonb;
comment on column public.cases.service_commitment is '{ mode: committed | evaluation, reason, note, by, by_name, at } — manual override of the service commitment';

-- Stages that mean the service is committed. Support Center: confirmed and later (not open / returned / cancelled).
-- Help Desk Support: every ticket is served under the contract (all but cancelled). The Spec tab is visible while
-- Open (only the compiled context without commitment).
update public.lifecycle_templates t
   set stages = (select jsonb_agg(
       case
         when s ->> 'key' in ('open', 'returned', 'cancelled') then
           case when s ->> 'key' = 'open' then
             jsonb_set(jsonb_set(s, '{rules,visible_tabs}', (s -> 'rules' -> 'visible_tabs') || '["spec"]'::jsonb),
                       '{rules,tab_order}', coalesce(s -> 'rules' -> 'tab_order', '[]'::jsonb) || '["spec"]'::jsonb)
           else s end
         else jsonb_set(s, '{rules}', coalesce(s -> 'rules', '{}'::jsonb) || '{"commits_service": true}'::jsonb)
       end order by o)
     from jsonb_array_elements(t.stages) with ordinality x(s, o))
 where t.key = 'support'
   and not exists (select 1 from jsonb_array_elements(t.stages) s where s -> 'rules' ? 'commits_service');

update public.lifecycle_templates t
   set stages = (select jsonb_agg(
       case when s ->> 'key' = 'cancelled' then s
            else jsonb_set(s, '{rules}', coalesce(s -> 'rules', '{}'::jsonb) || '{"commits_service": true}'::jsonb) end order by o)
     from jsonb_array_elements(t.stages) with ordinality x(s, o))
 where t.key = 'help_desk'
   and not exists (select 1 from jsonb_array_elements(t.stages) s where s -> 'rules' ? 'commits_service');

-- Recipients of the e-mails kept with the date of each send (the send card and the link lists show them).
create or replace function public._merge_recipients(p_old jsonb, p_new jsonb, p_sent text[])
returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(e order by e ->> 'sent_at' desc nulls last), '[]'::jsonb) from (
    select distinct on (lower(e ->> 'email')) e from (
      select e, 1 as pri from jsonb_array_elements(coalesce(p_old, '[]'::jsonb)) e
      union all
      select case when lower(e ->> 'email') = any(p_sent)
                  then e || jsonb_build_object('sent_at', now(), 'sends', coalesce((select (o ->> 'sends')::int from jsonb_array_elements(coalesce(p_old, '[]'::jsonb)) o
                                                                                   where lower(o ->> 'email') = lower(e ->> 'email') limit 1), 0) + 1)
                  else e end, 0 from jsonb_array_elements(coalesce(p_new, '[]'::jsonb)) e
    ) x where coalesce(e ->> 'email', '') <> ''
    order by lower(e ->> 'email'), (lower(e ->> 'email') = any(p_sent)) desc, pri
  ) s;
$$;

create or replace function public.spec_questions_send(p_link uuid, p_recipients jsonb, p_subject text, p_html text, p_app_url text, p_lang text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare l spec_question_links%rowtype; x jsonb; v_email text; v_n int := 0; v_skip int := 0; v_url text; v_done text[] := '{}'; v_sent text[] := '{}';
begin
  select * into l from spec_question_links where id = p_link;
  if not found then raise exception 'Link not found'; end if;
  if not (public.is_approved_user() and public.user_can_access_case(l.case_id)) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if l.status in ('revoked', 'answered') then raise exception 'This link was already answered or revoked'; end if;
  if coalesce(btrim(p_app_url), '') = '' then raise exception 'Missing app url'; end if;
  v_url := rtrim(btrim(p_app_url), '/') || '/questions/' || l.token;
  if jsonb_typeof(p_recipients) = 'array' and coalesce(p_html, '') <> '' then
    for x in select * from jsonb_array_elements(p_recipients) loop
      v_email := lower(btrim(coalesce(x ->> 'email', '')));
      if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or v_email = any(v_done) then continue; end if;
      v_done := v_done || v_email;
      if exists (select 1 from email_outbox o where o.kind = 'spec_questions' and lower(o.to_email) = v_email
                  and o.ref ->> 'link_id' = l.id::text and o.created_at > now() - interval '10 minutes') then
        v_skip := v_skip + 1; continue;
      end if;
      insert into email_outbox (to_email, subject, title, body_html, html_full, kind, ref)
      values (v_email, left(coalesce(nullif(p_subject, ''), 'Preguntas sobre su requerimiento'), 250), p_subject, '',
              replace(replace(p_html, '{{link_url}}', v_url), '{{name}}', _html_esc(coalesce(nullif(btrim(x ->> 'name'), ''), ''))),
              'spec_questions', jsonb_build_object('link_id', l.id, 'case_id', l.case_id));
      v_n := v_n + 1; v_sent := v_sent || v_email;
    end loop;
  end if;
  update spec_question_links
     set recipients = public._merge_recipients(l.recipients, p_recipients, v_sent),
         sent_at = case when v_n > 0 then now() else sent_at end,
         platform = case when coalesce(p_lang, '') <> '' then coalesce(platform, '{}'::jsonb) || jsonb_build_object('lang', p_lang) else platform end
   where id = l.id;
  return jsonb_build_object('ok', true, 'emails', v_n, 'skipped', v_skip, 'url', v_url);
end $$;

create or replace function public.clean_core_send(p_link uuid, p_recipients jsonb, p_subject text, p_html text, p_app_url text, p_lang text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare l clean_core_links%rowtype; x jsonb; v_email text; v_n int := 0; v_skip int := 0; v_url text; v_done text[] := '{}'; v_sent text[] := '{}';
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
      v_n := v_n + 1; v_sent := v_sent || v_email;
    end loop;
  end if;
  update clean_core_links
     set recipients = public._merge_recipients(l.recipients, p_recipients, v_sent),
         sent_at = case when v_n > 0 then now() else sent_at end,
         platform = case when coalesce(p_lang, '') <> '' then coalesce(platform, '{}'::jsonb) || jsonb_build_object('lang', p_lang) else platform end
   where id = l.id;
  return jsonb_build_object('ok', true, 'emails', v_n, 'skipped', v_skip, 'url', v_url);
end $$;

-- Acceptance notice says which version was accepted and, for the limited one, that a proposal was asked.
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
            format('%s aceptó el resultado Clean Core (nivel %s, versión %s) de "%s"%s%s.', btrim(p_name), coalesce(v.report ->> 'level', '?'), case when v.report ->> 'version' = 'limited' then 'limitada' else 'completa' end, coalesce(v.case_title, 'el caso'),
                   case when coalesce(p_want_estimates, false) then case when v.report ->> 'version' = 'limited' then ' y pide una propuesta para atenderlo' else ' y pide la estimación de las alternativas' end else '' end,
                   case when v_q is not null then ' — tiene acceso a las preguntas pendientes' else '' end),
            false, 'clean_core', v.case_id);
  end loop;
  return jsonb_build_object('ok', true, 'questions_token', v_qtoken);
end $$;

