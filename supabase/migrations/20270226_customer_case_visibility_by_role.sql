-- People of a customer, by their role in the customer (customer_members.role):
--   admin (or the account owner) ........ every project and case of the customer
--   project_manager ..................... the projects assigned to them and all the cases of those projects
--   key_user, consultant, final_user, viewer: the projects assigned to them, and only the cases of those projects
--                                          they take part in (created / requested it, reviewer, key user, assigned).
CREATE OR REPLACE FUNCTION public._customer_case_visible(p_customer uuid, p_project uuid, u uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_customer IS NOT NULL AND u IS NOT NULL AND (
    public._customer_admin(p_customer, u)
    OR (p_project IS NOT NULL AND public._customer_project_member(p_project, u)
        AND EXISTS (SELECT 1 FROM customer_members m
                     WHERE m.customer_id = p_customer AND m.user_id = u AND m.role = 'project_manager')));
$$;
-- The cases a person takes part in stay visible through cases_select / user_can_access_case (created_by,
-- client_id, reviewer_user_id, case_key_users, case_assignments), whatever their role.
