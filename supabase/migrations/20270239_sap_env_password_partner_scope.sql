-- SAP environment passwords follow the same rule as the rest of the SAP setup of a scope
-- (_can_manage_sap_scope): staff, the scope's own user, the project owner, or the owner / admin
-- of the scope's partner. Before, the partner owner / admin could edit a project's SAP setup
-- but not save its passwords.
CREATE OR REPLACE FUNCTION public.set_sap_env_password(p_scope text, p_env_id text, p_password text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_has  boolean := coalesce(p_password, '') <> '';
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_approved_user() THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  IF NOT public._can_manage_sap_scope(p_scope) THEN
    RAISE EXCEPTION 'You cannot change the SAP password of this environment' USING ERRCODE = '42501';
  END IF;
  IF v_has THEN
    INSERT INTO sap_env_secrets (scope_key, env_id, password, updated_at, updated_by)
    VALUES (p_scope, p_env_id, p_password, now(), auth.uid())
    ON CONFLICT (scope_key, env_id) DO UPDATE SET password = EXCLUDED.password, updated_at = now(), updated_by = auth.uid();
  ELSE
    UPDATE sap_env_secrets SET password = '', updated_at = now(), updated_by = auth.uid()
     WHERE scope_key = p_scope AND env_id = p_env_id;
  END IF;
  UPDATE system_settings s
     SET value = jsonb_set(s.value, ARRAY[p_scope, 'environments'],
                   (SELECT coalesce(jsonb_agg(CASE WHEN e ->> 'id' = p_env_id
                                                   THEN (e - 'password') || jsonb_build_object('has_password', v_has)
                                                   ELSE e END), '[]'::jsonb)
                      FROM jsonb_array_elements(s.value -> p_scope -> 'environments') e))
   WHERE s.key = 'sap_integration' AND jsonb_typeof(s.value -> p_scope -> 'environments') = 'array';
END $function$;
