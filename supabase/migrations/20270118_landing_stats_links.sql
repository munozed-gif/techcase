-- Visits statistics: visits to the pages of the links sent by e-mail (specification review and approval, customer
-- questions, proposals, technical tests reports, personal invitation links) are tracked with meta.link and shown
-- apart (by_link), outside the landing figures; landing visits that come from the invitation e-mails
-- (utm_source = invitacion) are also listed there. No DROP / DELETE.
CREATE OR REPLACE FUNCTION public.landing_stats(p_from timestamptz, p_to timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb;
BEGIN
  IF coalesce(public.get_my_role(), '') <> 'admin' THEN RAISE EXCEPTION 'Only administrators' USING ERRCODE = '42501'; END IF;
  WITH v AS (SELECT * FROM landing_visits WHERE created_at >= p_from AND created_at < p_to),
       -- Landing page views only; the pages of the links sent by e-mail carry meta.link and are counted in by_link.
       pv AS (SELECT * FROM v WHERE event = 'pageview' AND NOT (coalesce(meta, '{}'::jsonb) ? 'link')),
       lk AS (SELECT meta ->> 'link' AS k, visitor_id FROM v WHERE event = 'pageview' AND coalesce(meta, '{}'::jsonb) ? 'link'
              UNION ALL
              SELECT 'invite_landing', visitor_id FROM v WHERE event = 'pageview' AND NOT (coalesce(meta, '{}'::jsonb) ? 'link')
                AND utm_source = 'invitacion'),
       src AS (SELECT coalesce(nullif(utm_source, ''), nullif(referrer_host, ''), '(direct)') AS s, visitor_id FROM pv)
  SELECT jsonb_build_object(
    'pageviews', (SELECT count(*) FROM pv),
    'visitors',  (SELECT count(DISTINCT visitor_id) FROM pv),
    'sessions',  (SELECT count(DISTINCT session_id) FROM pv),
    'by_day',    (SELECT coalesce(jsonb_agg(x ORDER BY x->>'day'), '[]') FROM (SELECT jsonb_build_object('day', to_char(date_trunc('day', created_at), 'YYYY-MM-DD'), 'pageviews', count(*), 'visitors', count(DISTINCT visitor_id)) x FROM pv GROUP BY date_trunc('day', created_at)) d),
    'by_country',(SELECT coalesce(jsonb_agg(x ORDER BY (x->>'visitors')::int DESC), '[]') FROM (SELECT jsonb_build_object('key', coalesce(country, '?'), 'visitors', count(DISTINCT visitor_id), 'pageviews', count(*)) x FROM pv GROUP BY country ORDER BY count(DISTINCT visitor_id) DESC LIMIT 20) d),
    'by_city',   (SELECT coalesce(jsonb_agg(x ORDER BY (x->>'visitors')::int DESC), '[]') FROM (SELECT jsonb_build_object('key', coalesce(city, '?') || coalesce(', ' || region, '') || coalesce(' (' || country || ')', ''), 'visitors', count(DISTINCT visitor_id), 'pageviews', count(*)) x FROM pv GROUP BY city, region, country ORDER BY count(DISTINCT visitor_id) DESC LIMIT 20) d),
    'by_source', (SELECT coalesce(jsonb_agg(x ORDER BY (x->>'visitors')::int DESC), '[]') FROM (SELECT jsonb_build_object('key', s, 'visitors', count(DISTINCT visitor_id), 'pageviews', count(*)) x FROM src GROUP BY s ORDER BY count(DISTINCT visitor_id) DESC LIMIT 20) d),
    'by_campaign',(SELECT coalesce(jsonb_agg(x ORDER BY (x->>'visitors')::int DESC), '[]') FROM (SELECT jsonb_build_object('key', utm_campaign, 'visitors', count(DISTINCT visitor_id)) x FROM pv WHERE coalesce(utm_campaign, '') <> '' GROUP BY utm_campaign ORDER BY count(DISTINCT visitor_id) DESC LIMIT 20) d),
    'by_device', (SELECT coalesce(jsonb_agg(x), '[]') FROM (SELECT jsonb_build_object('key', coalesce(device, '?'), 'visitors', count(DISTINCT visitor_id)) x FROM pv GROUP BY device ORDER BY count(DISTINCT visitor_id) DESC) d),
    'by_browser',(SELECT coalesce(jsonb_agg(x), '[]') FROM (SELECT jsonb_build_object('key', coalesce(browser, '?') || ' · ' || coalesce(os, '?'), 'visitors', count(DISTINCT visitor_id)) x FROM pv GROUP BY browser, os ORDER BY count(DISTINCT visitor_id) DESC LIMIT 12) d),
    'by_lang',   (SELECT coalesce(jsonb_agg(x), '[]') FROM (SELECT jsonb_build_object('key', coalesce(lang, '?'), 'visitors', count(DISTINCT visitor_id)) x FROM pv GROUP BY lang ORDER BY count(DISTINCT visitor_id) DESC) d),
    'funnel', jsonb_build_object(
      'visitors',       (SELECT count(DISTINCT visitor_id) FROM pv),
      'video_play',     (SELECT count(DISTINCT visitor_id) FROM v WHERE event = 'video_play'),
      'video_complete', (SELECT count(DISTINCT visitor_id) FROM v WHERE event = 'video_complete'),
      'cta',            (SELECT count(DISTINCT visitor_id) FROM v WHERE event = 'cta'),
      'signup',         (SELECT count(DISTINCT visitor_id) FROM v WHERE event = 'signup')),
    'by_link',   (SELECT coalesce(jsonb_agg(x ORDER BY (x->>'pageviews')::int DESC), '[]') FROM (SELECT jsonb_build_object('key', k, 'visitors', count(DISTINCT visitor_id), 'pageviews', count(*)) x FROM lk GROUP BY k) d),
    'by_cta',    (SELECT coalesce(jsonb_agg(x), '[]') FROM (SELECT jsonb_build_object('key', coalesce(meta->>'label', '?'), 'clicks', count(*), 'visitors', count(DISTINCT visitor_id)) x FROM v WHERE event = 'cta' GROUP BY meta->>'label' ORDER BY count(*) DESC LIMIT 15) d)
  ) INTO r;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.landing_stats(timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.landing_stats(timestamptz, timestamptz) TO authenticated;
