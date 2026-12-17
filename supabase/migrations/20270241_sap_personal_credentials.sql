-- Personal SAP credentials per consultant.
-- An SAP environment (sap_integration -> <scope>.environments[]) can now say
-- credential_mode = 'personal': each platform user connects with their own SAP user and
-- password, saved here, so objects, transports and locks in SAP carry the consultant's own
-- user. 'shared' (or no value) keeps today's behaviour: one user + password for everyone.
-- Passwords are never returned to the browser; the bridge and the APIs resolve them
-- server-side through sap_env_password_for / sap_env_connection_for, as before.

create table if not exists public.sap_user_credentials (
  user_id      uuid not null references public.users(id) on delete cascade,
  scope_key    text not null,
  env_id       text not null,
  sap_username text not null,
  password     text not null default '',
  updated_at   timestamptz not null default now(),
  updated_by   uuid,
  primary key (user_id, scope_key, env_id)
);
alter table public.sap_user_credentials enable row level security;
revoke all on public.sap_user_credentials from anon, authenticated;

-- The environment JSON of one scope / env id (null when it does not exist).
create or replace function public._sap_env_json(p_scope text, p_env_id text)
returns jsonb language sql stable security definer set search_path = public as $$
  select e from system_settings s,
    jsonb_array_elements(case when jsonb_typeof(s.value -> p_scope -> 'environments') = 'array'
                              then s.value -> p_scope -> 'environments' else '[]'::jsonb end) e
  where s.key = 'sap_integration' and e ->> 'id' = p_env_id
  limit 1;
$$;

-- Core lookup: which environment (and password) a platform user gets for host / SAP user / client.
-- Personal credential first (the user's own SAP user for that environment); the shared user of
-- the environment only when the environment is not in personal mode.
create or replace function public._sap_env_lookup(p_user uuid, p_host text, p_username text, p_client text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r record; v_pw text; v_personal boolean;
begin
  for r in
    select c.key as scope, e as env
    from system_settings s, jsonb_each(case when jsonb_typeof(s.value) = 'object' then s.value else '{}'::jsonb end) c,
         jsonb_array_elements(case when jsonb_typeof(c.value -> 'environments') = 'array' then c.value -> 'environments'
                                   when c.value ? 'host' then jsonb_build_array(c.value || jsonb_build_object('id', 'default'))
                                   else '[]'::jsonb end) e
    where s.key = 'sap_integration'
      and public._norm_sap_host(e ->> 'host') = public._norm_sap_host(p_host)
      and (p_client is null or p_client = '' or coalesce(nullif(e ->> 'client', ''), '100') = p_client)
  loop
    if not public._user_can_use_sap_scope(p_user, r.scope) then continue; end if;
    v_personal := coalesce(r.env ->> 'credential_mode', 'shared') = 'personal';
    -- 1. The user's own credential for this environment.
    select nullif(u.password, '') into v_pw from sap_user_credentials u
     where u.user_id = p_user and u.scope_key = r.scope and u.env_id = coalesce(r.env ->> 'id', 'default')
       and upper(u.sap_username) = upper(coalesce(p_username, ''));
    if v_pw is not null then
      return jsonb_build_object('scope', r.scope, 'env', r.env, 'password', v_pw, 'personal', true);
    end if;
    -- 2. The environment's shared user (not in personal mode).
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

create or replace function public.sap_env_password_for(p_user uuid, p_host text, p_username text, p_client text default null)
returns text language sql stable security definer set search_path = public as $$
  select public._sap_env_lookup(p_user, p_host, p_username, p_client) ->> 'password';
$$;

create or replace function public.sap_env_connection_for(p_user uuid, p_host text, p_username text, p_client text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare l jsonb; v_vpn jsonb;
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
  end if;
  return jsonb_build_object('scope', l ->> 'scope', 'env_id', coalesce(l -> 'env' ->> 'id', 'default'),
                            'password', l ->> 'password', 'vpn', v_vpn, 'personal', (l ->> 'personal')::boolean);
end $$;

revoke all on function public._sap_env_lookup(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public._sap_env_json(text, text) from public, anon, authenticated;
revoke all on function public.sap_env_password_for(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.sap_env_connection_for(uuid, text, text, text) from public, anon, authenticated;

-- The signed-in user's own credentials (never the password): [{scope, env_id, sap_username, has_password, updated_at}].
create or replace function public.my_sap_credentials()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('scope', scope_key, 'env_id', env_id, 'sap_username', sap_username,
                                               'has_password', password <> '', 'updated_at', updated_at)), '[]'::jsonb)
  from sap_user_credentials where user_id = auth.uid();
$$;

-- Save / replace / delete the signed-in user's credential for one environment they may use.
-- An empty password keeps the saved one (only the SAP user changes); p_delete removes it.
create or replace function public.set_my_sap_credential(p_scope text, p_env_id text, p_username text,
                                                        p_password text default null, p_delete boolean default false)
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
  insert into sap_user_credentials (user_id, scope_key, env_id, sap_username, password, updated_at, updated_by)
  values (auth.uid(), p_scope, p_env_id, upper(trim(p_username)), coalesce(p_password, ''), now(), auth.uid())
  on conflict (user_id, scope_key, env_id) do update
    set sap_username = excluded.sap_username,
        password = case when coalesce(p_password, '') = '' then sap_user_credentials.password else excluded.password end,
        updated_at = now(), updated_by = auth.uid();
end $$;

-- Who has a personal credential in the environments of a scope (for the people managing it):
-- [{user_id, full_name, env_id, sap_username, has_password, updated_at}], never the password.
create or replace function public.sap_scope_credentials(p_scope text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public._can_manage_sap_scope(p_scope) then return '[]'::jsonb; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('user_id', u.user_id, 'full_name', us.full_name,
            'env_id', u.env_id, 'sap_username', u.sap_username, 'has_password', u.password <> '',
            'updated_at', u.updated_at) order by us.full_name), '[]'::jsonb)
          from sap_user_credentials u left join users us on us.id = u.user_id where u.scope_key = p_scope);
end $$;

grant execute on function public.my_sap_credentials() to authenticated;
grant execute on function public.set_my_sap_credential(text, text, text, text, boolean) to authenticated;
grant execute on function public.sap_scope_credentials(text) to authenticated;

notify pgrst, 'reload schema';
