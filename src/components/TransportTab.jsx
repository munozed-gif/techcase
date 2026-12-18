import { useState, useEffect, useRef } from "react";
import { envForUse } from "../lib/sapEnvUses.js";
import {
  AlertTriangle, ArrowDown, ArrowUp, Check, CheckCircle2,
  Copy, Eye, FileText, GripVertical, Link2, List,
  Loader2, Package, Play, Plus, Settings, Sparkles,
  Trash2, Upload, XCircle, Zap,
} from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { useSystemSettings, usePermissions } from "../hooks/useSystemSettings.jsx";
import { bridgeAuthHeaders } from "../lib/bridgeAuth.js";
import { resolvePolicies } from "../lib/validationPolicies.js";
import { TRANSPORT_ENV_DEFAULTS } from "../lib/sapPipelineDefaults.js";
import { packageCheckPolicy, packageCheckTargets } from "../lib/sapPackageCheck.js";
import { PackageCheckCard, runPackageCheck } from "./PackageCheckCard.jsx";
import { effortFetch } from "../lib/effort.js";
import { useT } from "../i18n/index.jsx";

// ── Release a transport in SAP (ADT CTS) through the ADT bridge ─────────
// Importing into QA/PRD is not possible through ADT (it needs STMS/tp on the target
// system), so the app releases in DEV and records the QA/PRD imports done by Basis.
async function sapReleaseTransport(env, transport, scope = {}) {
  // The bridge's Cloudflare tunnel URL changes when the VM restarts: use the URL it registered
  // (as the SAP implementation run does), and the environment's saved URL only as a fallback.
  let bridgeUrl = env?.adt_mcp_url?.trim() || undefined;
  try {
    const { data } = await supabase.from('system_settings').select('value').eq('key', 'adt_bridge_tunnel_url').maybeSingle();
    if (typeof data?.value === 'string' && data.value.trim()) bridgeUrl = data.value.trim().replace(/\/$/, '');
  } catch { /* keep the saved URL */ }
  const r = await effortFetch({ kind: 'sap:release', object_name: transport ?? null, case_id: scope.caseId || undefined, project_id: scope.projectId || undefined }, '/api/adt-write', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await bridgeAuthHeaders()) },
    body: JSON.stringify({
      op: 'release', bridgeUrl,
      host: env?.host, username: env?.username, password: env?.password, client: env?.client || '100',
      transport,
      // Server-side validation (/api/adt-write): the case / project the transport belongs to
      caseId: scope.caseId || undefined, projectId: scope.projectId || undefined,
    }),
    // Settings → SAP MCP ADT Policy → Implementation → "Write timeout" (default 120 s)
    signal: AbortSignal.timeout(Math.max(1, Number(scope.timeoutS) || 120) * 1000),
  });
  const text = await r.text();
  try { return JSON.parse(text); } catch { return { ok: false, error: `Bridge returned HTTP ${r.status}: ${text.slice(0, 200)}` }; }
}

// ── SAP CTS transport import ─────────────────────────────────

async function sapApiRequest(config, path, opts = {}) {
  const proxyUrl = config.proxyUrl?.trim() || config._vpnProxyUrl?.trim();
  const base = (proxyUrl || config.host.trim()).replace(/\/$/, '');
  const basicAuth = btoa(`${config.username}:${config.password ?? ''}`);
  const headers = {
    Authorization: `Basic ${basicAuth}`,
    Accept: 'application/xml, application/json, */*',
    'sap-client': String(config.client || '100'),
    ...(proxyUrl ? { 'X-Sap-Target': config.host.trim().replace(/\/$/, '') } : {}),
    ...(proxyUrl ? await bridgeAuthHeaders(/\/api\/sap-proxy\b/.test(proxyUrl) ? null : base) : {}),
    ...(opts.headers ?? {}),
  };
  return fetch(`${base}${path}`, { ...opts, headers, credentials: 'omit' });
}

async function sapGetCsrfToken(config) {
  const res = await sapApiRequest(config, '/sap/bc/adt/discovery', {
    method: 'GET',
    headers: { 'X-CSRF-Token': 'Fetch', Accept: 'application/atomsvc+xml' },
  });
  return res.headers.get('X-CSRF-Token') ?? '';
}

// Upload an ABAP program source via ADT
async function sapUploadAbapProgram(config, progName, source) {
  let csrf = '';
  try { csrf = await sapGetCsrfToken(config); } catch {}
  // Try to create first, then update
  const createRes = await sapApiRequest(config, `/sap/bc/adt/programs/programs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/vnd.sap.adt.programs.programs.v2+xml',
      'X-CSRF-Token': csrf,
    },
    body: `<?xml version="1.0" encoding="utf-8"?><adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core"><adtcore:objectReference adtcore:uri="/sap/bc/adt/programs/programs/${progName}" adtcore:type="PROG/P" adtcore:name="${progName}"/></adtcore:objectReferences>`,
  });
  // Upload source
  const res = await sapApiRequest(config, `/sap/bc/adt/programs/programs/${progName}/source/main`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-CSRF-Token': csrf,
    },
    body: source,
  });
  return { ok: res.ok, status: res.status };
}

// ── Constants ────────────────────────────────────────────────

const TR_STEPS = [
  { label: 'Setup',    es: 'Config.',    icon: <Settings size={13} />    },
  { label: 'Requests', es: 'Órdenes',    icon: <Package size={13} />     },
  { label: 'Sequence', es: 'Secuencia',  icon: <List size={13} />        },
  { label: 'Approval', es: 'Aprobación', icon: <Eye size={13} />         },
  { label: 'Run',      es: 'Ejecutar',   icon: <Play size={13} />        },
  { label: 'Results',  es: 'Resultados', icon: <CheckCircle2 size={13} />},
  { label: 'Logs',     es: 'Logs',       icon: <FileText size={13} />    },
];

const BP_STEPS = [
  { label: 'Packages', es: 'Paquetes',   icon: <Package size={13} /> },
  { label: 'Activate', es: 'Activar',    icon: <Zap size={13} />     },
  { label: 'Results',  es: 'Resultados', icon: <CheckCircle2 size={13} /> },
];

// Status values (stored in the DB in English) shown translated to Spanish users.
const STATUS_ES = { pending: 'pendiente', done: 'hecho', error: 'error', approved: 'aprobado', rejected: 'rechazado', importing: 'en curso' };
const statusLabel = (status, lang) => (lang === 'es' ? (STATUS_ES[status] ?? status) : status);

const TR_TYPE_META = {
  workbench:   { label: 'Workbench',   color: 'bg-blue-500/20 text-blue-700 dark:text-blue-300',   border: 'border-blue-500/30'  },
  customizing: { label: 'Customizing', color: 'bg-amber-500/20 text-amber-700 dark:text-amber-300', border: 'border-amber-500/40' },
};

const BP_TYPE_META = {
  bcset:          { label: 'BCset',           color: 'bg-violet-500/20 text-violet-700 dark:text-violet-300', border: 'border-violet-500/30' },
  building_block: { label: 'Building Block',  color: 'bg-teal-500/20 text-teal-700 dark:text-teal-300',     border: 'border-teal-500/30'   },
};

const SYS_TYPE_LABELS = {
  ecc:       'SAP ECC',
  s4_onprem: 'S/4HANA On-Prem',
  s4_cloud:  'S/4HANA Cloud',
};

function generateBcsetActivationScript(packages, mode = 'U') {
  const bcsets = packages.filter(p => p.type === 'bcset');
  const bbs    = packages.filter(p => p.type === 'building_block');
  const today  = new Date().toISOString().slice(0, 10).replace(/-/g, '');

  const bcsetLines = bcsets.map(p => `      ( '${p.name}' )`).join('\n');
  const bbLines    = bbs.map(p => `*   Building Block: ${p.name}${p.description ? ' - ' + p.description : ''}`).join('\n');

  return `REPORT Z_TCBCSET_ACTIVATE.
*&-----------------------------------------------------*
*& BCset Activation Script — Generated by Arena Solution Platform
*& Date: ${today}
*& Mode: ${mode === 'U' ? 'U = Update existing values' : 'O = Overwrite all values'}
*&-----------------------------------------------------*
${bbs.length > 0 ? `*\n* Building Blocks to review manually:\n${bbLines}\n*` : ''}
DATA: lv_subrc   TYPE sysubrc,
      lt_msg     TYPE TABLE OF scprm_message,
      ls_msg     LIKE LINE OF lt_msg.

DATA(lt_bcsets) = VALUE string_table(
${bcsetLines || "      ( '' ) \" Add BCset names here"}
).

LOOP AT lt_bcsets INTO DATA(lv_name).
  CHECK lv_name IS NOT INITIAL.
  WRITE: / 'Activating:', lv_name.

  CALL FUNCTION 'SCPR_ACTIVATE_IN_CLIENT'
    EXPORTING
      p_bcset_name        = CONV scpr_bcset_name( lv_name )
      p_modus             = '${mode}'
    TABLES
      p_messages          = lt_msg
    EXCEPTIONS
      bcset_not_found     = 1
      activation_error    = 2
      OTHERS              = 3.

  lv_subrc = sy-subrc.

  IF lv_subrc = 0.
    WRITE: / '  -> OK'.
  ELSE.
    WRITE: / '  -> ERROR (subrc =', lv_subrc, ')'.
    LOOP AT lt_msg INTO ls_msg.
      WRITE: / '     ', ls_msg-message.
    ENDLOOP.
  ENDIF.
  CLEAR lt_msg.
ENDLOOP.

WRITE: / '--- Activation complete ---'.`;
}

// ── Shared UI components (defined outside to avoid focus loss) ─

function TrPanel({ icon, title, sub, children }) {
  return (
    <div className="bg-white dark:bg-gray-900/60 rounded-2xl border border-gray-200 dark:border-white/10 shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-gray-200 dark:border-white/10 flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-blue-500/20 flex items-center justify-center text-blue-600 dark:text-blue-400 flex-shrink-0">{icon}</div>
        <div>
          <p className="font-bold text-gray-900 dark:text-white text-sm">{title}</p>
          {sub && <p className="text-xs text-gray-500 dark:text-white/40 mt-0.5">{sub}</p>}
        </div>
      </div>
      <div className="p-5 space-y-4">{children}</div>
    </div>
  );
}

function BpPanel({ icon, title, sub, children }) {
  return (
    <div className="bg-white dark:bg-gray-900/60 rounded-2xl border border-violet-500/20 shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-violet-500/20 flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-violet-500/20 flex items-center justify-center text-violet-600 dark:text-violet-400 flex-shrink-0">{icon}</div>
        <div>
          <p className="font-bold text-gray-900 dark:text-white text-sm">{title}</p>
          {sub && <p className="text-xs text-gray-500 dark:text-white/40 mt-0.5">{sub}</p>}
        </div>
      </div>
      <div className="p-5 space-y-4">{children}</div>
    </div>
  );
}

function TrSectionLabel({ children }) {
  return (
    <p className="text-[10px] font-bold text-gray-500 dark:text-white/40 uppercase tracking-widest border-b border-gray-200 dark:border-white/10 pb-2 mb-3">{children}</p>
  );
}

