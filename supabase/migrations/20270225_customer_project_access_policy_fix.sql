-- customer_project_access: the read policy read auth.users (not granted to authenticated), so the query failed
-- and the partner's Users list showed "Projects (0)". Use the e-mail of the JWT instead. The write check now
-- compares the project's customer with the row's customer (the unqualified column compared the project with itself).
DROP POLICY IF EXISTS customer_project_access_read ON public.customer_project_access;
CREATE POLICY customer_project_access_read ON public.customer_project_access FOR SELECT TO authenticated
  USING (public.is_staff()
         OR EXISTS (SELECT 1 FROM customers c WHERE c.id = customer_project_access.customer_id AND public.is_partner_member(c.partner_id))
         OR public._customer_admin(customer_project_access.customer_id, auth.uid())
         OR customer_project_access.email = lower(auth.jwt() ->> 'email'));
DROP POLICY IF EXISTS customer_project_access_write ON public.customer_project_access;
CREATE POLICY customer_project_access_write ON public.customer_project_access FOR ALL TO authenticated
  USING (public.is_staff() OR EXISTS (SELECT 1 FROM customers c WHERE c.id = customer_project_access.customer_id
                                      AND public.is_partner_member(c.partner_id, ARRAY['owner', 'admin'])))
  WITH CHECK ((public.is_staff() OR EXISTS (SELECT 1 FROM customers c WHERE c.id = customer_project_access.customer_id
                                            AND public.is_partner_member(c.partner_id, ARRAY['owner', 'admin'])))
              AND EXISTS (SELECT 1 FROM projects p WHERE p.id = customer_project_access.project_id
                          AND p.customer_id = customer_project_access.customer_id));
