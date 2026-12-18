import { useState, useEffect } from "react";
import {
  BadgeCheck, Briefcase, Building2, Check, Crosshair, FolderKanban,
  Globe, Handshake, Loader2, Mail, Send, Shield, TrendingUp, UserCheck, UserCog,
} from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { trackLanding } from "../lib/landingTrack.js";
import { useT } from "../i18n/index.jsx";
import { usePlatformBranding, useSystemSettings } from "../hooks/useSystemSettings.jsx";
import { Input } from "../components/ui.jsx";
import { useAuth } from "../hooks/useAuth.jsx";
import { ROLE_PERMISSIONS_DEFAULTS } from "../lib/constants.js";
import { NovaLandingMark } from "./LandingView.jsx";
import { Tm } from "../components/BrandMark.jsx";
import { useLegalCurrent, LegalCheckbox } from "../components/Legal.jsx";
import { readPendingInvite, clearPendingInvite, signupRoleFor } from "../lib/prospectInvites.js";
import { CUSTOMER_ROLE_NAMES } from "../lib/customerInviteEmail.js";
import { isRememberedDevice, setRememberDevice, peekSignOutReason, clearSignOutReason } from "../lib/sessionSecurity.js";

// AuthScreen — sign-in, sign-up wizard, password reset

// resumeUser: a signed-in account whose sign-up was never finished (no role chosen in the
// profile step) — the screen opens on Sign up with that email, and skips the email code.
// Likely typos of common email domains → suggestion ("gmail.om" → "gmail.com").
const COMMON_EMAIL_DOMAINS = ["gmail.com", "hotmail.com", "outlook.com", "yahoo.com", "icloud.com", "live.com", "msn.com", "aol.com", "proton.me", "protonmail.com", "me.com"];
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
function emailDomainSuggestion(email) {
  const m = String(email ?? "").trim().toLowerCase().match(/^([^@\s]+)@([^@\s]+)$/);
  if (!m) return null;
  const [, local, domain] = m;
  if (COMMON_EMAIL_DOMAINS.includes(domain)) return null;
  const best = COMMON_EMAIL_DOMAINS.map(d => [d, editDistance(domain, d)]).sort((x, y) => x[1] - y[1])[0];
  return best && best[1] > 0 && best[1] <= 2 ? `${local}@${best[0]}` : null;
}

