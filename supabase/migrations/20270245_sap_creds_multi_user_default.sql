-- Personal SAP credentials: several SAP users per environment, one of them the default.
-- A consultant can register more than one SAP user for the same environment (e.g. Admosa client 100);
-- as soon as there are two, one must be marked as the default: it is the user the platform connects
-- with. The connection still resolves the password by the SAP user it is asked for, so any registered
-- user can be used explicitly. The VPN account is per person and environment: it is kept on every row
-- of that environment.

alter table public.sap_user_credentials add column if not exists is_default boolean not null default false;
update public.sap_user_credentials set is_default = true where not is_default;   -- today: one row per environment

alter table public.sap_user_credentials drop constraint if exists sap_user_credentials_pkey;
alter table public.sap_user_credentials add primary key (user_id, scope_key, env_id, sap_username);
create unique index if not exists sap_user_credentials_one_default
  on public.sap_user_credentials (user_id, scope_key, env_id) where is_default;

-- The user's own VPN account for an environment (the same on every row; the default row first).
create or replace function public._sap_user_vpn(p_user uuid, p_scope text, p_env_id text)
returns table (vpn_username text, vpn_secret text, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select u.vpn_username, u.vpn_secret, u.updated_at from sap_user_credentials u
   where u.user_id = p_user and u.scope_key = p_scope and u.env_id = p_env_id
     and u.vpn_username <> '' and u.vpn_secret <> ''
   order by u.is_default desc, u.updated_at desc limit 1;
$$;
revoke all on function public._sap_user_vpn(uuid, text, text) from public, anon, authenticated;

create or replace function public.sap_env_connection_for(p_user uuid, p_host text, p_username text, p_client text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare l jsonb; v_vpn jsonb; c record;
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
      select * into c from public._sap_user_vpn(p_user, l ->> 'scope', coalesce(l -> 'env' ->> 'id', 'default'));
      if found then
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
                                               'has_vpn_secret', vpn_secret <> '', 'is_default', is_default,
                                               'updated_at', updated_at)
                            order by scope_key, env_id, is_default desc, sap_username), '[]'::jsonb)
  from sap_user_credentials where user_id = auth.uid();
$$;

create or replace function public.sap_scope_credentials(p_scope text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public._can_manage_sap_scope(p_scope) then return '[]'::jsonb; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('user_id', u.user_id, 'full_name', us.full_name,
            'env_id', u.env_id, 'sap_username', u.sap_username, 'has_password', u.password <> '',
            'vpn_username', u.vpn_username, 'has_vpn_secret', u.vpn_secret <> '', 'is_default', u.is_default,
            'updated_at', u.updated_at) order by us.full_name, u.is_default desc), '[]'::jsonb)
          from sap_user_credentials u left join users us on us.id = u.user_id where u.scope_key = p_scope);
end $$;

