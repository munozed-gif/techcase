-- Case-level keys written by consultants: sap_tech_tests (technical tests history) and sap_package_check
-- (last package check). Rewrites can_write_system_setting() in place, keeping every existing key. No DROP / DELETE.
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.can_write_system_setting'::regproc);
  IF position('sap_tech_tests' in d) = 0 THEN
    d := replace(d, '''adt_bridge_restart_requested''', '''adt_bridge_restart_requested'', ''sap_tech_tests'', ''sap_package_check''');
    EXECUTE d;
  END IF;
END $$;
