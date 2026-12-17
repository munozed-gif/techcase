-- Personal SAP credentials: a user can add them only for the projects (or customers) where they have
-- a case assigned. my_sap_environments() lists only those scopes and returns the project avatar;
-- set_my_sap_credential() refuses a new / changed credential elsewhere unless the caller manages the
-- scope's SAP setup (the setup panel). Removing your own credential is always allowed.

create or replace function public._user_has_case_in_scope(p_user uuid, p_scope text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_id uuid;
  UUID_RE constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  if p_user is null then return false; end if;
  if p_scope like 'proj\_%' and substr(p_scope, 6) ~ UUID_RE then
    v_id := substr(p_scope, 6)::uuid;
    return exists (select 1 from cases c
                   where c.project_id = v_id
                     and coalesce(c.status::text, '') not in ('closed', 'cancelled', 'canceled', 'rejected', 'completed')
                     and public._user_on_case(p_user, c.id));
  elsif p_scope ~ UUID_RE then
    v_id := p_scope::uuid;
    return exists (select 1 from cases c
                   where (c.customer_id = v_id or c.client_id = v_id)
                     and coalesce(c.status::text, '') not in ('closed', 'cancelled', 'canceled', 'rejected', 'completed')
                     and public._user_on_case(p_user, c.id));
  end if;
  return false;
end $$;
revoke all on function public._user_has_case_in_scope(uuid, text) from public, anon, authenticated;

create or replace function public.my_sap_environments()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_out jsonb := '[]'::jsonb; r record; v_label text; v_avatar text; v_id uuid; v_sap boolean; v_vpn boolean;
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
    if not public._user_has_case_in_scope(auth.uid(), r.scope) then continue; end if;
    v_label := null; v_avatar := null;
    if r.scope like 'proj\_%' and substr(r.scope, 6) ~ '^[0-9a-fA-F-]{36}$' then
      v_id := substr(r.scope, 6)::uuid;
      select p.name, coalesce(p.avatar_url, u.avatar_url) into v_label, v_avatar
        from projects p left join users u on u.id = p.client_id where p.id = v_id;
    elsif r.scope ~ '^[0-9a-fA-F-]{36}$' then
      select name into v_label from customers where id = r.scope::uuid;
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'scope', r.scope, 'scope_label', coalesce(v_label, r.scope), 'scope_avatar', v_avatar, 'vpn_required', v_vpn,
      'env', jsonb_build_object('id', r.env ->> 'id', 'name', r.env ->> 'name', 'client', r.env ->> 'client',
                                'host', r.env ->> 'host', 'envType', r.env ->> 'envType',
                                'credential_mode', case when v_sap then 'personal' else 'shared' end,
                                'username', case when v_sap then null else r.env ->> 'username' end,
                                'vpn_profile_id', r.env ->> 'vpn_profile_id')));
  end loop;
  return v_out;
end $$;
grant execute on function public.my_sap_environments() to authenticated;

create or replace function public.set_my_sap_credential(p_scope text, p_env_id text, p_username text,
  p_password text default null, p_delete boolean default false, p_vpn_username text default null, p_vpn_secret text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_approved_user() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_delete then
    delete from sap_user_credentials where user_id = auth.uid() and scope_key = p_scope and env_id = p_env_id;
    return;
  end if;
  if not public._user_can_use_sap_scope(auth.uid(), p_scope) or public._sap_env_json(p_scope, p_env_id) is null then
    raise exception 'You cannot use this SAP environment' using errcode = '42501';
  end if;
  if not (public._user_has_case_in_scope(auth.uid(), p_scope) or public._can_manage_sap_scope(p_scope)) then
    raise exception 'You can only add SAP credentials for projects where you have a case assigned' using errcode = '42501';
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

notify pgrst, 'reload schema';
