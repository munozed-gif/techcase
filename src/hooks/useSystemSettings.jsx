import { useState, useEffect, useContext, createContext, useMemo } from "react";
import { applyMySapCredentials, stripSapCredentialOverlay } from "../lib/sapCreds.js";
import { supabase } from "../lib/supabase.js";
import { ROLE_PERMISSIONS_DEFAULTS, WIZARD_MODE_DEFAULTS } from "../lib/constants.js";
import { DEFAULT_PLAN_CONFIG, DEFAULT_PLAN_PRICES, ARENA_LOGO_URI } from "../lib/businessConstants.js";
import { canPayOnline } from "../lib/payments.js";

// ============================================================
// SYSTEM SETTINGS (context-based — single Supabase query app-wide)
// ============================================================
const SystemSettingsContext = createContext(null);

function usePlatformBranding() {
  const { settings, loading } = useSystemSettings();
  let cached = {};
  try { cached = JSON.parse(localStorage.getItem('arena_branding') || '{}'); } catch {}
  return {
    platformName: settings['platform_name'] || cached['platform_name'] || 'Arena Solutions Platform',
    tagline:      settings['platform_tagline'] || cached['platform_tagline'] || 'Consultant Case Management',
    logoUrl:      settings['brand_logo_url']  || cached['brand_logo_url']  || ARENA_LOGO_URI,
    loading,
  };
}

function usePlanConfig() {
  const ssCtx = useSystemSettings();
  const config  = ssCtx.settings['plan_config']  ?? DEFAULT_PLAN_CONFIG;
  const userPlans = ssCtx.settings['user_plans'] ?? {};

  function getUserPlan(userId) {
    return userPlans[userId]?.plan ?? 'free';
  }

  const INTERNAL_LIMITS = { maxCases: -1, maxTeam: -1, maxApps: -1, maxCandidates: -1, ai: true, analytics: true, priority: true, helpDesk: true };
  const INTERNAL_ROLES  = ['admin', 'manager'];

  function getPlanLimits(userId, roleType, authRole) {
    if (authRole && INTERNAL_ROLES.includes(authRole)) return INTERNAL_LIMITS;
    const plan = getUserPlan(userId);
    const rt = roleType ?? 'client';
    return (config[rt] ?? {})[plan] ?? (DEFAULT_PLAN_CONFIG[rt] ?? {}).free ?? {};
  }

  async function setUserPlan(userId, plan, roleType) {
    const updated = { ...userPlans, [userId]: { plan, roleType, updatedAt: new Date().toISOString() } };
    await ssCtx.setSetting('user_plans', updated);
  }

  const priceIds = ssCtx.settings['stripe_price_ids'] ?? {};
  const prices   = ssCtx.settings['plan_prices']      ?? DEFAULT_PLAN_PRICES;

  async function startCheckout(userId, userEmail, roleType, planKey) {
    const priceKey = `${roleType}_${planKey}`;
    const priceId  = priceIds[priceKey];
    if (!priceId) {
      alert('Stripe is not configured yet. Please contact support.');
      return;
    }
    try {
      const res = await fetch('/api/stripe-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ priceId, userId, userEmail, planKey, roleType }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Checkout failed');
      window.location.href = data.url;
    } catch (e) {
      alert('Could not start checkout: ' + e.message);
    }
  }

  // Online payment possible for this plan? Otherwise the upgrade buttons send a request (admin approves).
  const payOnline = (roleType, planKey) => canPayOnline(ssCtx.settings, `${roleType}_${planKey}`);
  async function requestUpgrade(roleType, planKey, { partnerId = null, note = null } = {}) {
    const { data, error } = await supabase.rpc('plan_request_create', { p_role_type: roleType, p_plan_key: planKey, p_partner: partnerId, p_note: note });
    if (error) throw error;
    return data;
  }

  return { config, userPlans, getUserPlan, getPlanLimits, setUserPlan, startCheckout, prices, priceIds, payOnline, requestUpgrade };
}

function useVisibilitySettings() {
  const ssCtx = useSystemSettings();
  const companyVisibility = ssCtx.settings['company_visibility'] ?? {};
  const caseVisibility    = ssCtx.settings['case_visibility']    ?? {};
  const caseInvitations   = ssCtx.settings['case_invitations']   ?? {};

  function getCompanyVisibility(clientId) {
    if (!clientId) return 'open';
    return companyVisibility[clientId] ?? 'open';
  }

  async function setCompanyVisibility(clientId, mode) {
    if (!clientId) return;
    await ssCtx.setSetting('company_visibility', { ...companyVisibility, [clientId]: mode });
  }

  function getCaseVisibility(caseId, clientId) {
    if (caseVisibility[caseId]) return caseVisibility[caseId];
    if (clientId && getCompanyVisibility(clientId) === 'internal') return 'private';
    return 'public';
  }

  async function setCaseVisibility(caseId, mode) {
    await ssCtx.setSetting('case_visibility', { ...caseVisibility, [caseId]: mode });
  }

  function getCaseInvitations(caseId) {
    return caseInvitations[caseId] ?? [];
  }

  async function addCaseInvitation(caseId, consultantId, type, consultantName) {
    const existing = caseInvitations[caseId] ?? [];
    if (existing.some(i => i.consultantId === consultantId)) return;
    await ssCtx.setSetting('case_invitations', {
      ...caseInvitations,
      [caseId]: [...existing, { consultantId, type, consultantName, invitedAt: new Date().toISOString() }],
    });
  }

  async function removeCaseInvitation(caseId, consultantId) {
    const existing = caseInvitations[caseId] ?? [];
    await ssCtx.setSetting('case_invitations', {
      ...caseInvitations,
      [caseId]: existing.filter(i => i.consultantId !== consultantId),
    });
  }

  return {
    getCompanyVisibility, setCompanyVisibility,
    getCaseVisibility, setCaseVisibility,
    getCaseInvitations, addCaseInvitation, removeCaseInvitation,
  };
}

