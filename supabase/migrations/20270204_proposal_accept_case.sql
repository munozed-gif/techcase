-- A customer may approve some cases of a proposal one by one (e.g. by e-mail) before deciding the whole proposal.
-- The team records it on the case: who approved it and how, and where it goes next —
--   'estimated'   → published in the Arena (public case) to be served;
--   'in_progress' → served by its own team (private case), only when a consultant is already assigned.
-- As on acceptance of the proposal: the case gets its budget from the proposal and its latest spec is approved; it
-- is also marked as committed (service commitment) and the proposal history records it. The rest of the proposal
-- stays open; a later rejection does not touch this case (it is no longer in Proposal pending).
create or replace function public.proposal_accept_case(p_proposal uuid, p_case uuid, p_target text, p_by_name text, p_note text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v project_proposals%rowtype; v_status text; v_title text; v_budget numeric; v_spec uuid; me users%rowtype; v_note text;
begin
  if p_target not in ('estimated', 'in_progress') then raise exception 'Invalid target status' using errcode = '22023'; end if;
  if coalesce(btrim(p_by_name), '') = '' then raise exception 'Say who approved it' using errcode = '22023'; end if;
  select * into v from project_proposals where id = p_proposal for update;
  if not found or not public.can_manage_proposals(v.project_id) then raise exception 'Proposal not found' using errcode = '42501'; end if;
  if v.status not in ('sent', 'viewed', 'changes_requested') then raise exception 'Only a proposal sent to the customer can have cases approved' using errcode = '22023'; end if;
  if not (p_case = any (v.case_ids)) then raise exception 'The case is not in this proposal' using errcode = '22023'; end if;
  select status::text, title into v_status, v_title from cases where id = p_case;
  if v_status <> 'proposal_pending' then raise exception 'The case is not waiting for this proposal' using errcode = '22023'; end if;
  if p_target = 'in_progress' and not exists (select 1 from case_assignments a where a.case_id = p_case and coalesce(a.is_active, true)) then
    raise exception 'Assign a consultant to the case first (In progress is for private cases already assigned)' using errcode = '22023';
  end if;
  select * into me from users where id = auth.uid();
  v_note := 'Aprobado por ' || btrim(p_by_name) || coalesce(': ' || nullif(btrim(coalesce(p_note, '')), ''), '') || ' (propuesta ' || v.title || ')';

  v_budget := case when coalesce(v.totals ->> 'type', 'cases') = 'cases' then nullif(v.totals -> 'cases' -> p_case::text ->> 'budget', '')::numeric end;
  if v_budget is not null then update cases set budget = round(v_budget, 2), currency = v.currency where id = p_case; end if;

  select id into v_spec from case_specifications where case_id = p_case order by created_at desc limit 1;
  if v_spec is not null then
    update case_specifications set status = 'approved', approved_at = now(), rejected_reason = null, updated_at = now()
     where id = v_spec and status is distinct from 'approved';
    if found then
      insert into audit_logs (event_type, user_id, entity_type, entity_id, entity_name, old_value, new_value, metadata)
      values ('spec.approved', auth.uid(), 'case', p_case::text, v_title, null, jsonb_build_object('spec_status', 'approved'),
              jsonb_build_object('source', 'proposal_case', 'proposal_id', v.id, 'approved_by_customer', btrim(p_by_name)));
    end if;
  end if;

  update cases set service_commitment = jsonb_build_object('mode', 'committed', 'at', now(), 'by', auth.uid(),
         'by_name', coalesce(me.full_name, me.email), 'note', left(v_note, 500)) where id = p_case;
  perform public._proposal_case_status(p_case, p_target, auth.uid(), v_note);
  update project_proposals set case_prev_status = case_prev_status - p_case::text where id = v.id;
  insert into proposal_events (proposal_id, event, actor_id, actor_name, note)
  values (v.id, 'case_accepted', auth.uid(), coalesce(me.full_name, me.email), left(v_title || ' → ' || p_target || ' · ' || v_note, 1000));
  return jsonb_build_object('ok', true, 'status', p_target, 'budget', v_budget);
end $$;
revoke execute on function public.proposal_accept_case(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.proposal_accept_case(uuid, uuid, text, text, text) to authenticated, service_role;
