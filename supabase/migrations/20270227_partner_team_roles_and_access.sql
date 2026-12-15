-- Partner team roles and scoped access.
--
-- partner_members.role: owner | admin (the whole partner) | area_leader | project_manager | consultant | viewer.
-- These roles live ONLY inside the partner: they never change users.role (the platform-wide role).
--
--   owner / admin ................. every customer, project and case of the partner (and they manage it)
--   area_leader / project_manager . the customers / projects assigned to them, and all their cases (can edit them)
--   viewer ........................ the customers / projects assigned to them, and all their cases (read only)
--   consultant .................... the customers / projects assigned to them; of their cases only the ones
--                                    they take part in (case_assignments, area leader, creator... — via cases_select)
--
-- partner_member_access: what each person may see — a whole customer (its present and future projects) or one
-- project. Set by the partner's owner / admins in Partners → Team.

ALTER TABLE public.partner_members DROP CONSTRAINT IF EXISTS partner_members_role_check;
UPDATE public.partner_members SET role = 'consultant' WHERE role = 'member';
ALTER TABLE public.partner_members ADD CONSTRAINT partner_members_role_check
  CHECK (role = ANY (ARRAY['owner', 'admin', 'area_leader', 'project_manager', 'consultant', 'viewer']));
ALTER TABLE public.partner_members ALTER COLUMN role SET DEFAULT 'consultant';