// Applies company/case visibility rules to a cases array.
// Admins and managers always see everything.
// Consultants and key users only see private/internal cases they are part of.
function filterCasesByVisibility(cases, auth, visCfg) {
  if (!visCfg || !cases) return cases ?? [];
  if (auth.isAdmin || auth.isManager) return cases;
  if (auth.isClient) return cases; // RLS or client_id filter already scopes this
  const userId = auth.user?.id;
  if (!userId) return cases;
  return cases.filter(c => {
    const vis = visCfg.getCaseVisibility(c.id, c.client_id);
    if (vis === 'public') return true;
    // Private or internal company — show only if the user is involved
    const isAssigned  = c.case_assignments?.some(a => a.consultant_id === userId);
    const isKeyUser   = c.case_key_users?.some(ku => ku.user_id === userId);
    const isInvited   = visCfg.getCaseInvitations(c.id).some(i => i.consultantId === userId);
    const isCreator   = c.created_by === userId;
    const isManager   = c.manager_id === userId;
    return isAssigned || isKeyUser || isInvited || isCreator || isManager;
  });
}


function SystemSettingsProvider({ children }) {
  const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState(null);

  async function load() {
    setLoading(true);
    const { data, error } = await supabase.from("system_settings").select("*");
    if (error) {
      setDbError(error.message);
      setSettings({});
    } else {
      const map = {};
      (data ?? []).forEach(r => { map[r.key] = r.value; });
      setSettings(map);
      setDbError(null);
      // Cache branding so AuthScreen can read it before auth
      const branding = {};
      if (map['platform_name'])    branding.platform_name    = map['platform_name'];
      if (map['platform_tagline']) branding.platform_tagline = map['platform_tagline'];
      if (map['brand_logo_url'])   branding.brand_logo_url   = map['brand_logo_url'];
      if (Object.keys(branding).length > 0) {
        try { localStorage.setItem('arena_branding', JSON.stringify(branding)); } catch {}
      }
    }
    setLoading(false);
  }

  useEffect(() => { load(); }, []);

  // The signed-in user's personal SAP credentials (user names only, never passwords). Environments in
  // "personal" mode are shown to every screen with the user's own SAP user (applyMySapCredentials).
  const [mySapCreds, setMySapCreds] = useState([]);
  async function loadMySapCreds() {
    const { data, error } = await supabase.rpc("my_sap_credentials");
    setMySapCreds(!error && Array.isArray(data) ? data : []);
  }
  useEffect(() => {
    loadMySapCreds();
    const { data: sub } = supabase.auth.onAuthStateChange((ev) => {
      if (ev === "SIGNED_IN" || ev === "SIGNED_OUT" || ev === "USER_UPDATED") loadMySapCreds();
    });
    return () => sub?.subscription?.unsubscribe?.();
  }, []);
  // vpnUser: undefined keeps the saved VPN user, "" removes the personal VPN; vpnSecret empty keeps it.
  async function setMySapCredential(scope, envId, username, password, remove = false, vpnUser = undefined, vpnSecret = null, isDefault = undefined) {
    const { error } = await supabase.rpc("set_my_sap_credential", {
      p_scope: String(scope), p_env_id: String(envId), p_username: String(username ?? ""),
      p_password: password ? String(password) : null, p_delete: !!remove,
      p_vpn_username: vpnUser === undefined ? null : String(vpnUser ?? ""), p_vpn_secret: vpnSecret ? String(vpnSecret) : null,
      p_default: isDefault === undefined ? null : !!isDefault,
    });
    if (error) throw error;
    await loadMySapCreds();
  }
  const effectiveSettings = useMemo(() => (
    settings.sap_integration
      ? { ...settings, sap_integration: applyMySapCredentials(settings.sap_integration, mySapCreds) }
      : settings
  ), [settings, mySapCreds]);

  async function setSetting(key, value) {
    const { error } = await supabase.from("system_settings")
      .upsert({ key, value }, { onConflict: "key" });
    if (error) throw error;
    setSettings(prev => ({ ...prev, [key]: value }));
  }

  // Update one entry (e.g. one case) of a setting that holds an object per case. The merge
  // happens in the database (set_setting_entry), so other cases' entries are never
  // overwritten with a stale copy, and the per-case guard only sees this entry change.
  async function setSettingEntry(key, entry, value) {
    const { error } = await supabase.rpc("set_setting_entry", { p_key: key, p_entry: String(entry), p_value: value ?? null });
    if (error) throw error;
    setSettings(prev => {
      const cur = { ...(prev[key] ?? {}) };
      if (value == null) delete cur[entry]; else cur[entry] = value;
      return { ...prev, [key]: cur };
    });
  }

  // SAP setup of one customer ("<customerId>") or project ("proj_<id>"): saved through
  // set_sap_integration_entry, which checks who may manage it and the partner plan's limits.
  // One project's entry of sap_project_env / sap_project_envs / sap_project_env_overrides, saved
  // through set_sap_project_setting (same permission as the project's SAP environments).
  async function setSapProjectSetting(key, projectId, value) {
    const { error } = await supabase.rpc("set_sap_project_setting", { p_key: key, p_project: projectId, p_value: value ?? null });
    if (error) throw error;
    setSettings(prev => {
      const cur = { ...(prev[key] ?? {}) };
      if (value == null) delete cur[projectId]; else cur[projectId] = value;
      return { ...prev, [key]: cur };
    });
  }

  async function setSapIntegrationEntry(scope, value) {
    // Never save the personal overlay (the user's own SAP user) into the shared environment setup.
    const clean = stripSapCredentialOverlay(value ?? {}, settings.sap_integration?.[scope]);
    const { error } = await supabase.rpc("set_sap_integration_entry", { p_scope: String(scope), p_value: clean });
    if (error) throw error;
    setSettings(prev => ({ ...prev, sap_integration: { ...(prev.sap_integration ?? {}), [scope]: clean } }));
  }

  // Validation overrides of one partner / customer ('client') / project (Pro plan for partners).
  async function setValidationOverride(level, entity, value) {
    const { error } = await supabase.rpc("set_validation_override", { p_level: level, p_entity: String(entity), p_value: value ?? {} });
    if (error) throw error;
    setSettings(prev => {
      const ov = { ...(prev.validation_overrides ?? {}) };
      ov[level] = { ...(ov[level] ?? {}), [entity]: value ?? {} };
      return { ...prev, validation_overrides: ov };
    });
  }

  return (
    <SystemSettingsContext.Provider value={{ settings: effectiveSettings, sapIntegrationRaw: settings.sap_integration ?? {}, mySapCreds, setMySapCredential, reloadMySapCreds: loadMySapCreds, loading, dbError, setSetting, setSettingEntry, setSapIntegrationEntry, setSapProjectSetting, setValidationOverride, reload: load }}>
      {children}
    </SystemSettingsContext.Provider>
  );
}

