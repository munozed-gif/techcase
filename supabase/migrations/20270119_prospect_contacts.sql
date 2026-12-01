-- Prospects list (Invitations → Prospects): the people invited or to invite, with a suggested role. It grows with
-- every send (the recipients are added or completed) and with the contacts added by hand; the compose screen can
-- search it to add recipients. The last invitation of each contact (any role) comes from prospect_invites.
-- Only users with the capability send_prospect_invites. No DROP / DELETE (contacts are archived).
CREATE TABLE IF NOT EXISTS public.prospect_contacts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL,
  first_name  text,
  last_name   text,
  company     text,
  role        text CHECK (role IS NULL OR role IN ('client','consultant','headhunter','seller','partner')),
  notes       text,
  source      text NOT NULL DEFAULT 'manual',   -- manual | invitation
  archived    boolean NOT NULL DEFAULT false,
  created_by  uuid DEFAULT auth.uid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS prospect_contacts_email_uq ON public.prospect_contacts (lower(email));
ALTER TABLE public.prospect_contacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prospect_contacts FROM anon;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='prospect_contacts' AND policyname='prospect_contacts_team') THEN
    CREATE POLICY prospect_contacts_team ON public.prospect_contacts FOR ALL TO authenticated
      USING (public.has_capability('send_prospect_invites')) WITH CHECK (public.has_capability('send_prospect_invites'));
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON public.prospect_contacts TO authenticated;

-- Adds contacts or completes the empty fields of the existing ones (same e-mail); p_role is set where none is set.
CREATE OR REPLACE FUNCTION public.prospect_contacts_upsert(p_contacts jsonb, p_role text DEFAULT NULL, p_source text DEFAULT 'manual')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x jsonb; v_email text; v_new int := 0; v_upd int := 0; v_role text;
BEGIN
  IF NOT public.has_capability('send_prospect_invites') THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF jsonb_typeof(p_contacts) <> 'array' THEN RETURN jsonb_build_object('added', 0, 'updated', 0); END IF;
  FOR x IN SELECT * FROM jsonb_array_elements(p_contacts) LOOP
    v_email := lower(btrim(coalesce(x ->> 'email', '')));
    IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN CONTINUE; END IF;
    v_role := coalesce(NULLIF(x ->> 'role', ''), p_role);
    IF v_role IS NOT NULL AND v_role NOT IN ('client','consultant','headhunter','seller','partner') THEN v_role := NULL; END IF;
    UPDATE prospect_contacts SET
      first_name = coalesce(NULLIF(first_name, ''), NULLIF(btrim(x ->> 'first_name'), '')),
      last_name  = coalesce(NULLIF(last_name, ''),  NULLIF(btrim(x ->> 'last_name'), '')),
      company    = coalesce(NULLIF(company, ''),    NULLIF(btrim(x ->> 'company'), '')),
      role       = coalesce(role, v_role),
      archived   = false, updated_at = now()
     WHERE lower(email) = v_email;
    IF FOUND THEN v_upd := v_upd + 1; CONTINUE; END IF;
    INSERT INTO prospect_contacts (email, first_name, last_name, company, role, source)
    VALUES (v_email, NULLIF(btrim(x ->> 'first_name'), ''), NULLIF(btrim(x ->> 'last_name'), ''), NULLIF(btrim(x ->> 'company'), ''),
            v_role, CASE WHEN p_source = 'invitation' THEN 'invitation' ELSE 'manual' END);
    v_new := v_new + 1;
  END LOOP;
  RETURN jsonb_build_object('added', v_new, 'updated', v_upd);
END $$;
REVOKE ALL ON FUNCTION public.prospect_contacts_upsert(jsonb, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.prospect_contacts_upsert(jsonb, text, text) TO authenticated;

-- The list with the last invitation of each contact (any role) and how many were sent.
CREATE OR REPLACE FUNCTION public.prospect_contacts_list(p_archived boolean DEFAULT false)
RETURNS TABLE (id uuid, email text, first_name text, last_name text, company text, role text, notes text, source text,
               archived boolean, created_at timestamptz, has_account boolean, invites int,
               last_role text, last_status text, last_at timestamptz, last_opened_at timestamptz, last_bounced_at timestamptz,
               unsubscribed boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_capability('send_prospect_invites') THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN QUERY
  SELECT c.id, c.email, c.first_name, c.last_name, c.company, c.role, c.notes, c.source, c.archived, c.created_at,
         EXISTS (SELECT 1 FROM users u WHERE lower(u.email) = lower(c.email)),
         (SELECT count(*)::int FROM prospect_invites i WHERE lower(i.email) = lower(c.email)),
         li.role, li.status, coalesce(li.sent_at, li.created_at), li.opened_at, li.bounced_at,
         EXISTS (SELECT 1 FROM email_suppressions s WHERE s.email = lower(c.email))
    FROM prospect_contacts c
    LEFT JOIN LATERAL (SELECT i.role, i.status, i.sent_at, i.created_at, i.opened_at, i.bounced_at FROM prospect_invites i
                        WHERE lower(i.email) = lower(c.email) ORDER BY i.created_at DESC LIMIT 1) li ON true
   WHERE c.archived = coalesce(p_archived, false)
   ORDER BY coalesce(li.created_at, c.created_at) DESC;
END $$;
REVOKE ALL ON FUNCTION public.prospect_contacts_list(boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.prospect_contacts_list(boolean) TO authenticated;

-- The people already invited are the first contacts of the list.
INSERT INTO public.prospect_contacts (email, first_name, last_name, company, role, source, created_by, created_at)
SELECT DISTINCT ON (lower(i.email)) lower(i.email), i.first_name, i.last_name, i.company, i.role, 'invitation', i.created_by, i.created_at
  FROM public.prospect_invites i
 WHERE NOT EXISTS (SELECT 1 FROM public.prospect_contacts c WHERE lower(c.email) = lower(i.email))
 ORDER BY lower(i.email), i.created_at;
