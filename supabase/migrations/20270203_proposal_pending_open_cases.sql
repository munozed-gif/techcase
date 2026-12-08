-- A case added to a customer proposal waits in 'proposal_pending' when it was not committed yet: besides 'estimated',
-- also 'open' / 'new' / 'returned' (cases whose estimate is in the generated spec). Its previous status is kept, so a
-- rejection or withdrawal brings it back; an acceptance moves it to 'estimated' with the budget (unchanged).
CREATE OR REPLACE FUNCTION public.proposal_set_cases(p_id uuid, p_case_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v project_proposals%ROWTYPE; c uuid; v_prev jsonb; v_status text; v_new uuid[] := coalesce(p_case_ids, '{}');
BEGIN
  SELECT * INTO v FROM project_proposals WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_proposals(v.project_id) THEN
    RAISE EXCEPTION 'Proposal not found' USING ERRCODE = '42501';
  END IF;
  IF v.status <> 'draft' THEN RAISE EXCEPTION 'Only draft proposals can change their cases' USING ERRCODE = '22023'; END IF;
  v_prev := v.case_prev_status;

  FOREACH c IN ARRAY v_new LOOP
    CONTINUE WHEN c = ANY (v.case_ids);
    SELECT status::text INTO v_status FROM cases WHERE id = c AND project_id = v.project_id;
    IF v_status IS NULL THEN RAISE EXCEPTION 'Case % is not part of this project', c USING ERRCODE = '22023'; END IF;
    IF v_status IN ('completed','cancelled','closed','terminated','resolved','approved') THEN
      RAISE EXCEPTION 'A finished or cancelled case cannot go into a proposal' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM case_assignments a WHERE a.case_id = c AND coalesce(a.is_active, true)
               AND NOT (v.partner_id IS NOT NULL AND EXISTS (
                 SELECT 1 FROM partner_members pm WHERE pm.partner_id = v.partner_id AND pm.user_id = a.consultant_id))) THEN
      RAISE EXCEPTION 'A case that already has a consultant from outside the partner assigned cannot go into a proposal' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM project_proposals o WHERE o.id <> p_id AND c = ANY (o.case_ids)
               AND o.status IN ('draft','sent','viewed','changes_requested')) THEN
      RAISE EXCEPTION 'A case is already in another open proposal' USING ERRCODE = '22023';
    END IF;
    IF v_status IN ('estimated', 'open', 'new', 'returned') THEN
      v_prev := v_prev || jsonb_build_object(c::text, v_status);
      PERFORM public._proposal_case_status(c, 'proposal_pending', auth.uid(), 'Added to proposal ' || v.title);
    END IF;
  END LOOP;

  PERFORM public._proposal_restore_cases(p_id,
    ARRAY(SELECT x FROM unnest(v.case_ids) x WHERE NOT (x = ANY (v_new))), 'Removed from proposal ' || v.title);
  v_prev := (SELECT coalesce(jsonb_object_agg(k, val), '{}'::jsonb) FROM jsonb_each_text(v_prev) e(k, val)
             WHERE k::uuid = ANY (v_new));

  UPDATE project_proposals SET case_ids = v_new, case_prev_status = v_prev WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'case_ids', to_jsonb(v_new));
END $function$;