// resumeUser: a signed-in account whose sign-up was never finished (no role chosen in the
// profile step) — the screen opens on Sign up with that email, and skips the email code.
function AuthScreen({ onAuth, onBack, resumeUser = null, onSignOut = null }) {
  const { t, lang } = useT();
  const es = lang === "es";
  const branding = usePlatformBranding();
  // Opened from a prospect invitation link (/i/:token): e-mail, name, company and role come prefilled.
  const [invite] = useState(() => (resumeUser ? null : readPendingInvite()));
  // Opened from a customer-user invitation (/?signup=<email>&to=<customer>): sign-up with that e-mail.
  const [customerInvite] = useState(() => {
    if (resumeUser || invite || typeof window === "undefined") return null;
    const q = new URLSearchParams(window.location.search);
    const em = String(q.get("signup") ?? "").trim().toLowerCase();
    // Platform role of the account: always a customer-side role (key_user / final_user). Their access comes from
    // the customer membership (customer_members.role); platform roles like project_manager or internal_consultant
    // are the platform's own staff roles and see every customer, so they are never given here (complete_signup
    // refuses them for invited accounts as well).
    const custRole = String(q.get("r") ?? "key_user");
    const asRole = ["final_user", "viewer"].includes(custRole) ? "final_user" : "key_user";
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em) ? { email: em, customer: String(q.get("to") ?? "").slice(0, 120), role: asRole, custRole } : null;
  });
  const [mode, setMode]         = useState(resumeUser || customerInvite ? "signup" : invite ? (invite.account_exists ? "signin" : "signup") : "signin");
  // Sign-in fields
  const [siEmail, setSiEmail]   = useState(invite?.email ?? customerInvite?.email ?? "");
  const [siPass,  setSiPass]    = useState("");
  const [remember, setRemember] = useState(() => isRememberedDevice());
  // Why the last session ended (inactivity / ended by an admin) — shown once.
  const [signOutReason] = useState(() => peekSignOutReason());
  useEffect(() => { clearSignOutReason(); }, []);
  // Sign-up wizard
  const [step, setStep]         = useState(0);
  const [email, setEmail]       = useState(resumeUser?.email ?? invite?.email ?? customerInvite?.email ?? "");
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode]         = useState("");
  const [role, setRole]         = useState("");
  const [name, setName]         = useState(invite ? [invite.first_name, invite.last_name].filter(Boolean).join(" ") : "");
  const [password, setPass]     = useState("");
  const [confirmPass, setConf]  = useState("");
  // Consultant-specific
  const [headline, setHeadline]       = useState("");
  // "Partner" sign-up: a consultant account plus a partner request (approved with the account).
  const [asPartner, setAsPartner]     = useState(false);
  const [partnerName, setPartnerName] = useState("");
  const [partnerKind, setPartnerKind] = useState("firm");
  // "Seller" sign-up: a consultant account plus a seller request (seller_from_signup in the database).
  const [asSeller, setAsSeller]       = useState(false);
  // Terms of use / privacy: required at sign-up once an administrator has published them.
  const legalCur = useLegalCurrent();
  const legalRequired = !!(legalCur?.terms || legalCur?.privacy);
  const [legalOk, setLegalOk] = useState(false);
  const [sellerFocus, setSellerFocus] = useState("");
  const [skills, setSkills]           = useState("");
  const [yearsExp, setYearsExp]       = useState("");
  const [hourlyRate, setHourly]       = useState("");
  const [expertiseLevel, setExpertise]= useState("mid");
  // Client-specific
  const [companyName, setCompany]     = useState(invite?.company ?? "");
  const [industry, setIndustry]       = useState("");
  // Key-user detection (set after email lookup)
  const [keyUserCompany, setKeyUserCompany] = useState(null);
  // Final-user detection (set after email lookup)
  const [finalUserClient, setFinalUserClient] = useState(null); // { clientId, companyName } | null
  // Internal consultant / project manager detection (set after email lookup)
  const [internalConsultantClient, setInternalConsultantClient] = useState(null); // { clientId, companyName } | null
  const [projectManagerClient, setProjectManagerClient] = useState(null);         // { clientId, companyName } | null
  const [otpVerified, setOtpVerified]   = useState(!!resumeUser);
  const [approvalDone, setApprovalDone] = useState(false); // admin_approval success screen

  const [error, setError]           = useState("");
  const [emailTaken, setEmailTaken]   = useState(false);
  const [magicSent, setMagicSent]     = useState(false);
  const [magicLoad, setMagicLoad]     = useState(false);
  const [magicCode, setMagicCode]     = useState("");
  const [magicVerifying, setMagicVerifying] = useState(false);
  const [loading, setLoad]          = useState(false);
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotSent, setForgotSent] = useState(false);
  const [forgotLoad, setForgotLoad] = useState(false);
  const [isDark, setIsDark] = useState(() => {
    try { return localStorage.getItem('ui_theme') !== 'light'; } catch { return true; }
  });
  const auth = useAuth();
  // AuthScreen renders outside SystemSettingsProvider so useSystemSettings() returns {}.
  // Fetch auth-relevant settings directly from Supabase instead.
  const [authSettings, setAuthSettings] = useState(null); // null = still loading
  useEffect(() => {
    const KEYS = ["signup_roles_visible", "signup_flow_per_role", "role_permissions", "auto_approve_domains"];
    supabase.from("system_settings").select("key, value").in("key", KEYS)
      .then(({ data }) => {
        const map = {};
        (data ?? []).forEach(r => { map[r.key] = r.value; });
        setAuthSettings(map);
      })
      .catch(() => setAuthSettings({})); // on error, default to empty (all roles visible)
  }, []);
  const ssSettings = authSettings ?? {};
  const rolePermMatrix = ssSettings["role_permissions"] ?? {};
  function requiresTeamFor(r) {
    const defaults = ROLE_PERMISSIONS_DEFAULTS["require_team_signup"] ?? {};
    const stored   = rolePermMatrix["require_team_signup"] ?? {};
    return ({ ...defaults, ...stored })[r] === true;
  }
  function getRoleFlow(r) {
    if (customerInvite) return "email_verify";
    const perRole = ssSettings["signup_flow_per_role"] ?? {};
    return perRole[r] ?? "email_verify";
  }

  // Dynamic progress steps based on whether OTP is needed for selected role
  const roleFlow = role ? getRoleFlow(role) : "email_verify";
  const needsOTP = roleFlow !== "admin_approval";
  const SIGNUP_STEPS = needsOTP
    ? [{ id: "setup", label: "Setup" }, { id: "verify", label: "Verify" }, { id: "profile", label: "Profile" }]
    : [{ id: "setup", label: "Setup" }, { id: "profile", label: "Profile" }];
  const displayStep = needsOTP ? step : (step === 2 ? 1 : 0);

  // Links the account to its invitation (by token; the database also matches the e-mail).
  async function claimInvite() {
    try { await supabase.rpc("prospect_invite_claim", { p_token: invite?.token ?? null }); clearPendingInvite(); } catch { /* attribution only */ }
  }
  const invitedAs = invite ? signupRoleFor(invite.role) : null;

  function switchMode(m) {
    setMode(m); setError(""); setEmailTaken(false); setMagicSent(false); setStep(0);
    setCodeSent(false); setCode(""); setRole(""); setOtpVerified(!!resumeUser); setApprovalDone(false);
  }

  async function sendMagicLink() {
    setMagicLoad(true);
    const { error: err } = await supabase.auth.signInWithOtp({ email: email.trim() });
    setMagicLoad(false);
    if (err) { setError(err.message); return; }
    setMagicSent(true); setMagicCode("");
  }

  async function verifyMagicCode() {
    if (magicCode.length < 4) return;
    setMagicVerifying(true);
    const { error: err } = await supabase.auth.verifyOtp({
      email: email.trim(), token: magicCode.trim(), type: "email",
    });
    setMagicVerifying(false);
    if (err) { setError(err.message); return; }
    // Session is now active — App gate will route to profile completion screen
    onAuth(null);
  }

  // ── Sign in ──────────────────────────────────────────────────
  async function handleSignIn() {
    if (loading) return;
    setError(""); setLoad(true);
    setRememberDevice(remember);
    try { await auth.signIn(siEmail, siPass); if (invite) await claimInvite(); onAuth(null); }
    catch (e) { setError(e.message); }
    setLoad(false);
  }

  async function handleForgotPassword() {
    if (!forgotEmail.trim() || forgotLoad) return;
    setForgotLoad(true);
    const { error: err } = await supabase.auth.resetPasswordForEmail(forgotEmail.trim(), { redirectTo: window.location.origin });
    setForgotLoad(false);
    if (err) {
      const raw = err.message || err.error_description || err.msg || "";
      const isUseless = !raw || raw === "{}" || raw === "[object Object]";
      setError(isUseless ? "Failed to send reset email. Please try again." : raw);
      return;
    }
    setForgotSent(true);
  }

  // ── Look up pre-registered key/final user by email ────────────
  // Uses a SECURITY DEFINER RPC to bypass RLS (safe for unauthenticated callers)
  async function checkEmailPreReg(em) {
    const { data } = await supabase.rpc("check_team_registration", { email_to_check: em.trim() });
    if (!data) {
      setKeyUserCompany(null); setFinalUserClient(null);
      setInternalConsultantClient(null); setProjectManagerClient(null);
      return;
    }
    setKeyUserCompany(data.key_user_company ?? null);
    setFinalUserClient(data.final_user_client_id
      ? { clientId: data.final_user_client_id, companyName: data.final_user_company ?? "a company" }
      : null);
    setInternalConsultantClient(data.internal_consultant_client_id
      ? { clientId: data.internal_consultant_client_id, companyName: data.internal_consultant_company ?? "a company" }
      : null);
    setProjectManagerClient(data.project_manager_client_id
      ? { clientId: data.project_manager_client_id, companyName: data.project_manager_company ?? "a company" }
      : null);
    if (data.member_name) setName(data.member_name);
  }

  // ── Step 0: role chosen → decide OTP or skip ─────────────────
  async function handleRoleSelect(r, { partner = false, seller = false } = {}) {
    if (!email.trim()) { setError(t("auth.error_email_first")); return; }
    const suggestion = emailDomainSuggestion(email);
    if (suggestion && !resumeUser) {
      setError(`Check your email: did you mean ${suggestion}? Fix it above (or tap the suggestion) before continuing.`);
      return;
    }
    setAsPartner(partner); setAsSeller(seller);
    setError(""); setRole(r); setLoad(true);
    try {
      await checkEmailPreReg(email);
      const flow = getRoleFlow(r);
      if (resumeUser) {
        // Already signed in (email confirmed): go straight to the profile step.
        setOtpVerified(true);
        setStep(2);
      } else if (flow === "admin_approval") {
        setOtpVerified(false);
        setStep(2);
      } else {
        // Send OTP then go to step 1 (Verify)
        await doSendOtp();
      }
    } catch (e) { setError(e.message); }
    setLoad(false);
  }

  // ── Step 0a: send OTP internally ─────────────────────────────
  async function doSendOtp() {
    if (!email.trim()) { setError(t("auth.error_email_first")); return; }
    setError(""); setLoad(true);
    try {
      // signUp is the correct API for new account creation.
      // A random temp password is used here; the real password is set in Step 2.
      const tempPass = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2).toUpperCase() + "1!";
      const { data, error: err } = await supabase.auth.signUp({
        email: email.trim(),
        password: tempPass,
      });
      if (err) {
        console.error("sendCode error:", err);
        // Extract a readable message — guard against Supabase returning "{}" as message
        const raw = err.message || err.error_description || err.msg || "";
        const isUseless = !raw || raw === "{}" || raw === "[object Object]";
        const msg = isUseless
          ? (err.status ? t("auth.error_status").replace("{n}", err.status) : t("auth.error_send_code"))
          : raw;
        if (msg.toLowerCase().includes("already registered") || msg.toLowerCase().includes("already exists"))
          { setError(t("auth.error_email_taken")); setEmailTaken(true); }
        else if (msg.toLowerCase().includes("rate limit") || msg.toLowerCase().includes("too many"))
          setError(t("auth.error_rate_limit"));
        else if (msg.toLowerCase().includes("signup") || msg.toLowerCase().includes("disabled"))
          setError(t("auth.error_signup_disabled"));
        else if (msg.toLowerCase().includes("smtp") || msg.toLowerCase().includes("email"))
          setError(t("auth.error_smtp"));
        else
          setError(msg);
      } else if (!data?.user || data.user.identities?.length === 0) {
        // Supabase returns an empty identities array when the email already exists
        setError(t("auth.error_email_taken")); setEmailTaken(true);
      } else if (data.session) {
        // Email confirmation is off in this Supabase project: the account is already confirmed
        // and signed in, and no code is sent. Go straight to the profile step.
        setOtpVerified(true);
        setStep(2);
      } else {
        setCodeSent(true);
        setCode("");
        setStep(1); // move to Verify step after sending
      }
    } catch (e) {
      setError(e?.message || e?.toString() || t("auth.error_unexpected"));
    }
    setLoad(false);
  }

  async function resendOtp() {
    setError(""); setLoad(true);
    await doSendOtp();
    setLoad(false);
  }

  // ── Step 1: verify OTP ────────────────────────────────────────
  async function verifyCode() {
    if (code.length < 4) { setError(t("auth.error_verify_code")); return; }
    setError(""); setLoad(true);
    const { data, error: err } = await supabase.auth.verifyOtp({
      email: email.trim(), token: code, type: "signup",
    });
    if (err) { setError(err.message || t("auth.error_invalid_code")); setLoad(false); return; }
    // The sign-up trigger creates the users row as soon as the account exists,
    // so a row alone doesn't mean sign-up is finished. The Profile step stores
    // the chosen role in user_metadata; only skip it once that has happened.
    const { data: existing } = await supabase
      .from("users").select("role").eq("id", data.user?.id).maybeSingle();
    if (existing?.role && data.user?.user_metadata?.role) { onAuth(null); return; }
    setOtpVerified(true);
    setStep(2);
    setLoad(false);
  }

  // ── Step 2: create account ────────────────────────────────────
  async function createAccount() {
    if (!name.trim()) { setError(t("auth.error_name")); return; }
    if (password.length < 6) { setError(t("auth.error_password_short")); return; }
    if (password !== confirmPass) { setError(t("auth.error_password_match")); return; }
    if (legalRequired && !legalOk) { setError("Please accept the Terms of use and the Privacy policy to create your account."); return; }
    if (asPartner && !partnerName.trim()) { setError(es ? "Escribe el nombre de tu consultora (o tu propio nombre si trabajas de forma independiente)." : "Enter the name of your firm (or your own name if you work independently)."); return; }
    if (role === "consultant" && !asPartner && !asSeller && !headline.trim()) { setError(t("auth.error_headline")); return; }
    if (role === "client" && !companyName.trim()) { setError(t("auth.error_company")); return; }
    if (!customerInvite && role === "key_user"            && requiresTeamFor("key_user")            && !keyUserCompany)                         { setError(t("auth.error_key_user"));  return; }
    if (!customerInvite && role === "final_user"          && requiresTeamFor("final_user")          && !finalUserClient)                        { setError(t("auth.error_team_code")); return; }
    if (!customerInvite && role === "internal_consultant" && requiresTeamFor("internal_consultant") && !finalUserClient && !keyUserCompany)     { setError(t("auth.error_team_code")); return; }
    if (!customerInvite && role === "project_manager"     && requiresTeamFor("project_manager")     && !finalUserClient && !keyUserCompany)     { setError(t("auth.error_team_code")); return; }
    setError(""); setLoad(true);
    // Read by the database (partner_from_signup_meta): creates the pending partner request.
    const partnerMeta = asPartner && role === "consultant"
      ? { partner_request: { name: partnerName.trim(), kind: partnerKind } }
      : asSeller && role === "consultant" ? { seller_request: { headline: sellerFocus.trim() } } : {};
    // Recorded by the database (legal_from_signup) with the versions shown on this screen.
    if (legalRequired) partnerMeta.legal_accept = { terms: legalCur?.terms?.version ?? null, privacy: legalCur?.privacy?.version ?? null, ua: navigator.userAgent.slice(0, 200) };
    try {
      // Name, role and approval status are saved server-side by complete_signup,
      // which applies signup_flow_per_role / auto_approve_domains itself.
      // Users can't write role or verification_status on their own row.
      let userId, userEmail;
      if (otpVerified) {
        // OTP path: user is already authenticated, just set password
        await supabase.auth.updateUser({ password, data: { full_name: name.trim(), role, ...partnerMeta } });
        const { data: { user } } = await supabase.auth.getUser();
        userId = user.id; userEmail = user.email;
        trackLanding("signup", { role: asPartner ? "partner" : asSeller ? "seller" : role });
      } else {
        // Admin-approval path: sign up with email+password directly
        const { data: signUpData, error: signUpErr } = await supabase.auth.signUp({
          email: email.trim(), password,
          options: { data: { full_name: name.trim(), role, ...partnerMeta } },
        });
        if (signUpErr) {
          const raw = signUpErr.message ?? "";
          const isUseless = !raw || raw === "{}" || raw === "[object Object]";
          setError(isUseless
            ? "Registration failed. If you are using Admin Approval mode, go to Supabase → Authentication → Providers → Email and disable \"Confirm email\"."
            : raw);
          setLoad(false); return;
        }
        if (!signUpData.user) { setError("Registration failed — please try again."); setLoad(false); return; }
        userId = signUpData.user.id; userEmail = signUpData.user.email;
        trackLanding("signup", { role: asPartner ? "partner" : asSeller ? "seller" : role });
        // The sign-up trigger has already created a pending users row from the
        // full_name/role metadata above, so the admin approval tab can see them
        // even while email confirmation is outstanding.
        if (!signUpData.session) {
          setApprovalDone(true); setLoad(false); return;
        }
      }

      const { error: completeErr } = await supabase.rpc("complete_signup", {
        p_full_name: name.trim(), p_role: role,
      });
      if (completeErr) { setError(completeErr.message || t("auth.error_unexpected")); setLoad(false); return; }
      if (role === "consultant") {
        const skillsArr = skills.split(",").map(s => s.trim()).filter(Boolean);
        await supabase.from("consultant_profiles").upsert({
          id: userId, headline: headline.trim() || (asPartner ? partnerName.trim() : asSeller ? sellerFocus.trim() : ""), skills: skillsArr,
          years_experience: yearsExp ? parseInt(yearsExp, 10) : null,
          hourly_rate: hourlyRate ? parseFloat(hourlyRate) : null,
          expertise_level: expertiseLevel,
        }, { onConflict: "id" });
      }
      if (role === "client") {
        await supabase.from("client_profiles").upsert({
          id: userId, company_name: companyName.trim(), industry: industry || null,
        }, { onConflict: "id" });
      }
      if (role === "key_user") {
        const { data: matchingCases } = await supabase.from("cases")
          .select("id").eq("key_user_email", userEmail);
        if (matchingCases?.length) {
          await supabase.from("case_key_users").insert(
            matchingCases.map(c => ({ case_id: c.id, user_id: userId }))
          ).onConflict("case_id,user_id").ignore();
        }
      }
      await claimInvite();
      if (customerInvite) await supabase.rpc("claim_customer_invites").then(() => {}, () => {});
      // Invited by a partner to one of its customers: a short welcome, not the consultant / company wizard.
      onAuth(customerInvite ? "customer_member" : role);
    } catch (e) { setError(e.message); }
    setLoad(false);
  }

  const logo = (
    <div className="text-center mb-8">
      {/* isolate: the mark's own z-indexes stay inside it, so it scrolls under the sticky top bar */}
      <div className="inline-flex items-center justify-center mb-4" style={{ position: "relative", zIndex: 0, isolation: "isolate" }}>
        <NovaLandingMark size={176} />
      </div>
      <h1 className="text-2xl font-bold" style={{minHeight:'2rem'}}>
        {!branding.loading && (() => {
          const parts = branding.platformName.split(' ');
          return parts.length > 1
            ? <><span style={{color:'#4F6EF7'}}>{parts[0]}</span> <span className="text-white">{parts.slice(1).join(' ')}<Tm /></span></>
            : <span style={{color:'#4F6EF7'}}>{branding.platformName}<Tm /></span>;
        })()}
      </h1>
      <p className="text-blue-400 mt-1 text-sm" style={{minHeight:'1.25rem'}}>{!branding.loading && branding.tagline}</p>
    </div>
  );

  const tabs = (
    <div className="flex rounded-xl p-1 mb-6" style={{background:'var(--t-tab-inactive)'}}>
      {[["signin", t("auth.sign_in_title")], ["signup", t("action.create_account")]].map(([m, label]) => (
        <button key={m} onClick={() => switchMode(m)}
          className="flex-1 py-2 text-sm font-medium rounded-lg transition-all"
          style={mode === m
            ? {background:'var(--t-tab-active)',color:'var(--t-text)',boxShadow:'0 1px 3px rgba(0,0,0,.15)'}
            : {background:'transparent',color:'var(--t-text2)'}}>
          {label}
        </button>
      ))}
    </div>
  );

  const errorBox = error && (
    <div className="mt-4 rounded-xl overflow-hidden border border-red-200">
      <div className="p-4 bg-red-50 text-sm text-red-700">{error}</div>
      {emailTaken && (
        magicSent ? (
          <div className="p-4 bg-blue-50 border-t border-blue-200 space-y-3">
            <div className="flex items-start gap-3">
              <Mail className="w-4 h-4 text-blue-500 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-blue-800">Code sent — check your inbox</p>
                <p className="text-xs text-blue-600 mt-0.5">Enter the code from the email to continue your profile setup.</p>
              </div>
            </div>
            <div className="flex gap-2">
              <input
                value={magicCode}
                onChange={e => setMagicCode(e.target.value.replace(/\D/g, ""))}
                placeholder="Code from email"
                className="flex-1 border border-blue-200 rounded-xl px-4 py-2.5 text-sm text-center tracking-widest font-mono focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white"
              />
              <button onClick={verifyMagicCode} disabled={magicVerifying || magicCode.length < 4}
                className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-sm font-semibold rounded-xl transition-colors flex items-center gap-1.5">
                {magicVerifying ? <Loader2 className="w-4 h-4 animate-spin" /> : "Verify →"}
              </button>
            </div>
            <button onClick={sendMagicLink} disabled={magicLoad} className="w-full text-xs text-blue-500 hover:text-blue-700 transition-colors">
              {magicLoad ? "Sending…" : "Resend code"}
            </button>
          </div>
        ) : (
          <div className="p-4 bg-amber-50 border-t border-amber-200">
            <p className="text-xs text-amber-700 mb-3">Haven't set a password yet? We'll email you a one-time code so you can finish your profile setup.</p>
            <button onClick={sendMagicLink} disabled={magicLoad}
              className="w-full py-2.5 text-sm font-semibold text-blue-700 bg-white border border-blue-300 rounded-xl hover:bg-blue-50 transition-colors disabled:opacity-50 flex items-center justify-center gap-2">
              {magicLoad ? <><Loader2 className="w-4 h-4 animate-spin" />Sending…</> : <><Mail className="w-4 h-4" />Send me a login code</>}
            </button>
          </div>
        )
      )}
    </div>
  );

  const NAV_CSS = `
    @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@600;700;800&display=swap');
    .auth-nav{position:sticky;top:0;z-index:50;height:60px;padding:0 24px;
      background:rgba(11,15,26,.95);backdrop-filter:blur(12px);
      border-bottom:1px solid rgba(255,255,255,.07);
      display:flex;align-items:center;justify-content:space-between;}
    .auth-nav-logo{display:flex;align-items:center;gap:8px;cursor:pointer;text-decoration:none;}
    .auth-nav-arena{font-family:'Plus Jakarta Sans',sans-serif;font-size:1.45rem;font-weight:800;
      color:#4F6EF7;letter-spacing:-.04em;}
    .auth-nav-rest{font-family:'Plus Jakarta Sans',sans-serif;font-size:.85rem;font-weight:600;
      color:rgba(255,255,255,.55);}
    .auth-nav-links{display:flex;align-items:center;gap:28px;}
    .auth-nav-links a{font-size:.85rem;font-weight:500;color:rgba(255,255,255,.6);text-decoration:none;}
    @media(max-width:640px){.auth-nav-links{display:none;}}
  `;

  return (
    <div style={{
      minHeight:"100vh", background:"#0B0F1A",
      backgroundImage:"radial-gradient(circle at 70% -10%,rgba(79,110,247,.22) 0%,transparent 65%),linear-gradient(rgba(79,110,247,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(79,110,247,.07) 1px,transparent 1px)",
      backgroundSize:"100% 100%,48px 48px,48px 48px"
    }}>
      <style>{NAV_CSS}</style>

      {/* Landing nav */}
      <nav className="auth-nav">
        <button className="auth-nav-logo" onClick={onBack} style={{background:"none",border:"none",padding:0}}>
          <NovaLandingMark size={32} />
          {(() => {
            const parts = branding.platformName.split(' ');
            return parts.length > 1
              ? <><span className="auth-nav-arena">{parts[0]}</span><span className="auth-nav-rest">{parts.slice(1).join(' ')}<Tm /></span></>
              : <span className="auth-nav-arena">{branding.platformName}<Tm /></span>;
          })()}
        </button>
        <div className="auth-nav-links">
          <a href="#" onClick={onBack}>{lang === "en" ? "Features" : "Funcionalidades"}</a>
          <a href="#" onClick={onBack}>{lang === "en" ? "Lifecycle" : "Ciclo de vida"}</a>
        </div>
      </nav>

      <div className="flex items-center justify-center p-4" style={{minHeight:"calc(100vh - 60px)"}}>
      <div className="w-full max-w-md">
        {logo}

        {/* ── SIGN IN ── */}
        {mode === "signin" && (
          <div className="rounded-2xl shadow-xl p-8" style={{background:'var(--t-card-bg)',color:'var(--t-text)'}}>
            {tabs}
            {signOutReason && (
              <div className="mb-4 px-3 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                {signOutReason.kind === "timed_out"
                  ? `You were signed out after ${signOutReason.minutes >= 60 && signOutReason.minutes % 60 === 0 ? `${signOutReason.minutes / 60} h` : `${signOutReason.minutes} min`} of inactivity.`
                  : "Your session was ended. Please sign in again."}
              </div>
            )}
            {forgotMode ? (
              forgotSent ? (
                <div className="text-center py-4 space-y-3">
                  <div className="text-green-700 font-semibold text-sm">Reset link sent!</div>
                  <p className="text-xs text-gray-600">Check your email for a password reset link.</p>
                  <button onClick={() => { setForgotMode(false); setForgotSent(false); setForgotEmail(""); }}
                    className="text-xs text-blue-600 hover:underline">Back to sign in</button>
                </div>
              ) : (
                <>
                  <p className="text-sm text-gray-700 mb-4">Enter your email and we'll send you a reset link.</p>
                  <Input label={t("auth.email")} type="email" value={forgotEmail}
                    onChange={e => setForgotEmail(e.target.value)} placeholder={t("auth.ph_email")}
                    onKeyDown={e => e.key === "Enter" && handleForgotPassword()} />
                  {errorBox}
                  <button onClick={handleForgotPassword} disabled={forgotLoad}
                    className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 rounded-xl transition-colors disabled:opacity-50 mt-2">
                    {forgotLoad ? "Sending…" : "Send reset link"}
                  </button>
                  <button onClick={() => { setForgotMode(false); setError(""); }}
                    className="w-full text-sm text-gray-500 hover:text-gray-700 mt-2 py-1">Back to sign in</button>
                </>
              )
            ) : (
              <>
                <Input label={t("auth.email")} type="email" value={siEmail}
                  onChange={e => setSiEmail(e.target.value)} placeholder={t("auth.ph_email")} />
                <Input label={t("auth.password")} type="password" value={siPass}
                  onChange={e => setSiPass(e.target.value)} placeholder={t("auth.ph_password_dots")}
                  onKeyDown={e => e.key === "Enter" && handleSignIn()} />
                <label className="flex items-start gap-2 mt-1 mb-1 cursor-pointer select-none">
                  <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} className="mt-0.5 accent-blue-600" />
                  <span className="text-xs" style={{color:'var(--t-text2)'}}>Keep me signed in on this device
                    <span className="block text-[11px] opacity-75">Skips the automatic sign-out for inactivity. Don't use it on shared computers.</span></span>
                </label>
                {errorBox}
                <button onClick={handleSignIn} disabled={loading}
                  className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 rounded-xl transition-colors disabled:opacity-50 mt-2">
                  {loading ? t("auth.signing_in") : t("action.sign_in")}
                </button>
                <button onClick={() => { setForgotMode(true); setForgotEmail(siEmail); setError(""); }}
                  className="w-full text-xs text-gray-500 hover:text-blue-600 mt-3 py-1 text-center transition-colors">
                  Forgot password?
                </button>
              </>
            )}
          </div>
        )}

        {/* ── SIGN UP WIZARD ── */}
        {mode === "signup" && (
          <div className="rounded-2xl shadow-xl p-8" style={{background:'var(--t-card-bg)',color:'var(--t-text)'}}>
            {tabs}
            {customerInvite && (
              <div className="mb-5 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
                {lang === "es"
                  ? <>Te invitaron{customerInvite.customer ? <> a <b>{customerInvite.customer}</b></> : null}. Crea tu cuenta con <b>{customerInvite.email}</b> y lo verás en cuanto entres.</>
                  : <>You were invited{customerInvite.customer ? <> to <b>{customerInvite.customer}</b></> : null}. Create your account with <b>{customerInvite.email}</b> and you will see it as soon as you sign in.</>}
              </div>
            )}

            {/* Step progress */}
            <div className="flex items-center mb-8 relative">
              <div className="absolute top-4 left-4 right-4 h-0.5 z-0" style={{background:'var(--t-border)'}} />
              {SIGNUP_STEPS.map((s, i) => (
                <div key={s.id} className="relative z-10 flex flex-col items-center flex-1 gap-1.5">
                  <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ring-2 transition-all"
                    style={i < displayStep
                      ? {background:'#10b981',color:'#fff',ringColor:'#d1fae5'}
                      : i === displayStep
                        ? {background:'#1C3557',color:'#fff',outline:'2px solid #93c5fd',outlineOffset:'0px'}
                        : {background:'var(--t-tab-inactive)',color:'var(--t-text2)',outline:'2px solid var(--t-border)',outlineOffset:'0px'}}>
                    {i < displayStep ? <Check size={11} /> : i + 1}
                  </div>
                  <span className="text-xs font-medium"
                    style={{color: i === displayStep ? '#1C3557' : i < displayStep ? '#059669' : 'var(--t-text2)'}}>
                    {s.label}
                  </span>
                </div>
              ))}
            </div>

            {/* approvalDone — admin_approval success when Supabase requires email confirm */}
            {approvalDone && (
              <div className="text-center space-y-4">
                <div className="w-16 h-16 rounded-full bg-blue-50 flex items-center justify-center mx-auto">
                  <BadgeCheck size={30} className="text-blue-500" />
                </div>
                <h2 className="text-lg font-bold text-gray-900">{t("ob.registration_submitted")}</h2>
                <p className="text-sm text-gray-500">
                  Your account has been created and is pending admin review. You may receive a confirmation email — please confirm it. An admin will then approve your account.
                </p>
                <button onClick={() => switchMode("signin")}
                  className="w-full py-2.5 text-sm font-medium text-blue-600 border border-blue-200 rounded-xl hover:bg-blue-50 transition-colors">
                  Back to Sign In
                </button>
              </div>
            )}

            {/* Step 0 — Email + Role selection */}
            {!approvalDone && step === 0 && (
              <div>
                <h2 className="text-lg font-bold text-gray-900 mb-1">{t("auth.verify_heading")}</h2>
                <p className="text-sm text-gray-500 mb-5">{customerInvite
                  ? (lang === "es" ? "Te enviaremos un código a tu correo para confirmarlo." : "We will send a code to your e-mail to confirm it.")
                  : "Enter your email and choose your role to get started."}</p>
                {resumeUser && (
                  <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
                    Your email is confirmed — choose how you'll use the platform to finish creating your account.
                    {onSignOut && <button type="button" onClick={onSignOut} className="block mt-1 text-xs underline">Use another email</button>}
                  </div>
                )}
                <Input label={t("auth.email")} type="email" value={email} disabled={!!resumeUser || !!customerInvite}
                  onChange={e => { setEmail(e.target.value); setKeyUserCompany(null); setFinalUserClient(null); setInternalConsultantClient(null); setProjectManagerClient(null); }}
                  onBlur={e => { if (e.target.value.trim()) checkEmailPreReg(e.target.value); }}
                  placeholder={t("auth.ph_email")} />
                {!resumeUser && emailDomainSuggestion(email) && (
                  <button type="button" onClick={() => setEmail(emailDomainSuggestion(email))}
                    className="-mt-2 mb-3 text-xs text-amber-600 hover:underline">
                    Did you mean <b>{emailDomainSuggestion(email)}</b>? Tap to fix.
                  </button>
                )}
                {!customerInvite && <p className="text-xs font-medium text-gray-700 mb-3 mt-1">{t("auth.choose_type")}</p>}
                {customerInvite ? (
                  <button type="button" onClick={() => handleRoleSelect(customerInvite.role)} disabled={loading}
                    className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50">
                    {lang === "es" ? "Continuar" : "Continue"}
                    {customerInvite.customer ? ` · ${customerInvite.customer}` : ""}
                    {` (${(CUSTOMER_ROLE_NAMES[customerInvite.custRole] ?? CUSTOMER_ROLE_NAMES.key_user)[lang === "es" ? 1 : 0]})`}
                  </button>
                ) : (<>
                {authSettings === null ? (
                  <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-gray-400" /></div>
                ) : (() => {
                  const visibleSignup = ssSettings["signup_roles_visible"] ?? ["consultant", "headhunter", "client", "key_user", "final_user"];
                  const generalRoles = [
                    { role: "consultant", Icon: Briefcase, label: t("auth.build_consultant"), desc: t("auth.help_clients") },
                    { role: "client",     Icon: Building2, label: t("auth.build_client"),     desc: t("auth.tell_consultants") },
                    { role: "headhunter", Icon: Crosshair, label: t("auth.build_headhunter"), desc: t("auth.help_headhunter") },
                  ].filter(o => visibleSignup.includes(o.role));
                  if (visibleSignup.includes("partner")) {
                    generalRoles.push({ role: "consultant", partner: true, Icon: Handshake, label: "Partner",
                      desc: es ? "Consultora o consultor independiente que gestiona sus propios clientes y proyectos" : "Consulting firm or independent consultant running your own customers and projects" });
                  }
                  if (visibleSignup.includes("seller")) {
                    generalRoles.push({ role: "consultant", seller: true, Icon: TrendingUp, label: es ? "Vendedor" : "Seller",
                      desc: es ? "Trae oportunidades SAP, protégelas a tu nombre y gana una comisión por lo que se entregue" : "Bring SAP opportunities, protect them and earn a commission on what is delivered" });
                  }
                  if (invitedAs?.partner && !generalRoles.some(o => o.partner)) generalRoles.push({ role: "consultant", partner: true, Icon: Handshake, label: "Partner",
                    desc: es ? "Consultora o consultor independiente que gestiona sus propios clientes y proyectos" : "Consulting firm or independent consultant running your own customers and projects" });
                  if (invitedAs?.seller && !generalRoles.some(o => o.seller)) generalRoles.push({ role: "consultant", seller: true, Icon: TrendingUp, label: es ? "Vendedor" : "Seller",
                    desc: es ? "Trae oportunidades SAP, protégelas a tu nombre y gana una comisión por lo que se entregue" : "Bring SAP opportunities, protect them and earn a commission on what is delivered" });
                  if (invitedAs && !invitedAs.partner && !invitedAs.seller && !generalRoles.some(o => o.role === invitedAs.role && !o.partner && !o.seller)) {
                    const base = { consultant: [Briefcase, t("auth.build_consultant"), t("auth.help_clients")], client: [Building2, t("auth.build_client"), t("auth.tell_consultants")], headhunter: [Crosshair, t("auth.build_headhunter"), t("auth.help_headhunter")] }[invitedAs.role];
                    if (base) generalRoles.push({ role: invitedAs.role, Icon: base[0], label: base[1], desc: base[2] });
                  }
                  generalRoles.forEach(o => { o.invited = !!invitedAs && o.role === invitedAs.role && !!o.partner === !!invitedAs.partner && !!o.seller === !!invitedAs.seller; });
                  const isLinkedToTeam = !!(keyUserCompany || finalUserClient || internalConsultantClient || projectManagerClient);
                  return generalRoles.length > 0 ? (
                    <div className={`grid gap-3 ${generalRoles.length === 1 ? "grid-cols-1" : generalRoles.length === 2 || generalRoles.length === 4 ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3"}`}>
                      {generalRoles.map(opt => (
                        <button key={opt.role + (opt.partner ? "_partner" : opt.seller ? "_seller" : "")} onClick={() => handleRoleSelect(opt.role, { partner: !!opt.partner, seller: !!opt.seller })} disabled={loading || isLinkedToTeam}
                          className={`flex flex-col items-center gap-2 p-4 border-2 rounded-2xl transition-all text-center group
                            ${isLinkedToTeam
                              ? "border-gray-100 bg-gray-50 opacity-40 cursor-not-allowed"
                              : opt.invited ? "border-blue-500 bg-blue-50 cursor-pointer" : "border-gray-200 hover:border-blue-400 hover:bg-blue-50 cursor-pointer"}`}>
                          <opt.Icon className={`w-7 h-7 ${isLinkedToTeam ? "text-gray-400" : "text-blue-600 group-hover:text-blue-700"}`} />
                          <span className={`font-semibold text-sm ${isLinkedToTeam ? "text-gray-400" : "text-gray-900 group-hover:text-blue-700"}`}>{opt.label}</span>
                          <span className="text-xs text-gray-400 leading-snug">{opt.desc}</span>
                          {opt.invited && <span className="text-[10px] font-semibold text-blue-700">{lang === "es" ? "Tu invitación" : "Your invitation"}</span>}
                        </button>
                      ))}
                    </div>
                  ) : null;
                })()}
                {(ssSettings["signup_roles_visible"] ?? ["consultant","headhunter","client","key_user","final_user"]).includes("key_user") && <button
                  onClick={() => (!requiresTeamFor("key_user") || keyUserCompany) && handleRoleSelect("key_user")}
                  disabled={loading || (requiresTeamFor("key_user") && !keyUserCompany)}
                  className={`w-full mt-3 flex items-center gap-4 p-4 border-2 rounded-2xl transition-all text-left
                    ${(!requiresTeamFor("key_user") || keyUserCompany)
                      ? "border-blue-300 bg-blue-50 hover:border-blue-500 hover:bg-blue-100 cursor-pointer"
                      : "border-gray-200 bg-gray-50 opacity-50 cursor-not-allowed"}`}>
                  <UserCheck className={`w-7 h-7 flex-shrink-0 ${(!requiresTeamFor("key_user") || keyUserCompany) ? "text-blue-600" : "text-gray-400"}`} />
                  <div className="min-w-0">
                    <div className={`font-semibold text-sm ${(!requiresTeamFor("key_user") || keyUserCompany) ? "text-blue-700" : "text-gray-500"}`}>{t("auth.role_key_user")}</div>
                    <div className="text-xs text-gray-500 mt-0.5">{t("auth.key_user_desc")}</div>
                    {keyUserCompany
                      ? <div className="text-xs text-blue-600 font-semibold mt-1">{t("auth.key_user_linked").replace("{n}", keyUserCompany)}</div>
                      : requiresTeamFor("key_user")
                      ? <div className="text-xs text-amber-600 mt-1">{t("auth.key_user_not_registered")}</div>
                      : null}
                  </div>
                </button>}
                {(ssSettings["signup_roles_visible"] ?? ["consultant","headhunter","client","key_user","final_user"]).includes("final_user") && <button
                  onClick={() => (!requiresTeamFor("final_user") || finalUserClient) && handleRoleSelect("final_user")}
                  disabled={loading || (requiresTeamFor("final_user") && !finalUserClient)}
                  className={`w-full mt-3 flex items-center gap-4 p-4 border-2 rounded-2xl transition-all text-left
                    ${(!requiresTeamFor("final_user") || finalUserClient)
                      ? "border-teal-300 bg-teal-50 hover:border-teal-500 hover:bg-teal-100 cursor-pointer"
                      : "border-gray-200 bg-gray-50 opacity-50 cursor-not-allowed"}`}>
                  <Globe className={`w-7 h-7 flex-shrink-0 ${(!requiresTeamFor("final_user") || finalUserClient) ? "teal-600" : "text-gray-400"}`} />
                  <div className="min-w-0">
                    <div className={`font-semibold text-sm ${(!requiresTeamFor("final_user") || finalUserClient) ? "text-teal-700" : "text-gray-500"}`}>{t("auth.role_final_user")}</div>
                    <div className="text-xs text-gray-500 mt-0.5">{t("auth.final_user_desc")}</div>
                    {finalUserClient
                      ? <div className="text-xs text-teal-600 font-semibold mt-1">{t("auth.final_user_linked").replace("{n}", finalUserClient.companyName)}</div>
                      : requiresTeamFor("final_user")
                      ? <div className="text-xs text-amber-600 mt-1">{t("auth.final_user_not_registered")}</div>
                      : null}
                  </div>
                </button>}
                {(ssSettings["signup_roles_visible"] ?? ["consultant","headhunter","client","key_user","final_user","internal_consultant","project_manager"]).includes("internal_consultant") && <button
                  onClick={() => (!requiresTeamFor("internal_consultant") || internalConsultantClient) && handleRoleSelect("internal_consultant")}
                  disabled={loading || (requiresTeamFor("internal_consultant") && !internalConsultantClient)}
                  className={`w-full mt-3 flex items-center gap-4 p-4 border-2 rounded-2xl transition-all text-left
                    ${(!requiresTeamFor("internal_consultant") || internalConsultantClient)
                      ? "border-indigo-300 bg-indigo-50 hover:border-indigo-500 hover:bg-indigo-100 cursor-pointer"
                      : "border-gray-200 bg-gray-50 opacity-50 cursor-not-allowed"}`}>
                  <UserCog className={`w-7 h-7 flex-shrink-0 ${(!requiresTeamFor("internal_consultant") || internalConsultantClient) ? "text-indigo-600" : "text-gray-400"}`} />
                  <div className="min-w-0">
                    <div className={`font-semibold text-sm ${(!requiresTeamFor("internal_consultant") || internalConsultantClient) ? "text-indigo-700" : "text-gray-500"}`}>{t("auth.role_internal_consultant")}</div>
                    <div className="text-xs text-gray-500 mt-0.5">{t("auth.internal_consultant_desc")}</div>
                    {internalConsultantClient
                      ? <div className="text-xs text-indigo-600 font-semibold mt-1">{t("auth.final_user_linked").replace("{n}", internalConsultantClient.companyName)}</div>
                      : requiresTeamFor("internal_consultant")
                      ? <div className="text-xs text-amber-600 mt-1">{t("auth.final_user_not_registered")}</div>
                      : null}
                  </div>
                </button>}
                {(ssSettings["signup_roles_visible"] ?? ["consultant","headhunter","client","key_user","final_user","internal_consultant","project_manager"]).includes("project_manager") && <button
                  onClick={() => (!requiresTeamFor("project_manager") || projectManagerClient) && handleRoleSelect("project_manager")}
                  disabled={loading || (requiresTeamFor("project_manager") && !projectManagerClient)}
                  className={`w-full mt-3 flex items-center gap-4 p-4 border-2 rounded-2xl transition-all text-left
                    ${(!requiresTeamFor("project_manager") || projectManagerClient)
                      ? "border-rose-300 bg-rose-50 hover:border-rose-500 hover:bg-rose-100 cursor-pointer"
                      : "border-gray-200 bg-gray-50 opacity-50 cursor-not-allowed"}`}>
                  <FolderKanban className={`w-7 h-7 flex-shrink-0 ${(!requiresTeamFor("project_manager") || projectManagerClient) ? "text-rose-600" : "text-gray-400"}`} />
                  <div className="min-w-0">
                    <div className={`font-semibold text-sm ${(!requiresTeamFor("project_manager") || projectManagerClient) ? "text-rose-700" : "text-gray-500"}`}>{t("auth.role_project_manager")}</div>
                    <div className="text-xs text-gray-500 mt-0.5">{t("auth.project_manager_desc")}</div>
                    {projectManagerClient
                      ? <div className="text-xs text-rose-600 font-semibold mt-1">{t("auth.final_user_linked").replace("{n}", projectManagerClient.companyName)}</div>
                      : requiresTeamFor("project_manager")
                      ? <div className="text-xs text-amber-600 mt-1">{t("auth.final_user_not_registered")}</div>
                      : null}
                  </div>
                </button>}
                </>)}
                {loading && <p className="text-xs text-center text-gray-400 mt-3">Checking…</p>}
              </div>
            )}

            {/* Step 1 — OTP Verify (only for email_verify / email_and_approval) */}
            {!approvalDone && step === 1 && (
              <div>
                <h2 className="text-lg font-bold text-gray-900 mb-1">{t("auth.verify_heading")}</h2>
                <div className="mb-4 p-3 bg-blue-50 border border-blue-100 rounded-xl text-sm text-blue-700">
                  <Mail className="w-4 h-4 inline-block mr-1" />{t("auth.code_sent").replace("{n}", email)}
                </div>
                <Input label={t("auth.code_label")} value={code}
                  onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 10))}
                  placeholder={t("auth.code_placeholder")} />
                <div className="flex gap-2 mt-2">
                  <button onClick={resendOtp} disabled={loading}
                    className="flex-1 border border-gray-200 text-gray-600 hover:bg-gray-50 font-medium py-2.5 rounded-xl text-sm transition-colors">
                    {t("action.resend")}
                  </button>
                  <button onClick={verifyCode} disabled={loading || code.length < 4}
                    className="flex-1 bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2.5 rounded-xl text-sm transition-colors disabled:opacity-50">
                    {loading ? t("auth.verifying") : t("auth.verify_btn")}
                  </button>
                </div>
                <button onClick={() => { setStep(0); setCodeSent(false); setCode(""); setRole(""); }}
                  className="w-full mt-3 text-sm text-gray-400 hover:text-gray-600 transition-colors">
                  {t("action.back")}
                </button>
              </div>
            )}

            {/* Step 2 — Profile details */}
            {!approvalDone && step === 2 && (
              <div>
                <h2 className="text-lg font-bold text-gray-900 mb-1">
                  {customerInvite ? (lang === "es" ? `Completa tu cuenta${customerInvite.customer ? ` en ${customerInvite.customer}` : ""}` : `Complete your account${customerInvite.customer ? ` at ${customerInvite.customer}` : ""}`)
                    : role === "consultant" && asPartner ? (es ? "Crea tu cuenta de partner" : "Create your partner account")
                    : role === "consultant" && asSeller ? (es ? "Crea tu cuenta de vendedor" : "Create your seller account")
                    : role === "consultant" ? t("auth.build_consultant")
                    : role === "key_user" ? t("auth.build_key_user")
                    : role === "final_user" ? t("auth.role_final_user")
                    : t("auth.build_client")}
                </h2>
                <p className="text-sm text-gray-500 mb-5">
                  {role === "consultant" && asPartner
                    ? (es ? "Gestiona tus propios clientes, proyectos y casos. Un administrador revisa tu cuenta y tu solicitud de partner juntas; comienzas en el plan Free." : "Run your own customers, projects and cases. An administrator reviews your account and partner request together; you start on the Free plan.")
                    : role === "consultant" && asSeller
                    ? (es ? "Registra oportunidades SAP, mantenlas protegidas a tu nombre y gana tu comisión cuando se entreguen. Un administrador revisa tu cuenta y tu solicitud de vendedor juntas." : "Register SAP opportunities, keep them protected in your name and earn your commission when they are delivered. An administrator reviews your account and seller request together.")
                    : role === "consultant"
                    ? t("auth.help_clients")
                    : role === "key_user"
                    ? t("auth.key_user_access").replace("{n}", keyUserCompany ?? "your company")
                    : role === "final_user"
                    ? t("auth.final_user_desc")
                    : t("auth.tell_consultants")}
                </p>
                {role === "key_user" && keyUserCompany && (
                  <div className="flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-xl px-4 py-2.5 mb-4">
                    <Building2 className="w-4 h-4 text-blue-600 flex-shrink-0" />
                    <span className="text-sm text-blue-700 font-medium">{keyUserCompany}</span>
                  </div>
                )}
                {role === "final_user" && finalUserClient && (
                  <div className="flex items-center gap-2 bg-teal-50 border border-teal-200 rounded-xl px-4 py-2.5 mb-4">
                    <Building2 className="w-4 h-4 text-teal-600 flex-shrink-0" />
                    <span className="text-sm text-teal-700 font-medium">{finalUserClient.companyName}</span>
                  </div>
                )}

                {/* ── Common fields ── */}
                <Input label={t("label.full_name")} value={name}
                  onChange={e => setName(e.target.value)} placeholder={t("contact.ph_name")} />
                <Input label={t("auth.password")} type="password" value={password}
                  onChange={e => setPass(e.target.value)} placeholder={t("auth.ph_password")} />
                <Input label={t("auth.confirm_password")} type="password" value={confirmPass}
                  onChange={e => setConf(e.target.value)} placeholder={t("auth.ph_password_dots")} />

                {/* ── Partner fields ── */}
                {role === "consultant" && asPartner && (<>
                  <div className="border-t border-gray-100 my-4" />
                  <div className="mb-4">
                    <label className="block text-sm font-medium text-gray-700 mb-1">{es ? "Soy" : "I am"}</label>
                    <div className="grid grid-cols-2 gap-2">
                      {[["firm", es ? "Una consultora" : "A consulting firm"], ["individual", es ? "Un consultor independiente" : "An independent consultant"]].map(([k, l]) => (
                        <button key={k} type="button" onClick={() => setPartnerKind(k)}
                          className={`px-3 py-2.5 rounded-xl border-2 text-sm font-medium ${partnerKind === k ? "border-blue-500 bg-blue-50 text-blue-700" : "border-gray-200 text-gray-600"}`}>{l}</button>
                      ))}
                    </div>
                  </div>
                  <Input label={partnerKind === "firm" ? (es ? "Nombre de la consultora" : "Firm name") : (es ? "Nombre del partner (normalmente tu propio nombre)" : "Partner name (usually your own name)")} value={partnerName}
                    onChange={e => setPartnerName(e.target.value)} placeholder={partnerKind === "firm" ? (es ? "p. ej. Acme SAP Consulting" : "e.g. Acme SAP Consulting") : (es ? "p. ej. María Pérez Consulting" : "e.g. Jane Doe Consulting")} />
                </>)}

                {/* ── Seller fields ── */}
                {role === "consultant" && asSeller && (<>
                  <div className="border-t border-gray-100 my-4" />
                  <Input label={es ? "Tu enfoque comercial (opcional)" : "Your sales focus (optional)"} value={sellerFocus}
                    onChange={e => setSellerFocus(e.target.value)} placeholder={es ? "p. ej. proyectos SAP S/4HANA para manufactura en LATAM" : "e.g. SAP S/4HANA projects for manufacturing in LATAM"} />
                </>)}

                {/* ── Consultant fields ── */}
                {role === "consultant" && !asSeller && (<>
                  <div className="border-t border-gray-100 my-4" />
                  <Input label={t("label.headline")} value={headline}
                    onChange={e => setHeadline(e.target.value)}
                    placeholder={t("auth.ph_headline_eg")} />
                  <Input label={t("profile.skills_label")} value={skills}
                    onChange={e => setSkills(e.target.value)}
                    placeholder={t("auth.ph_skills_eg")} />
                  <div className="grid grid-cols-2 gap-3">
                    <Input label={t("label.years_exp")} type="number" value={yearsExp}
                      onChange={e => setYearsExp(e.target.value)} placeholder={t("auth.ph_years_eg")} />
                    <Input label={t("label.hourly_rate")} type="number" value={hourlyRate}
                      onChange={e => setHourly(e.target.value)} placeholder={t("auth.ph_rate_num_eg")} />
                  </div>
                  <div className="mb-4">
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t("label.expertise")}</label>
                    <select value={expertiseLevel} onChange={e => setExpertise(e.target.value)}
                      className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none">
                      <option value="junior">{t("level.junior")}</option>
                      <option value="mid">{t("level.mid")}</option>
                      <option value="senior">{t("level.senior")}</option>
                      <option value="expert">{t("level.expert")}</option>
                    </select>
                  </div>
                </>)}

                {/* ── Client fields ── */}
                {role === "client" && (<>
                  <div className="border-t border-gray-100 my-4" />
                  <Input label={t("company.name")} value={companyName}
                    onChange={e => setCompany(e.target.value)} placeholder={t("auth.ph_company_eg")} />
                  <div className="mb-4">
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t("company.industry")}</label>
                    <select value={industry} onChange={e => setIndustry(e.target.value)}
                      className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none">
                      <option value="">{t("signup.select_industry")}</option>
                      <option value="technology">{t("industry.technology")}</option>
                      <option value="finance">{t("industry.finance")}</option>
                      <option value="healthcare">{t("industry.healthcare")}</option>
                      <option value="manufacturing">{t("industry.manufacturing")}</option>
                      <option value="retail">{t("industry.retail")}</option>
                      <option value="energy">{t("industry.energy")}</option>
                      <option value="logistics">{t("industry.logistics")}</option>
                      <option value="professional_services">{t("industry.professional")}</option>
                      <option value="other">{t("industry.other")}</option>
                    </select>
                  </div>
                </>)}

                {(roleFlow === "admin_approval" || roleFlow === "email_and_approval") && (
                  <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 mt-2">
                    <Shield size={14} className="text-amber-500 mt-0.5 flex-shrink-0" />
                    <p className="text-xs text-amber-700 leading-relaxed">
                      {roleFlow === "email_and_approval"
                        ? "Your email has been verified. An admin will now review your account before you can log in."
                        : "Your account will be reviewed by an admin before you can log in. You'll be notified once approved."}
                    </p>
                  </div>
                )}
                {legalRequired && <LegalCheckbox checked={legalOk} onChange={setLegalOk} />}
                <button onClick={createAccount} disabled={loading || (legalRequired && !legalOk)}
                  className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 rounded-xl transition-colors disabled:opacity-50 mt-2">
                  {loading ? t("auth.creating") : t("action.create_account")}
                </button>
                <button onClick={() => { setStep(needsOTP ? 1 : 0); setRole(""); }}
                  className="w-full mt-3 text-sm text-gray-400 hover:text-gray-600 transition-colors">
                  {t("action.back")}
                </button>
              </div>
            )}

            {errorBox}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}

export { AuthScreen };
