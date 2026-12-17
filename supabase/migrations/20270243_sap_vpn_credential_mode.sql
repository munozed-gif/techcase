-- Project (or customer) setting: VPN user per Arena user, or one general VPN user for everyone.
-- sap_integration -> <scope>.vpn_credential_mode:
--   'shared' (default): the environment's VPN profile account is used by everyone.
--   'personal': each platform user must register their own VPN user and password; without them
--               the environments of that scope that go through a VPN are not available to them
--               (no SAP password is handed out and no VPN is opened).
-- A personal VPN can be registered in shared SAP mode too: the credential row then keeps the
-- environment's shared SAP user and no SAP password of its own.

create or replace function public._sap_env_lookup(p_user uuid, p_host text, p_username text, p_client text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r record; v_pw text; v_personal boolean;
begin
  for r in
    select c.key as scope, e as env, coalesce(c.value ->> 'vpn_credential_mode', 'shared') as vpn_mode
    from system_settings s, jsonb_each(case when jsonb_typeof(s.value) = 'object' then s.value else '{}'::jsonb end) c,
         jsonb_array_elements(case when jsonb_typeof(c.value -> 'environments') = 'array' then c.value -> 'environments'
                                   when c.value ? 'host' then jsonb_build_array(c.value || jsonb_build_object('id', 'default'))
                                   else '[]'::jsonb end) e
    where s.key = 'sap_integration'
      and public._norm_sap_host(e ->> 'host') = public._norm_sap_host(p_host)
      and (p_client is null or p_client = '' or coalesce(nullif(e ->> 'client', ''), '100') = p_client)
  loop
    if not public._user_can_use_sap_scope(p_user, r.scope) then continue; end if;
    -- VPN user per Arena user required: without the user's own VPN account this environment is not available.
    if r.vpn_mode = 'personal' and coalesce(r.env ->> 'vpn_profile_id', '') <> ''
       and not exists (select 1 from sap_user_credentials u
                        where u.user_id = p_user and u.scope_key = r.scope and u.env_id = coalesce(r.env ->> 'id', 'default')
                          and u.vpn_username <> '' and u.vpn_secret <> '') then
      continue;
    end if;
    v_personal := coalesce(r.env ->> 'credential_mode', 'shared') = 'personal';
    v_pw := null;
    select nullif(u.password, '') into v_pw from sap_user_credentials u
     where u.user_id = p_user and u.scope_key = r.scope and u.env_id = coalesce(r.env ->> 'id', 'default')
       and upper(u.sap_username) = upper(coalesce(p_username, ''));
    if v_pw is not null then
      return jsonb_build_object('scope', r.scope, 'env', r.env, 'password', v_pw, 'personal', true);
    end if;
    if not v_personal and upper(coalesce(r.env ->> 'username', '')) = upper(coalesce(p_username, '')) then
      v_pw := null;
      select nullif(password, '') into v_pw from sap_env_secrets
       where scope_key = r.scope and env_id = coalesce(r.env ->> 'id', 'default');
      v_pw := coalesce(v_pw, nullif(r.env ->> 'password', ''));
      if v_pw is not null then
        return jsonb_build_object('scope', r.scope, 'env', r.env, 'password', v_pw, 'personal', false);
      end if;
    end if;
  end loop;
  return null;
end $$;
revoke all on function public._sap_env_lookup(uuid, text, text, text) from public, anon, authenticated;

-- The user's own VPN account is used whenever they registered one (personal or shared SAP mode).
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
    if v_vpn is not null then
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

-- Environments where the user registers something: personal SAP mode, or a VPN user per Arena user.
create or replace function public.my_sap_environments()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_out jsonb := '[]'::jsonb; r record; v_label text; v_id uuid; v_sap boolean; v_vpn boolean;
begin
  if auth.uid() is null then return v_out; end if;
  for r in
    select c.key as scope, e as env, coalesce(c.value ->> 'vpn_credential_mode', 'shared') as vpn_mode
    from system_settings s, jsonb_each(case when jsonb_typeof(s.value) = 'object' then s.value else '{}'::jsonb end) c,
         jsonb_array_elements(case when jsonb_typeof(c.value -> 'environments') = 'array' then c.value -> 'environments' else '[]'::jsonb end) e
    where s.key = 'sap_integration'
  loop
    v_sap := coalesce(r.env ->> 'credential_mode', 'shared') = 'personal';
    v_vpn := r.vpn_mode = 'personal' and coalesce(r.env ->> 'vpn_profile_id', '') <> '';
    if not (v_sap or v_vpn) then continue; end if;
    if not public._user_can_use_sap_scope(auth.uid(), r.scope) then continue; end if;
    v_label := null;
    if r.scope like 'proj\_%' and substr(r.scope, 6) ~ '^[0-9a-fA-F-]{36}$' then
      v_id := substr(r.scope, 6)::uuid;
      select name into v_label from projects where id = v_id;
    elsif r.scope ~ '^[0-9a-fA-F-]{36}$' then
      select name into v_label from customers where id = r.scope::uuid;
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'scope', r.scope, 'scope_label', coalesce(v_label, r.scope), 'vpn_required', v_vpn,
      'env', jsonb_build_object('id', r.env ->> 'id', 'name', r.env ->> 'name', 'client', r.env ->> 'client',
                                'host', r.env ->> 'host', 'envType', r.env ->> 'envType',
                                'credential_mode', case when v_sap then 'personal' else 'shared' end,
                                'username', case when v_sap then null else r.env ->> 'username' end,
                                'vpn_profile_id', r.env ->> 'vpn_profile_id')));
  end loop;
  return v_out;
end $$;
grant execute on function public.my_sap_environments() to authenticated;

create or replace function public.sap_scope_credentials(p_scope text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public._can_manage_sap_scope(p_scope) then return '[]'::jsonb; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('user_id', u.user_id, 'full_name', us.full_name,
            'env_id', u.env_id, 'sap_username', u.sap_username, 'has_password', u.password <> '',
            'vpn_username', u.vpn_username, 'has_vpn_secret', u.vpn_secret <> '',
            'updated_at', u.updated_at) order by us.full_name), '[]'::jsonb)
          from sap_user_credentials u left join users us on us.id = u.user_id where u.scope_key = p_scope);
end $$;

notify pgrst, 'reload schema';
