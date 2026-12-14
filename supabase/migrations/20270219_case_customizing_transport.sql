-- Customizing requests of a case: record_case_transport takes the request type (workbench by default), so the
-- customizing request that Auto Config finds or creates is listed in the case's Transport tab as 'customizing'.
drop function if exists public.record_case_transport(uuid, text, text, text, text);

create or replace function public.record_case_transport(p_case_id uuid, p_request_number text, p_object_name text default null,
  p_object_type text default null, p_description text default null, p_request_type text default 'workbench')
returns uuid
language plpgsql
set search_path to 'public'
as $function$
declare
  v_tr text := upper(trim(p_request_number)); v_proj uuid; v_obj jsonb; v_id uuid;
  v_type text := case when p_request_type in ('workbench', 'customizing') then p_request_type else 'workbench' end;
begin
  if v_tr is null or v_tr = '' or p_case_id is null then return null; end if;
  select project_id into v_proj from cases where id = p_case_id;
  if not found then raise exception 'case % not found or not accessible', p_case_id using errcode = '42501'; end if;
  v_obj := case when p_object_name is null then null else jsonb_build_object('name', upper(p_object_name), 'type', p_object_type) end;
  insert into case_transport_requests (project_id, case_id, created_by, request_number, description, source, sap_objects, seq_order, request_type)
  values (v_proj, p_case_id, auth.uid(), v_tr, coalesce(p_description, 'Created by the SAP implementation pipeline'), 'sap_implementation',
     case when v_obj is null then '[]'::jsonb else jsonb_build_array(v_obj) end,
     coalesce((select max(seq_order) from case_transport_requests where case_id = p_case_id), 0) + 1, v_type)
  on conflict (case_id, request_number) do update
    set sap_objects = case when v_obj is null or case_transport_requests.sap_objects @> jsonb_build_array(v_obj)
            then case_transport_requests.sap_objects else case_transport_requests.sap_objects || jsonb_build_array(v_obj) end,
        updated_at = now()
  returning id into v_id;
  return v_id;
end;
$function$;

revoke all on function public.record_case_transport(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.record_case_transport(uuid, text, text, text, text, text) to authenticated, service_role;
