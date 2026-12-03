-- Customer questions link: recipients and e-mail sending (like the technical tests report), and the case
-- information the public page shows in its side bar.
alter table public.spec_question_links
  add column if not exists recipients jsonb not null default '[]'::jsonb,
  add column if not exists sent_at timestamptz;

-- Queue one e-mail per recipient ({{name}} and {{link_url}} replaced) and record who it was sent to.
-- p_lang: language of the user who sends it — the page is shown in that language.
create or replace function public.spec_questions_send(p_link uuid, p_recipients jsonb, p_subject text, p_html text, p_app_url text, p_lang text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare l spec_question_links%rowtype; x jsonb; v_email text; v_n int := 0; v_url text;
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
      if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then continue; end if;
      insert into email_outbox (to_email, subject, title, body_html, html_full, kind, ref)
      values (v_email, left(coalesce(nullif(p_subject, ''), 'Preguntas sobre su requerimiento'), 250), p_subject, '',
              replace(replace(p_html, '{{link_url}}', v_url), '{{name}}', _html_esc(coalesce(nullif(btrim(x ->> 'name'), ''), ''))),
              'spec_questions', jsonb_build_object('link_id', l.id, 'case_id', l.case_id));
      v_n := v_n + 1;
    end loop;
  end if;
  update spec_question_links
     set recipients = (select coalesce(jsonb_agg(e), '[]'::jsonb) from (
            select distinct on (lower(e ->> 'email')) e from jsonb_array_elements(coalesce(l.recipients, '[]'::jsonb) || coalesce(p_recipients, '[]'::jsonb)) e
             where coalesce(e ->> 'email', '') <> '') s),
         sent_at = case when v_n > 0 then now() else sent_at end,
         platform = case when coalesce(p_lang, '') <> '' then coalesce(platform, '{}'::jsonb) || jsonb_build_object('lang', p_lang) else platform end
   where id = l.id;
  return jsonb_build_object('ok', true, 'emails', v_n, 'url', v_url);
end $$;
grant execute on function public.spec_questions_send(uuid, jsonb, text, text, text, text) to authenticated;

create or replace function public.spec_questions_by_token(p_token text)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'id', l.id, 'case_title', l.case_title, 'questions', l.questions, 'answers', l.answers,
    'status', l.status, 'customer_name', l.customer_name, 'answered_at', l.answered_at,
    'expires_at', l.expires_at, 'expired', l.expires_at < now(), 'platform', l.platform,
    'created_at', l.created_at, 'sent_at', l.sent_at,
    'case_ref', to_jsonb(c) ->> 'case_ref', 'priority', c.priority, 'area_sap', c.area_sap,
    'project', (select p.name from projects p where p.id = c.project_id),
    'consultants', (select jsonb_agg(u.full_name order by u.full_name) from case_assignments ca join users u on u.id = ca.consultant_id
                     where ca.case_id = c.id and coalesce(ca.is_active, true)),
    'creator_name', (select u.full_name from users u where u.id = l.created_by))
  from spec_question_links l left join cases c on c.id = l.case_id
  where l.token::text = p_token and l.status <> 'revoked'
  limit 1;
$$;
