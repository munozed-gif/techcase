import { supabase } from "./supabase.js";

// SAP environment passwords are stored server-side (sap_env_secrets) and are not sent to
// the browser any more: an environment only says has_password. Calls to the ADT bridge,
// /api/adt-write and /api/sap-proxy send host + SAP user without the password, and the
// server fills it in after checking that the logged-in user may use that SAP system.
// A password typed in this browser (e.g. a personal override) is still sent as is.

/** True when the environment has a password (saved server-side or typed here). */
export function sapHasPassword(cfg) {
  return !!(cfg?.password || cfg?.has_password);
}

/**
 * Authorization token for the SAP MCP endpoint (/mcp), used by the AI's SAP tools.
 * Those calls come from Anthropic's servers, without an app login, so instead of the
 * password the token carries a 30-minute ticket the bridge resolves for this user.
 */
export async function sapMcpAuthToken(cfg, extra = {}) {
  if (!cfg?.host || !cfg?.username) return null;
  const base = { host: cfg.host, username: cfg.username, client: cfg.client ?? '100', ...extra };
  // Always a ticket: the bridge refuses a raw password on /mcp, and the password never travels
  // through Anthropic's servers. A password typed in a form but not saved yet cannot be used.
  if (!cfg.has_password) return null;
  const { data, error } = await supabase.rpc('issue_sap_mcp_ticket', {
    p_host: String(cfg.host), p_username: String(cfg.username), p_client: String(cfg.client ?? '100'),
  });
  if (error || !data) return null;
  return btoa(JSON.stringify({ ...base, mcp_ticket: data }));
}

/**
 * Save the environments of one sap_integration entry: passwords typed in the form go to
 * sap_env_secrets (set_sap_env_password) and are removed from the settings, which only
 * keep has_password. Returns the environments to store in the settings.
 */
export async function storeSapEnvPasswords(scopeKey, envs) {
  const out = [];
  for (const env of envs ?? []) {
    const { password, ...rest } = env ?? {};
    if (password && env?.id) {
      const { error } = await supabase.rpc('set_sap_env_password', {
        p_scope: String(scopeKey), p_env_id: String(env.id), p_password: String(password),
      });
      if (error) throw new Error(`Could not save the SAP password of ${env.name ?? env.id}: ${error.message}`);
      out.push({ ...rest, has_password: true });
    } else {
      out.push(rest);
    }
  }
  return out;
}

// ── Personal SAP credentials ─────────────────────────────────────────────────
// An environment with credential_mode "personal" is used by each platform user with their own SAP
// user (saved with set_my_sap_credential; the password stays server-side). The settings every screen
// reads are overlaid here: username = the user's own SAP user, has_password = theirs. The original
// shared user is kept in shared_username so the setup screen and saves never pick up the overlay.
const OVERLAY_KEYS = ['shared_username', 'shared_has_password', 'personal_mode', 'personal_missing', 'vpn_required', 'vpn_missing'];

export function isPersonalSapEnv(env) {
  return (env?.credential_mode ?? 'shared') === 'personal';
}

/** The scope asks each Arena user for their own VPN user (environments that go through a VPN). */
export function isPersonalVpnScope(cfg) {
  return (cfg?.vpn_credential_mode ?? 'shared') === 'personal';
}

/** The environment needs something from the user: their SAP user, or their VPN user. */
export function needsMyCredentials(cfg, env) {
  return isPersonalSapEnv(env) || (isPersonalVpnScope(cfg) && !!env?.vpn_profile_id);
}

export function applyMySapCredentials(sapIntegration, creds) {
  // Several SAP users per environment: the default one is the user the platform connects with.
  const byKey = new Map();
  for (const c of creds ?? []) {
    const k = `${c.scope}|${c.env_id}`;
    if (!byKey.has(k) || (c.is_default && !byKey.get(k).is_default)) byKey.set(k, c);
  }
  const out = {};
  for (const [scope, cfg] of Object.entries(sapIntegration ?? {})) {
    if (!cfg || !Array.isArray(cfg.environments) || !cfg.environments.some(e => needsMyCredentials(cfg, e))) { out[scope] = cfg; continue; }
    out[scope] = {
      ...cfg,
      environments: cfg.environments.map(env => {
        if (!needsMyCredentials(cfg, env)) return env;
        const mine = byKey.get(`${scope}|${env.id}`);
        const sapPersonal = isPersonalSapEnv(env);
        const vpnRequired = isPersonalVpnScope(cfg) && !!env.vpn_profile_id;
        const vpnMissing = vpnRequired && !(mine?.vpn_username && mine?.has_vpn_secret);
        const sapMissing = sapPersonal && !mine?.has_password;
        const username = sapPersonal ? (mine?.sap_username ?? '') : (env.username ?? '');
        const hasPw = sapPersonal ? !!mine?.has_password : !!env.has_password;
        return {
          ...env,
          shared_username: env.username ?? '', shared_has_password: !!env.has_password,
          personal_mode: true, personal_missing: sapMissing || vpnMissing,
          vpn_required: vpnRequired, vpn_missing: vpnMissing,
          // Without the user's own VPN account the environment cannot be used: no password to connect with.
          username, has_password: hasPw && !vpnMissing,
        };
      }),
    };
  }
  return out;
}

/** The setup of one scope as stored: personal overlay removed, shared SAP user restored. */
export function stripSapCredentialOverlay(value, rawEntry) {
  if (!value || !Array.isArray(value.environments)) return value;
  const rawEnvs = Array.isArray(rawEntry?.environments) ? rawEntry.environments : [];
  return {
    ...value,
    environments: value.environments.map(env => {
      if (!env || !('shared_username' in env)) return env;
      const raw = rawEnvs.find(r => r.id === env.id);
      const clean = { ...env, username: env.shared_username, has_password: raw?.has_password ?? env.shared_has_password };
      OVERLAY_KEYS.forEach(k => delete clean[k]);
      return clean;
    }),
  };
}

/** Same overlay for code that reads sap_integration straight from the database. */
export async function sapIntegrationForMe(value) {
  if (!value || typeof value !== 'object') return value;
  const anyPersonal = Object.values(value).some(c => Array.isArray(c?.environments) && c.environments.some(e => needsMyCredentials(c, e)));
  if (!anyPersonal) return value;
  const { data } = await supabase.rpc('my_sap_credentials');
  return applyMySapCredentials(value, Array.isArray(data) ? data : []);
}
