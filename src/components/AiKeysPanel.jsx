import { useState, useEffect, useCallback } from "react";
import { Key, CreditCard, RefreshCw, Check, Trash2, AlertTriangle, Shield, ExternalLink, BarChart3 } from "lucide-react";
import { supabase } from "../lib/supabase.js";

export const ANTHROPIC_BILLING_URL = "https://console.anthropic.com/settings/billing";

async function aiKeysApi(method, params) {
  const { data: { session } } = await supabase.auth.getSession();
  const headers = { Authorization: `Bearer ${session?.access_token ?? ""}` };
  let url = "/api/ai-keys";
  let body;
  if (method === "GET") url += "?" + new URLSearchParams(Object.entries(params).filter(([, v]) => v != null)).toString();
  else { headers["Content-Type"] = "application/json"; body = JSON.stringify(params); }
  const res = await fetch(url, { method, headers, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Error ${res.status}`);
  return data;
}
export { aiKeysApi };

const STATUS = {
  ok:        { label: "Activa",       cls: "bg-green-100 text-green-700 border-green-200" },
  no_credit: { label: "Sin saldo",    cls: "bg-red-100 text-red-700 border-red-200" },
  invalid:   { label: "No válida",    cls: "bg-red-100 text-red-700 border-red-200" },
  unknown:   { label: "Sin verificar", cls: "bg-gray-100 text-gray-600 border-gray-200" },
};

function StatusBadge({ status }) {
  const s = STATUS[status] ?? STATUS.unknown;
  return <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${s.cls}`}>{s.label}</span>;
}

function KeyRow({ kind, info, scope, partnerId, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const isAdmin = kind === "admin";
  const title = isAdmin ? "Admin API key (opcional)" : "API key";
  const hint = isAdmin
    ? "Solo sirve para leer el gasto del mes que reporta Anthropic. No permite usar la IA ni recargar saldo. Se crea en la Consola de Anthropic → Settings → Admin keys."
    : "La llave con la que se pagan las llamadas de IA. Se crea en la Consola de Anthropic → Settings → API keys.";

  async function run(action, extra = {}) {
    setBusy(action); setMsg(null);
    try {
      const r = await aiKeysApi("POST", { action, scope, partner_id: partnerId, kind, ...extra });
      if (action === "save") { setEditing(false); setValue(""); }
      if (action === "test" || action === "save") {
        setMsg({ ok: r.status === "ok", text: r.status === "ok" ? `Llave verificada.${r.message ? " " + r.message : ""}` : `${STATUS[r.status]?.label ?? "Resultado"}: ${r.message ?? ""}` });
      }
      onChanged?.();
      try { window.dispatchEvent(new CustomEvent("ai-keys-changed")); } catch (_) {}
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy(null);
  }

  const configured = info?.configured;
  return (
    <div className="border border-gray-200 rounded-xl p-4 bg-white">
      <div className="flex flex-wrap items-center gap-2 mb-1">
        {isAdmin ? <Shield size={14} className="text-gray-400" /> : <Key size={14} className="text-gray-400" />}
        <span className="text-sm font-semibold text-gray-900">{title}</span>
        {configured && <StatusBadge status={info.status} />}
        {configured && (
          <span className="text-xs text-gray-500 font-mono">
            {info.source === "env" ? "variable de entorno de Vercel" : `…${info.last4}`}
          </span>
        )}
      </div>
      <p className="text-xs text-gray-500 mb-3">{hint}</p>
      {configured && info.status_message && info.status !== "ok" && (
        <p className="text-xs text-red-600 mb-2 flex items-start gap-1"><AlertTriangle size={12} className="mt-0.5 flex-shrink-0" />{info.status_message}</p>
      )}
      {(!configured || editing) ? (
        <div className="flex flex-wrap gap-2">
          <input type="password" autoComplete="off" value={value} onChange={e => setValue(e.target.value)}
            placeholder={isAdmin ? "sk-ant-admin01-..." : "sk-ant-api03-..."}
            className="flex-1 min-w-[220px] text-sm border border-gray-200 rounded-xl px-3 py-2 bg-white text-gray-900 font-mono focus:outline-none focus:ring-2 focus:ring-blue-400" />
          <button disabled={!value.trim() || !!busy} onClick={() => run("save", { key: value.trim() })}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium rounded-xl">
            {busy === "save" ? <RefreshCw size={14} className="animate-spin" /> : <Check size={14} />} Guardar y probar
          </button>
          {editing && <button onClick={() => { setEditing(false); setValue(""); }} className="px-3 py-2 text-sm text-gray-600 rounded-xl border border-gray-200 hover:bg-gray-50">Cancelar</button>}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button disabled={!!busy} onClick={() => run("test")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50 disabled:opacity-50">
            {busy === "test" ? <RefreshCw size={12} className="animate-spin" /> : <Check size={12} />} Probar llave
          </button>
          <button disabled={!!busy} onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50">
            <Key size={12} /> Reemplazar
          </button>
          {info.source === "stored" && (
            <button disabled={!!busy} onClick={() => { if (confirm("¿Eliminar esta llave?")) run("delete"); }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 text-red-600 hover:bg-red-50">
              <Trash2 size={12} /> Eliminar
            </button>
          )}
        </div>
      )}
      {msg && <p className={`text-xs mt-2 ${msg.ok ? "text-green-600" : "text-red-600"}`}>{msg.text}</p>}
    </div>
  );
}

const RULE_TEXT = {
  platform: "Orden de uso: 1) la llave de Arena mientras el usuario tenga llamadas disponibles en su plan; 2) en casos de un partner con la IA habilitada, la llave del partner; 3) la llave propia del consultor, solo si no pertenece al equipo de ningún partner.",
  partner: "Cuando la IA del partner está habilitada, las llamadas en casos y proyectos del partner usan esta llave después de las llamadas incluidas en el plan Arena de cada persona. Si la llave no está activa o se queda sin saldo, se usa la llave propia del consultor externo que atiende el caso (los usuarios del equipo del partner no tienen llave propia).",
  user: "Tu llave se usa cuando terminas las llamadas de IA de tu plan Arena, y en casos de un partner cuando el partner no tiene la IA habilitada o su llave no tiene saldo.",
};

export function AiKeysPanel({ scope, partnerId = null }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [cost, setCost] = useState(null);
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try { setData(await aiKeysApi("GET", { scope, partner_id: partnerId })); }
    catch (e) { setError(e.message); setData({}); }
  }, [scope, partnerId]);
  useEffect(() => { load(); }, [load]);

  if (!data) return <div className="text-sm text-gray-500 flex items-center gap-2"><RefreshCw size={14} className="animate-spin" /> Cargando…</div>;
  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (data.blocked === "partner_member") {
    return (
      <div className="flex items-start gap-2 bg-blue-50 border border-blue-200 rounded-xl px-3 py-3 text-sm text-blue-800">
        <Shield size={16} className="mt-0.5 flex-shrink-0" />
        <div>Eres parte del equipo de un partner: la IA la gestiona el partner. Cuando terminas las llamadas de tu plan Arena, la plataforma usa la llave del partner en sus casos. No necesitas configurar una llave propia.</div>
      </div>
    );
  }

  async function toggle(enabled) {
    setBusy("toggle");
    try { await aiKeysApi("POST", { action: "toggle", partner_id: partnerId, enabled }); await load(); }
    catch (e) { setError(e.message); }
    setBusy(null);
  }
  async function loadCost() {
    setBusy("cost"); setCost(null);
    try { setCost(await aiKeysApi("POST", { action: "cost", scope, partner_id: partnerId })); }
    catch (e) { setCost({ error: e.message }); }
    setBusy(null);
  }

  const hasAdmin = data.keys?.admin?.configured;
  return (
    <div className="space-y-4">
      <p className="text-xs text-gray-500 leading-relaxed">{RULE_TEXT[scope]}</p>

      {scope === "partner" && (
        <label className="flex items-center justify-between gap-3 border border-gray-200 rounded-xl p-4 bg-white cursor-pointer">
          <div>
            <div className="text-sm font-semibold text-gray-900">Habilitar IA del partner</div>
            <div className="text-xs text-gray-500">Las llamadas de IA en los casos del partner usan la llave del partner después del plan Arena de cada persona.</div>
          </div>
          <input type="checkbox" className="h-5 w-5" checked={!!data.ai_enabled} disabled={busy === "toggle"} onChange={e => toggle(e.target.checked)} />
        </label>
      )}

      <KeyRow kind="api" info={data.keys?.api} scope={scope} partnerId={partnerId} onChanged={load} />
      <KeyRow kind="admin" info={data.keys?.admin} scope={scope} partnerId={partnerId} onChanged={load} />

      <div className="border border-gray-200 rounded-xl p-4 bg-gray-50">
        <div className="flex items-center gap-2 mb-2">
          <BarChart3 size={14} className="text-gray-500" />
          <span className="text-sm font-semibold text-gray-900">Gasto de este mes</span>
        </div>
        <p className="text-sm text-gray-700">
          Registro de Arena: <strong>US${(data.spend?.usd ?? 0).toFixed(2)}</strong> en {data.spend?.calls ?? 0} llamadas
          <span className="text-xs text-gray-500"> (estimado con los precios por token{scope === "platform" ? ", llamadas pagadas con la llave de Arena" : ", llamadas pagadas con esta llave"})</span>
        </p>
        {hasAdmin && (
          <div className="mt-2">
            {cost?.usd != null ? (
              <p className="text-sm text-gray-700">Según Anthropic: <strong>US${cost.usd.toFixed(2)}</strong>
                <span className="text-xs text-gray-500"> (toda la organización de Anthropic{cost.refreshed_at ? `, datos hasta ${new Date(cost.refreshed_at).toLocaleString()}` : ""}; puede tardar hasta 24 h)</span></p>
            ) : cost?.error ? (
              <p className="text-xs text-red-600">{cost.error}</p>
            ) : null}
            <button onClick={loadCost} disabled={busy === "cost"}
              className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-100 disabled:opacity-50">
              {busy === "cost" ? <RefreshCw size={12} className="animate-spin" /> : <BarChart3 size={12} />} Consultar gasto en Anthropic
            </button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <a href={data.billing_url ?? ANTHROPIC_BILLING_URL} target="_blank" rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl">
            <CreditCard size={14} /> Recargar saldo <ExternalLink size={12} />
          </a>
          <span className="text-xs text-gray-500">El pago se hace en la Consola de Anthropic. Activa la recarga automática (auto-reload) para no quedarte sin saldo.</span>
        </div>
      </div>
    </div>
  );
}

// Banner for people who manage a key that has no balance or is not valid.
export function AiKeyAlertBanner({ userId }) {
  const [alerts, setAlerts] = useState([]);
  const [hidden, setHidden] = useState(false);
  const [retesting, setRetesting] = useState(false);
  const [retestMsg, setRetestMsg] = useState(null);
  // After topping up: test each key again with Anthropic; a key that answers is marked OK and leaves the banner.
  async function retest() {
    setRetesting(true); setRetestMsg(null);
    const still = [];
    for (const a of alerts) {
      try {
        const r = await aiKeysApi("POST", { action: "test", scope: a.owner_type, partner_id: a.owner_type === "partner" ? a.owner_id : undefined, kind: a.kind });
        if (r.status !== "ok") still.push(r.message || r.status);
      } catch (e) { still.push(e.message); }
    }
    try { const r = await aiKeysApi("GET", { action: "alerts" }); setAlerts(r.alerts ?? []); } catch (_) { /* keep */ }
    try { window.dispatchEvent(new CustomEvent("ai-keys-changed")); } catch (_) { /* ignore */ }
    setRetestMsg(still.length ? `Anthropic sigue respondiendo: ${still.join(" · ")}` : null);
    setRetesting(false);
  }
  useEffect(() => {
    if (!userId) return;
    let stop = false;
    const load = async () => {
      try { const r = await aiKeysApi("GET", { action: "alerts" }); if (!stop) { setAlerts(r.alerts ?? []); setHidden(false); } }
      catch (_) { /* silent */ }
    };
    load();
    const t = setInterval(load, 10 * 60 * 1000);
    const onChange = () => load();
    window.addEventListener("ai-keys-changed", onChange);
    return () => { stop = true; clearInterval(t); window.removeEventListener("ai-keys-changed", onChange); };
  }, [userId]);
  if (hidden || !alerts.length) return null;
  const txt = alerts.map(a => `${a.kind === "admin" ? "Admin key" : "llave de IA"} ${a.label === "personal" ? "personal" : a.label === "Arena" ? "de Arena" : `del partner ${a.label}`}: ${a.status === "no_credit" ? "sin saldo" : "no válida"}`).join(" · ");
  const anyCredit = alerts.some(a => a.status === "no_credit");
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-800">
      <AlertTriangle size={16} className="flex-shrink-0" />
      <span className="flex-1 min-w-[200px]">{txt}</span>
      {anyCredit && (
        <a href={ANTHROPIC_BILLING_URL} target="_blank" rel="noreferrer"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-lg">
          <CreditCard size={12} /> Recargar saldo
        </a>
      )}
      <button onClick={retest} disabled={retesting}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-red-300 text-red-700 text-xs font-semibold rounded-lg disabled:opacity-50">
        <RefreshCw size={12} className={retesting ? "animate-spin" : ""} /> Ya recargué: volver a probar
      </button>
      <button onClick={() => setHidden(true)} className="text-xs text-red-700 underline">Ocultar</button>
      {retestMsg && <p className="w-full text-xs text-red-700">{retestMsg}</p>}
    </div>
  );
}
