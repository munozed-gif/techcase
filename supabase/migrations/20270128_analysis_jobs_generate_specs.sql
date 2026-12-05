-- Enqueue options: reopen_spec (reopen an approved spec as a new version) and generate_specs (after the analysis,
-- generate the specs with the default profile and the open questions' assumptions — the estimate for a proposal).
-- Admins only, as in the case screen (both override the evaluation-only commitment).
create or replace function public.analysis_jobs_enqueue_with(p_cases uuid[], p_options jsonb default '{}'::jsonb)
returns setof public.analysis_jobs language plpgsql security definer set search_path = public as $$
declare
  v_reopen boolean := coalesce((p_options->>'reopen_spec')::boolean, false);
  v_specs boolean := coalesce((p_options->>'generate_specs')::boolean, false);
  r public.analysis_jobs;
  r2 public.analysis_jobs;
begin
  if (v_reopen or v_specs) and coalesce(get_my_role()::text, '') <> 'admin' then
    raise exception 'Only admins can reopen approved specs or generate specs from the queue';
  end if;
  for r in select * from public.analysis_jobs_enqueue(p_cases, 'platform') loop
    update analysis_jobs set options = jsonb_build_object('reopen_spec', v_reopen, 'generate_specs', v_specs)
     where id = r.id returning * into r2;
    return next r2;
  end loop;
end $$;
revoke all on function public.analysis_jobs_enqueue_with(uuid[], jsonb) from public, anon;
grant execute on function public.analysis_jobs_enqueue_with(uuid[], jsonb) to authenticated;
