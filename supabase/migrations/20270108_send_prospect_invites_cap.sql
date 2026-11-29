-- Add the send_prospect_invites capability (admin, manager) to role_permission_defaults().
-- Rewrites the current function body in place, keeping every existing key.
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.role_permission_defaults'::regproc);
  IF position('send_prospect_invites' in d) = 0 THEN
    d := regexp_replace(d, '\}''::jsonb', ', "send_prospect_invites": {"admin": true, "manager": true}}''::jsonb');
    EXECUTE d;
  END IF;
END $$;
