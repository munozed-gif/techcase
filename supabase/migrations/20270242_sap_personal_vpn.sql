-- Personal VPN user per consultant, and the list of SAP environments a user can register
-- credentials for (so a consultant on a case without access to the project's SAP setup can
-- still add theirs, from their profile or from the case).

alter table public.sap_user_credentials add column if not exists vpn_username text not null default '';
alter table public.sap_user_credentials add column if not exists vpn_secret   text not null default '';

-- The user's VPN account replaces the environment profile's one: same gateway and settings, their own
-- user and password, and an id of its own so the bridge runs it in a separate network space.
create or replace function public.sap_env_connection_for(p_user uuid, p_host text, p_username text, p_client text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare l jsonb; v_vpn jsonb; c sap_user_credentials%rowtype;
begin
  l := public._sap_env_lookup(p_user, p_host, p_username, p_client);
  if l is null then return null; end if;
  if coalesce(l -> 'env' ->> 'vpn_profile_id', '') ~ '^[0-9a-fA-F-]{36}$' then
    select jsonb_build_object('id', v.id, 'name', v.name, 'type', v.vpn_type, 'gateway', v.gateway, 'port', v.port,
                              'username', v.username, 'secret', v.secret, 'config', v.config,
                              'trusted_cert', v.trusted_cert, 'realm', v.realm, 'options', v.options,
                              'updated_at', v.updated_at)
      into v_vpn
    from sap_vpn_profiles v
    where v.id = (l -> 'env' ->> 'vpn_profile_id')::uuid and not v.archived
      and public._user_can_use_sap_scope(p_user, v.scope_key);
    if v_vpn is not null and coalesce((l ->> 'personal')::boolean, false) then
      select * into c from sap_user_credentials
       where user_id = p_user and scope_key = l ->> 'scope' and env_id = coalesce(l -> 'env' ->> 'id', 'default');
      if found and c.vpn_username <> '' and c.vpn_secret <> '' then
        v_vpn := v_vpn || jsonb_build_object(
          'id', md5((v_vpn ->> 'id') || ':' || p_user::text)::uuid,
          'name', (v_vpn ->> 'name') || ' · ' || c.vpn_username,
          'username', c.vpn_username, 'secret', c.vpn_secret,
          'updated_at', greatest((v_vpn ->> 'updated_at')::timestamptz, c.updated_at));
      end if;
    end if;
  end if;
  return jsonb_build_object('scope', l ->> 'scope', 'env_id', coalesce(l -> 'env' ->> 'id', 'default'),
                            'password', l ->> 'password', 'vpn', v_vpn, 'personal', (l ->> 'personal')::boolean);
end $$;
revoke all on function public.sap_env_connection_for(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.my_sap_credentials()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('scope', scope_key, 'env_id', env_id, 'sap_username', sap_username,
                                               'has_password', password <> '', 'vpn_username', vpn_username,
                                               'has_vpn_secret', vpn_secret <> '', 'updated_at', updated_at)), '[]'::jsonb)
  from sap_user_credentials where user_id = auth.uid();
$$;

-- p_vpn_username: null keeps the saved VPN user, '' removes the personal VPN; p_vpn_secret empty keeps it.
drop function if exists public.set_my_sap_credential(text, text, text, text, boolean);
create or replace function public.set_my_sap_credential(p_scope text, p_env_id text, p_username text,
                                                        p_password text default null, p_delete boolean default false,
                                                        p_vpn_username text default null, p_vpn_secret text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_approved_user() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not public._user_can_use_sap_scope(auth.uid(), p_scope) or public._sap_env_json(p_scope, p_env_id) is null then
    raise exception 'You cannot use this SAP environment' using errcode = '42501';
  end if;
  if p_delete then
    delete from sap_user_credentials where user_id = auth.uid() and scope_key = p_scope and env_id = p_env_id;
    return;
  end if;
  if coalesce(trim(p_username), '') = '' then raise exception 'SAP user is required'; end if;
  insert into sap_user_credentials (user_id, scope_key, env_id, sap_username, password, vpn_username, vpn_secret, updated_at, updated_by)
  values (auth.uid(), p_scope, p_env_id, upper(trim(p_username)), coalesce(p_password, ''),
          coalesce(trim(p_vpn_username), ''), case when coalesce(trim(p_vpn_username), '') = '' then '' else coalesce(p_vpn_secret, '') end,
          now(), auth.uid())
  on conflict (user_id, scope_key, env_id) do update
    set sap_username = excluded.sap_username,
        password     = case when coalesce(p_password, '') = '' then sap_user_credentials.password else excluded.password end,
        vpn_username = case when p_vpn_username is null then sap_user_credentials.vpn_username else trim(p_vpn_username) end,
        vpn_secret   = case when p_vpn_username is not null and trim(p_vpn_username) = '' then ''
                            when coalesce(p_vpn_secret, '') = '' then sap_user_credentials.vpn_secret
                            else p_vpn_secret end,
        updated_at = now(), updated_by = auth.uid();
end $$;
grant execute on function public.set_my_sap_credential(text, text, text, text, boolean, text, text) to authenticated;

-- SAP environments in personal mode the signed-in user can use (from their projects and cases),
-- with where they come from and whether the user has registered their credentials. No passwords.
create or replace function public.my_sap_environments()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_out jsonb := '[]'::jsonb; r record; v_label text; v_id uuid;
begin
  if auth.uid() is null then return v_out; end if;
  for r in
    select c.key as scope, e as env
    from system_settings s, jsonb_each(case when jsonb_typeof(s.value) = 'object' then s.value else '{}'::jsonb end) c,
         jsonb_array_elements(case when jsonb_typeof(c.value -> 'environments') = 'array' then c.value -> 'environments' else '[]'::jsonb end) e
    where s.key = 'sap_integration' and coalesce(e ->> 'credential_mode', 'shared') = 'personal'
  loop
    if not public._user_can_use_sap_scope(auth.uid(), r.scope) then continue; end if;
    v_label := null;
    if r.scope like 'proj\_%' and substr(r.scope, 6) ~ '^[0-9a-fA-F-]{36}$' then
      v_id := substr(r.scope, 6)::uuid;
      select name into v_label from projects where id = v_id;
    elsif r.scope ~ '^[0-9a-fA-F-]{36}$' then
      select name into v_label from customers where id = r.scope::uuid;
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'scope', r.scope, 'scope_label', coalesce(v_label, r.scope),
      'env', jsonb_build_object('id', r.env ->> 'id', 'name', r.env ->> 'name', 'client', r.env ->> 'client',
                                'host', r.env ->> 'host', 'envType', r.env ->> 'envType',
                                'credential_mode', 'personal', 'vpn_profile_id', r.env ->> 'vpn_profile_id')));
  end loop;
  return v_out;
end $$;
grant execute on function public.my_sap_environments() to authenticated;

notify pgrst, 'reload schema';
