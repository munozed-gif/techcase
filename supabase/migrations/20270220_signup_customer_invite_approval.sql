-- Sign-up of a customer's user invited by a partner (Partners → Customers → Users → Invite): once the e-mail is
-- confirmed (the sign-up of an invited person always confirms it with a code), the account is approved right away,
-- as with the 'email_verify' flow, instead of waiting for an administrator. The invitation (customer_invites,
-- pending, for that e-mail) was made by the partner's owner or admins, who vouch for the person.
-- Same function as before otherwise.
CREATE OR REPLACE FUNCTION public.complete_signup(p_full_name text, p_role text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_email     text;
  v_confirmed timestamptz;
  v_status    text;
  v_approved  timestamptz;
  v_flow      text;
  v_domains   jsonb;
  v_domain_ok boolean := false;
  v_invited   boolean := false;
  v_result    text;
  role_type   text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_role IS NULL OR p_role NOT IN ('consultant', 'client', 'key_user', 'final_user',
                                      'internal_consultant', 'project_manager', 'headhunter') THEN
    RAISE EXCEPTION 'role % cannot be chosen at sign-up', p_role USING ERRCODE = '22023';
  END IF;

  SELECT email, email_confirmed_at INTO v_email, v_confirmed FROM auth.users WHERE id = v_uid;

  SELECT verification_status, approved_at INTO v_status, v_approved
    FROM public.users WHERE id = v_uid;
  IF FOUND AND (v_status IS DISTINCT FROM 'pending' OR v_approved IS NOT NULL) THEN
    RAISE EXCEPTION 'sign-up already completed' USING ERRCODE = '42501';
  END IF;

  SELECT value->>p_role INTO v_flow FROM system_settings WHERE key = 'signup_flow_per_role';
  v_flow := COALESCE(v_flow, 'email_verify');

  SELECT value INTO v_domains FROM system_settings WHERE key = 'auto_approve_domains';
  IF jsonb_typeof(v_domains) = 'array' THEN
    SELECT EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(v_domains) d
      WHERE lower(trim(d)) = lower(split_part(v_email, '@', 2))
    ) INTO v_domain_ok;
  END IF;

  -- Invited by a partner to one of its customers.
  SELECT EXISTS (
    SELECT 1 FROM public.customer_invites ci WHERE lower(ci.email) = lower(v_email) AND ci.status = 'pending'
  ) INTO v_invited;

  v_result := CASE
    WHEN v_confirmed IS NOT NULL AND (v_flow = 'email_verify' OR v_domain_ok OR v_invited) THEN 'approved'
    ELSE 'pending'
  END;

  SELECT format_type(atttypid, atttypmod) INTO role_type
    FROM pg_attribute WHERE attrelid = 'public.users'::regclass AND attname = 'role';

  EXECUTE format(
    'INSERT INTO public.users (id, email, full_name, role, verification_status)
     VALUES ($1, $2, $3, $4::%s, $5)
     ON CONFLICT (id) DO UPDATE
       SET full_name = EXCLUDED.full_name,
           role = EXCLUDED.role,
           verification_status = EXCLUDED.verification_status', role_type)
  USING v_uid, v_email,
        COALESCE(NULLIF(trim(p_full_name), ''), split_part(v_email, '@', 1)),
        p_role, v_result;

  RETURN v_result;
END;
$function$;
