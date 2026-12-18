-- Links and reports sent by e-mail (project status, case progress / hours, Clean Core report, specification
-- questions, proposals), in one list:
--   * p_partner IS NULL → "My links": the ones where the signed-in user is a recipient (by e-mail), only of the
--     projects they can see (partner scope, a case of theirs, or their own project).
--   * p_partner given   → every link of that partner's projects (partner owner / admin, platform admin / manager),
--     to see what was sent to each person.
-- Revoked links (and withdrawn / superseded / draft proposals, inactive personal proposal links) never show.
-- state: 'completed' (answered / accepted / decided), 'expired' (past its expiry, not completed) or 'active'.

CREATE OR REPLACE FUNCTION public._user_sees_project(p_user uuid, p_project uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_user IS NOT NULL AND p_project IS NOT NULL AND (
    public._partner_scope_project(p_project, p_user)
    OR EXISTS (SELECT 1 FROM projects p WHERE p.id = p_project AND (p.client_id = p_user OR p.created_by = p_user))
    OR EXISTS (SELECT 1 FROM cases c WHERE c.project_id = p_project AND public._user_on_case(p_user, c.id)));
$$;
REVOKE ALL ON FUNCTION public._user_sees_project(uuid, uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.shared_links_list(p_partner uuid DEFAULT NULL)
RETURNS TABLE (
  kind text, id uuid, token text, title text, case_id uuid, case_title text,
  project_id uuid, project_name text, project_avatar text,
  customer_id uuid, customer_name text, customer_logo text,
  recipients jsonb, sent_at timestamptz, created_at timestamptz, expires_at timestamptz,
  raw_status text, state text, completed_at timestamptz, my_token text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_email text;
  v_staff boolean;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  SELECT lower(u.email), u.role IN ('admin', 'manager') INTO v_email, v_staff FROM users u WHERE u.id = v_uid;
  v_staff := coalesce(v_staff, false);
  IF p_partner IS NOT NULL AND NOT (v_staff OR public.is_partner_member(p_partner, ARRAY['owner', 'admin'])) THEN
    RAISE EXCEPTION 'only the partner owner or an admin can see every link of the partner';
  END IF;

  RETURN QUERY
  WITH raw AS (
    SELECT 'project_status'::text AS kind, l.id, l.token::text AS token, coalesce(nullif(l.title, ''), 'Estado del proyecto') AS title,
           NULL::uuid AS case_id, NULL::text AS case_title, l.project_id, l.recipients, l.sent_at, l.created_at, l.expires_at,
           l.status AS raw_status, false AS done, NULL::timestamptz AS done_at
      FROM project_status_links l WHERE l.status <> 'revoked'
    UNION ALL
    SELECT 'case_hours', l.id, l.token::text, coalesce(nullif(l.case_title, ''), c.title), l.case_id, coalesce(nullif(l.case_title, ''), c.title),
           c.project_id, l.recipients, l.sent_at, l.created_at, l.expires_at, l.status, false, NULL
      FROM case_hours_links l JOIN cases c ON c.id = l.case_id WHERE l.status <> 'revoked'
    UNION ALL
    SELECT 'clean_core', l.id, l.token::text, coalesce(nullif(l.case_title, ''), c.title), l.case_id, coalesce(nullif(l.case_title, ''), c.title),
           c.project_id, l.recipients, l.sent_at, l.created_at, l.expires_at, l.status, l.status = 'accepted', l.decided_at
      FROM clean_core_links l JOIN cases c ON c.id = l.case_id WHERE l.status <> 'revoked'
    UNION ALL
    SELECT 'spec_questions', l.id, l.token::text, coalesce(nullif(l.case_title, ''), c.title), l.case_id, coalesce(nullif(l.case_title, ''), c.title),
           c.project_id, l.recipients, l.sent_at, l.created_at, l.expires_at, l.status, l.status = 'answered', l.answered_at
      FROM spec_question_links l JOIN cases c ON c.id = l.case_id WHERE l.status <> 'revoked'
    UNION ALL
    SELECT 'proposal', pp.id, pp.token, pp.title || CASE WHEN pp.version > 1 THEN ' (v' || pp.version || ')' ELSE '' END,
           NULL::uuid, NULL::text, pp.project_id,
           coalesce((SELECT jsonb_agg(jsonb_build_object('name', r.name, 'email', r.email, 'token', r.token, 'sent_at', r.last_email_at,
                                                         'sends', r.emails_sent, 'viewed_at', r.last_human_at, 'can_decide', r.can_decide)
                                      ORDER BY r.created_at)
                       FROM proposal_recipient_links r WHERE r.proposal_id = pp.id AND r.active), '[]'::jsonb),
           pp.sent_at, pp.created_at,
           CASE WHEN pp.valid_until IS NULL THEN NULL ELSE (pp.valid_until + 1)::timestamptz END,
           pp.status, pp.status IN ('accepted', 'rejected'), pp.decided_at
      FROM project_proposals pp WHERE pp.status NOT IN ('draft', 'withdrawn', 'cancelled', 'superseded')
  )
  SELECT r.kind, r.id, r.token, r.title, r.case_id, r.case_title,
         pr.id, pr.name, pr.avatar_url, cu.id, cu.name, cu.logo_url,
         -- recipients + the platform user behind each address (to filter by person)
         (SELECT coalesce(jsonb_agg(x.e || coalesce(jsonb_build_object('user_id', u.id, 'full_name', u.full_name, 'avatar_url', u.avatar_url), '{}'::jsonb)
                                    - CASE WHEN p_partner IS NULL THEN 'token' ELSE '' END), '[]'::jsonb)
            FROM jsonb_array_elements(r.recipients) x(e)
            LEFT JOIN users u ON lower(u.email) = lower(x.e->>'email')),
         r.sent_at, r.created_at, r.expires_at, r.raw_status,
         CASE WHEN r.done THEN 'completed' WHEN r.expires_at IS NOT NULL AND r.expires_at < now() THEN 'expired' ELSE 'active' END,
         r.done_at,
         CASE WHEN r.kind = 'proposal'
              THEN (SELECT x.e->>'token' FROM jsonb_array_elements(r.recipients) x(e) WHERE lower(x.e->>'email') = v_email LIMIT 1)
              ELSE r.token END
    FROM raw r
    JOIN projects pr ON pr.id = r.project_id
    LEFT JOIN customers cu ON cu.id = pr.customer_id
   WHERE jsonb_array_length(coalesce(r.recipients, '[]'::jsonb)) > 0
     AND CASE WHEN p_partner IS NOT NULL THEN pr.partner_id = p_partner
              ELSE EXISTS (SELECT 1 FROM jsonb_array_elements(r.recipients) x(e) WHERE lower(x.e->>'email') = v_email)
                   AND (v_staff OR public._user_sees_project(v_uid, pr.id)) END
   ORDER BY coalesce(r.sent_at, r.created_at) DESC;
END $$;

REVOKE ALL ON FUNCTION public.shared_links_list(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.shared_links_list(uuid) TO authenticated;
