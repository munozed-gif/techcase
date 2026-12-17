// Personal SAP credentials ("Mis credenciales"): an SAP environment in personal mode is used by each
// consultant with their own SAP user. The password is saved server-side (set_my_sap_credential) and
// never read back; the bridge resolves it for the signed-in user when they connect.
import { useEffect, useState } from "react";
import { KeyRound, Users } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { useSystemSettings } from "../hooks/useSystemSettings.jsx";
import { applyMySapCredentials, isPersonalSapEnv } from "../lib/sapCreds.js";

const inputCls = "w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white dark:bg-gray-700 dark:text-gray-100 disabled:bg-gray-50";

/** The environment as the signed-in user connects to it (their own SAP user in personal mode). */
export function withMySapUser(scope, env, creds) {
  if (!isPersonalSapEnv(env)) return env;
  return applyMySapCredentials({ [scope]: { environments: [env] } }, creds)[scope].environments[0];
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

/** The signed-in user's own SAP user + password for one environment in personal mode. */
export function MySapCredentialBox({ scope, env, lang, compact = false, onSaved }) {
  const es = lang === "es";
  const ss = useSystemSettings();
  const mine = (ss.mySapCreds ?? []).find(c => c.scope === scope && c.env_id === env.id);
  const [user, setUser] = useState(mine?.sap_username ?? "");
  const [pw, setPw] = useState("");
  const hasVpn = !!env.vpn_profile_id;
  const [vpnUser, setVpnUser] = useState(mine?.vpn_username ?? "");
  const [vpnPw, setVpnPw] = useState("");
  useEffect(() => { setVpnUser(mine?.vpn_username ?? ""); }, [mine?.vpn_username]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { setUser(mine?.sap_username ?? ""); }, [mine?.sap_username]);

  async function save() {
    setBusy(true); setMsg(null);
    try {
      if (!mine?.has_password && !pw) throw new Error(es ? "Escribe tu clave SAP" : "Type your SAP password");
      if (hasVpn && vpnUser.trim() && !mine?.has_vpn_secret && !vpnPw) throw new Error(es ? "Escribe tu clave VPN" : "Type your VPN password");
      await ss.setMySapCredential(scope, env.id, user, pw, false, hasVpn ? vpnUser.trim() : undefined, vpnPw);
      setPw(""); setVpnPw(""); setMsg({ ok: true, text: es ? "Guardado" : "Saved" }); onSaved?.();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
  }
  async function remove() {
    if (!window.confirm(es ? "¿Quitar tus credenciales de este ambiente?" : "Remove your credentials for this environment?")) return;
    setBusy(true); setMsg(null);
    try { await ss.setMySapCredential(scope, env.id, "", null, true); setUser(""); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
  }

  return (
    <div className={`rounded-xl border ${mine?.has_password ? "border-emerald-200 bg-emerald-50/60 dark:bg-emerald-900/10" : "border-amber-200 bg-amber-50/70 dark:bg-amber-900/10"} ${compact ? "p-3" : "p-4"}`}>
      <div className="flex items-center gap-2 mb-2">
        <KeyRound size={14} className={mine?.has_password ? "text-emerald-600" : "text-amber-600"} />
        <span className="text-xs font-semibold text-gray-800 dark:text-gray-100">
          {es ? "Mis credenciales" : "My credentials"} · {env.name ?? env.id}{env.client ? ` (${es ? "mandante" : "client"} ${env.client})` : ""}
        </span>
        <span className={`ml-auto text-[11px] font-semibold ${mine?.has_password ? "text-emerald-700" : "text-amber-700"}`}>
          {mine?.has_password ? (es ? `Configuradas · ${mine.sap_username}` : `Set · ${mine.sap_username}`) : (es ? "Pendientes" : "Missing")}
        </span>
      </div>
      {!mine?.has_password && (
        <p className="text-[11px] text-amber-800 dark:text-amber-300 mb-2">
          {es ? "Este ambiente usa el usuario SAP de cada consultor. Registra el tuyo para conectarte: lo que hagas en SAP quedará a tu nombre."
              : "This environment uses each consultant's own SAP user. Add yours to connect: what you do in SAP is recorded under it."}
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] items-end">
        <div>
          <label className="block text-[11px] font-medium text-gray-600 dark:text-gray-400 mb-1">{es ? "Mi usuario SAP" : "My SAP user"}</label>
          <input value={user} onChange={e => setUser(e.target.value.toUpperCase())} className={inputCls} autoComplete="off" />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-gray-600 dark:text-gray-400 mb-1">{es ? "Mi clave SAP" : "My SAP password"}</label>
          <input type="password" value={pw} onChange={e => setPw(e.target.value)} className={inputCls} autoComplete="new-password"
            placeholder={mine?.has_password ? (es ? "Guardada — escribe para cambiarla" : "Saved — type to replace") : ""} />
        </div>
        <div className="flex gap-1.5">
          <button onClick={save} disabled={busy || !user.trim()} className="px-3 py-2 text-xs font-semibold rounded-xl bg-blue-600 text-white disabled:opacity-50">{es ? "Guardar" : "Save"}</button>
          {mine && <button onClick={remove} disabled={busy} className="px-3 py-2 text-xs font-semibold rounded-xl border border-gray-200 text-gray-600">{es ? "Quitar" : "Remove"}</button>}
        </div>
      </div>
      {hasVpn && (
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] items-end mt-2">
          <div>
            <label className="block text-[11px] font-medium text-gray-600 dark:text-gray-400 mb-1">{es ? "Mi usuario VPN (opcional)" : "My VPN user (optional)"}</label>
            <input value={vpnUser} onChange={e => setVpnUser(e.target.value)} className={inputCls} autoComplete="off"
              placeholder={es ? "Vacío: VPN del ambiente" : "Empty: the environment's VPN"} />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-gray-600 dark:text-gray-400 mb-1">{es ? "Mi clave VPN" : "My VPN password"}</label>
            <input type="password" value={vpnPw} onChange={e => setVpnPw(e.target.value)} className={inputCls} autoComplete="new-password" disabled={!vpnUser.trim()}
              placeholder={mine?.has_vpn_secret ? (es ? "Guardada — escribe para cambiarla" : "Saved — type to replace") : ""} />
          </div>
          <div className="text-[10px] text-gray-500 max-w-[150px] pb-1">
            {es ? "Misma VPN del ambiente (gateway y ajustes), con tu usuario." : "Same VPN as the environment (gateway, settings), with your user."}
          </div>
        </div>
      )}
      {msg && <p className={`text-[11px] mt-1.5 ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.text}</p>}
    </div>
  );
}

/** For the people managing the SAP setup: who has registered their own SAP user, per environment. */
export function SapScopeCredentialsList({ scope, envs, lang }) {
  const es = lang === "es";
  const ss = useSystemSettings();
  const [rows, setRows] = useState(null);
  const personalEnvs = (envs ?? []).filter(isPersonalSapEnv);
  useEffect(() => {
    if (!personalEnvs.length) return;
    supabase.rpc("sap_scope_credentials", { p_scope: scope }).then(({ data }) => setRows(Array.isArray(data) ? data : []));
  }, [scope, personalEnvs.length, ss.mySapCreds]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!personalEnvs.length || !rows) return null;
  return (
    <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-4 mt-4">
      <div className="flex items-center gap-2 mb-2">
        <Users size={14} className="text-gray-500" />
        <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">{es ? "Credenciales personales registradas" : "Personal credentials on file"}</span>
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
                <span className="font-mono">{r.sap_username}</span>
                {!r.has_password && <span className="text-amber-600">{es ? "sin clave" : "no password"}</span>}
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
            {g.envs.map(env => <MySapCredentialBox key={env.id} scope={g.scope} env={env} lang={lang} compact />)}
          </div>
        </div>
      ))}
    </div>
  );
}