function TrToggleRow({ label, desc, value, onChange }) {
  return (
    <div className="flex items-center justify-between p-3 bg-gray-50 dark:bg-white/5 rounded-xl border border-gray-200 dark:border-white/10 cursor-pointer" onClick={() => onChange(!value)}>
      <div>
        <p className="text-sm font-medium text-gray-900 dark:text-white">{label}</p>
        {desc && <p className="text-xs text-gray-500 dark:text-white/40 mt-0.5">{desc}</p>}
      </div>
      <div className={`w-9 h-5 rounded-full relative transition-colors flex-shrink-0 ${value ? 'bg-blue-500' : 'bg-gray-200 dark:bg-white/20'}`}>
        <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow-sm transition-all ${value ? 'left-[18px]' : 'left-0.5'}`} />
      </div>
    </div>
  );
}

function TrStepNav({ prev, next, onStep, prevLabel, nextLabel }) {
  const { lang } = useT();
  const L = (en, es) => (lang === "es" ? es : en);
  prevLabel = prevLabel ?? L('← Back', '← Atrás');
  nextLabel = nextLabel ?? L('Continue →', 'Continuar →');
  return (
    <div className="flex gap-2 pt-2">
      {prev && <button onClick={() => onStep(prev)} className="px-4 py-2 text-xs font-semibold border border-gray-300 dark:border-white/15 rounded-lg hover:bg-gray-50 dark:hover:bg-white/5 text-gray-600 dark:text-white/60 transition-colors">{prevLabel}</button>}
      {next && <button onClick={() => onStep(next)} className="px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors">{nextLabel}</button>}
    </div>
  );
}

function BpStepNav({ prev, next, onStep, prevLabel, nextLabel }) {
  const { lang } = useT();
  const L = (en, es) => (lang === "es" ? es : en);
  prevLabel = prevLabel ?? L('← Back', '← Atrás');
  nextLabel = nextLabel ?? L('Continue →', 'Continuar →');
  return (
    <div className="flex gap-2 pt-2">
      {prev && <button onClick={() => onStep(prev)} className="px-4 py-2 text-xs font-semibold border border-gray-300 dark:border-white/15 rounded-lg hover:bg-gray-50 dark:hover:bg-white/5 text-gray-600 dark:text-white/60 transition-colors">{prevLabel}</button>}
      {next && <button onClick={() => onStep(next)} className="px-4 py-2 text-xs font-semibold bg-violet-600 hover:bg-violet-700 text-white rounded-lg transition-colors">{nextLabel}</button>}
    </div>
  );
}

function TrStepper({ step, onStep }) {
  const { lang } = useT();
  return (
    <div className="bg-white dark:bg-gray-900/60 rounded-2xl border border-gray-200 dark:border-white/10 px-4 py-3">
      <div className="flex items-start overflow-x-auto gap-0 pb-0.5">
        {TR_STEPS.map((s, i) => {
          const n = i + 1, isActive = step === n, isDone = step > n;
          return (
            <button key={n} onClick={() => onStep(n)} className="flex flex-col items-center flex-1 min-w-[52px] relative">
              {i > 0 && <div className={`absolute top-[15px] right-1/2 w-full h-0.5 ${isDone ? 'bg-blue-500' : 'bg-gray-100 dark:bg-white/15'}`} />}
              <div className={`w-[30px] h-[30px] rounded-full border-2 flex items-center justify-center relative z-10 transition-all
                ${isActive ? 'border-blue-500 bg-blue-500/20 text-blue-600 dark:text-blue-400' : isDone ? 'border-green-500 bg-green-500/20 text-green-600 dark:text-green-400' : 'border-gray-300 dark:border-white/20 bg-gray-50 dark:bg-white/5 text-gray-500 dark:text-white/30'}`}>
                {isDone ? <Check size={12} /> : s.icon}
              </div>
              <span className={`text-[9px] font-bold mt-1 uppercase tracking-wider ${isActive ? 'text-blue-600 dark:text-blue-400' : isDone ? 'text-green-600 dark:text-green-400' : 'text-gray-500 dark:text-white/30'}`}>{lang === 'es' ? s.es : s.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function BpStepper({ step, onStep }) {
  const { lang } = useT();
  return (
    <div className="bg-white dark:bg-gray-900/60 rounded-2xl border border-violet-500/20 px-4 py-3">
      <div className="flex items-start overflow-x-auto gap-0 pb-0.5">
        {BP_STEPS.map((s, i) => {
          const n = i + 1, isActive = step === n, isDone = step > n;
          return (
            <button key={n} onClick={() => onStep(n)} className="flex flex-col items-center flex-1 relative">
              {i > 0 && <div className={`absolute top-[15px] right-1/2 w-full h-0.5 ${isDone ? 'bg-violet-500' : 'bg-gray-100 dark:bg-white/15'}`} />}
              <div className={`w-[30px] h-[30px] rounded-full border-2 flex items-center justify-center relative z-10 transition-all
                ${isActive ? 'border-violet-500 bg-violet-500/20 text-violet-600 dark:text-violet-400' : isDone ? 'border-green-500 bg-green-500/20 text-green-600 dark:text-green-400' : 'border-gray-300 dark:border-white/20 bg-gray-50 dark:bg-white/5 text-gray-500 dark:text-white/30'}`}>
                {isDone ? <Check size={12} /> : s.icon}
              </div>
              <span className={`text-[9px] font-bold mt-1 uppercase tracking-wider ${isActive ? 'text-violet-600 dark:text-violet-400' : isDone ? 'text-green-600 dark:text-green-400' : 'text-gray-500 dark:text-white/30'}`}>{lang === 'es' ? s.es : s.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TrRequestRow({ req, i, showStatus, importStates, caseId, projectCases, onDelete }) {
  const meta   = TR_TYPE_META[req.request_type] ?? TR_TYPE_META.workbench;
  const is     = importStates[req.id] ?? {};
  const status = is.status ?? req.status ?? 'pending';
  const { lang } = useT();
  const L = (en, es) => (lang === "es" ? es : en);
  return (
    <div className={`rounded-xl border ${meta.border} bg-gray-50 dark:bg-white/5 overflow-hidden`}>
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <span className="w-5 h-5 rounded text-[10px] font-bold bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-white/50 flex items-center justify-center font-mono flex-shrink-0">{i + 1}</span>
        <div className="flex-1 min-w-0">
          <div className="font-mono text-sm font-semibold text-gray-900 dark:text-white truncate">{req.request_number}</div>
          {req.description && <div className="text-xs text-gray-600 dark:text-white/50 truncate">{req.description}</div>}
          {(req.sap_objects?.length > 0) && (
            <div className="text-[10px] text-blue-300/70 truncate" title={req.sap_objects.map(o => `${o.name} (${o.type})`).join(', ')}>
              {L('SAP implementation', 'Implementación SAP')} · {req.sap_objects.map(o => o.name).join(', ')}
            </div>
          )}
          {!caseId && req.case_id && (
            <div className="text-[10px] text-gray-500 dark:text-white/30 truncate">
              {(projectCases ?? []).find(c => c.id === req.case_id)?.title ?? req.case_id}
            </div>
          )}
        </div>
        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded flex-shrink-0 ${meta.color}`}>{meta.label}</span>
        {showStatus && (
          <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full flex-shrink-0 ${
            status === 'done'      ? 'bg-green-500/20 text-green-700 dark:text-green-300' :
            status === 'error'     ? 'bg-red-500/20 text-red-700 dark:text-red-300' :
            status === 'importing' ? 'bg-blue-500/20 text-blue-700 dark:text-blue-300' :
            status === 'approved'  ? 'bg-teal-500/20 text-teal-700 dark:text-teal-300' :
                                     'bg-gray-100 dark:bg-white/10 text-gray-500 dark:text-white/40'
          }`}>
            {status === 'importing'
              ? <span className="flex items-center gap-1"><Loader2 size={9} className="animate-spin" />{L('Running', 'En curso')}</span>
              : statusLabel(status, lang)}
          </span>
        )}
        {!showStatus && (
          req.cofile_path
            ? <span className="text-[10px] text-green-600 dark:text-green-400 flex items-center gap-0.5 flex-shrink-0"><Check size={10} />{L('Files', 'Archivos')}</span>
            : <span className="text-[10px] text-gray-400 dark:text-white/25 flex-shrink-0">{L('No files', 'Sin archivos')}</span>
        )}
        {!showStatus && (
          <button onClick={() => onDelete(req.id)} className="text-gray-400 dark:text-white/20 hover:text-red-400 flex-shrink-0 transition-colors"><Trash2 size={12} /></button>
        )}
      </div>
      {showStatus && is.log?.length > 0 && (
        <div className="px-3 pb-2 font-mono text-[10px] text-gray-500 dark:text-white/40 space-y-0.5 border-t border-gray-100 dark:border-white/5">
          {is.log.map((l, j) => <div key={j}>{l}</div>)}
        </div>
      )}
    </div>
  );
}

// ── TransportTab ─────────────────────────────────────────────
// Props:
//   caseData    – when rendered inside a Case tab (null for project-level)
//   projectData – when rendered inside a Project tab (null for case-level)
//   projectCases – array of case objects (project-level only, for grouping)
//   auth        – auth context
export function TransportTab({ caseData, projectData, projectCases = [], auth }) {
  const { lang } = useT();
  const L = (en, es) => (lang === "es" ? es : en);
  const ssCtx = useSystemSettings();
  const { settings } = ssCtx;
  const trPerms = usePermissions(auth);
  const canRelease = trPerms.can('release_transports');
  const canConfirmImports = trPerms.can('confirm_transport_imports');

  const projectId = caseData?.project_id ?? projectData?.id;
  const caseId    = caseData?.id ?? null;
  const clientId  = caseData?.customer_id ?? caseData?.client_id ?? projectData?.customer_id ?? projectData?.client_id ?? null;
  const partnerId = caseData?.partner_id ?? projectData?.partner_id ?? null;
  const scopeKey  = caseId ? `case_${caseId}` : `project_${projectId}`;

  // ── Top-level mode toggle ─────────────────────────────────
  const [tabMode, setTabMode] = useState('tr'); // 'tr' | 'bcset' | 'pipeline'


  // ── SAP environments ──────────────────────────────────────
  const allSapConfigs = settings['sap_integration'] ?? {};
  const sapData = clientId
    ? (allSapConfigs[clientId] ?? allSapConfigs[`proj_${projectId}`] ?? {})
    : (allSapConfigs[`proj_${projectId}`] ?? {});
  const sapEnvironments = sapData.environments ?? (sapData.host ? [sapData] : []);
  // Starting values of the tab: the environment's "Transport defaults" (environment form), else TRANSPORT_ENV_DEFAULTS.
  // Before an environment is picked, the development (or first) environment's defaults apply.
  const trDefaultsOf = (env) => ({ ...TRANSPORT_ENV_DEFAULTS, ...(env?.transportDefaults ?? {}) });
  const primaryEnv = sapEnvironments.find(e => (e.envType ?? 'dev') === 'dev') ?? sapEnvironments[0] ?? null;
  const initialTrDefaults = trDefaultsOf(primaryEnv);

  // ── Requests (from DB) ────────────────────────────────────
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);

  async function loadRequests() {
    setLoading(true);
    // Case view: that case's transports (also works for cases without a project).
    // Project view: every case's transports in the project.
    let q = supabase.from('case_transport_requests').select('*').order('seq_order');
    q = caseId ? q.eq('case_id', caseId) : q.eq('project_id', projectId);
    const { data } = await q;
    setRequests(data ?? []);
    setLoading(false);
    // First load: when transports already exist (e.g. created by the SAP implementation
    // pipeline), open on the Requests list instead of the empty Setup form.
    if (!initialStepSet.current) {
      initialStepSet.current = true;
      if ((data ?? []).length > 0) setTrStep(s => (s === 1 ? 2 : s));
    }
  }
  const initialStepSet = useRef(false);
  useEffect(() => { if (projectId || caseId) loadRequests(); }, [projectId, caseId]);

  // ── Step / mode state ─────────────────────────────────────
  const [trStep, setTrStep] = useState(1);
  const [transportMode, setTransportMode] = useState(initialTrDefaults.mode);
  const [fromEnvId, setFromEnvId] = useState('');
  const [toEnvId, setToEnvId] = useState('');
  const [fromClient, setFromClient] = useState('');
  const [toClient, setToClient] = useState('');
  const [stopOnError, setStopOnError] = useState(initialTrDefaults.stopOnError !== false);
  const [logTab, setLogTab] = useState('platform');

  // ── Add-request form ──────────────────────────────────────
  const [newNumber, setNewNumber] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newType, setNewType] = useState(initialTrDefaults.type);
  const [bulkText, setBulkText] = useState('');
  const [showBulk, setShowBulk] = useState(false);
  const [saving, setSaving] = useState(false);

  // ── Import runtime ────────────────────────────────────────
  const [importStates, setImportStates] = useState({});
  function setImportField(id, updates) {
    setImportStates(p => ({ ...p, [id]: { ...(p[id] ?? {}), ...updates } }));
  }

  // ── Approval ──────────────────────────────────────────────
  const transportApprovals = settings['transport_approvals'] ?? {};
  const batchApproval = transportApprovals[scopeKey] ?? {};
  const [reviewerEmail, setReviewerEmail] = useState(batchApproval.reviewer_email ?? '');
  const [reviewerName, setReviewerName]   = useState(batchApproval.reviewer_name ?? '');
  const [reviewerProfile, setReviewerProfile] = useState(null);
  const [reviewerChecking, setReviewerChecking] = useState(false);
  const [genLinkLoading, setGenLinkLoading] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  useEffect(() => {
    const clean = reviewerEmail.trim().toLowerCase();
    if (!clean.includes('@') || !clean.includes('.')) { setReviewerProfile(null); return; }
    setReviewerChecking(true);
    const t = setTimeout(async () => {
      const { data } = await supabase.from('users').select('full_name, avatar_url, role').eq('email', clean).maybeSingle();
      setReviewerProfile(data ?? null);
      setReviewerChecking(false);
    }, 500);
    return () => { clearTimeout(t); setReviewerChecking(false); };
  }, [reviewerEmail]);

  async function generateApprovalLink() {
    if (!reviewerEmail) return;
    setGenLinkLoading(true);
    try {
      const token = crypto.randomUUID().replace(/-/g, '');
      const batch = {
        token,
        reviewer_email: reviewerEmail,
        reviewer_name: reviewerName || reviewerProfile?.full_name || null,
        reviewer_avatar_url: reviewerProfile?.avatar_url || null,
        status: 'pending',
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        scope_key: scopeKey,
        project_id: projectId,
        case_id: caseId,
      };
      await ssCtx.setSettingEntry('transport_approvals', scopeKey, batch);
      const pending = requests.filter(r => r.status === 'pending').map(r => r.id);
      if (pending.length > 0) {
        await supabase.from('case_transport_requests').update({ approval_status: 'pending_review' }).in('id', pending);
        await loadRequests();
      }
      const link = `${window.location.origin}/transport-approve/${token}`;
      await navigator.clipboard.writeText(link);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2500);
    } catch (e) { alert(L('Link error: ', 'Error del enlace: ') + e.message); }
    finally { setGenLinkLoading(false); }
  }

  // ── Sequence drag-and-drop ────────────────────────────────
  const [dragIdx, setDragIdx] = useState(null);
  const [dropIdx, setDropIdx] = useState(null);

  async function reorderRequests(fromIdx, toIdx) {
    if (fromIdx === toIdx || fromIdx == null || toIdx == null) return;
    const newOrder = [...requests];
    const [moved] = newOrder.splice(fromIdx, 1);
    newOrder.splice(toIdx, 0, moved);
    const updated = newOrder.map((r, i) => ({ ...r, seq_order: i }));
    setRequests(updated);
    await Promise.all(updated.map(r => supabase.from('case_transport_requests').update({ seq_order: r.seq_order }).eq('id', r.id)));
  }

  // ── File upload ───────────────────────────────────────────
  const fileInputRef = useRef(null);
  const bulkFileRef  = useRef(null);
  const [uploadingFiles, setUploadingFiles] = useState(false);

  function handleBulkFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
      const text = e.target.result ?? '';
      const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const parsed = lines.map(line => {
        const parts = line.split(/[,;]/).map(p => p.trim());
        if (parts.length >= 2) return `${parts[0]} ${parts.slice(1).join(' ')}`.trim();
        return parts[0];
      }).filter(Boolean);
      setBulkText(parsed.join('\n'));
      setShowBulk(true);
    };
    reader.readAsText(file);
  }

  async function handleFileUpload(files) {
    setUploadingFiles(true);
    const byNum = {};
    for (const f of Array.from(files)) {
      const m = f.name.match(/^([KR])(\w+)\./i);
      if (!m) continue;
      const num = m[2].toUpperCase();
      if (!byNum[num]) byNum[num] = {};
      if (m[1].toUpperCase() === 'K') byNum[num].cofile = f;
      else                             byNum[num].data   = f;
    }
    for (const [num, pair] of Object.entries(byNum)) {
      const req = requests.find(r => r.request_number.toUpperCase().includes(num));
      if (!req) continue;
      const updates = {};
      for (const [key, file] of [['cofile', pair.cofile], ['data', pair.data]]) {
        if (!file) continue;
        const path = `${projectId ?? `case-${caseId}`}/${req.id}/${file.name}`;
        const { error } = await supabase.storage.from('transport-files').upload(path, file, { upsert: true });
        if (!error) {
          if (key === 'cofile') { updates.cofile_path = path; updates.cofile_name = file.name; }
          else                  { updates.data_file_path = path; updates.data_file_name = file.name; }
        }
      }
      if (Object.keys(updates).length) await supabase.from('case_transport_requests').update(updates).eq('id', req.id);
    }
    await loadRequests();
    setUploadingFiles(false);
  }

  // ── CRUD ──────────────────────────────────────────────────
  async function addRequest() {
    if (!newNumber.trim()) return;
    setSaving(true);
    const maxSeq = requests.reduce((m, r) => Math.max(m, r.seq_order ?? 0), 0);
    await supabase.from('case_transport_requests').insert({
      project_id: projectId, case_id: caseId, created_by: auth.user?.id,
      request_number: newNumber.trim().toUpperCase(),
      description: newDesc.trim() || null,
      request_type: newType, transport_mode: transportMode,
      from_env_id: transportMode === 'external' ? fromEnvId || null : null,
      to_env_id:   transportMode === 'external' ? toEnvId   || null : null,
      from_client: fromClient || null, to_client: toClient || null,
      seq_order: maxSeq + 1,
    });
    setNewNumber(''); setNewDesc('');
    await loadRequests();
    setSaving(false);
  }

  async function addBulk() {
    const lines = bulkText.split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length) return;
    setSaving(true);
    const maxSeq = requests.reduce((m, r) => Math.max(m, r.seq_order ?? 0), 0);
    await supabase.from('case_transport_requests').insert(
      lines.map((line, i) => {
        const [num, ...rest] = line.split(/\s+/);
        return {
          project_id: projectId, case_id: caseId, created_by: auth.user?.id,
          request_number: num.toUpperCase(), description: rest.join(' ') || null,
          request_type: newType, transport_mode: transportMode,
          from_env_id: transportMode === 'external' ? fromEnvId || null : null,
          to_env_id:   transportMode === 'external' ? toEnvId   || null : null,
          from_client: fromClient || null, to_client: toClient || null,
          seq_order: maxSeq + 1 + i,
        };
      })
    );
    setBulkText(''); setShowBulk(false);
    await loadRequests();
    setSaving(false);
  }

  async function deleteRequest(id) {
    await supabase.from('case_transport_requests').delete().eq('id', id);
    setRequests(p => p.filter(r => r.id !== id));
  }

  async function moveRequest(id, dir) {
    const sorted = [...requests].sort((a, b) => (a.seq_order ?? 0) - (b.seq_order ?? 0));
    const idx = sorted.findIndex(r => r.id === id);
    const nxt = idx + dir;
    if (nxt < 0 || nxt >= sorted.length) return;
    const a = sorted[idx], b = sorted[nxt];
    await Promise.all([
      supabase.from('case_transport_requests').update({ seq_order: b.seq_order }).eq('id', a.id),
      supabase.from('case_transport_requests').update({ seq_order: a.seq_order }).eq('id', b.id),
    ]);
    await loadRequests();
  }

  // ── Run ───────────────────────────────────────────────────
  // Environment the case's transports live in (the one the SAP implementation writes to).
  const releaseEnv = (() => {
    const caseEnvId = caseId ? ((settings['sap_case_impl_env'] ?? {})[caseId] ?? envForUse(sapEnvironments, 'implementation')?.id ?? (settings['sap_case_env'] ?? {})[caseId]) : envForUse(sapEnvironments, 'implementation')?.id ?? null;
    const projEnvId = projectId ? (settings['sap_project_env'] ?? {})[projectId] : null;
    return sapEnvironments.find(e => e.id === caseEnvId)
      ?? sapEnvironments.find(e => e.id === projEnvId)
      ?? sapEnvironments.find(e => String(e.envType ?? e.type ?? '').toLowerCase() === 'dev')
      ?? sapEnvironments[0] ?? null;
  })();

  // Cases whose blueprint objects get the "Package in SAP" check (the case, or the cases of the project's requests).
  const pkgCheckCaseIds = [...new Set([caseId, ...requests.map(r => r.case_id)].filter(Boolean))];

  async function releaseOne(req) {
    if (!canRelease) { alert(L('Your role is not allowed to release transports (Settings → Roles & Perms).', 'Tu rol no tiene permiso para liberar órdenes de transporte (Configuración → Roles y permisos).')); return false; }
    const _relPol = resolvePolicies(settings, { partnerId, clientId, projectId }).transport_release_requires_approval;
    if (_relPol.mode === 'block' && batchApproval?.status !== 'approved') {
      const msg = '✗ Validation: release requires the transport approval link to be approved first (Approval step).';
      setImportField(req.id, { status: 'error', log: [msg] });
      return false;
    }
    // Package check (Settings → SAP MCP ADT Policy → Package check): objects of the case still in a local
    // package ($TMP, TEST_YY_KEY_USER_LOCAL…) cannot travel with the transport.
    const _pkgPol = packageCheckPolicy(settings);
    const _pkgCase = req.case_id ?? caseId;
    const _pkgWarn = [];
    if (_pkgPol.on && _pkgPol.onRelease !== 'off' && _pkgCase && releaseEnv?.host
        && packageCheckTargets(settings['sap_blueprint']?.[_pkgCase]?.objects).length) {
      setImportField(req.id, { status: 'importing', log: ['Checking the package of the case objects in SAP…'] });
      let chk = null;
      try { chk = await runPackageCheck({ env: releaseEnv, caseId: _pkgCase, settings, ssCtx }); }
      catch (e) { _pkgWarn.push(`! Package check could not run: ${e.message}`); }
      const local = (chk?.results ?? []).filter(x => x.status === 'local');
      const unknown = (chk?.results ?? []).filter(x => x.status === 'unknown');
      if (unknown.length) _pkgWarn.push(`! Package not determined for ${unknown.map(x => x.name).join(', ')} (key-user fields): check them in "Register Extensions for Transport".`);
      if (local.length) {
        const list = local.map(x => `${x.name} (${x.packages.join(', ')})`).join(', ');
        if (_pkgPol.onRelease === 'block') {
          setImportField(req.id, { status: 'error', log: [`✗ Validation: ${local.length} object(s) of the case are in a local package and cannot be transported: ${list}. Move them (key-user fields: "Register Extensions for Transport") and check again, or change the rule in Settings → SAP MCP ADT Policy → Package check.`] });
          return false;
        }
        _pkgWarn.push(`! ${local.length} object(s) in a local package (not transported): ${list}`);
      }
    }
    setImportField(req.id, { status: 'importing', log: [..._pkgWarn, `Releasing ${req.request_number} in ${releaseEnv?.name ?? 'SAP'}…`] });
    let result;
    try {
      result = releaseEnv?.host ? await sapReleaseTransport(releaseEnv, req.request_number, { caseId: req.case_id ?? caseId, projectId: req.project_id ?? projectId, timeoutS: settings['sap_impl_policy']?.write_timeout_s })
        : { ok: false, error: 'No SAP environment configured for this case' };
    } catch (e) { result = { ok: false, error: e.message }; }
    const msgs = (result.messages ?? []).map(m => `${m.type ? m.type + ': ' : ''}${m.text}`);
    const log = [..._pkgWarn, result.ok ? `✓ ${req.request_number} released` : `✗ ${result.error ?? 'Release failed'}`, ...msgs].join('\n');
    setImportField(req.id, { status: result.ok ? 'done' : 'error', log: log.split('\n') });
    const { data: { user } } = await supabase.auth.getUser();
    await supabase.from('case_transport_requests').update({
      status: result.ok ? 'done' : 'error',
      release_log: log, import_log: log,
      import_result: { op: 'release', ok: !!result.ok, statuses: result.statuses ?? [], messages: result.messages ?? [] },
      ...(result.ok ? { released_at: new Date().toISOString(), released_by: user?.id ?? null } : {}),
    }).eq('id', req.id);
    return !!result.ok;
  }

  // Release every request not released yet (customizing first, then sequence order).
  async function runImport() {
    const toRun = [...requests].sort((a, b) => {
      const typeOrd = { customizing: 0, workbench: 1 };
      return (typeOrd[a.request_type] ?? 1) - (typeOrd[b.request_type] ?? 1) || (a.seq_order ?? 0) - (b.seq_order ?? 0);
    }).filter(r => !r.released_at);
    for (const req of toRun) {
      const ok = await releaseOne(req);
      if (!ok && stopOnError) break;
    }
    await loadRequests();
  }

  // QA / PRD imports are done by Basis in STMS; record them here.
  async function markImported(reqs, stage, value = true) {
    if (!canConfirmImports) { alert(L('Your role is not allowed to confirm transport imports (Settings → Roles & Perms).', 'Tu rol no tiene permiso para confirmar importaciones de transporte (Configuración → Roles y permisos).')); return; }
    const { data: { user } } = await supabase.auth.getUser();
    const col = stage === 'qa' ? 'qa_imported' : 'prd_imported';
    const ids = reqs.map(r => r.id);
    if (!ids.length) return;
    await supabase.from('case_transport_requests').update(value
      ? { [`${col}_at`]: new Date().toISOString(), [`${col}_by`]: user?.id ?? null }
      : { [`${col}_at`]: null, [`${col}_by`]: null }).in('id', ids);
    await loadRequests();
  }

  // ── Derived counts ─────────────────────────────────────────
  const doneCount   = requests.filter(r => r.status === 'done').length;
  const errorCount  = requests.filter(r => r.status === 'error').length;
  const totalCount  = requests.length;
  const customizing = requests.filter(r => r.request_type === 'customizing');
  const workbench   = requests.filter(r => r.request_type === 'workbench');
  const ordered     = [...customizing, ...workbench];
  const sortedBySeq = [...requests].sort((a, b) => (a.seq_order ?? 0) - (b.seq_order ?? 0));

  // ── BCset packages state ──────────────────────────────────
  const allBcsetPkgs = settings['bcset_packages'] ?? {};
  const [bpPackages, setBpPackages] = useState(() => allBcsetPkgs[scopeKey] ?? []);
  const [bpStep, setBpStep] = useState(1);
  const [bpNewName, setBpNewName] = useState('');
  const [bpNewDesc, setBpNewDesc] = useState('');
  const [bpNewType, setBpNewType] = useState('bcset');
  const [bpNewSysType, setBpNewSysType] = useState(initialTrDefaults.bcsetTarget);
  const [bpBulkText, setBpBulkText] = useState('');
  const [bpShowBulk, setBpShowBulk] = useState(false);
  const [bpActivateEnvId, setBpActivateEnvId] = useState('');
  const [bpActivateMode, setBpActivateMode] = useState(initialTrDefaults.activate); // U=Update, O=Overwrite

  // Apply an environment's transport defaults: on first load of the settings, and when the source
  // environment (transport mode, stop on error, request type) or the BC set target environment
  // (system type, activation mode) is picked. Environments without their own defaults keep the current values.
  const trDefaultsApplied = useRef(false);
  useEffect(() => {
    if (trDefaultsApplied.current || !primaryEnv) return;
    trDefaultsApplied.current = true;
    const d = trDefaultsOf(primaryEnv);
    setTransportMode(d.mode); setStopOnError(d.stopOnError !== false); setNewType(d.type);
    setBpNewSysType(d.bcsetTarget); setBpActivateMode(d.activate);
  }, [primaryEnv?.id]);
  useEffect(() => {
    const env = sapEnvironments.find(e => e.id === fromEnvId);
    if (!env?.transportDefaults) return;
    const d = trDefaultsOf(env);
    setTransportMode(d.mode); setStopOnError(d.stopOnError !== false); setNewType(d.type);
  }, [fromEnvId]);
  useEffect(() => {
    const env = sapEnvironments.find(e => e.id === bpActivateEnvId);
    if (!env?.transportDefaults) return;
    const d = trDefaultsOf(env);
    setBpNewSysType(d.bcsetTarget); setBpActivateMode(d.activate);
  }, [bpActivateEnvId]);
  const [bpActivateStates, setBpActivateStates] = useState({});
  const [bpScript, setBpScript] = useState('');
  const [bpScriptCopied, setBpScriptCopied] = useState(false);
  const [bpUploading, setBpUploading] = useState(false);
  const [bpUploadResult, setBpUploadResult] = useState(null);

  useEffect(() => {
    setBpPackages(allBcsetPkgs[scopeKey] ?? []);
  }, [scopeKey]);

  async function saveBpPackages(newList) {
    setBpPackages(newList);
    await ssCtx.setSetting('bcset_packages', { ...allBcsetPkgs, [scopeKey]: newList });
  }

  function bpAddSingle() {
    if (!bpNewName.trim()) return;
    const pkg = {
      id: crypto.randomUUID(),
      name: bpNewName.trim().toUpperCase(),
      description: bpNewDesc.trim() || null,
      type: bpNewType,
      system_type: bpNewSysType,
      activation_mode: bpActivateMode,
      status: 'pending',
      activated_at: null,
    };
    const next = [...bpPackages, pkg];
    saveBpPackages(next);
    setBpNewName(''); setBpNewDesc('');
  }

  function bpAddBulk() {
    const lines = bpBulkText.split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length) return;
    const pkgs = lines.map(line => {
      const [name, ...rest] = line.split(/\s+/);
      return {
        id: crypto.randomUUID(),
        name: name.toUpperCase(),
        description: rest.join(' ') || null,
        type: bpNewType,
        system_type: bpNewSysType,
        activation_mode: bpActivateMode,
        status: 'pending',
        activated_at: null,
      };
    });
    saveBpPackages([...bpPackages, ...pkgs]);
    setBpBulkText(''); setBpShowBulk(false);
  }

  function bpDelete(id) {
    saveBpPackages(bpPackages.filter(p => p.id !== id));
  }

  function bpGenScript() {
    const script = generateBcsetActivationScript(bpPackages, bpActivateMode);
    setBpScript(script);
  }

  async function bpCopyScript() {
    if (!bpScript) bpGenScript();
    const s = bpScript || generateBcsetActivationScript(bpPackages, bpActivateMode);
    await navigator.clipboard.writeText(s);
    setBpScriptCopied(true);
    setTimeout(() => setBpScriptCopied(false), 2000);
  }

  async function bpUploadToSap() {
    const env = sapEnvironments.find(e => e.id === bpActivateEnvId) ?? sapEnvironments[0];
    if (!env) return;
    setBpUploading(true);
    setBpUploadResult(null);
    try {
      const script = bpScript || generateBcsetActivationScript(bpPackages, bpActivateMode);
      const result = await sapUploadAbapProgram(env, 'Z_TCBCSET_ACTIVATE', script);
      setBpUploadResult(result.ok
        ? { ok: true, msg: L('Program Z_TCBCSET_ACTIVATE uploaded. Run it in SE38 to activate BCsets.', 'Programa Z_TCBCSET_ACTIVATE subido. Ejecútalo en SE38 para activar los BCsets.') }
        : { ok: false, msg: L(`Upload failed (HTTP ${result.status}). Check ADT connectivity.`, `Error al subir (HTTP ${result.status}). Revisa la conectividad ADT.`) });
    } catch (e) {
      setBpUploadResult({ ok: false, msg: e.message });
    } finally {
      setBpUploading(false);
    }
  }

  function bpMarkDone(id) {
    const next = bpPackages.map(p => p.id === id ? { ...p, status: 'done', activated_at: new Date().toISOString() } : p);
    saveBpPackages(next);
  }

  function bpMarkError(id) {
    const next = bpPackages.map(p => p.id === id ? { ...p, status: 'error' } : p);
    saveBpPackages(next);
  }

  function bpMarkPending(id) {
    const next = bpPackages.map(p => p.id === id ? { ...p, status: 'pending', activated_at: null } : p);
    saveBpPackages(next);
  }

  const bpDone   = bpPackages.filter(p => p.status === 'done').length;
  const bpErrors = bpPackages.filter(p => p.status === 'error').length;
  const bpTotal  = bpPackages.length;
  const isCloud  = bpPackages.some(p => p.system_type === 's4_cloud');

  if (loading) return (
    <div className="flex justify-center py-12">
      <Loader2 size={20} className="animate-spin text-gray-500 dark:text-white/40" />
    </div>
  );

  return (
    <div className="space-y-4">

      {/* ── Mode toggle ────────────────────────────────────── */}
      <div className="flex flex-wrap gap-1 p-1 bg-white dark:bg-gray-900/60 border border-gray-200 dark:border-white/10 rounded-xl">
        <button onClick={() => setTabMode('tr')}
          className={`flex-1 min-w-[120px] flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold rounded-lg transition-all
            ${tabMode === 'tr' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-500 dark:text-white/40 hover:text-gray-800 dark:hover:text-white/70 hover:bg-gray-50 dark:hover:bg-white/5'}`}>
          <Package size={12} />{L('Transport Requests', 'Órdenes de transporte')}
        </button>
        <button onClick={() => setTabMode('pipeline')}
          className={`flex-1 min-w-[120px] flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold rounded-lg transition-all
            ${tabMode === 'pipeline' ? 'bg-emerald-600 text-white shadow-sm' : 'text-gray-500 dark:text-white/40 hover:text-gray-800 dark:hover:text-white/70 hover:bg-gray-50 dark:hover:bg-white/5'}`}>
          <Play size={12} />{L('Dev→QA→Prod Pipeline', 'Pipeline Dev→QA→Prod')}
        </button>
        <button onClick={() => setTabMode('bcset')}
          className={`flex-1 min-w-[120px] flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold rounded-lg transition-all
            ${tabMode === 'bcset' ? 'bg-violet-600 text-white shadow-sm' : 'text-gray-500 dark:text-white/40 hover:text-gray-800 dark:hover:text-white/70 hover:bg-gray-50 dark:hover:bg-white/5'}`}>
          <Zap size={12} />{L('BCset & Building Blocks', 'BCset y Building Blocks')}
          {bpTotal > 0 && <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold ${tabMode === 'bcset' ? 'bg-gray-200 dark:bg-white/20' : 'bg-violet-500/30 text-violet-700 dark:text-violet-300'}`}>{bpTotal}</span>}
        </button>
      </div>

      {/* ══ Transport Requests wizard ══════════════════════════ */}
      {tabMode === 'tr' && (
        <>
          <TrStepper step={trStep} onStep={setTrStep} />

          {/* ── Step 1: Setup ──────────────────────────────────── */}
          {trStep === 1 && (
            <TrPanel icon={<Settings size={15} />} title={L('Transport Setup', 'Configuración del transporte')}
              sub={L('Configure mode, environments and target client', 'Configura el modo, los entornos y el mandante destino')}>

              {requests.length > 0 && (
                <button onClick={() => setTrStep(2)}
                  className="w-full text-left p-3 rounded-xl bg-blue-500/10 border border-blue-500/30 text-xs text-blue-700 dark:text-blue-300 hover:bg-blue-500/15 transition-colors">
                  {lang === 'es'
                    ? <><strong>{requests.length} {requests.length === 1 ? 'orden' : 'órdenes'} de transporte</strong> en {caseId ? 'este caso' : 'este proyecto'}</>
                    : <><strong>{requests.length} transport request{requests.length === 1 ? '' : 's'}</strong> on this {caseId ? 'case' : 'project'}</>}
                  {' '}({requests.map(r => r.request_number).join(', ')}) — {L('view them in Requests →', 'míralas en Órdenes →')}
                </button>
              )}

              <TrSectionLabel>{L('Transport Mode', 'Modo de transporte')}</TrSectionLabel>
              <div className="flex gap-2">
                {[['external', L('External (different systems)', 'Externo (sistemas distintos)')], ['internal', L('Internal (same system)', 'Interno (mismo sistema)')]].map(([val, lbl]) => (
                  <button key={val} onClick={() => setTransportMode(val)}
                    className={`flex-1 py-2.5 text-xs font-semibold rounded-lg border transition-all
                      ${transportMode === val ? 'border-blue-500 bg-blue-500/20 text-blue-700 dark:text-blue-300' : 'border-gray-300 dark:border-white/15 text-gray-500 dark:text-white/40 hover:border-gray-400 dark:hover:border-white/25'}`}>
                    {lbl}
                  </button>
                ))}
              </div>

              {transportMode === 'internal' && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300 space-y-1">
                  <p className="font-semibold flex items-center gap-1"><AlertTriangle size={11} />{L('Internal transport notes', 'Notas sobre el transporte interno')}</p>
                  {lang === 'es' ? <>
                  <p>• Las órdenes de transporte <strong>Customizing</strong> mueven la configuración dependiente de mandante entre mandantes.</p>
                  <p>• Los objetos <strong>Workbench</strong> (ABAP, diccionario de datos) son independientes de mandante — no hace falta transportarlos entre mandantes del mismo sistema. Se marcarán como omitidos.</p>
                  </> : <>
                  <p>• <strong>Customizing</strong> transports move client-specific settings between mandants (clients).</p>
                  <p>• <strong>Workbench</strong> objects (ABAP, data dictionary) are system-wide — no transport needed between clients on the same system. They will be flagged as skipped.</p>
                  </>}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {transportMode === 'external' && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-gray-600 dark:text-white/50 mb-1">{L('Source Environment', 'Entorno origen')}</label>
                      <select value={fromEnvId} onChange={e => setFromEnvId(e.target.value)}
                        className="w-full border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-400">
                        <option value="">{L('— Select source —', '— Selecciona origen —')}</option>
                        {sapEnvironments.map(e => <option key={e.id} value={e.id}>{e.name ?? e.host}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-600 dark:text-white/50 mb-1">{L('Target Environment', 'Entorno destino')}</label>
                      <select value={toEnvId} onChange={e => setToEnvId(e.target.value)}
                        className="w-full border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-400">
                        <option value="">{L('— Select target —', '— Selecciona destino —')}</option>
                        {sapEnvironments.map(e => <option key={e.id} value={e.id}>{e.name ?? e.host}</option>)}
                      </select>
                    </div>
                  </>
                )}
                <div>
                  <label className="block text-xs font-medium text-gray-600 dark:text-white/50 mb-1">
                    {transportMode === 'internal' ? L('Source Client (Mandant)', 'Mandante origen') : L('Source Client', 'Mandante origen')}
                  </label>
                  <input value={fromClient} onChange={e => setFromClient(e.target.value)}
                    placeholder={L('e.g. 100', 'p. ej. 100')}
                    className="w-full border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm font-mono bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-white/25 focus:outline-none focus:ring-2 focus:ring-blue-400" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 dark:text-white/50 mb-1">
                    {transportMode === 'internal' ? L('Target Client (Mandant)', 'Mandante destino') : L('Target Client', 'Mandante destino')}
                  </label>
                  <input value={toClient} onChange={e => setToClient(e.target.value)}
                    placeholder={L('e.g. 200', 'p. ej. 200')}
                    className="w-full border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm font-mono bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-white/25 focus:outline-none focus:ring-2 focus:ring-blue-400" />
                </div>
              </div>

              <TrToggleRow label={L('Stop on Error', 'Detener si hay error')} desc={L('Pause the import sequence if any transport fails', 'Pausa la secuencia de importación si falla algún transporte')} value={stopOnError} onChange={setStopOnError} />
              <TrStepNav next={2} onStep={setTrStep} nextLabel={L('Add Requests →', 'Añadir órdenes →')} />
            </TrPanel>
          )}

          {/* ── Step 2: Requests ───────────────────────────────── */}
          {trStep === 2 && (
            <TrPanel icon={<Package size={15} />} title={L('Transport Requests', 'Órdenes de transporte')}
              sub={L(`${totalCount} total · ${customizing.length} customizing · ${workbench.length} workbench`, `${totalCount} en total · ${customizing.length} customizing · ${workbench.length} workbench`)}>

              {/* Single add */}
              <div className="flex gap-2 flex-wrap">
                <input value={newNumber} onChange={e => setNewNumber(e.target.value.toUpperCase())}
                  onKeyDown={e => e.key === 'Enter' && addRequest()}
                  placeholder="DEVK900123" maxLength={20}
                  className="border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm font-mono bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-white/25 focus:outline-none focus:ring-2 focus:ring-blue-400 w-36" />
                <input value={newDesc} onChange={e => setNewDesc(e.target.value)}
                  placeholder={L('Description (optional)', 'Descripción (opcional)')}
                  className="flex-1 min-w-[140px] border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-white/25 focus:outline-none focus:ring-2 focus:ring-blue-400" />
                <select value={newType} onChange={e => setNewType(e.target.value)}
                  className="border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-400">
                  <option value="workbench">Workbench</option>
                  <option value="customizing">Customizing</option>
                </select>
                <button onClick={addRequest} disabled={!newNumber.trim() || saving}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50 transition-colors">
                  <Plus size={12} />{L('Add', 'Añadir')}
                </button>
                <button onClick={() => setShowBulk(p => !p)}
                  className="px-3 py-2 text-xs font-semibold border border-gray-300 dark:border-white/15 rounded-lg text-gray-600 dark:text-white/50 hover:bg-gray-50 dark:hover:bg-white/5 transition-colors">
                  {L('Bulk', 'En lote')}
                </button>
                <button onClick={() => bulkFileRef.current?.click()}
                  className="flex items-center gap-1 px-3 py-2 text-xs font-semibold border border-gray-300 dark:border-white/15 rounded-lg text-gray-600 dark:text-white/50 hover:bg-gray-50 dark:hover:bg-white/5 transition-colors">
                  <Upload size={11} />{L('From file', 'Desde archivo')}
                </button>
                <input ref={bulkFileRef} type="file" accept=".csv,.txt,.tsv" className="hidden"
                  onChange={e => { handleBulkFile(e.target.files?.[0]); e.target.value = ''; }} />
              </div>

              {/* Bulk add */}
              {showBulk && (
                <div className="space-y-2">
                  <p className="text-xs text-gray-500 dark:text-white/40">{L('One request number per line. Optionally add a description after a space.', 'Un número de orden por línea. Opcionalmente añade una descripción después de un espacio.')}</p>
                  <textarea value={bulkText} onChange={e => setBulkText(e.target.value)} rows={5}
                    placeholder={"DEVK900123 HR Payroll config\nDEVK900124 Time management\nDEVK900125"}
                    className="w-full border border-gray-300 dark:border-white/15 rounded-lg px-3 py-2 text-sm font-mono bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-white/25 focus:outline-none focus:ring-2 focus:ring-blue-400 resize-none" />
                  <button onClick={addBulk} disabled={!bulkText.trim() || saving}
                    className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50 transition-colors">
                    <Plus size={12} />{L('Add', 'Añadir')} {bulkText.split('\n').filter(l => l.trim()).length} {L('requests', 'órdenes')}
                  </button>
                </div>
              )}

              {/* File drop zone */}
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={e => e.preventDefault()}
                onDrop={e => { e.preventDefault(); handleFileUpload(e.dataTransfer.files); }}
                className="border-2 border-dashed border-gray-300 dark:border-white/15 rounded-xl p-5 text-center cursor-pointer hover:border-blue-500/40 hover:bg-blue-500/5 transition-colors">
                <Upload size={20} className="mx-auto mb-2 text-gray-500 dark:text-white/30" />
                <p className="text-xs font-semibold text-gray-600 dark:text-white/50">{L('Drop .cofiles and .data files here', 'Suelta aquí los archivos .cofiles y .data')}</p>
                <p className="text-[10px] text-gray-500 dark:text-white/30 mt-0.5">{L('Auto-matched to requests by transport number. Multiple files OK.', 'Se asocian automáticamente a las órdenes por número de transporte. Puedes subir varios archivos.')}</p>
                {uploadingFiles && (
                  <p className="text-xs text-blue-600 dark:text-blue-400 mt-2 flex items-center justify-center gap-1">
                    <Loader2 size={11} className="animate-spin" />{L('Uploading…', 'Subiendo…')}
                  </p>
                )}
              </div>
              <input ref={fileInputRef} type="file" multiple className="hidden"
                onChange={e => handleFileUpload(e.target.files)} />

              {/* Requests list */}
              {requests.length === 0 ? (
                <div className="text-center py-8 text-sm text-gray-500 dark:text-white/30">{L('No transport requests yet.', 'Aún no hay órdenes de transporte.')}</div>
              ) : (
                <>
                  <TrSectionLabel>{totalCount} {L('requests · customizing first at runtime', 'órdenes · customizing primero al ejecutar')}</TrSectionLabel>
                  <div className="space-y-2">
                    {sortedBySeq.map((req, i) => (
                      <TrRequestRow key={req.id} req={req} i={i}
                        importStates={importStates} caseId={caseId} projectCases={projectCases}
                        onDelete={deleteRequest} />
                    ))}
                  </div>
                </>
              )}

              <TrStepNav prev={1} next={3} onStep={setTrStep} nextLabel={L('Set Sequence →', 'Definir secuencia →')} />
            </TrPanel>
          )}

          {/* ── Step 3: Sequence ──────────────────────────────── */}
          {trStep === 3 && (
            <TrPanel icon={<List size={15} />} title={L('Import Sequence', 'Secuencia de importación')}
              sub={L('Drag to reorder. Customizing always executes before workbench at runtime.', 'Arrastra para reordenar. Customizing siempre se ejecuta antes que workbench.')}>

              {requests.length === 0 ? (
                <div className="text-center py-8 text-sm text-gray-500 dark:text-white/30">{L('No transport requests to order.', 'No hay órdenes de transporte que ordenar.')}</div>
              ) : (
                <>
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300">
                    <strong>{L('Execution order:', 'Orden de ejecución:')}</strong> {L('customizing transports always run before workbench, regardless of sequence. Use this step to set the order within each type group.', 'las órdenes customizing siempre se ejecutan antes que las workbench, sea cual sea la secuencia. Usa este paso para definir el orden dentro de cada tipo.')}
                  </div>
                  <div className="space-y-2">
                    {sortedBySeq.map((req, i, arr) => {
                      const meta = TR_TYPE_META[req.request_type] ?? TR_TYPE_META.workbench;
                      const isDragOver = dropIdx === i;
                      return (
                        <div key={req.id}
                          draggable
                          onDragStart={() => setDragIdx(i)}
                          onDragOver={e => { e.preventDefault(); setDropIdx(i); }}
                          onDragLeave={() => setDropIdx(null)}
                          onDrop={e => { e.preventDefault(); reorderRequests(dragIdx, i); setDragIdx(null); setDropIdx(null); }}
                          onDragEnd={() => { setDragIdx(null); setDropIdx(null); }}
                          className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border ${meta.border} bg-gray-50 dark:bg-white/5 cursor-grab active:cursor-grabbing transition-all
                            ${isDragOver ? 'border-blue-500/50 bg-blue-500/10 scale-[1.01]' : ''}
                            ${dragIdx === i ? 'opacity-40' : ''}`}>
                          <GripVertical size={14} className="text-gray-400 dark:text-white/20 flex-shrink-0" />
                          <span className="w-5 h-5 rounded text-[10px] font-bold bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-white/50 flex items-center justify-center font-mono flex-shrink-0">{i + 1}</span>
                          <div className="flex-1 min-w-0">
                            <div className="font-mono text-sm font-semibold text-gray-900 dark:text-white truncate">{req.request_number}</div>
                            {req.description && <div className="text-xs text-gray-500 dark:text-white/40 truncate">{req.description}</div>}
                            {(req.sap_objects?.length > 0) && (
                                  <div className="text-[10px] text-blue-300/70 truncate" title={req.sap_objects.map(o => `${o.name} (${o.type})`).join(', ')}>
                                    {L('SAP implementation', 'Implementación SAP')} · {req.sap_objects.map(o => o.name).join(', ')}
                                  </div>
                                )}
                          </div>
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded flex-shrink-0 ${meta.color}`}>{meta.label}</span>
                          <button onClick={() => moveRequest(req.id, -1)} disabled={i === 0}
                            className="text-gray-400 dark:text-white/20 hover:text-gray-700 dark:hover:text-white/60 flex-shrink-0 disabled:opacity-20 transition-colors"><ArrowUp size={12} /></button>
                          <button onClick={() => moveRequest(req.id, +1)} disabled={i === arr.length - 1}
                            className="text-gray-400 dark:text-white/20 hover:text-gray-700 dark:hover:text-white/60 flex-shrink-0 disabled:opacity-20 transition-colors"><ArrowDown size={12} /></button>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              <TrStepNav prev={2} next={4} onStep={setTrStep} nextLabel={L('Set Approval →', 'Definir aprobación →')} />
            </TrPanel>
          )}

          {/* ── Step 4: Approval ───────────────────────────────── */}
          {trStep === 4 && (
            <TrPanel icon={<Eye size={15} />} title={L('Approval', 'Aprobación')}
              sub={L('Assign a reviewer and send them the approval link', 'Asigna un revisor y envíale el enlace de aprobación')}>

              <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/30 text-xs text-blue-700 dark:text-blue-300">
                {L('Generate a link to send to the reviewer before running the import. They can approve or reject the transport list.', 'Genera un enlace para enviar al revisor antes de ejecutar la importación. Podrá aprobar o rechazar la lista de transportes.')}
              </div>

              <TrSectionLabel>{L('Reviewer', 'Revisor')}</TrSectionLabel>
              <div className="flex gap-3 items-start">
                {reviewerProfile?.avatar_url ? (
                  <img src={reviewerProfile.avatar_url} className="w-9 h-9 rounded-full object-cover flex-shrink-0 mt-1" alt="" />
                ) : (
                  <div className="w-9 h-9 rounded-full bg-gray-100 dark:bg-white/10 flex items-center justify-center flex-shrink-0 mt-1 text-gray-500 dark:text-white/40 text-sm font-bold">
                    {(reviewerName || reviewerEmail)?.[0]?.toUpperCase() ?? '?'}
                  </div>
                )}
                <div className="flex-1 space-y-2">
                  <input value={reviewerEmail} onChange={e => setReviewerEmail(e.target.value)} type="email"
                    placeholder="reviewer@example.com"
                    className="w-full border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-white/25 focus:outline-none focus:ring-2 focus:ring-blue-400" />
                  <input value={reviewerName} onChange={e => setReviewerName(e.target.value)}
                    placeholder={reviewerProfile?.full_name ?? L('Reviewer name (optional)', 'Nombre del revisor (opcional)')}
                    className="w-full border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-white/25 focus:outline-none focus:ring-2 focus:ring-blue-400" />
                  {reviewerChecking && (
                    <p className="text-xs text-gray-500 dark:text-white/40 flex items-center gap-1.5"><Loader2 size={10} className="animate-spin" />{L('Checking…', 'Comprobando…')}</p>
                  )}
                  {!reviewerChecking && reviewerProfile && (
                    <p className="text-xs text-green-600 dark:text-green-400 flex items-center gap-1.5"><Check size={10} />{reviewerProfile.full_name} {L('is a platform user', 'es usuario de la plataforma')}</p>
                  )}
                  {!reviewerChecking && !reviewerProfile && reviewerEmail.includes('@') && reviewerEmail.includes('.') && (
                    <p className="text-xs text-gray-500 dark:text-white/30 flex items-center gap-1.5">{L('Not a platform user — approval link will be sent by email', 'No es usuario de la plataforma — el enlace de aprobación se enviará por correo')}</p>
                  )}
                </div>
              </div>

              {batchApproval.token && (
                <div className="p-3 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 space-y-1.5">
                  <p className="text-[10px] font-bold text-gray-500 dark:text-white/40 uppercase tracking-widest">{L('Current Link', 'Enlace actual')}</p>
                  <p className="font-mono text-xs text-gray-600 dark:text-white/60 break-all">{window.location.origin}/transport-approve/{batchApproval.token}</p>
                  <div className="flex items-center gap-3 text-[10px] text-gray-500 dark:text-white/30">
                    <span>{L('Status:', 'Estado:')} <span className={batchApproval.status === 'approved' ? 'text-green-600 dark:text-green-400' : 'text-amber-600 dark:text-amber-400'}>{statusLabel(batchApproval.status ?? 'pending', lang)}</span></span>
                    {batchApproval.reviewer_name && <span>{L('Reviewer:', 'Revisor:')} {batchApproval.reviewer_name}</span>}
                    {batchApproval.expires_at && <span>{L('Expires:', 'Expira:')} {new Date(batchApproval.expires_at).toLocaleDateString()}</span>}
                  </div>
                </div>
              )}

              <button onClick={generateApprovalLink} disabled={!reviewerEmail || genLinkLoading}
                className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50 transition-colors">
                {genLinkLoading ? <Loader2 size={12} className="animate-spin" /> : linkCopied ? <Check size={12} /> : <Link2 size={12} />}
                {linkCopied ? L('Copied to clipboard!', '¡Copiado al portapapeles!') : genLinkLoading ? L('Generating…', 'Generando…') : batchApproval.token ? L('Regenerate & Copy Link', 'Regenerar y copiar enlace') : L('Generate & Copy Link', 'Generar y copiar enlace')}
              </button>

              <TrStepNav prev={3} next={5} onStep={setTrStep} nextLabel={L('Go to Run →', 'Ir a ejecutar →')} />
            </TrPanel>
          )}

          {/* ── Step 5: Run ────────────────────────────────────── */}
          {trStep === 5 && (
            <TrPanel icon={<Play size={15} />} title={L('Release in SAP', 'Liberar en SAP')}
              sub={L(`${totalCount} requests · released in ${releaseEnv?.name ?? 'the case SAP system'} · customizing first`, `${totalCount} órdenes · se liberan en ${releaseEnv?.name ?? 'el sistema SAP del caso'} · customizing primero`)}>
              <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/20 text-xs text-blue-700 dark:text-blue-300">
                {lang === 'es'
                  ? <>Libera cada orden en SAP (como SE09 → Liberar). La importación en QA y PRD la hace Basis en STMS — confírmala en la pestaña <strong>Pipeline Dev → QA → Prod</strong>.</>
                  : <>Releases each request in SAP (like SE09 → Release). Importing into QA and PRD is done by Basis in STMS — confirm it in the <strong>Dev → QA → Prod Pipeline</strong> tab.</>}
              </div>

              <div className="flex justify-between text-xs text-gray-500 dark:text-white/40 mb-1.5">
                <span>{L('Progress', 'Progreso')}</span>
                <span>{requests.filter(r => r.released_at).length} / {totalCount} {L('released', 'liberadas')}</span>
              </div>
              <div className="w-full bg-gray-100 dark:bg-white/10 rounded-full h-2 mb-2">
                <div className="bg-green-500 h-2 rounded-full transition-all"
                  style={{ width: totalCount ? `${Math.round(requests.filter(r => r.released_at).length / totalCount * 100)}%` : '0%' }} />
              </div>

              {pkgCheckCaseIds.map(cid => (
                <PackageCheckCard key={cid} env={releaseEnv} caseId={cid} settings={settings} ssCtx={ssCtx}
                  suffix={pkgCheckCaseIds.length > 1 ? (projectCases.find(c => c.id === cid)?.title ?? cid) : undefined} />
              ))}
              <TrToggleRow label={L('Stop on Error', 'Detener si hay error')} desc={L('Stop if a release fails', 'Detener si falla una liberación')} value={stopOnError} onChange={setStopOnError} />

              <button onClick={runImport} disabled={!canRelease || requests.length === 0 || requests.every(r => r.released_at) || !releaseEnv}
                className="flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-green-600 hover:bg-green-700 text-white rounded-xl disabled:opacity-50 transition-colors">
                <Play size={14} />{L('Release in SAP', 'Liberar en SAP')}
              </button>

              {totalCount > 0 && (
                <div className="space-y-2">
                  <TrSectionLabel>{L('Queue · customizing → workbench', 'Cola · customizing → workbench')}</TrSectionLabel>
                  {ordered.map((req, i) => (
                    <TrRequestRow key={req.id} req={req} i={i} showStatus
                      importStates={importStates} caseId={caseId} projectCases={projectCases}
                      onDelete={deleteRequest} />
                  ))}
                </div>
              )}

              <TrStepNav prev={4} next={6} onStep={setTrStep} nextLabel={L('See Results →', 'Ver resultados →')} />
            </TrPanel>
          )}

          {/* ── Step 6: Results ────────────────────────────────── */}
          {trStep === 6 && (
            <TrPanel icon={<CheckCircle2 size={15} />} title={L('Results', 'Resultados')}
              sub={doneCount > 0 ? `${L('Last import', 'Última importación')} ${new Date(requests.find(r => r.applied_at)?.applied_at ?? Date.now()).toLocaleString()}` : L('No imports run yet', 'Aún no se ha ejecutado ninguna importación')}>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  { label: L('Total', 'Total'),      value: totalCount,  color: 'text-blue-600 dark:text-blue-400' },
                  { label: L('Done', 'Hechas'),       value: doneCount,   color: 'text-green-600 dark:text-green-400' },
                  { label: L('Errors', 'Errores'),     value: errorCount,  color: errorCount > 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-white/30' },
                  { label: L('% Complete', '% Completado'), value: totalCount ? `${Math.round(doneCount / totalCount * 100)}%` : '—', color: 'text-blue-600 dark:text-blue-400' },
                ].map(s => (
                  <div key={s.label} className="rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5 p-3 text-center">
                    <p className={`text-2xl font-bold tabular-nums ${s.color}`}>{s.value}</p>
                    <p className="text-[10px] font-semibold text-gray-500 dark:text-white/40 uppercase tracking-wide mt-0.5">{s.label}</p>
                  </div>
                ))}
              </div>

              {requests.filter(r => r.status === 'done').length > 0 && (
                <>
                  <TrSectionLabel>{L('Completed', 'Completadas')} ({doneCount})</TrSectionLabel>
                  <div className="space-y-1.5">
                    {requests.filter(r => r.status === 'done').map(req => (
                      <div key={req.id} className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-green-500/30 bg-green-500/10">
                        <CheckCircle2 size={12} className="text-green-600 dark:text-green-400 flex-shrink-0" />
                        <span className="font-mono text-xs font-semibold text-gray-900 dark:text-white flex-shrink-0">{req.request_number}</span>
                        <span className="text-xs text-gray-600 dark:text-white/50 truncate flex-1">{req.description}</span>
                        <span className="text-[10px] text-gray-400 dark:text-white/25 flex-shrink-0">{req.applied_at ? new Date(req.applied_at).toLocaleDateString() : ''}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {errorCount > 0 && (
                <>
                  <TrSectionLabel>{L('Errors', 'Errores')} ({errorCount})</TrSectionLabel>
                  <div className="space-y-1.5">
                    {requests.filter(r => r.status === 'error').map(req => (
                      <div key={req.id} className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-red-500/30 bg-red-500/10">
                        <XCircle size={12} className="text-red-600 dark:text-red-400 flex-shrink-0" />
                        <span className="font-mono text-xs font-semibold text-gray-900 dark:text-white flex-shrink-0">{req.request_number}</span>
                        <span className="text-xs text-gray-600 dark:text-white/50 truncate flex-1">{req.import_log?.slice(0, 80)}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}

              <TrStepNav prev={5} next={7} onStep={setTrStep} nextLabel={L('View Logs →', 'Ver logs →')} />
            </TrPanel>
          )}

          {/* ── Step 7: Logs ───────────────────────────────────── */}
          {trStep === 7 && (
            <TrPanel icon={<FileText size={15} />} title={L('Import Logs', 'Logs de importación')}
              sub={L('Platform events and CTS response detail', 'Eventos de la plataforma y detalle de la respuesta CTS')}>

              <div className="flex gap-0 border-b border-gray-200 dark:border-white/10 -mt-2 mb-4">
                {[['platform', L('Import Log', 'Log de importación')], ['detail', L('CTS Response', 'Respuesta CTS')]].map(([key, label]) => (
                  <button key={key} onClick={() => setLogTab(key)}
                    className={`px-4 py-2 text-xs font-semibold border-b-2 transition-colors -mb-px
                      ${logTab === key ? 'border-blue-500 text-blue-600 dark:text-blue-400' : 'border-transparent text-gray-500 dark:text-white/30 hover:text-gray-700 dark:hover:text-white/60'}`}>
                    {label}
                  </button>
                ))}
              </div>

              {logTab === 'platform' && (
                requests.filter(r => r.import_log || importStates[r.id]?.log?.length).length === 0
                  ? <p className="text-sm text-gray-500 dark:text-white/40 text-center py-6">{L('No import events yet.', 'Aún no hay eventos de importación.')}</p>
                  : (
                    <div className="space-y-1 font-mono text-xs max-h-80 overflow-y-auto">
                      {requests.filter(r => r.import_log || importStates[r.id]?.log?.length).map(req => {
                        const log = importStates[req.id]?.log ?? [req.import_log];
                        return (
                          <div key={req.id} className="py-1.5 px-2 rounded hover:bg-gray-50 dark:hover:bg-white/5">
                            <span className={`font-bold mr-2 ${req.status === 'done' ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                              {req.status === 'done' ? ' OK ' : 'ERR'}
                            </span>
                            <span className="text-blue-600 dark:text-blue-400">{req.request_number}</span>
                            <span className="text-gray-500 dark:text-white/40 ml-2">{log.filter(Boolean).join(' · ')}</span>
                          </div>
                        );
                      })}
                    </div>
                  )
              )}

              {logTab === 'detail' && (
                requests.filter(r => r.import_result).length === 0
                  ? <p className="text-sm text-gray-500 dark:text-white/40 text-center py-6">{L('No CTS response data yet.', 'Aún no hay datos de respuesta CTS.')}</p>
                  : (
                    <div className="space-y-3 max-h-80 overflow-y-auto">
                      {requests.filter(r => r.import_result).map(req => (
                        <div key={req.id} className="rounded-xl border border-gray-200 dark:border-white/10 overflow-hidden">
                          <div className="px-3 py-2 bg-gray-50 dark:bg-white/5 border-b border-gray-200 dark:border-white/10 flex justify-between items-center">
                            <span className="font-mono text-xs font-semibold text-gray-700 dark:text-white/70">{req.request_number}</span>
                            <span className={`text-[10px] font-semibold ${req.status === 'done' ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                              HTTP {req.import_result?.status}
                            </span>
                          </div>
                          <pre className="px-3 py-2 text-[10px] text-gray-600 dark:text-white/50 font-mono whitespace-pre-wrap max-h-32 overflow-y-auto">
                            {req.import_result?.body ?? '—'}
                          </pre>
                        </div>
                      ))}
                    </div>
                  )
              )}

              <TrStepNav prev={6} onStep={setTrStep} />
            </TrPanel>
          )}
        </>
      )}

      {/* ══ Dev → QA → Prod Pipeline ══════════════════════════ */}
      {tabMode === 'pipeline' && (() => {
        const sorted = [...requests].sort((a, b) => {
          const typeOrd = { customizing: 0, workbench: 1 };
          return (typeOrd[a.request_type] ?? 1) - (typeOrd[b.request_type] ?? 1) || (a.seq_order ?? 0) - (b.seq_order ?? 0);
        });
        const released   = sorted.filter(r => r.released_at);
        const inQa       = sorted.filter(r => r.qa_imported_at);
        const inPrd      = sorted.filter(r => r.prd_imported_at);
        const running    = Object.values(importStates).some(st => st?.status === 'importing');
        const fmtAt = d => d ? new Date(d).toLocaleString() : '';
        const STAGES = [
          { key: 'dev', label: L('Development', 'Desarrollo'), short: 'DEV', tone: 'blue',
            help: L(`Release each request in ${releaseEnv?.name ?? 'the case SAP system'} (like SE09 → Release).`, `Libera cada orden en ${releaseEnv?.name ?? 'el sistema SAP del caso'} (como SE09 → Liberar).`),
            done: r => !!r.released_at, at: r => r.released_at, ready: () => true },
          { key: 'qa', label: L('Quality', 'Calidad'), short: 'QAS', tone: 'amber',
            help: L('Basis imports the released requests into QA (STMS). Confirm here once they are imported.', 'Basis importa las órdenes liberadas en QA (STMS). Confírmalo aquí cuando estén importadas.'),
            done: r => !!r.qa_imported_at, at: r => r.qa_imported_at, ready: r => !!r.released_at },
          { key: 'prd', label: L('Production', 'Producción'), short: 'PRD', tone: 'green',
            help: L('After QA tests, Basis imports into Production (STMS). Confirm here once imported.', 'Tras las pruebas en QA, Basis importa en Producción (STMS). Confírmalo aquí cuando esté importado.'),
            done: r => !!r.prd_imported_at, at: r => r.prd_imported_at, ready: r => !!r.qa_imported_at },
        ];
        const TONE = {
          blue:  'border-blue-500/30 bg-blue-500/5 text-blue-700 dark:text-blue-300',
          amber: 'border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-300',
          green: 'border-green-500/30 bg-green-500/5 text-green-700 dark:text-green-300',
        };
        return (
          <div className="space-y-4">
            <div className="bg-white dark:bg-gray-900/60 rounded-2xl border border-gray-200 dark:border-white/10 p-4">
              <div className="flex items-center gap-2 mb-1">
                <Play size={14} className="text-emerald-600 dark:text-emerald-400" />
                <span className="font-bold text-gray-900 dark:text-white text-sm">{L('Transport Pipeline', 'Pipeline de transporte')}</span>
              </div>
              <p className="text-xs text-gray-500 dark:text-white/40">
                {L('Release in DEV from here; imports into QA and PRD are done by Basis in STMS and confirmed here. The "Transport completed in QA" gate uses the QA confirmation.', 'Libera en DEV desde aquí; las importaciones en QA y PRD las hace Basis en STMS y se confirman aquí. La compuerta "Transporte completado en QA" usa la confirmación de QA.')}
              </p>
            </div>

            {pkgCheckCaseIds.map(cid => (
              <PackageCheckCard key={cid} env={releaseEnv} caseId={cid} settings={settings} ssCtx={ssCtx}
                suffix={pkgCheckCaseIds.length > 1 ? (projectCases.find(c => c.id === cid)?.title ?? cid) : undefined} />
            ))}
            {sorted.length === 0 ? (
              <p className="text-sm text-gray-500 dark:text-white/40 text-center py-6">{lang === 'es' ? `Aún no hay órdenes de transporte para ${caseId ? 'este caso' : 'este proyecto'}.` : `No transport requests for this ${caseId ? 'case' : 'project'} yet.`}</p>
            ) : STAGES.map((stage, idx) => {
              const doneN = sorted.filter(stage.done).length;
              const pending = sorted.filter(r => !stage.done(r) && stage.ready(r));
              const complete = doneN === sorted.length;
              return (
                <div key={stage.key} className={`rounded-2xl border overflow-hidden ${TONE[stage.tone]}`}>
                  <div className="px-4 py-3 border-b border-gray-200 dark:border-white/10 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center font-bold text-sm border border-current/30">
                      {complete ? <Check size={16} /> : idx + 1}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-gray-900 dark:text-white text-sm">{stage.label}</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-current/30">{stage.short}</span>
                        <span className="text-[10px] text-gray-500 dark:text-white/40">{doneN} / {sorted.length} {stage.key === 'dev' ? L('released', 'liberadas') : L('imported', 'importadas')}</span>
                      </div>
                      <p className="text-[11px] text-gray-500 dark:text-white/40 mt-0.5">{stage.help}</p>
                    </div>
                  </div>
                  <div className="px-4 py-2 space-y-1.5 bg-white/60 dark:bg-transparent">
                    {sorted.map(req => {
                      const st = importStates[req.id];
                      const isDone = stage.done(req);
                      const canAct = !isDone && stage.ready(req);
                      return (
                        <div key={req.id} className="py-1.5 border-b border-gray-100 dark:border-white/5 last:border-0">
                          <div className="flex items-center gap-2">
                            <span className={`w-3 h-3 rounded-full flex-shrink-0 ${isDone ? 'bg-green-500' : canAct ? 'bg-amber-400' : 'bg-gray-200 dark:bg-white/15'}`} />
                            <span className="font-mono text-xs text-gray-800 dark:text-white/80">{req.request_number}</span>
                            <span className="text-[10px] text-gray-500 dark:text-white/30">{req.request_type}</span>
                            {req.description && <span className="text-[10px] text-gray-500 dark:text-white/30 truncate flex-1">{req.description}</span>}
                            <span className="ml-auto flex-shrink-0 text-[10px]">
                              {isDone
                                ? <span className="text-green-700 dark:text-green-400 font-semibold" title={fmtAt(stage.at(req))}>✓ {fmtAt(stage.at(req))}</span>
                                : stage.key === 'dev'
                                  ? <button disabled={!canRelease || !releaseEnv || running} onClick={async () => { await releaseOne(req); await loadRequests(); }}
                                      className="px-2 py-0.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-40">
                                      {st?.status === 'importing' ? L('Releasing…', 'Liberando…') : L('Release', 'Liberar')}
                                    </button>
                                  : canAct && canConfirmImports
                                    ? <button onClick={() => markImported([req], stage.key)}
                                        className="px-2 py-0.5 rounded-lg border border-current/40 font-semibold hover:bg-black/5 dark:hover:bg-white/10">{L('Mark imported', 'Marcar importada')}</button>
                                    : <span className="text-gray-400 dark:text-white/25">{L('waiting for', 'esperando')} {STAGES[idx - 1].short}</span>}
                              {isDone && stage.key !== 'dev' && canConfirmImports && (
                                <button onClick={() => markImported([req], stage.key, false)} title={L('Undo', 'Deshacer')}
                                  className="ml-1.5 text-gray-400 hover:text-gray-700 dark:hover:text-white/70">↺</button>
                              )}
                            </span>
                          </div>
                          {stage.key === 'dev' && (st?.log?.length || req.release_log) && !isDone && (
                            <pre className="mt-1 ml-5 text-[10px] font-mono whitespace-pre-wrap text-red-700 dark:text-red-300">{(st?.log ?? String(req.release_log ?? '').split('\n')).join('\n')}</pre>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {pending.length > 1 && (
                    <div className="px-4 pb-3 pt-1">
                      {stage.key === 'dev'
                        ? <button onClick={runImport} disabled={!canRelease || !releaseEnv || running}
                            className="w-full py-2 text-xs font-semibold rounded-xl text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 flex items-center justify-center gap-1.5">
                            {running ? <><Loader2 size={11} className="animate-spin" />{L('Releasing…', 'Liberando…')}</> : <><Play size={11} />{L(`Release all ${pending.length} in SAP`, `Liberar las ${pending.length} en SAP`)}</>}
                          </button>
                        : canConfirmImports && <button onClick={() => markImported(pending, stage.key)}
                            className="w-full py-2 text-xs font-semibold rounded-xl border border-current/40 hover:bg-black/5 dark:hover:bg-white/10">
                            {L(`Mark all ${pending.length} imported in ${stage.short}`, `Marcar las ${pending.length} como importadas en ${stage.short}`)}
                          </button>}
                    </div>
                  )}
                  {stage.key === 'dev' && !releaseEnv && (
                    <p className="px-4 pb-3 text-[11px] text-amber-700 dark:text-amber-300">{lang === 'es' ? `No hay ningún entorno SAP configurado para ${caseId ? 'este caso' : 'este proyecto'}.` : `No SAP environment configured for this ${caseId ? 'case' : 'project'}.`}</p>
                  )}
                </div>
              );
            })}

            {sorted.length > 0 && inPrd.length === sorted.length && (
              <div className="bg-green-500/10 border border-green-500/30 rounded-2xl p-4 flex items-center gap-3">
                <CheckCircle2 size={20} className="text-green-600 dark:text-green-400 flex-shrink-0" />
                <div>
                  <p className="text-sm font-bold text-green-700 dark:text-green-300">{L('Pipeline complete', 'Pipeline completado')}</p>
                  <p className="text-xs text-green-700/70 dark:text-green-400/70">{lang === 'es'
                    ? (sorted.length > 1 ? `Las ${sorted.length} órdenes se liberaron e importaron en QA y Producción.` : `La orden se liberó e importó en QA y Producción.`)
                    : `All ${sorted.length} request${sorted.length > 1 ? 's were' : ' was'} released and imported into QA and Production.`}</p>
                </div>
              </div>
            )}
            {released.length > 0 && inQa.length === 0 && (
              <p className="text-[11px] text-gray-500 dark:text-white/40">{L('Released requests can be imported into QA by Basis (STMS → Import queue of the QA system).', 'Basis puede importar las órdenes liberadas en QA (STMS → cola de importación del sistema QA).')}</p>
            )}
          </div>
        );
      })()}

      {/* ══ BCset & Building Blocks ════════════════════════════ */}
      {tabMode === 'bcset' && (
        <>
          <BpStepper step={bpStep} onStep={setBpStep} />

          {/* ── Step 1: Packages ───────────────────────────────── */}
          {bpStep === 1 && (
            <BpPanel icon={<Package size={15} />} title={L('BCset & Building Block Packages', 'Paquetes BCset y Building Block')}
              sub={lang === 'es' ? `${bpTotal} paquete${bpTotal !== 1 ? 's' : ''} · añade los BCsets o building blocks que ya tiene tu cliente` : `${bpTotal} package${bpTotal !== 1 ? 's' : ''} · add the BCsets or building blocks your customer already has`}>

              <div className="p-3 rounded-xl bg-violet-500/10 border border-violet-500/30 text-xs text-violet-700 dark:text-violet-300 space-y-1">
                <p className="font-semibold flex items-center gap-1.5"><Sparkles size={11} />{L('What are BCsets?', '¿Qué son los BCsets?')}</p>
                {lang === 'es'
                  ? <p>Los BCsets (Business Configuration Sets) son paquetes SAP que activan grupos de ajustes de customizing en un solo paso con la transacción <strong>SCPR20</strong>. Los Building Blocks son plantillas de configuración predefinidas. Añade los tuyos aquí para seguirlos y activarlos.</p>
                  : <p>BCsets (Business Configuration Sets) are SAP packages that activate groups of customizing settings in one step via transaction <strong>SCPR20</strong>. Building Blocks are predefined configuration templates. Add yours here to track and activate them.</p>}
              </div>

              {/* Add form */}
              <div className="flex gap-2 flex-wrap">
                <input value={bpNewName} onChange={e => setBpNewName(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && bpAddSingle()}
                  placeholder="SAP_FI_TAXA_GL_001"
                  className="border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm font-mono bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-white/25 focus:outline-none focus:ring-2 focus:ring-violet-400 w-48" />
                <input value={bpNewDesc} onChange={e => setBpNewDesc(e.target.value)}
                  placeholder={L('Description (optional)', 'Descripción (opcional)')}
                  className="flex-1 min-w-[140px] border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-white/25 focus:outline-none focus:ring-2 focus:ring-violet-400" />
                <select value={bpNewType} onChange={e => setBpNewType(e.target.value)}
                  className="border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-400">
                  <option value="bcset">BCset</option>
                  <option value="building_block">Building Block</option>
                </select>
                <select value={bpNewSysType} onChange={e => setBpNewSysType(e.target.value)}
                  className="border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-400">
                  <option value="ecc">SAP ECC</option>
                  <option value="s4_onprem">S/4HANA On-Prem</option>
                  <option value="s4_cloud">S/4HANA Cloud</option>
                </select>
                <button onClick={bpAddSingle} disabled={!bpNewName.trim()}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-violet-600 hover:bg-violet-700 text-white rounded-lg disabled:opacity-50 transition-colors">
                  <Plus size={12} />{L('Add', 'Añadir')}
                </button>
                <button onClick={() => setBpShowBulk(p => !p)}
                  className="px-3 py-2 text-xs font-semibold border border-gray-300 dark:border-white/15 rounded-lg text-gray-600 dark:text-white/50 hover:bg-gray-50 dark:hover:bg-white/5 transition-colors">
                  {L('Bulk', 'En lote')}
                </button>
              </div>

              {/* Bulk add */}
              {bpShowBulk && (
                <div className="space-y-2">
                  <p className="text-xs text-gray-500 dark:text-white/40">{L('One BCset or Building Block name per line. Optionally add a description after a space.', 'Un nombre de BCset o Building Block por línea. Opcionalmente añade una descripción después de un espacio.')}</p>
                  <textarea value={bpBulkText} onChange={e => setBpBulkText(e.target.value)} rows={4}
                    placeholder={"SAP_FI_TAXA_GL_001 Tax GL config\nSAP_CO_KKAL_001 Cost center accounting\nSAP_HR_PAY_001"}
                    className="w-full border border-gray-300 dark:border-white/15 rounded-lg px-3 py-2 text-sm font-mono bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-white/25 focus:outline-none focus:ring-2 focus:ring-violet-400 resize-none" />
                  <div className="flex gap-2 items-center">
                    <select value={bpNewType} onChange={e => setBpNewType(e.target.value)}
                      className="border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-400">
                      <option value="bcset">BCset</option>
                      <option value="building_block">Building Block</option>
                    </select>
                    <button onClick={bpAddBulk} disabled={!bpBulkText.trim()}
                      className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-violet-600 hover:bg-violet-700 text-white rounded-lg disabled:opacity-50 transition-colors">
                      <Plus size={12} />{L('Add', 'Añadir')} {bpBulkText.split('\n').filter(l => l.trim()).length} {L('packages', 'paquetes')}
                    </button>
                  </div>
                </div>
              )}

              {/* Package list */}
              {bpPackages.length === 0 ? (
                <div className="text-center py-8 text-sm text-gray-500 dark:text-white/30">{L('No packages yet. Add BCsets or Building Blocks above.', 'Aún no hay paquetes. Añade BCsets o Building Blocks arriba.')}</div>
              ) : (
                <>
                  <TrSectionLabel>{bpTotal} {lang === 'es' ? `paquete${bpTotal !== 1 ? 's' : ''}` : `package${bpTotal !== 1 ? 's' : ''}`}</TrSectionLabel>
                  <div className="space-y-2">
                    {bpPackages.map(pkg => {
                      const meta = BP_TYPE_META[pkg.type] ?? BP_TYPE_META.bcset;
                      return (
                        <div key={pkg.id} className={`rounded-xl border ${meta.border} bg-gray-50 dark:bg-white/5 overflow-hidden`}>
                          <div className="flex items-center gap-2.5 px-3 py-2.5">
                            <div className="flex-1 min-w-0">
                              <div className="font-mono text-sm font-semibold text-gray-900 dark:text-white truncate">{pkg.name}</div>
                              {pkg.description && <div className="text-xs text-gray-600 dark:text-white/50 truncate">{pkg.description}</div>}
                            </div>
                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded flex-shrink-0 ${meta.color}`}>{meta.label}</span>
                            <span className="text-[10px] text-gray-500 dark:text-white/30 flex-shrink-0">{SYS_TYPE_LABELS[pkg.system_type] ?? pkg.system_type}</span>
                            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full flex-shrink-0 ${
                              pkg.status === 'done'    ? 'bg-green-500/20 text-green-700 dark:text-green-300' :
                              pkg.status === 'error'   ? 'bg-red-500/20 text-red-700 dark:text-red-300' :
                                                         'bg-gray-100 dark:bg-white/10 text-gray-500 dark:text-white/40'
                            }`}>{statusLabel(pkg.status, lang)}</span>
                            <button onClick={() => bpDelete(pkg.id)} className="text-gray-400 dark:text-white/20 hover:text-red-400 flex-shrink-0 transition-colors"><Trash2 size={12} /></button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              <BpStepNav next={2} onStep={setBpStep} nextLabel={L('Set Up Activation →', 'Configurar activación →')} />
            </BpPanel>
          )}

          {/* ── Step 2: Activate ───────────────────────────────── */}
          {bpStep === 2 && (
            <BpPanel icon={<Zap size={15} />} title={L('Activation', 'Activación')}
              sub={L('Generate activation script or send directly to SAP', 'Genera el script de activación o envíalo directamente a SAP')}>

              {/* Activation mode */}
              <div>
                <TrSectionLabel>{L('Activation Mode', 'Modo de activación')}</TrSectionLabel>
                <div className="flex gap-2">
                  {[['U', L('Update — keep existing values, add missing', 'Actualizar — mantiene los valores existentes, añade los que faltan')], ['O', L('Overwrite — replace all values', 'Sobrescribir — reemplaza todos los valores')]].map(([val, lbl]) => (
                    <button key={val} onClick={() => setBpActivateMode(val)}
                      className={`flex-1 py-2.5 px-3 text-xs font-semibold rounded-lg border transition-all text-left
                        ${bpActivateMode === val ? 'border-violet-500 bg-violet-500/20 text-violet-700 dark:text-violet-300' : 'border-gray-300 dark:border-white/15 text-gray-500 dark:text-white/40 hover:border-gray-400 dark:hover:border-white/25'}`}>
                      <span className="font-mono font-bold">{val}</span> — {lbl.split(' — ')[1]}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-gray-500 dark:text-white/30 mt-2">
                  <strong className="text-gray-600 dark:text-white/50">{L('U (Update):', 'U (Actualizar):')}</strong> {L('adds missing values, skips already-set ones — safe for incremental activation.', 'añade los valores que faltan y omite los ya definidos — seguro para una activación incremental.')}<br />
                  <strong className="text-gray-600 dark:text-white/50">{L('O (Overwrite):', 'O (Sobrescribir):')}</strong> {L('replaces all values — use with care, may overwrite customer customizing.', 'reemplaza todos los valores — úsalo con cuidado, puede sobrescribir el customizing del cliente.')}
                </p>
              </div>

              {/* Target environment (for direct upload) */}
              {sapEnvironments.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-gray-600 dark:text-white/50 mb-1.5">{L('Target Environment (for ADT upload)', 'Entorno destino (para subir por ADT)')}</label>
                  <select value={bpActivateEnvId} onChange={e => setBpActivateEnvId(e.target.value)}
                    className="w-full border border-gray-300 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-400">
                    <option value="">{L('— Select environment —', '— Selecciona entorno —')}</option>
                    {sapEnvironments.map(e => <option key={e.id} value={e.id}>{e.name ?? e.host} ({e.type ?? L('unknown', 'desconocido')})</option>)}
                  </select>
                </div>
              )}

              {/* S/4 Cloud info */}
              {isCloud && (
                <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/30 text-xs text-blue-700 dark:text-blue-300 space-y-1">
                  <p className="font-semibold">S/4HANA Cloud — Central Business Configuration (CBC)</p>
                  {lang === 'es'
                    ? <p>Los BCsets no existen en S/4HANA Cloud. Usa <strong>Central Business Configuration</strong> para activar los scope items. El script de activación de abajo incluirá notas para los paquetes cloud.</p>
                    : <p>BCsets don't exist in S/4HANA Cloud. Use <strong>Central Business Configuration</strong> to activate scope items. The activation script below will include notes for cloud packages.</p>}
                </div>
              )}

              {/* Generate script */}
              <div className="space-y-3">
                <TrSectionLabel>{L('ABAP Activation Script', 'Script de activación ABAP')}</TrSectionLabel>
                <div className="p-3 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 text-xs text-gray-500 dark:text-white/40 space-y-1">
                  <p>{L('The script calls', 'El script llama a')} <code className="text-violet-700 dark:text-violet-300">SCPR_ACTIVATE_IN_CLIENT</code> {L('for each BCset in your list.', 'para cada BCset de tu lista.')}</p>
                  <p>{L('Run it in', 'Ejecútalo en')} <strong className="text-gray-600 dark:text-white/60">SE38</strong> {L('or upload it via ADT below.', 'o súbelo por ADT abajo.')}</p>
                </div>

                <div className="flex gap-2 flex-wrap">
                  <button onClick={bpGenScript}
                    className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-violet-600 hover:bg-violet-700 text-white rounded-lg transition-colors">
                    <Sparkles size={12} />{L('Generate Script', 'Generar script')}
                  </button>
                  {bpScript && (
                    <button onClick={bpCopyScript}
                      className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-violet-500/40 text-violet-700 dark:text-violet-300 hover:bg-violet-500/10 rounded-lg transition-colors">
                      {bpScriptCopied ? <Check size={12} /> : <Copy size={12} />}
                      {bpScriptCopied ? L('Copied!', '¡Copiado!') : L('Copy Script', 'Copiar script')}
                    </button>
                  )}
                  {bpScript && sapEnvironments.length > 0 && (
                    <button onClick={bpUploadToSap} disabled={bpUploading}
                      className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white rounded-lg disabled:opacity-50 transition-colors">
                      {bpUploading ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
                      {bpUploading ? L('Uploading…', 'Subiendo…') : L('Upload to SAP via ADT', 'Subir a SAP por ADT')}
                    </button>
                  )}
                </div>

                {bpUploadResult && (
                  <div className={`flex items-start gap-2 p-3 rounded-xl text-xs border ${bpUploadResult.ok ? 'bg-green-500/10 border-green-500/30 text-green-700 dark:text-green-300' : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'}`}>
                    {bpUploadResult.ok ? <CheckCircle2 size={12} className="flex-shrink-0 mt-0.5" /> : <XCircle size={12} className="flex-shrink-0 mt-0.5" />}
                    {bpUploadResult.msg}
                  </div>
                )}

                {bpScript && (
                  <pre className="text-xs text-violet-800 dark:text-violet-200 font-mono leading-relaxed whitespace-pre-wrap bg-gray-100 dark:bg-black/30 border border-violet-500/20 rounded-xl p-4 max-h-72 overflow-y-auto">
                    {bpScript}
                  </pre>
                )}
              </div>

              {/* Manual tracking */}
              {bpPackages.length > 0 && (
                <div className="space-y-2">
                  <TrSectionLabel>{L('Track activation status manually', 'Seguimiento manual del estado de activación')}</TrSectionLabel>
                  {bpPackages.map(pkg => {
                    const meta = BP_TYPE_META[pkg.type] ?? BP_TYPE_META.bcset;
                    return (
                      <div key={pkg.id} className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border ${meta.border} bg-gray-50 dark:bg-white/5`}>
                        <div className="flex-1 min-w-0">
                          <div className="font-mono text-xs font-semibold text-gray-900 dark:text-white truncate">{pkg.name}</div>
                          {pkg.description && <div className="text-[10px] text-gray-500 dark:text-white/40 truncate">{pkg.description}</div>}
                        </div>
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded flex-shrink-0 ${meta.color}`}>{meta.label}</span>
                        <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full flex-shrink-0 ${
                          pkg.status === 'done'  ? 'bg-green-500/20 text-green-700 dark:text-green-300' :
                          pkg.status === 'error' ? 'bg-red-500/20 text-red-700 dark:text-red-300' :
                                                   'bg-gray-100 dark:bg-white/10 text-gray-500 dark:text-white/40'
                        }`}>{statusLabel(pkg.status, lang)}</span>
                        <div className="flex gap-1 flex-shrink-0">
                          <button onClick={() => bpMarkDone(pkg.id)} title={L('Mark as activated', 'Marcar como activado')}
                            className="w-6 h-6 rounded flex items-center justify-center text-green-500/60 hover:bg-green-500/20 hover:text-green-400 transition-colors">
                            <Check size={11} />
                          </button>
                          <button onClick={() => bpMarkError(pkg.id)} title={L('Mark as error', 'Marcar como error')}
                            className="w-6 h-6 rounded flex items-center justify-center text-red-500/60 hover:bg-red-500/20 hover:text-red-400 transition-colors">
                            <XCircle size={11} />
                          </button>
                          <button onClick={() => bpMarkPending(pkg.id)} title={L('Reset to pending', 'Volver a pendiente')}
                            className="w-6 h-6 rounded flex items-center justify-center text-gray-400 dark:text-white/20 hover:bg-gray-100 dark:hover:bg-white/10 hover:text-gray-700 dark:hover:text-white/50 transition-colors">
                            ↺
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <BpStepNav prev={1} next={3} onStep={setBpStep} nextLabel={L('View Results →', 'Ver resultados →')} />
            </BpPanel>
          )}

          {/* ── Step 3: Results ────────────────────────────────── */}
          {bpStep === 3 && (
            <BpPanel icon={<CheckCircle2 size={15} />} title={L('Activation Results', 'Resultados de la activación')}
              sub={bpDone > 0 ? L(`${bpDone} of ${bpTotal} activated`, `${bpDone} de ${bpTotal} activados`) : L('No activations recorded yet', 'Aún no hay activaciones registradas')}>

              <div className="grid grid-cols-3 gap-3">
                {[
                  { label: L('Total', 'Total'),    value: bpTotal,  color: 'text-violet-600 dark:text-violet-400' },
                  { label: L('Activated', 'Activados'), value: bpDone,   color: 'text-green-600 dark:text-green-400' },
                  { label: L('Errors', 'Errores'),   value: bpErrors, color: bpErrors > 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-white/30' },
                ].map(s => (
                  <div key={s.label} className="rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5 p-3 text-center">
                    <p className={`text-2xl font-bold tabular-nums ${s.color}`}>{s.value}</p>
                    <p className="text-[10px] font-semibold text-gray-500 dark:text-white/40 uppercase tracking-wide mt-0.5">{s.label}</p>
                  </div>
                ))}
              </div>

              {bpTotal > 0 && (
                <>
                  {bpDone > 0 && (
                    <>
                      <TrSectionLabel>{L('Activated', 'Activados')} ({bpDone})</TrSectionLabel>
                      <div className="space-y-1.5">
                        {bpPackages.filter(p => p.status === 'done').map(pkg => (
                          <div key={pkg.id} className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-green-500/30 bg-green-500/10">
                            <CheckCircle2 size={12} className="text-green-600 dark:text-green-400 flex-shrink-0" />
                            <span className="font-mono text-xs font-semibold text-gray-900 dark:text-white flex-shrink-0">{pkg.name}</span>
                            {pkg.description && <span className="text-xs text-gray-600 dark:text-white/50 truncate flex-1">{pkg.description}</span>}
                            <span className="text-[10px] text-gray-400 dark:text-white/25 flex-shrink-0">{pkg.activated_at ? new Date(pkg.activated_at).toLocaleDateString() : ''}</span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}

                  {bpErrors > 0 && (
                    <>
                      <TrSectionLabel>{L('Errors', 'Errores')} ({bpErrors})</TrSectionLabel>
                      <div className="space-y-1.5">
                        {bpPackages.filter(p => p.status === 'error').map(pkg => (
                          <div key={pkg.id} className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-red-500/30 bg-red-500/10">
                            <XCircle size={12} className="text-red-600 dark:text-red-400 flex-shrink-0" />
                            <span className="font-mono text-xs font-semibold text-gray-900 dark:text-white flex-shrink-0">{pkg.name}</span>
                            {pkg.description && <span className="text-xs text-gray-600 dark:text-white/50 truncate flex-1">{pkg.description}</span>}
                          </div>
                        ))}
                      </div>
                    </>
                  )}

                  {bpPackages.filter(p => p.status === 'pending').length > 0 && (
                    <>
                      <TrSectionLabel>{L('Pending', 'Pendientes')} ({bpPackages.filter(p => p.status === 'pending').length})</TrSectionLabel>
                      <div className="space-y-1.5">
                        {bpPackages.filter(p => p.status === 'pending').map(pkg => (
                          <div key={pkg.id} className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5">
                            <span className="w-3 h-3 rounded-full border border-gray-400 dark:border-white/30 flex-shrink-0" />
                            <span className="font-mono text-xs font-semibold text-gray-600 dark:text-white/60 flex-shrink-0">{pkg.name}</span>
                            {pkg.description && <span className="text-xs text-gray-500 dark:text-white/30 truncate flex-1">{pkg.description}</span>}
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </>
              )}

              <BpStepNav prev={2} onStep={setBpStep} />
            </BpPanel>
          )}
        </>
      )}
    </div>
  );
}
