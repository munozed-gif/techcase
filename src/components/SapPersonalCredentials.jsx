// Personal SAP credentials ("Mis credenciales"): an SAP environment in personal mode is used by each
// consultant with their own SAP user. The password is saved server-side (set_my_sap_credential) and
// never read back; the bridge resolves it for the signed-in user when they connect.
import { useEffect, useState } from "react";
import { KeyRound, Pencil, Plus, Server, Users } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { useSystemSettings } from "../hooks/useSystemSettings.jsx";
import { applyMySapCredentials, isPersonalSapEnv, needsMyCredentials } from "../lib/sapCreds.js";

const inputCls = "w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white dark:bg-gray-700 dark:text-gray-100 disabled:bg-gray-50";

const ENV_TYPE = {
  dev: { label: "Development (DEV)", cls: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300" },
  qas: { label: "Quality (QAS)",     cls: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300" },
  prd: { label: "Production (PRD)",  cls: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300" },
  snd: { label: "Sandbox (SND)",     cls: "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300" },
};
const AVATAR_COLORS = ["#2563EB", "#7C3AED", "#059669", "#D97706", "#DC2626", "#0891B2", "#DB2777"];

/** Project (or customer) avatar: its picture, else the initials on a colour picked from the name. */
function ScopeAvatar({ name, url, size = 28 }) {
  const n = name || "?";
  if (url) return <img src={url} alt={n} title={n} style={{ width: size, height: size }} className="rounded-lg object-cover flex-shrink-0" />;
  const initials = n.trim().split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase();
  return (
    <span title={n} style={{ width: size, height: size, background: AVATAR_COLORS[n.charCodeAt(0) % AVATAR_COLORS.length], fontSize: Math.round(size * 0.38) }}
      className="rounded-lg flex items-center justify-center text-white font-bold flex-shrink-0">{initials}</span>
  );
}

/** SAP environment icon, coloured by its type (DEV / QAS / PRD / SND). */
function EnvIcon({ envType, size = 28 }) {
  const tm = ENV_TYPE[envType] ?? ENV_TYPE.dev;
  return (
    <span title={tm.label} style={{ width: size, height: size }} className={`rounded-lg flex items-center justify-center flex-shrink-0 ${tm.cls}`}>
      <Server size={Math.round(size * 0.55)} />
    </span>
  );
}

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
    <div className="flex flex-wrap items-center gap-2 bg-gray-50 dark:bg-white/5 rounded-xl border border-blue-500/30 px-4 py-3 mt-3">
      <span className="text-xs font-semibold text-gray-800 dark:text-gray-100">{es ? "Usuario VPN" : "VPN user"}</span>
      <select value={value ?? "shared"} onChange={e => onChange(e.target.value)} disabled={disabled}
        className="border border-gray-200 dark:border-gray-600 rounded-lg px-2 py-1 text-xs bg-white dark:bg-gray-700 dark:text-gray-100 disabled:opacity-60">
        <option value="shared">{es ? "Uno general para todos los del proyecto" : "One for everyone on the project"}</option>
        <option value="personal">{es ? "Uno por usuario Arena (requerido)" : "One per Arena user (required)"}</option>
      </select>
      <span className="text-[11px] text-gray-500 dark:text-gray-400">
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
/** The signed-in user's credentials for one environment: one or more SAP users (one of them the default,
 *  the one the platform connects with) and, when the environment goes through a VPN, their VPN account. */
export function MySapCredentialBox({ scope, env, lang, compact = false, onSaved, vpnRequired = false }) {
  const es = lang === "es";
  const ss = useSystemSettings();
  const list = (ss.mySapCreds ?? []).filter(c => c.scope === scope && c.env_id === env.id)
    .sort((x, y) => (y.is_default ? 1 : 0) - (x.is_default ? 1 : 0) || String(x.sap_username).localeCompare(String(y.sap_username)));
  const mine = list.find(c => c.is_default) ?? list[0] ?? null;
  const sapPersonal = isPersonalSapEnv(env);
  const hasVpn = !!env.vpn_profile_id;
  const sharedUser = env.shared_username ?? env.username ?? "";
  const [form, setForm] = useState(null);        // null | { user, pw, isDefault: "" | "yes" | "no", existing }
  const [vpnUser, setVpnUser] = useState(mine?.vpn_username ?? "");
  const [vpnPw, setVpnPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { setVpnUser(mine?.vpn_username ?? ""); }, [mine?.vpn_username]);

  const sapOk = !sapPersonal || list.some(c => c.has_password);
  const vpnOk = !vpnRequired || !!(mine?.vpn_username && mine?.has_vpn_secret);
  const allOk = sapOk && vpnOk;
  // Personal SAP mode with no user yet: the add form is open from the start.
  const formOpen = form ?? (sapPersonal && !list.length ? { user: "", pw: "", isDefault: "", existing: false } : null);
  const setF = patch => setForm({ ...(formOpen ?? {}), ...patch });

  async function run(fn, okText) {
    setBusy(true); setMsg(null);
    try { await fn(); if (okText) setMsg({ ok: true, text: okText }); onSaved?.(); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
  }

  function saveUser() {
    const f = formOpen;
    const name = (f.user ?? "").trim().toUpperCase();
    const exists = list.some(c => c.sap_username === name);
    return run(async () => {
      if (!name) throw new Error(es ? "Escribe tu usuario SAP" : "Type your SAP user");
      if (!exists && !f.pw) throw new Error(es ? "Escribe la clave SAP de este usuario" : "Type this user's SAP password");
      if (!exists && list.length && !f.isDefault)
        throw new Error(es ? "Ya tienes un usuario SAP en este ambiente: indica si este será el predeterminado" : "You already have a SAP user here: say whether this one is the default");
      if (vpnRequired && !list.length && !vpnUser.trim()) throw new Error(es ? "Este proyecto pide tu propio usuario VPN" : "This project requires your own VPN user");
      const [vu, vs] = !list.length && hasVpn ? [vpnUser.trim(), vpnPw] : [undefined, null];
      if (!list.length && hasVpn && vu && !vs && !mine?.has_vpn_secret) throw new Error(es ? "Escribe tu clave VPN" : "Type your VPN password");
      await ss.setMySapCredential(scope, env.id, name, f.pw || null, false, vu, vs,
        f.isDefault === "yes" ? true : f.isDefault === "no" ? false : undefined);
      setForm(null); setVpnPw("");
    }, es ? "Guardado" : "Saved");
  }
  const makeDefault = c => run(() => ss.setMySapCredential(scope, env.id, c.sap_username, null, false, undefined, null, true), es ? "Predeterminado actualizado" : "Default updated");
  function removeUser(c) {
    if (!window.confirm(es ? `¿Quitar el usuario SAP ${c.sap_username} de este ambiente?` : `Remove SAP user ${c.sap_username} from this environment?`)) return;
    run(() => ss.setMySapCredential(scope, env.id, c.sap_username, null, true), null);
  }
  function saveVpn() {
    return run(async () => {
      if (vpnRequired && !vpnUser.trim()) throw new Error(es ? "Este proyecto pide tu propio usuario VPN" : "This project requires your own VPN user");
      if (vpnUser.trim() && !vpnPw && !mine?.has_vpn_secret) throw new Error(es ? "Escribe tu clave VPN" : "Type your VPN password");
      // Shared SAP mode: the row only carries the VPN account, under the environment's SAP user.
      await ss.setMySapCredential(scope, env.id, mine?.sap_username ?? sharedUser, null, false, vpnUser.trim(), vpnPw);
      setVpnPw("");
    }, es ? "VPN guardada" : "VPN saved");
  }

  const status = allOk
    ? (es ? `Configuradas${sapPersonal && mine?.sap_username ? ` · ${mine.sap_username}` : ""}` : `Set${sapPersonal && mine?.sap_username ? ` · ${mine.sap_username}` : ""}`)
    : (es ? "Pendientes" : "Missing");
  const label = "block text-[11px] font-medium text-gray-600 dark:text-gray-400 mb-1";
  const smallBtn = "px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 disabled:opacity-50";
  const typed = (formOpen?.user ?? "").trim().toUpperCase();
  const typedExists = list.some(c => c.sap_username === typed);

  return (
    <div className={`bg-gray-50 dark:bg-white/5 rounded-xl border border-blue-500/30 border-l-4 ${allOk ? "border-l-emerald-500" : "border-l-amber-500"} ${compact ? "p-3" : "p-4"}`}>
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
        <div className="space-y-2">
          {list.length > 0 && (
            <div className="space-y-1">
              {list.map(c => (
                <div key={c.sap_username} className="flex items-center gap-2 flex-wrap rounded-lg border border-gray-200 dark:border-gray-600 px-3 py-1.5">
                  <span className="text-xs font-mono font-semibold text-gray-800 dark:text-gray-100">{c.sap_username}</span>
                  {c.is_default
                    ? <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">{es ? "Predeterminado" : "Default"}</span>
                    : <button onClick={() => makeDefault(c)} disabled={busy} className={smallBtn}>{es ? "Usar por defecto" : "Use by default"}</button>}
                  {!c.has_password && <span className="text-[10px] text-amber-600">{es ? "sin clave" : "no password"}</span>}
                  <span className="ml-auto flex gap-1">
                    <button onClick={() => setForm({ user: c.sap_username, pw: "", isDefault: "", existing: true })} disabled={busy} className={smallBtn}>{es ? "Cambiar clave" : "Change password"}</button>
                    <button onClick={() => removeUser(c)} disabled={busy || (c.is_default && list.length > 2)} className={smallBtn}
                      title={c.is_default && list.length > 2 ? (es ? "Marca otro como predeterminado antes de quitarlo" : "Mark another one as default first") : ""}>{es ? "Quitar" : "Remove"}</button>
                  </span>
                </div>
              ))}
            </div>
          )}
          {formOpen ? (
            <div className="rounded-lg border border-blue-500/30 p-3 space-y-2">
              <div className="grid gap-2 sm:grid-cols-2 items-end">
                <div>
                  <label className={label}>{formOpen.existing ? (es ? "Usuario SAP" : "SAP user") : list.length ? (es ? "Otro usuario SAP" : "Another SAP user") : (es ? "Mi usuario SAP" : "My SAP user")}</label>
                  <input value={formOpen.user} readOnly={formOpen.existing} onChange={e => setF({ user: e.target.value.toUpperCase() })} className={inputCls} autoComplete="off" />
                </div>
                <div>
                  <label className={label}>{formOpen.existing ? (es ? "Nueva clave SAP" : "New SAP password") : (es ? "Clave SAP" : "SAP password")}</label>
                  <input type="password" value={formOpen.pw} onChange={e => setF({ pw: e.target.value })} className={inputCls} autoComplete="new-password" />
                </div>
              </div>
              {list.length > 0 && !formOpen.existing && !typedExists && (
                <div>
                  <label className={label}>{es ? "¿Usar este usuario por defecto? (requerido)" : "Use this user by default? (required)"}</label>
                  <select value={formOpen.isDefault} onChange={e => setF({ isDefault: e.target.value })} className={inputCls}>
                    <option value="">{es ? "Elige…" : "Choose…"}</option>
                    <option value="yes">{es ? `Sí: la plataforma se conectará con ${typed || "este usuario"}` : `Yes: the platform will connect as ${typed || "this user"}`}</option>
                    <option value="no">{es ? `No: seguir usando ${mine?.sap_username ?? "el actual"}` : `No: keep using ${mine?.sap_username ?? "the current one"}`}</option>
                  </select>
                </div>
              )}
              {typedExists && !formOpen.existing && <p className="text-[11px] text-gray-500">{es ? "Ese usuario ya está registrado: se actualizará su clave." : "That user is already registered: its password will be updated."}</p>}
              <div className="flex gap-1.5">
                <button onClick={saveUser} disabled={busy} className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-blue-600 text-white disabled:opacity-50">{es ? "Guardar" : "Save"}</button>
                {list.length > 0 && <button onClick={() => setForm(null)} disabled={busy} className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-gray-200 text-gray-600 dark:text-gray-300">{es ? "Cancelar" : "Cancel"}</button>}
              </div>
            </div>
          ) : (
            <button onClick={() => setForm({ user: "", pw: "", isDefault: "", existing: false })} className={smallBtn}>
              + {es ? "Agregar otro usuario SAP" : "Add another SAP user"}
            </button>
          )}
        </div>
      ) : (
        <p className="text-[11px] text-gray-500">{es ? `Usuario SAP del ambiente (compartido): ${sharedUser || "—"}` : `Environment SAP user (shared): ${sharedUser || "—"}`}</p>
      )}

      {hasVpn && (
        <div className="mt-3">
          <div className="grid gap-2 sm:grid-cols-2 items-end">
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
          <div className="flex items-center gap-1.5 mt-2">
            {(!sapPersonal || list.length > 0) && (
              <button onClick={saveVpn} disabled={busy} className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-blue-600 text-white disabled:opacity-50">{es ? "Guardar VPN" : "Save VPN"}</button>
            )}
            {!sapPersonal && mine && <button onClick={() => { if (window.confirm(es ? "¿Quitar tu VPN de este ambiente?" : "Remove your VPN for this environment?")) run(() => ss.setMySapCredential(scope, env.id, "", null, true), null); }}
              disabled={busy} className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-gray-200 text-gray-600">{es ? "Quitar" : "Remove"}</button>}
            <span className="text-[10px] text-gray-500 ml-2">{sapPersonal && !list.length
              ? (es ? "Se guarda junto con tu usuario SAP." : "Saved together with your SAP user.")
              : (es ? "Tu VPN usa el mismo gateway y ajustes del perfil VPN del ambiente, con cualquiera de tus usuarios SAP." : "Your VPN uses the gateway and settings of the environment's VPN profile, with any of your SAP users.")}</span>
          </div>
        </div>
      )}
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
    <div className="bg-gray-50 dark:bg-white/5 rounded-xl border border-blue-500/30 p-4 mt-3">
      <div className="flex items-center gap-2 mb-2">
        <Users size={14} className="text-gray-500 dark:text-gray-400" />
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
              <div key={`${r.user_id}|${r.sap_username}`} className="text-xs text-gray-600 dark:text-gray-400 flex gap-2">
                <span className="min-w-[160px]">{r.full_name ?? r.user_id}</span>
                {isPersonalSapEnv(env) && <span className="font-mono">SAP {r.sap_username}{list.length > 1 && r.is_default ? (es ? " (pred.)" : " (default)") : ""}</span>}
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

/** Every SAP environment the user works with that asks for their own SAP or VPN user (projects and cases). */
export function MySapCredentialsPanel({ lang }) {
  const es = lang === "es";
  const ss = useSystemSettings();
  const [rows, setRows] = useState(null);
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState("");
  const [pickScope, setPickScope] = useState("");
  const [open, setOpen] = useState({}); // key -> expanded
  const load = () => supabase.rpc("my_sap_environments").then(({ data, error }) => setRows(!error && Array.isArray(data) ? data : []));
  useEffect(() => { load(); }, []);
  if (!rows) return <p className="text-sm text-gray-400">{es ? "Cargando…" : "Loading…"}</p>;

  const keyOf = r => `${r.scope}|${r.env.id}`;
  const credsOf = r => (ss.mySapCreds ?? []).filter(c => c.scope === r.scope && c.env_id === r.env.id);
  const credOf = r => { const l = credsOf(r); return l.find(c => c.is_default) ?? l[0]; };
  const isSet = r => {
    const c = credOf(r);
    if (!c) return false;
    const sapOk = !isPersonalSapEnv(r.env) || credsOf(r).some(x => x.has_password);
    const vpnOk = !r.vpn_required || !!(c.vpn_username && c.has_vpn_secret);
    return sapOk && vpnOk;
  };
  const envLabel = r => `${r.scope_label ?? r.scope} · ${r.env.name ?? r.env.id}${r.env.client ? ` (${es ? "mandante" : "client"} ${r.env.client})` : ""}`;
  const saved = rows.filter(r => credOf(r));
  const pending = rows.filter(r => !isSet(r));
  const picked = rows.find(r => keyOf(r) === pick);
  const projects = [...new Set(rows.map(r => r.scope))].map(scope => {
    const r = rows.find(x => x.scope === scope);
    return { scope, label: r.scope_label ?? scope, avatar: r.scope_avatar ?? null };
  });
  const scopeOf = r => projects.find(p => p.scope === r.scope);
  function closeAdd() { setAdding(false); setPick(""); setPickScope(""); }
  const btn = "inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl";

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        <p className="text-sm text-gray-600 dark:text-gray-300 flex-1">
          {es ? "Aquí registras tu propio usuario SAP (y tu usuario VPN si el cliente te dio uno) para los ambientes que lo piden: lo que hagas en SAP queda a tu nombre. Las claves se guardan cifradas en el servidor y no se pueden volver a ver."
              : "Add your own SAP user (and your VPN user if the customer gave you one) for the environments that ask for it: what you do in SAP is recorded under your name. Passwords are kept encrypted server-side and cannot be read back."}
        </p>
        <button onClick={() => { if (adding) closeAdd(); else { setAdding(true); if (projects.length === 1) setPickScope(projects[0].scope); } }} disabled={!rows.length}
          className={`${btn} bg-blue-600 text-white disabled:opacity-50 shrink-0`}>
          <Plus size={13} /> {es ? "Agregar credenciales" : "Add credentials"}
        </button>
      </div>

      {!rows.length && (
        <p className="text-sm text-gray-500">{es ? "No tienes casos asignados en proyectos con ambientes SAP que pidan tu propio usuario. Cuando te asignen un caso en uno de esos proyectos, aparecerá aquí."
                                                : "You have no case assigned in a project whose SAP environments ask for your own user. When you are assigned one, it will show up here."}</p>
      )}

      {adding && (
        <div className="bg-gray-50 dark:bg-white/5 rounded-xl border border-blue-500/30 p-4 space-y-4">
          <div>
            <div className="text-[11px] font-semibold text-gray-600 dark:text-gray-400 mb-2">{es ? "1. Proyecto (solo los que tienen un caso asignado a ti)" : "1. Project (only those with a case assigned to you)"}</div>
            <div className="flex flex-wrap gap-2">
              {projects.map(p => (
                <button key={p.scope} onClick={() => { setPickScope(p.scope); setPick(""); }}
                  className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-left transition-colors ${pickScope === p.scope ? "border-blue-500 bg-blue-500/10" : "border-gray-200 dark:border-gray-600 hover:border-blue-400"}`}>
                  <ScopeAvatar name={p.label} url={p.avatar} size={28} />
                  <span className="text-xs font-semibold text-gray-800 dark:text-gray-100">{p.label}</span>
                </button>
              ))}
            </div>
          </div>
          {pickScope && (
            <div>
              <div className="text-[11px] font-semibold text-gray-600 dark:text-gray-400 mb-2">{es ? "2. Ambiente SAP" : "2. SAP environment"}</div>
              <div className="flex flex-wrap gap-2">
                {rows.filter(r => r.scope === pickScope).map(r => {
                  const tm = ENV_TYPE[r.env.envType] ?? ENV_TYPE.dev;
                  return (
                    <button key={keyOf(r)} onClick={() => setPick(keyOf(r))}
                      className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-left transition-colors ${pick === keyOf(r) ? "border-blue-500 bg-blue-500/10" : "border-gray-200 dark:border-gray-600 hover:border-blue-400"}`}>
                      <EnvIcon envType={r.env.envType} />
                      <span>
                        <span className="block text-xs font-semibold text-gray-800 dark:text-gray-100">{r.env.name ?? r.env.id}{r.env.client ? ` · ${es ? "mandante" : "client"} ${r.env.client}` : ""}</span>
                        <span className="block text-[10px] text-gray-500">{tm.label}{isSet(r) ? (es ? " · ya configurado" : " · already set") : ""}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {picked && <MySapCredentialBox key={keyOf(picked)} scope={picked.scope} env={picked.env} lang={lang} compact vpnRequired={!!picked.vpn_required}
            onSaved={closeAdd} />}
          <div><button onClick={closeAdd} className={`${btn} border border-gray-200 text-gray-600 dark:text-gray-300`}>{es ? "Cancelar" : "Cancel"}</button></div>
        </div>
      )}

      <div>
        <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100 mb-2">{es ? "Mis credenciales registradas" : "My saved credentials"}</h3>
        {!saved.length && <p className="text-xs text-gray-500">{es ? "Todavía no has registrado ninguna." : "You have not added any yet."}</p>}
        <div className="space-y-2">
          {saved.map(r => {
            const c = credOf(r); const k = keyOf(r); const ok = isSet(r);
            return open[k]
              ? <div key={k} className="space-y-1">
                  <MySapCredentialBox scope={r.scope} env={r.env} lang={lang} compact vpnRequired={!!r.vpn_required} onSaved={() => setOpen(o => ({ ...o, [k]: false }))} />
                  <button onClick={() => setOpen(o => ({ ...o, [k]: false }))} className="text-[11px] text-gray-500 hover:underline">{es ? "Cerrar" : "Close"}</button>
                </div>
              : <div key={k} className={`bg-gray-50 dark:bg-white/5 rounded-xl border border-blue-500/30 border-l-4 ${ok ? "border-l-emerald-500" : "border-l-amber-500"} px-4 py-2.5 flex items-center gap-3 flex-wrap`}>
                  <ScopeAvatar name={scopeOf(r)?.label} url={scopeOf(r)?.avatar} size={26} />
                  <EnvIcon envType={r.env.envType} />
                  <span className="text-xs font-semibold text-gray-800 dark:text-gray-100">{envLabel(r)}</span>
                  <KeyRound size={13} className={ok ? "text-emerald-600" : "text-amber-600"} />
                  {isPersonalSapEnv(r.env) && <span className="text-xs font-mono text-gray-600 dark:text-gray-300">SAP {c.sap_username}{credsOf(r).length > 1 ? ` (${es ? "pred." : "default"}) +${credsOf(r).length - 1}` : ""}</span>}
                  {c.vpn_username && <span className="text-xs font-mono text-gray-600 dark:text-gray-300">VPN {c.vpn_username}</span>}
                  {!ok && <span className="text-[11px] font-semibold text-amber-700">{es ? "Incompletas" : "Incomplete"}</span>}
                  <button onClick={() => setOpen(o => ({ ...o, [k]: true }))} className={`${btn} ml-auto border border-gray-200 text-gray-600 dark:text-gray-300`}>
                    <Pencil size={12} /> {es ? "Editar" : "Edit"}
                  </button>
                </div>;
          })}
        </div>
      </div>

      {pending.filter(r => !credOf(r)).length > 0 && (
        <div>
          <h3 className="text-sm font-bold text-amber-700 dark:text-amber-400 mb-2">{es ? "Ambientes que piden tus credenciales" : "Environments waiting for your credentials"}</h3>
          <div className="space-y-2">
            {pending.filter(r => !credOf(r)).map(r => (
              <div key={keyOf(r)}>
                <div className="flex items-center gap-2 mb-1">
                  <ScopeAvatar name={scopeOf(r)?.label} url={scopeOf(r)?.avatar} size={22} />
                  <EnvIcon envType={r.env.envType} size={22} />
                  <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">{r.scope_label ?? r.scope}</span>
                </div>
                <MySapCredentialBox scope={r.scope} env={r.env} lang={lang} compact vpnRequired={!!r.vpn_required} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