-- p_username: the SAP user the row is for (upper-cased). p_delete with an empty p_username removes every
-- user of the environment. p_default: true makes this user the default; false keeps the current one;
-- null is only accepted when it leaves no doubt (the first user of the environment, or editing one).
-- p_vpn_username: null keeps the saved VPN user, '' removes the personal VPN; p_vpn_secret empty keeps it.
drop function if exists public.set_my_sap_credential(text, text, text, text, boolean, text, text);
create or replace function public.set_my_sap_credential(p_scope text, p_env_id text, p_username text,
  p_password text default null, p_delete boolean default false, p_vpn_username text default null,
  p_vpn_secret text default null, p_default boolean default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_name text := upper(trim(coalesce(p_username, '')));
  v_exists boolean; v_was_default boolean; v_others int; v_vpn record;
begin
  if v_user is null or not public.is_approved_user() then raise exception 'Not allowed' using errcode = '42501'; end if;

  if p_delete then
    if v_name = '' then
      delete from sap_user_credentials where user_id = v_user and scope_key = p_scope and env_id = p_env_id;
      return;
    end if;
    select is_default into v_was_default from sap_user_credentials
     where user_id = v_user and scope_key = p_scope and env_id = p_env_id and sap_username = v_name;
    if not found then return; end if;
    select count(*) into v_others from sap_user_credentials
     where user_id = v_user and scope_key = p_scope and env_id = p_env_id and sap_username <> v_name;
    if v_was_default and v_others > 1 then
      raise exception 'Mark another SAP user as the default before removing the default one' using errcode = 'P0001';
    end if;
    delete from sap_user_credentials where user_id = v_user and scope_key = p_scope and env_id = p_env_id and sap_username = v_name;
    if v_was_default and v_others = 1 then
      update sap_user_credentials set is_default = true, updated_at = now(), updated_by = v_user
       where user_id = v_user and scope_key = p_scope and env_id = p_env_id;
    end if;
    return;
  end if;

  if not public._user_can_use_sap_scope(v_user, p_scope) or public._sap_env_json(p_scope, p_env_id) is null then
    raise exception 'You cannot use this SAP environment' using errcode = '42501';
  end if;
  if not (public._user_has_case_in_scope(v_user, p_scope) or public._can_manage_sap_scope(p_scope)) then
    raise exception 'You can only add SAP credentials for projects where you have a case assigned' using errcode = '42501';
  end if;
  if v_name = '' then raise exception 'SAP user is required'; end if;

  select true, is_default into v_exists, v_was_default from sap_user_credentials
   where user_id = v_user and scope_key = p_scope and env_id = p_env_id and sap_username = v_name;
  v_exists := coalesce(v_exists, false);
  select count(*) into v_others from sap_user_credentials
   where user_id = v_user and scope_key = p_scope and env_id = p_env_id and sap_username <> v_name;

  if not v_exists and v_others > 0 and p_default is null then
    raise exception 'This environment already has a SAP user of yours: choose which one to use by default' using errcode = 'P0001';
  end if;
  if v_exists and v_was_default and p_default is false and v_others > 0 then
    raise exception 'Mark another SAP user as the default instead' using errcode = 'P0001';
  end if;
  if not v_exists and coalesce(p_password, '') = '' and coalesce(public._sap_env_json(p_scope, p_env_id) ->> 'credential_mode', 'shared') = 'personal' then
    raise exception 'SAP password is required' using errcode = 'P0001';
  end if;

  -- A new row keeps the VPN account the person already has for this environment.
  select vpn_username, vpn_secret into v_vpn from sap_user_credentials
   where user_id = v_user and scope_key = p_scope and env_id = p_env_id and vpn_username <> ''
   order by is_default desc limit 1;

  if p_default is true or v_others = 0 then
    update sap_user_credentials set is_default = false
     where user_id = v_user and scope_key = p_scope and env_id = p_env_id and sap_username <> v_name and is_default;
  end if;

  insert into sap_user_credentials (user_id, scope_key, env_id, sap_username, password, vpn_username, vpn_secret, is_default, updated_at, updated_by)
  values (v_user, p_scope, p_env_id, v_name, coalesce(p_password, ''),
          coalesce(trim(p_vpn_username), v_vpn.vpn_username, ''),
          case when p_vpn_username is null then coalesce(v_vpn.vpn_secret, '')
               when trim(p_vpn_username) = '' then '' else coalesce(nullif(p_vpn_secret, ''), v_vpn.vpn_secret, '') end,
          (p_default is true or v_others = 0), now(), v_user)
  on conflict (user_id, scope_key, env_id, sap_username) do update
    set password   = case when coalesce(p_password, '') = '' then sap_user_credentials.password else excluded.password end,
        is_default = case when p_default is true or v_others = 0 then true
                          when p_default is false then false else sap_user_credentials.is_default end,
        updated_at = now(), updated_by = v_user;

  -- The VPN account is per person and environment: apply a change to every row of the environment.
  if p_vpn_username is not null then
    update sap_user_credentials
       set vpn_username = trim(p_vpn_username),
           vpn_secret   = case when trim(p_vpn_username) = '' then ''
                               when coalesce(p_vpn_secret, '') = '' then vpn_secret else p_vpn_secret end,
           updated_at = now(), updated_by = v_user
     where user_id = v_user and scope_key = p_scope and env_id = p_env_id;
  end if;
end $$;
grant execute on function public.set_my_sap_credential(text, text, text, text, boolean, text, text, boolean) to authenticated;

notify pgrst, 'reload schema';
