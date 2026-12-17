// Personal SAP credentials ("Mis credenciales"): an SAP environment in personal mode is used by each
// consultant with their own SAP user. The password is saved server-side (set_my_sap_credential) and
// never read back; the bridge resolves it for the signed-in user when they connect.
import { useEffect, useState } from "react";
import { KeyRound, Users } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { useSystemSettings } from "../hooks/useSystemSettings.jsx";
import { applyMySapCredentials, isPersonalSapEnv, needsMyCredentials } from "../lib/sapCreds.js";

const inputCls = "w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white dark:bg-gray-700 dark:text-gray-100 disabled:bg-gray-50";

/** The environment as the signed-in user connects to it (their own SAP user in personal mode). */
export function withMySapUser(scope, env, creds, scopeCfg = null) {
  const cfg = { ...(scopeCfg ?? {}), environments: [env] };
  if (!needsMyCredentials(cfg, env)) return env;
  return applyMySapCredentials({ [scope]: cfg }, creds)[scope].environments[0];
}

/** Project-level choice: one VPN user for everyone, or each Arena user's own VPN user (required). */
export function SapVpnCredentialModeSelect({ value, onChange, disabled, lang }) {
  const es = lang === "es";
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border-2 border-indigo-300 dark:border-indigo-600 bg-indigo-50 dark:bg-indigo-900/20 px-3 py-2.5 mt-3">
      <span className="text-xs font-bold text-indigo-800 dark:text-indigo-200">{es ? "Usuario VPN" : "VPN user"}</span>
      <select value={value ?? "shared"} onChange={e => onChange(e.target.value)} disabled={disabled}
        className="border border-gray-200 dark:border-gray-600 rounded-lg px-2 py-1 text-xs bg-white dark:bg-gray-700 dark:text-gray-100 disabled:opacity-60">
        <option value="shared">{es ? "Uno general para todos los del proyecto" : "One for everyone on the project"}</option>
        <option value="personal">{es ? "Uno por usuario Arena (requerido)" : "One per Arena user (required)"}</option>
      </select>
      <span className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80">
        {value === "personal"
          ? (es ? "Cada usuario registra su usuario VPN en \"Mis credenciales\"; sin él no puede conectarse a los ambientes con VPN." : "Each user adds their VPN user in \"My credentials\"; without it they cannot use the environments behind the VPN.")
          : (es ? "Todos usan el usuario del perfil VPN del ambiente." : "Everyone uses the environment's VPN profile account.")}
      </span>
    </div>
  );
}

export function SapCredentialModeSelect({ value, onChange, disabled, lang }) {
  const es = lang === "es";
  return (
    <div>
      <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{es ? "Credenciales" : "Credentials"}</label>
      <select value={value ?? "shared"} onChange={e => onChange(e.target.value)} disabled={disabled} className={inputCls}
        title={es ? "Mis credenciales: cada consultor se conecta con su propio usuario SAP (lo que haga en SAP queda a su nombre). Compartido: todos usan el usuario y la clave de este ambiente."
                  : "Personal: each consultant connects with their own SAP user (what they do in SAP is recorded under it). Shared: everyone uses this environment's user and password."}>
        <option value="personal">{es ? "Mis credenciales (usuario SAP de cada consultor)" : "Personal (each consultant's SAP user)"}</option>
        <option value="shared">{es ? "Compartido (un usuario para todos)" : "Shared (one user for everyone)"}</option>
      </select>
    </div>
  );
}

/**
 * The signed-in user's own credentials for one environment: their SAP user + password (environment in
 * personal SAP mode) and/or their VPN user + password (optional, or required by the project's
 * "VPN user per Arena user" setting). An environment in shared SAP mode keeps its shared SAP user.
 */
