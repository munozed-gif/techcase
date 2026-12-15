-- People of a customer see only the projects they are assigned to (and the cases of those projects); the
-- customer's admin (customer_members.role 'admin', or the account owner customers.client_user_id) sees the whole
-- customer. Cases of the customer without a project: the admin, plus whoever created it or works on it (creator,
-- assigned consultants, key users, the partner's area leader...: user_can_access_case already lets them in).
-- Partner members are not affected (is_partner_member).
--
-- customer_project_access: which projects each person of the customer may see, by e-mail, so it can be set before
-- the person has an account (contacts and pending invitations). Set by the partner's owner / admins in
-- Partners → Customers → Users.

CREATE TABLE IF NOT EXISTS public.customer_project_access (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  project_id  uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  email       text NOT NULL CHECK (email = lower(trim(email)) AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  created_by  uuid DEFAULT auth.uid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, email)
);
CREATE INDEX IF NOT EXISTS customer_project_access_email_idx ON public.customer_project_access (email);
CREATE INDEX IF NOT EXISTS customer_project_access_customer_idx ON public.customer_project_access (customer_id);

-- The customer's admin: customer_members.role = 'admin' or the account owner.
CREATE OR REPLACE FUNCTION public._customer_admin(c uuid, u uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c IS NOT NULL AND u IS NOT NULL AND EXISTS (
    SELECT 1 FROM customer_members m WHERE m.customer_id = c AND m.user_id = u AND m.role = 'admin'
    UNION ALL SELECT 1 FROM customers x WHERE x.id = c AND x.client_user_id = u);
$$;

-- May user u (a person of the project's customer) see this project: the customer's admin, or a member of the
-- customer assigned to the project.
CREATE OR REPLACE FUNCTION public._customer_project_member(p_project uuid, u uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_project IS NOT NULL AND u IS NOT NULL AND EXISTS (
    SELECT 1 FROM projects p
     WHERE p.id = p_project AND p.customer_id IS NOT NULL
       AND (public._customer_admin(p.customer_id, u)
            OR (public._customer_member(p.customer_id, u)
                AND EXISTS (SELECT 1 FROM customer_project_access a JOIN users us ON us.id = u
                             WHERE a.project_id = p.id AND a.email = lower(us.email)))));
$$;

CREATE OR REPLACE FUNCTION public.is_customer_project_member(p_project uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public._customer_project_member(p_project, auth.uid());
$$;

-- A case seen as a person of its customer: the customer's admin, or the case's project is assigned to them.
CREATE OR REPLACE FUNCTION public._customer_case_visible(p_customer uuid, p_project uuid, u uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_customer IS NOT NULL AND (public._customer_admin(p_customer, u)
         OR (p_project IS NOT NULL AND public._customer_project_member(p_project, u)));
$$;

ALTER TABLE public.customer_project_access ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS customer_project_access_read ON public.customer_project_access;
CREATE POLICY customer_project_access_read ON public.customer_project_access FOR SELECT TO authenticated
  USING (public.is_staff()
         OR EXISTS (SELECT 1 FROM customers c WHERE c.id = customer_id AND public.is_partner_member(c.partner_id))
         OR public._customer_admin(customer_id, auth.uid())
         OR email = lower((SELECT email FROM auth.users WHERE id = auth.uid())));
DROP POLICY IF EXISTS customer_project_access_write ON public.customer_project_access;
CREATE POLICY customer_project_access_write ON public.customer_project_access FOR ALL TO authenticated
  USING (public.is_staff() OR EXISTS (SELECT 1 FROM customers c WHERE c.id = customer_id
                                      AND public.is_partner_member(c.partner_id, ARRAY['owner', 'admin'])))
  WITH CHECK ((public.is_staff() OR EXISTS (SELECT 1 FROM customers c WHERE c.id = customer_id
                                            AND public.is_partner_member(c.partner_id, ARRAY['owner', 'admin'])))
              AND EXISTS (SELECT 1 FROM projects p WHERE p.id = project_id AND p.customer_id = customer_id));
GRANT SELECT, INSERT, DELETE ON public.customer_project_access TO authenticated;

-- ── Where a customer membership gave access to the whole customer ──────────────
DROP POLICY IF EXISTS projects_partner_read ON public.projects;
CREATE POLICY projects_partner_read ON public.projects FOR SELECT TO authenticated
  USING (public.is_partner_member(partner_id) OR public._customer_project_member(id, auth.uid()));

DROP POLICY IF EXISTS cases_partner_read ON public.cases;
CREATE POLICY cases_partner_read ON public.cases FOR SELECT TO authenticated
  USING (public.is_partner_member(partner_id) OR public._customer_case_visible(customer_id, project_id, auth.uid()));

CREATE OR REPLACE FUNCTION public.user_can_access_case(p_case uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT get_my_role() IN ('admin', 'manager', 'project_manager', 'dispatch')
      OR EXISTS (
        SELECT 1 FROM cases c
        WHERE c.id = p_case
          AND (c.client_id = auth.uid() OR c.created_by = auth.uid() OR c.manager_id = auth.uid()
               OR c.area_leader_id = auth.uid() OR c.head_hunter_id = auth.uid() OR c.reviewer_user_id = auth.uid()
               OR EXISTS (SELECT 1 FROM case_assignments ca WHERE ca.case_id = c.id AND ca.consultant_id = auth.uid())
               OR EXISTS (SELECT 1 FROM case_key_users k WHERE k.case_id = c.id AND k.user_id = auth.uid())
               OR EXISTS (SELECT 1 FROM projects p WHERE p.id = c.project_id
                          AND (p.client_id = auth.uid() OR p.created_by = auth.uid()))
               OR public.is_partner_member(c.partner_id)
               OR public._customer_case_visible(c.customer_id, c.project_id, auth.uid())
               OR public.is_project_seller(c.project_id)
               OR public.is_project_delivery_member(c.project_id))
      );
$function$;

CREATE OR REPLACE FUNCTION public.user_can_access_project(p_project uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT get_my_role() IN ('admin', 'manager', 'project_manager', 'dispatch')
      OR public.user_owns_project(p_project) OR public.user_involved_in_project_cases(p_project)
      OR public.is_project_seller(p_project) OR public.is_project_delivery_member(p_project)
      OR EXISTS (SELECT 1 FROM projects p WHERE p.id = p_project AND public.is_partner_member(p.partner_id))
      OR public._customer_project_member(p_project, auth.uid());
$function$;

CREATE OR REPLACE FUNCTION public._is_case_customer(p_case uuid, p_user uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select p_user is not null and exists (
    select 1 from cases c left join projects p on p.id = c.project_id
     where c.id = p_case
       and (c.client_id = p_user or c.reviewer_user_id = p_user or p.client_id = p_user
            or exists (select 1 from case_key_users k where k.case_id = c.id and k.user_id = p_user)
            or public._customer_case_visible(c.customer_id, c.project_id, p_user)));
$function$;

CREATE OR REPLACE FUNCTION public.is_project_customer(p_project uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM projects p
    WHERE p.id = p_project
      AND (public._customer_project_member(p.id, auth.uid()) OR p.client_id = auth.uid())
  );
$function$;

CREATE OR REPLACE FUNCTION public._user_can_use_sap_scope(p_user uuid, p_scope text)
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_role text; v_id uuid; v_partner uuid;
  UUID_RE constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
BEGIN
  SELECT role::text INTO v_role FROM users WHERE id = p_user AND verification_status = 'approved';
  IF v_role IS NULL THEN RETURN false; END IF;
  IF v_role IN ('admin', 'manager', 'project_manager') THEN RETURN true; END IF;
  v_partner := public.partner_for_scope(p_scope);
  IF v_partner IS NOT NULL AND public._partner_role(v_partner, p_user) IS NOT NULL THEN RETURN true; END IF;
  IF p_scope ~ UUID_RE THEN
    v_id := p_scope::uuid;
    RETURN v_id = p_user OR public._customer_admin(v_id, p_user)
        OR EXISTS (SELECT 1 FROM projects p WHERE p.customer_id = v_id AND public._customer_project_member(p.id, p_user))
        OR EXISTS (SELECT 1 FROM cases c WHERE c.client_id = v_id AND public._user_on_case(p_user, c.id))
        OR EXISTS (SELECT 1 FROM cases c WHERE c.customer_id = v_id AND public._user_on_case(p_user, c.id))
        OR EXISTS (SELECT 1 FROM projects p WHERE p.client_id = v_id AND p.created_by = p_user);
  ELSIF p_scope LIKE 'proj\_%' AND substr(p_scope, 6) ~ UUID_RE THEN
    v_id := substr(p_scope, 6)::uuid;
    RETURN EXISTS (SELECT 1 FROM projects p WHERE p.id = v_id
                   AND (p.created_by = p_user OR p.client_id = p_user OR public._customer_project_member(p.id, p_user)))
        OR EXISTS (SELECT 1 FROM cases c WHERE c.project_id = v_id AND public._user_on_case(p_user, c.id));
  END IF;
  RETURN false;
END $function$;

REVOKE ALL ON FUNCTION public._customer_admin(uuid, uuid), public._customer_project_member(uuid, uuid),
  public._customer_case_visible(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._customer_admin(uuid, uuid), public._customer_project_member(uuid, uuid),
  public._customer_case_visible(uuid, uuid, uuid), public.is_customer_project_member(uuid) TO authenticated;