CREATE TABLE IF NOT EXISTS public.partner_member_access (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id  uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE CASCADE,
  project_id  uuid REFERENCES public.projects(id) ON DELETE CASCADE,
  created_by  uuid DEFAULT auth.uid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((customer_id IS NULL) <> (project_id IS NULL)),
  FOREIGN KEY (partner_id, user_id) REFERENCES public.partner_members(partner_id, user_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_member_access_customer_uq ON public.partner_member_access (partner_id, user_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS partner_member_access_project_uq  ON public.partner_member_access (partner_id, user_id, project_id)  WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS partner_member_access_user_idx ON public.partner_member_access (user_id);

-- ── Scope helpers ────────────────────────────────────────────────────────────
-- May user u see this project of a partner (owner/admin, or the project / its customer is assigned to them)?
CREATE OR REPLACE FUNCTION public._partner_scope_project(p_project uuid, u uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_project IS NOT NULL AND u IS NOT NULL AND EXISTS (
    SELECT 1 FROM projects p JOIN partner_members m ON m.partner_id = p.partner_id AND m.user_id = u
     WHERE p.id = p_project
       AND (m.role IN ('owner', 'admin')
            OR EXISTS (SELECT 1 FROM partner_member_access a
                        WHERE a.partner_id = p.partner_id AND a.user_id = u
                          AND (a.project_id = p.id OR (p.customer_id IS NOT NULL AND a.customer_id = p.customer_id)))));
$$;

-- May user u see this customer of a partner (owner/admin, the customer is assigned, or one of its projects is)?
CREATE OR REPLACE FUNCTION public._partner_scope_customer(p_customer uuid, u uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_customer IS NOT NULL AND u IS NOT NULL AND EXISTS (
    SELECT 1 FROM customers c JOIN partner_members m ON m.partner_id = c.partner_id AND m.user_id = u
     WHERE c.id = p_customer
       AND (m.role IN ('owner', 'admin')
            OR EXISTS (SELECT 1 FROM partner_member_access a
                        WHERE a.partner_id = c.partner_id AND a.user_id = u
                          AND (a.customer_id = c.id
                               OR EXISTS (SELECT 1 FROM projects p WHERE p.id = a.project_id AND p.customer_id = c.id)))));
$$;

-- A case of the partner seen through the partner's team (participants of a case see it through cases_select).
CREATE OR REPLACE FUNCTION public._partner_case_visible(p_partner uuid, p_customer uuid, p_project uuid, u uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_partner IS NOT NULL AND u IS NOT NULL AND EXISTS (
    SELECT 1 FROM partner_members m
     WHERE m.partner_id = p_partner AND m.user_id = u
       AND (m.role IN ('owner', 'admin')
            OR (m.role IN ('area_leader', 'project_manager', 'viewer')
                AND (CASE WHEN p_project IS NOT NULL THEN public._partner_scope_project(p_project, u)
                          WHEN p_customer IS NOT NULL THEN EXISTS (SELECT 1 FROM partner_member_access a
                                                                    WHERE a.partner_id = p_partner AND a.user_id = u
                                                                      AND a.customer_id = p_customer)
                          ELSE false END))));
$$;

-- Edit cases of the partner: owner/admin, or an area leader / project manager with the case in scope.
CREATE OR REPLACE FUNCTION public._partner_case_manage(p_partner uuid, p_customer uuid, p_project uuid, u uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_partner_member(p_partner, ARRAY['owner', 'admin'])
      OR (public._partner_role(p_partner, u) IN ('area_leader', 'project_manager')
          AND public._partner_case_visible(p_partner, p_customer, p_project, u));
$$;

-- Create a case in a project: owner/admin, or anyone of the team but viewers with the project in scope.
CREATE OR REPLACE FUNCTION public._partner_can_create_in_project(p_project uuid, u uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM projects p
                  WHERE p.id = p_project AND p.partner_id IS NOT NULL
                    AND public._partner_role(p.partner_id, u) IN ('owner', 'admin', 'area_leader', 'project_manager', 'consultant')
                    AND public._partner_scope_project(p.id, u));
$$;

REVOKE ALL ON FUNCTION public._partner_scope_project(uuid, uuid), public._partner_scope_customer(uuid, uuid),
  public._partner_case_visible(uuid, uuid, uuid, uuid), public._partner_case_manage(uuid, uuid, uuid, uuid),
  public._partner_can_create_in_project(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._partner_scope_project(uuid, uuid), public._partner_scope_customer(uuid, uuid),
  public._partner_case_visible(uuid, uuid, uuid, uuid), public._partner_case_manage(uuid, uuid, uuid, uuid),
  public._partner_can_create_in_project(uuid, uuid) TO authenticated;

-- ── partner_member_access RLS ────────────────────────────────────────────────
ALTER TABLE public.partner_member_access ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS partner_member_access_read ON public.partner_member_access;
CREATE POLICY partner_member_access_read ON public.partner_member_access FOR SELECT TO authenticated
  USING (public.is_staff() OR partner_member_access.user_id = auth.uid()
         OR public.is_partner_member(partner_member_access.partner_id, ARRAY['owner', 'admin']));
DROP POLICY IF EXISTS partner_member_access_write ON public.partner_member_access;
CREATE POLICY partner_member_access_write ON public.partner_member_access FOR ALL TO authenticated
  USING (public.is_staff() OR public.is_partner_member(partner_member_access.partner_id, ARRAY['owner', 'admin']))
  WITH CHECK ((public.is_staff() OR public.is_partner_member(partner_member_access.partner_id, ARRAY['owner', 'admin']))
              AND (partner_member_access.customer_id IS NULL OR EXISTS (SELECT 1 FROM customers c
                     WHERE c.id = partner_member_access.customer_id AND c.partner_id = partner_member_access.partner_id))
              AND (partner_member_access.project_id IS NULL OR EXISTS (SELECT 1 FROM projects p
                     WHERE p.id = partner_member_access.project_id AND p.partner_id = partner_member_access.partner_id)));
GRANT SELECT, INSERT, DELETE ON public.partner_member_access TO authenticated;

-- ── Projects / cases ─────────────────────────────────────────────────────────
DROP POLICY IF EXISTS projects_partner_read ON public.projects;
CREATE POLICY projects_partner_read ON public.projects FOR SELECT TO authenticated
  USING (public._partner_scope_project(id, auth.uid()) OR public._customer_project_member(id, auth.uid()));

DROP POLICY IF EXISTS cases_partner_read ON public.cases;
CREATE POLICY cases_partner_read ON public.cases FOR SELECT TO authenticated
  USING (public._partner_case_visible(partner_id, customer_id, project_id, auth.uid())
         OR public._customer_case_visible(customer_id, project_id, auth.uid()));

DROP POLICY IF EXISTS cases_partner_write ON public.cases;
CREATE POLICY cases_partner_write ON public.cases FOR UPDATE TO authenticated
  USING (public._partner_case_manage(partner_id, customer_id, project_id, auth.uid()))
  WITH CHECK (public._partner_case_manage(partner_id, customer_id, project_id, auth.uid()));

DROP POLICY IF EXISTS cases_partner_insert ON public.cases;
CREATE POLICY cases_partner_insert ON public.cases FOR INSERT TO authenticated
  WITH CHECK (public.is_partner_member(partner_id, ARRAY['owner', 'admin'])
              OR (project_id IS NOT NULL AND public._partner_can_create_in_project(project_id, auth.uid())));

-- ── Customers and their people ───────────────────────────────────────────────
DROP POLICY IF EXISTS customers_read ON public.customers;
CREATE POLICY customers_read ON public.customers FOR SELECT TO authenticated
  USING (public.is_staff() OR public._partner_scope_customer(id, auth.uid()) OR public.is_customer_member(id));

DROP POLICY IF EXISTS customer_contacts_read ON public.customer_contacts;
CREATE POLICY customer_contacts_read ON public.customer_contacts FOR SELECT TO authenticated
  USING (public.is_staff() OR public._partner_scope_customer(customer_contacts.customer_id, auth.uid())
         OR public.is_customer_member(customer_contacts.customer_id));
DROP POLICY IF EXISTS customer_contacts_write ON public.customer_contacts;
CREATE POLICY customer_contacts_write ON public.customer_contacts FOR ALL TO authenticated
  USING (public.is_staff() OR EXISTS (SELECT 1 FROM customers c WHERE c.id = customer_contacts.customer_id
           AND (public.is_partner_member(c.partner_id, ARRAY['owner', 'admin'])
                OR (public._partner_role(c.partner_id, auth.uid()) IN ('area_leader', 'project_manager')
                    AND public._partner_scope_customer(c.id, auth.uid())))))
  WITH CHECK (public.is_staff() OR EXISTS (SELECT 1 FROM customers c WHERE c.id = customer_contacts.customer_id
           AND (public.is_partner_member(c.partner_id, ARRAY['owner', 'admin'])
                OR (public._partner_role(c.partner_id, auth.uid()) IN ('area_leader', 'project_manager')
                    AND public._partner_scope_customer(c.id, auth.uid())))));

DROP POLICY IF EXISTS customer_members_read ON public.customer_members;
CREATE POLICY customer_members_read ON public.customer_members FOR SELECT TO authenticated
  USING (public.is_staff() OR customer_members.user_id = auth.uid()
         OR public._partner_scope_customer(customer_members.customer_id, auth.uid()));

DROP POLICY IF EXISTS customer_project_access_read ON public.customer_project_access;
CREATE POLICY customer_project_access_read ON public.customer_project_access FOR SELECT TO authenticated
  USING (public.is_staff()
         OR public._partner_scope_customer(customer_project_access.customer_id, auth.uid())
         OR public._customer_admin(customer_project_access.customer_id, auth.uid())
         OR customer_project_access.email = lower(auth.jwt() ->> 'email'));

CREATE OR REPLACE FUNCTION public.customer_directory_ok(p_customer uuid, p_case uuid DEFAULT NULL::uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select auth.uid() is not null and (
    exists (select 1 from customers c where c.id = p_customer
            and (public.is_staff() or public._partner_scope_customer(c.id, auth.uid()) or public.is_customer_member(c.id)))
    or (p_case is not null and public.user_can_access_case(p_case) and exists (
          select 1 from cases k left join projects p on p.id = k.project_id
           where k.id = p_case and coalesce(k.customer_id, p.customer_id) = p_customer)));
$function$;

CREATE OR REPLACE FUNCTION public.customer_people(p_customer uuid)
 RETURNS TABLE(user_id uuid, role text, full_name text, email text, avatar_url text, created_at timestamp with time zone)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH c AS (SELECT id, partner_id, client_user_id, created_at FROM customers WHERE id = p_customer),
  ok AS (SELECT 1 FROM c WHERE public.is_staff() OR public._partner_scope_customer(c.id, auth.uid()) OR public.is_customer_member(c.id))
  SELECT x.user_id, x.role, u.full_name, u.email, u.avatar_url, x.created_at
  FROM (
    SELECT c.client_user_id AS user_id, 'account_owner'::text AS role, c.created_at FROM c WHERE c.client_user_id IS NOT NULL
    UNION ALL
    SELECT m.user_id, m.role, m.created_at FROM customer_members m WHERE m.customer_id = p_customer
  ) x LEFT JOIN users u ON u.id = x.user_id
  WHERE EXISTS (SELECT 1 FROM ok)
  ORDER BY (x.role = 'account_owner') DESC, x.created_at;
$function$;

-- ── Access helpers used across the app ───────────────────────────────────────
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
               OR public._partner_case_visible(c.partner_id, c.customer_id, c.project_id, auth.uid())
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
      OR public._partner_scope_project(p_project, auth.uid())
      OR public._customer_project_member(p_project, auth.uid());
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
  IF v_partner IS NOT NULL AND public._partner_role(v_partner, p_user) IN ('owner', 'admin') THEN RETURN true; END IF;
  IF p_scope ~ UUID_RE THEN
    v_id := p_scope::uuid;
    RETURN v_id = p_user OR public._customer_admin(v_id, p_user) OR public._partner_scope_customer(v_id, p_user)
        OR EXISTS (SELECT 1 FROM projects p WHERE p.customer_id = v_id AND public._customer_project_member(p.id, p_user))
        OR EXISTS (SELECT 1 FROM cases c WHERE c.client_id = v_id AND public._user_on_case(p_user, c.id))
        OR EXISTS (SELECT 1 FROM cases c WHERE c.customer_id = v_id AND public._user_on_case(p_user, c.id))
        OR EXISTS (SELECT 1 FROM projects p WHERE p.client_id = v_id AND p.created_by = p_user);
  ELSIF p_scope LIKE 'proj\_%' AND substr(p_scope, 6) ~ UUID_RE THEN
    v_id := substr(p_scope, 6)::uuid;
    RETURN EXISTS (SELECT 1 FROM projects p WHERE p.id = v_id
                   AND (p.created_by = p_user OR p.client_id = p_user OR public._customer_project_member(p.id, p_user)
                        OR public._partner_scope_project(p.id, p_user)))
        OR EXISTS (SELECT 1 FROM cases c WHERE c.project_id = v_id AND public._user_on_case(p_user, c.id));
  END IF;
  RETURN false;
END $function$;

CREATE OR REPLACE FUNCTION public.add_partner_member(p_partner uuid, p_email text, p_role text DEFAULT 'consultant'::text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_user uuid;
BEGIN
  IF NOT (public.is_staff() OR public.is_partner_member(p_partner, ARRAY['owner', 'admin'])) THEN
    RAISE EXCEPTION 'Only the partner''s owner or admins can add members' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_role, 'consultant') NOT IN ('admin', 'area_leader', 'project_manager', 'consultant', 'viewer', 'owner') THEN
    RAISE EXCEPTION 'Unknown partner role %', p_role USING ERRCODE = '22023';
  END IF;
  SELECT id INTO v_user FROM users WHERE lower(email) = lower(trim(p_email)) AND verification_status = 'approved';
  IF v_user IS NULL THEN RAISE EXCEPTION 'No approved platform user with that email — ask them to sign up first' USING ERRCODE = '22023'; END IF;
  INSERT INTO partner_members (partner_id, user_id, role) VALUES (p_partner, v_user, coalesce(p_role, 'consultant'))
  ON CONFLICT (partner_id, user_id) DO UPDATE SET role = EXCLUDED.role;
  RETURN v_user;
END $function$;

-- ── Existing team: Edgar Tovar (Solution Factory) → area leader with every customer and internal project assigned ──
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT m.partner_id, m.user_id FROM partner_members m JOIN users u ON u.id = m.user_id
            JOIN partners p ON p.id = m.partner_id
           WHERE u.full_name = 'Edgar Tovar' AND p.name ILIKE 'Solution Factory%'
  LOOP
    UPDATE partner_members SET role = 'area_leader' WHERE partner_id = r.partner_id AND user_id = r.user_id;
    INSERT INTO partner_member_access (partner_id, user_id, customer_id)
    SELECT r.partner_id, r.user_id, c.id FROM customers c WHERE c.partner_id = r.partner_id
    ON CONFLICT DO NOTHING;
    -- and the partner's internal projects (no customer)
    INSERT INTO partner_member_access (partner_id, user_id, project_id)
    SELECT r.partner_id, r.user_id, p.id FROM projects p WHERE p.partner_id = r.partner_id AND p.customer_id IS NULL
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;