export function MySapCredentialBox({ scope, env, lang, compact = false, onSaved, vpnRequired = false }) {
  const es = lang === "es";
  const ss = useSystemSettings();
  const mine = (ss.mySapCreds ?? []).find(c => c.scope === scope && c.env_id === env.id);
  const sapPersonal = isPersonalSapEnv(env);
  const hasVpn = !!env.vpn_profile_id;
  const sharedUser = env.shared_username ?? env.username ?? "";
  const [user, setUser] = useState(mine?.sap_username ?? "");
  const [pw, setPw] = useState("");
  const [vpnUser, setVpnUser] = useState(mine?.vpn_username ?? "");
  const [vpnPw, setVpnPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { setUser(mine?.sap_username ?? ""); }, [mine?.sap_username]);
  useEffect(() => { setVpnUser(mine?.vpn_username ?? ""); }, [mine?.vpn_username]);

  const sapOk = !sapPersonal || !!mine?.has_password;
  const vpnOk = !vpnRequired || !!(mine?.vpn_username && mine?.has_vpn_secret);
  const allOk = sapOk && vpnOk;

  async function save() {
    setBusy(true); setMsg(null);
    try {
      if (sapPersonal && !user.trim()) throw new Error(es ? "Escribe tu usuario SAP" : "Type your SAP user");
      if (sapPersonal && !mine?.has_password && !pw) throw new Error(es ? "Escribe tu clave SAP" : "Type your SAP password");
      if (vpnRequired && !vpnUser.trim()) throw new Error(es ? "Este proyecto pide tu propio usuario VPN" : "This project requires your own VPN user");
      if (hasVpn && vpnUser.trim() && !mine?.has_vpn_secret && !vpnPw) throw new Error(es ? "Escribe tu clave VPN" : "Type your VPN password");
      // Shared SAP mode: the row only carries the VPN account; it keeps the environment's SAP user, no SAP password.
      await ss.setMySapCredential(scope, env.id, sapPersonal ? user : sharedUser, sapPersonal ? pw : null, false,
        hasVpn ? vpnUser.trim() : undefined, vpnPw);
      setPw(""); setVpnPw(""); setMsg({ ok: true, text: es ? "Guardado" : "Saved" }); onSaved?.();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
  }
  async function remove() {
    if (!window.confirm(es ? "¿Quitar tus credenciales de este ambiente?" : "Remove your credentials for this environment?")) return;
    setBusy(true); setMsg(null);
    try { await ss.setMySapCredential(scope, env.id, "", null, true); setUser(""); setVpnUser(""); onSaved?.(); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
  }

  const status = allOk
    ? (es ? `Configuradas${sapPersonal && mine?.sap_username ? ` · ${mine.sap_username}` : ""}` : `Set${sapPersonal && mine?.sap_username ? ` · ${mine.sap_username}` : ""}`)
    : (es ? "Pendientes" : "Missing");
  const label = "block text-[11px] font-medium text-gray-600 dark:text-gray-400 mb-1";

  return (
    <div className={`rounded-xl border-2 ${allOk ? "border-emerald-300 bg-emerald-50 dark:border-emerald-700 dark:bg-emerald-900/20" : "border-amber-300 bg-amber-50 dark:border-amber-600 dark:bg-amber-900/20"} ${compact ? "p-3" : "p-4"}`}>
      <div className="flex items-center gap-2 mb-2">
        <KeyRound size={14} className={allOk ? "text-emerald-600" : "text-amber-600"} />
        <span className="text-xs font-semibold text-gray-800 dark:text-gray-100">
          {es ? "Mis credenciales" : "My credentials"} · {env.name ?? env.id}{env.client ? ` (${es ? "mandante" : "client"} ${env.client})` : ""}
        </span>
        <span className={`ml-auto text-[11px] font-semibold ${allOk ? "text-emerald-700" : "text-amber-700"}`}>{status}</span>
      </div>
      {!allOk && (
        <p className="text-[11px] text-amber-800 dark:text-amber-300 mb-2">
          {!sapOk && (es ? "Este ambiente usa el usuario SAP de cada consultor: lo que hagas en SAP quedará a tu nombre. " : "This environment uses each consultant's own SAP user: what you do in SAP is recorded under it. ")}
          {!vpnOk && (es ? "El proyecto pide el usuario VPN de cada usuario Arena: sin él no puedes conectarte a este ambiente." : "The project requires each Arena user's own VPN user: without it you cannot connect to this environment.")}
        </p>
      )}
      {sapPersonal ? (
        <div className="grid gap-2 sm:grid-cols-2 items-end">
          <div>
            <label className={label}>{es ? "Mi usuario SAP" : "My SAP user"}</label>
            <input value={user} onChange={e => setUser(e.target.value.toUpperCase())} className={inputCls} autoComplete="off" />
          </div>
          <div>
            <label className={label}>{es ? "Mi clave SAP" : "My SAP password"}</label>
            <input type="password" value={pw} onChange={e => setPw(e.target.value)} className={inputCls} autoComplete="new-password"
              placeholder={mine?.has_password ? (es ? "Guardada — escribe para cambiarla" : "Saved — type to replace") : ""} />
          </div>
        </div>
      ) : (
        <p className="text-[11px] text-gray-500">{es ? `Usuario SAP del ambiente (compartido): ${sharedUser || "—"}` : `Environment SAP user (shared): ${sharedUser || "—"}`}</p>
      )}
      {hasVpn && (
        <div className="grid gap-2 sm:grid-cols-2 items-end mt-2">
          <div>
            <label className={label}>{vpnRequired ? (es ? "Mi usuario VPN (requerido)" : "My VPN user (required)") : (es ? "Mi usuario VPN (opcional)" : "My VPN user (optional)")}</label>
            <input value={vpnUser} onChange={e => setVpnUser(e.target.value)} className={inputCls} autoComplete="off"
              placeholder={vpnRequired ? "" : (es ? "Vacío: VPN general del proyecto" : "Empty: the project's general VPN")} />
          </div>
          <div>
            <label className={label}>{es ? "Mi clave VPN" : "My VPN password"}</label>
            <input type="password" value={vpnPw} onChange={e => setVpnPw(e.target.value)} className={inputCls} autoComplete="new-password" disabled={!vpnUser.trim()}
              placeholder={mine?.has_vpn_secret ? (es ? "Guardada — escribe para cambiarla" : "Saved — type to replace") : ""} />
          </div>
        </div>
      )}
      <div className="flex items-center gap-1.5 mt-2">
        <button onClick={save} disabled={busy} className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-blue-600 text-white disabled:opacity-50">{es ? "Guardar" : "Save"}</button>
        {mine && <button onClick={remove} disabled={busy} className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-gray-200 text-gray-600">{es ? "Quitar" : "Remove"}</button>}
        {hasVpn && <span className="text-[10px] text-gray-500 ml-2">{es ? "Tu VPN usa el mismo gateway y ajustes del perfil VPN del ambiente." : "Your VPN uses the gateway and settings of the environment's VPN profile."}</span>}
      </div>
      {msg && <p className={`text-[11px] mt-1.5 ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.text}</p>}
    </div>
  );
}

/** For the people managing the SAP setup: who has registered their own SAP user, per environment. */
export function SapScopeCredentialsList({ scope, envs, lang, vpnRequired = false }) {
  const es = lang === "es";
  const ss = useSystemSettings();
  const [rows, setRows] = useState(null);
  const personalEnvs = (envs ?? []).filter(e => isPersonalSapEnv(e) || (vpnRequired && e.vpn_profile_id));
  useEffect(() => {
    if (!personalEnvs.length) return;
    supabase.rpc("sap_scope_credentials", { p_scope: scope }).then(({ data }) => setRows(Array.isArray(data) ? data : []));
  }, [scope, personalEnvs.length, ss.mySapCreds]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!personalEnvs.length || !rows) return null;
  return (
    <div className="rounded-xl border-2 border-violet-300 dark:border-violet-600 bg-violet-50 dark:bg-violet-900/20 p-4 mt-3">
      <div className="flex items-center gap-2 mb-2">
        <Users size={14} className="text-violet-600 dark:text-violet-300" />
        <span className="text-sm font-bold text-violet-900 dark:text-violet-100">{es ? "Credenciales personales registradas" : "Personal credentials on file"}</span>
      </div>
      {!rows.length && <p className="text-xs text-gray-500">{es ? "Nadie ha registrado su usuario SAP todavía." : "Nobody has added their SAP user yet."}</p>}
      {personalEnvs.map(env => {
        const list = rows.filter(r => r.env_id === env.id);
        if (!list.length) return null;
        return (
          <div key={env.id} className="mb-2">
            <div className="text-xs font-semibold text-gray-600 dark:text-gray-300">{env.name ?? env.id}</div>
            {list.map(r => (
              <div key={r.user_id} className="text-xs text-gray-600 dark:text-gray-400 flex gap-2">
                <span className="min-w-[160px]">{r.full_name ?? r.user_id}</span>
                {isPersonalSapEnv(env) && <span className="font-mono">SAP {r.sap_username}</span>}
                {isPersonalSapEnv(env) && !r.has_password && <span className="text-amber-600">{es ? "sin clave SAP" : "no SAP password"}</span>}
                {r.vpn_username ? <span className="font-mono">VPN {r.vpn_username}</span> : (vpnRequired && env.vpn_profile_id && <span className="text-amber-600">{es ? "sin usuario VPN" : "no VPN user"}</span>)}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** Every SAP environment in personal mode the user works with (projects and cases), to register their credentials. */
export function MySapCredentialsPanel({ lang }) {
  const es = lang === "es";
  const [rows, setRows] = useState(null);
  useEffect(() => {
    supabase.rpc("my_sap_environments").then(({ data, error }) => setRows(!error && Array.isArray(data) ? data : []));
  }, []);
  if (!rows) return <p className="text-sm text-gray-400">{es ? "Cargando…" : "Loading…"}</p>;
  if (!rows.length) {
    return <p className="text-sm text-gray-500">{es ? "Ninguno de tus proyectos o casos tiene ambientes SAP que pidan tu propio usuario." : "None of your projects or cases has SAP environments that ask for your own user."}</p>;
  }
  const groups = [...new Set(rows.map(r => r.scope))].map(scope => ({ scope, label: rows.find(r => r.scope === scope)?.scope_label, envs: rows.filter(r => r.scope === scope).map(r => r.env) }));
  return (
    <div className="space-y-5">
      <p className="text-sm text-gray-600 dark:text-gray-300">
        {es ? "Estos ambientes SAP se usan con el usuario de cada consultor: lo que hagas en SAP queda a tu nombre. Registra tu usuario y clave SAP (y tu usuario VPN si el cliente te dio uno). Las claves se guardan cifradas en el servidor y no se pueden volver a ver."
            : "These SAP environments are used with each consultant's own user: what you do in SAP is recorded under yours. Add your SAP user and password (and your VPN user if the customer gave you one). Passwords are kept encrypted server-side and cannot be read back."}
      </p>
      {groups.map(g => (
        <div key={g.scope}>
          <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100 mb-2">{g.label}</h3>
          <div className="space-y-2">
            {g.envs.map(env => <MySapCredentialBox key={env.id} scope={g.scope} env={env} lang={lang} compact vpnRequired={!!rows.find(r => r.scope === g.scope && r.env.id === env.id)?.vpn_required} />)}
          </div>
        </div>
      ))}
    </div>
  );
}
