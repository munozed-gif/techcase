-- The customer approves some cases of a proposal from its link (/proposal/:token), not only the whole proposal.
-- The same rules as accepting the proposal, for those cases: Estimated with the budget of the proposal, the spec
-- approved, marked as committed; the team is notified. A personal link must be allowed to decide. The proposal stays
-- open for the other cases. proposal_by_token also returns the cases with their state, for the page.
create or replace function public.proposal_accept_cases_token(p_token text, p_cases uuid[], p_name text, p_note text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare l proposal_recipient_links%rowtype; v project_proposals%rowtype; c uuid; v_title text; v_budget numeric; v_spec uuid;
        v_note text; v_name text; v_n int := 0; v_titles text[] := '{}'; u uuid;
begin
  select * into l from proposal_recipient_links where token = p_token and active;
  if found then
    if not l.can_decide then raise exception 'This link can only view the proposal' using errcode = '42501'; end if;
    select * into v from project_proposals where id = l.proposal_id for update;
  else
    select * into v from project_proposals where token = p_token for update;
  end if;
  if v.id is null then raise exception 'Proposal not found' using errcode = '42501'; end if;
  if v.status not in ('sent', 'viewed', 'changes_requested') then raise exception 'This proposal can no longer be answered' using errcode = '42501'; end if;
  if v.valid_until is not null and v.valid_until < current_date then raise exception 'This proposal has expired' using errcode = '42501'; end if;
  v_name := coalesce(nullif(btrim(coalesce(p_name, '')), ''), l.name, l.email);
  if coalesce(btrim(v_name), '') = '' then raise exception 'Your name is required' using errcode = '22023'; end if;
  if coalesce(array_length(p_cases, 1), 0) = 0 then raise exception 'Choose at least one case' using errcode = '22023'; end if;
  v_note := 'Aprobado por ' || btrim(v_name) || ' desde el enlace de la propuesta ' || v.title
            || coalesce(': ' || nullif(btrim(coalesce(p_note, '')), ''), '');

  foreach c in array p_cases loop
    continue when not (c = any (v.case_ids));
    select title into v_title from cases where id = c and status::text = 'proposal_pending';
    continue when v_title is null;
    v_budget := case when coalesce(v.totals ->> 'type', 'cases') = 'cases' then nullif(v.totals -> 'cases' -> c::text ->> 'budget', '')::numeric end;
    if v_budget is not null then update cases set budget = round(v_budget, 2), currency = v.currency where id = c; end if;
    select id into v_spec from case_specifications where case_id = c order by created_at desc limit 1;
    if v_spec is not null then
      update case_specifications set status = 'approved', approved_at = now(), rejected_reason = null, updated_at = now()
       where id = v_spec and status is distinct from 'approved';
      if found then
        insert into audit_logs (event_type, user_id, entity_type, entity_id, entity_name, old_value, new_value, metadata)
        values ('spec.approved', null, 'case', c::text, v_title, null, jsonb_build_object('spec_status', 'approved'),
                jsonb_build_object('source', 'proposal_case', 'proposal_id', v.id, 'approved_by_customer', btrim(v_name)));
      end if;
    end if;
    update cases set service_commitment = jsonb_build_object('mode', 'committed', 'at', now(), 'by', null,
           'by_name', btrim(v_name), 'note', left(v_note, 500)) where id = c;
    perform public._proposal_case_status(c, 'estimated', null, v_note);
    update project_proposals set case_prev_status = case_prev_status - c::text where id = v.id;
    v_n := v_n + 1; v_titles := v_titles || v_title;
  end loop;
  if v_n = 0 then raise exception 'None of the chosen cases is waiting for a decision' using errcode = '22023'; end if;

  insert into proposal_events (proposal_id, event, actor_name, note)
  values (v.id, 'case_accepted', btrim(v_name), left(array_to_string(v_titles, '; ') || coalesce(' · ' || nullif(btrim(coalesce(p_note, '')), ''), ''), 1000));
  for u in
    select distinct x from (
      select v.created_by as x
      union select m.user_id from partner_members m where m.partner_id = v.partner_id and m.role in ('owner','admin')
    ) s where x is not null
  loop
    insert into notifications (user_id, type, title, body, payload, event_type)
    values (u, 'proposal', 'Casos aprobados por el cliente',
            btrim(v_name) || ' aprobó ' || v_n || ' caso(s) de ' || v.title || ': ' || array_to_string(v_titles, '; '),
            jsonb_build_object('proposal_id', v.id, 'project_id', v.project_id), 'proposal');
  end loop;
  return jsonb_build_object('ok', true, 'accepted', v_n);
end $$;
revoke execute on function public.proposal_accept_cases_token(text, uuid[], text, text) from public;
grant execute on function public.proposal_accept_cases_token(text, uuid[], text, text) to anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.proposal_by_token(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v project_proposals%ROWTYPE; l proposal_recipient_links%ROWTYPE; d jsonb; closed boolean;
        v_ua text; v_view uuid;
BEGIN
  SELECT * INTO l FROM proposal_recipient_links WHERE token = p_token AND active;
  IF FOUND THEN
    SELECT * INTO v FROM project_proposals WHERE id = l.proposal_id;
    BEGIN v_ua := left(current_setting('request.headers', true)::json ->> 'user-agent', 400);
    EXCEPTION WHEN others THEN v_ua := NULL; END;
    UPDATE proposal_recipient_links SET views = views + 1, last_viewed_at = now(), first_viewed_at = coalesce(first_viewed_at, now()) WHERE id = l.id;
    INSERT INTO proposal_link_views (link_id, user_agent, kind)
    VALUES (l.id, v_ua, CASE WHEN public.proposal_ua_is_bot(v_ua) THEN 'bot' ELSE 'unconfirmed' END)
    RETURNING id INTO v_view;
    d := l.docs;
  ELSE
    SELECT * INTO v FROM project_proposals WHERE token = p_token;
    d := '{"proposal":true,"deck":true,"summary":true,"attachments":true}'::jsonb;
    IF v.status = 'sent' THEN
      UPDATE project_proposals SET status = 'viewed', viewed_at = now() WHERE id = v.id;
      INSERT INTO proposal_events (proposal_id, event, actor_name) VALUES (v.id, 'viewed', NULL);
      v.status := 'viewed'; v.viewed_at := now();
    END IF;
  END IF;
  IF v.id IS NULL OR v.status IN ('draft') THEN RETURN NULL; END IF;
  closed := v.status IN ('withdrawn','superseded');
  RETURN jsonb_build_object(
    'id', v.id, 'title', v.title, 'version', v.version, 'status', v.status, 'language', v.language,
    'currency', v.currency,
    'totals', CASE WHEN (d ->> 'proposal')::boolean THEN v.totals END,
    'valid_until', v.valid_until, 'sent_at', v.sent_at,
    'decided_at', v.decided_at, 'decided_by_name', v.decided_by_name, 'decision_note', v.decision_note,
    'accepted_option', CASE WHEN (d ->> 'proposal')::boolean THEN v.accepted_option END,
    'html',         CASE WHEN closed OR NOT (d ->> 'proposal')::boolean THEN NULL ELSE v.html END,
    'deck_html',    CASE WHEN closed OR NOT (d ->> 'deck')::boolean THEN NULL ELSE v.deck_html END,
    'summary_html', CASE WHEN closed OR NOT (d ->> 'summary')::boolean THEN NULL ELSE v.summary_html END,
    'attachments',  CASE WHEN closed OR NOT (d ->> 'attachments')::boolean THEN '[]'::jsonb ELSE v.attachments END,
    'docs', d,
    'view_id', v_view,
    'recipient', CASE WHEN l.id IS NOT NULL THEN jsonb_build_object('name', l.name, 'can_decide', l.can_decide) END,
    'project_name', (SELECT name FROM projects WHERE id = v.project_id),
    'partner_name', (SELECT name FROM partners WHERE id = v.partner_id),
    'customer_name', (SELECT name FROM customers WHERE id = v.customer_id),
    -- The cases, to approve them one by one: still waiting (Proposal pending) or already approved.
    'cases', CASE WHEN closed OR coalesce(v.totals ->> 'type', 'cases') <> 'cases' THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'pending', c.status::text = 'proposal_pending',
               'budget', CASE WHEN (d ->> 'proposal')::boolean THEN v.totals -> 'cases' -> c.id::text ->> 'budget' END) ORDER BY c.title)
        FROM cases c WHERE c.id = ANY (v.case_ids)), '[]'::jsonb) END);
END $function$;