function useSystemSettings() {
  const ctx = useContext(SystemSettingsContext);
  if (!ctx) {
    // Fallback for components rendered outside the provider (e.g. AuthScreen)
    return { settings: {}, sapIntegrationRaw: {}, mySapCreds: [], setMySapCredential: async () => {}, reloadMySapCreds: async () => {}, loading: false, dbError: null, setSetting: async () => {}, setSettingEntry: async () => {}, setSapIntegrationEntry: async () => {}, setSapProjectSetting: async () => {}, setValidationOverride: async () => {}, reload: async () => {} };
  }
  return ctx;
}

// Returns a `can(capability)` function based on the role_permissions setting
function usePermissions(auth) {
  const { settings } = useSystemSettings();
  const role = auth?.profile?.role ?? null;

  const storedMatrix = settings["role_permissions"] ?? {};

  function can(capability) {
    if (!role) return false;
    if (role === "admin") return true;
    const capDefaults = ROLE_PERMISSIONS_DEFAULTS[capability] ?? {};
    const capStored   = storedMatrix[capability] ?? {};
    const merged = { ...capDefaults, ...capStored };
    return merged[role] === true;
  }

  return { can };
}

function useWizardMode(auth) {
  const { settings } = useSystemSettings();
  const role = auth?.profile?.role ?? null;

  function getMode(type) {
    if (!role) return null;
    const stored = settings["wizard_modes"] ?? {};
    const storedForType = stored[type] ?? {};
    const defaults = WIZARD_MODE_DEFAULTS[type] ?? {};
    const mode = storedForType[role] ?? defaults[role] ?? "ask";
    // "ask" = show the Express / Advanced chooser; the wizards expect null (not "ask") for that.
    return mode === "ask" ? null : mode;
  }

  return { getMode };
}

export {
  SystemSettingsContext,
  usePlatformBranding,
  usePlanConfig,
  useVisibilitySettings,
  filterCasesByVisibility,
  SystemSettingsProvider,
  useSystemSettings,
  usePermissions,
  useWizardMode,
};
