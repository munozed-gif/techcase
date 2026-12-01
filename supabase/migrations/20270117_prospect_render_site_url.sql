-- Prospect invitations: {{site_url}} (the platform address, e.g. the landing linked from the logo, the name and the
-- promotional video) and {{site_host}} (the address shown under the name, without https://) are filled when sending.
-- No DROP / DELETE.
CREATE OR REPLACE FUNCTION public._prospect_render(p_html text, p_subject text, p_inv public.prospect_invites,
                                                  p_app text, p_fn_base text, p_cfb text, OUT html text, OUT subject text)
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE v_first text := NULLIF(btrim(coalesce(p_inv.first_name, '')), ''); v_company text := NULLIF(btrim(coalesce(p_inv.company, '')), '');
BEGIN
  html := p_html;
  IF v_first IS NULL THEN html := replace(html, ' {nombre}', ''); END IF;
  html := replace(html, '{nombre}', _html_esc(coalesce(v_first, '')));
  html := replace(html, '{empresa}', _html_esc(coalesce(v_company, p_cfb)));
  html := replace(replace(html, '{{invite_url}}', p_app || '/i/' || p_inv.token), '{{unsubscribe_url}}', p_app || '/unsubscribe/' || p_inv.token);
  html := replace(replace(html, '{{site_url}}', p_app), '{{site_host}}', regexp_replace(p_app, '^https?://', ''));
  IF coalesce(p_fn_base, '') <> '' THEN
    html := replace(html, '</body>', '<img src="' || p_fn_base || '/prospect-track?t=' || p_inv.token || '" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0"></body>');
  END IF;
  subject := p_subject;
  IF v_first IS NULL THEN subject := replace(subject, ' {nombre}', ''); END IF;
  subject := left(replace(replace(subject, '{nombre}', coalesce(v_first, '')), '{empresa}', coalesce(v_company, p_cfb)), 250);
END $$;
REVOKE ALL ON FUNCTION public._prospect_render(text, text, public.prospect_invites, text, text, text) FROM public, anon, authenticated;
