import { AlertTriangle as _LAlertTriangle } from "lucide-react";
import { isBcObject, bcWizardValues, bcWizardText } from '../lib/bcWizard.js';
import { Ico } from "./Ico.jsx";
import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import mcpScript from '../../sap-mcp-server/index.js?raw';
import {
  Activity, AlertTriangle, ArrowRight, Check, CheckCircle2, ChevronDown, ChevronRight,
  Clock, Code2, Copy, Eye, FileCode2, FileText, FolderOpen, History, LayoutGrid, Loader2,
  Link2, Mail, MessageSquare, RefreshCw, RotateCcw, Circle, ListChecks,
  Laptop, Lock, Monitor, Play, Plus, Save, Settings, Sparkles, Terminal, ThumbsDown, ThumbsUp, Upload, User, X, XCircle, Zap,
  FlaskConical, Search, ClipboardList,
} from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { pendingAutorun, markAutorunStarted, finishAutorun, reportAutorun } from "../lib/analysisAutorun.js";
import { specPackage, specTransportDescription, pickPlanSpec } from "../lib/devPlanBase.js";
import { PIPELINE_OBJECT_TYPE_DEFAULTS, TRANSPORT_ENV_DEFAULTS } from "../lib/sapPipelineDefaults.js";
import { DEFAULT_MODULE_HINTS, UI_LAYER_RULE, uiLayerRule } from "../lib/moduleHints.js";
import { readObjects as readSpecObjects } from "../lib/specHours.js";
import { bridgeAuthHeaders, appAccessToken, resolveVmUrl } from "../lib/bridgeAuth.js";
import { sapHasPassword, sapMcpAuthToken, storeSapEnvPasswords } from "../lib/sapCreds.js";
import { ProjectVpnSelector, projectVpnAction } from "./SapVpnProfiles.jsx";
import { useT } from "../i18n/index.jsx";
import { useAuth } from "../hooks/useAuth.jsx";
import { useDbConnections, useProjectDbConnections } from "../hooks/useCoreHooks.js";
import { usePlanConfig, useSystemSettings, usePermissions } from "../hooks/useSystemSettings.jsx";
import { resolvePolicies, caseValidationScope, isProtectedSapEnv, sapNamingProblems, resolveGate } from "../lib/validationPolicies.js";
import { callClaude, logEvent, notify, notifyManagers, sendEmail, buildEmailHtml, publicAppOrigin } from "../lib/utils.js";
import { generateScenarioTestPlan, createScenarioActivities, checklistFromPlan, storedTestPlan } from "../lib/functionalTestPlan.js";
import { buildMarkdownHtmlDoc } from "../lib/markdownDoc.js";
import { Badge, Spinner } from "../components/ProfileComponents.jsx";
import { Input, Modal, Select, Textarea } from "../components/ui.jsx";
import { fmtDate, fmt } from "../lib/uiUtils.jsx";
import { PackageCheckCard } from "./PackageCheckCard.jsx";
import { EnvUsesCard, EnvUseChecks } from "./SapEnvUses.jsx";
import { envForUse } from "../lib/sapEnvUses.js";
import { getLifecycleStages, withProposalStage } from "../lib/businessConstants.js";
import { useLifecycleTemplates } from "../hooks/useLifecycleHooks.js";
import { loadCustomerDirectory, saveCustomerContacts } from "../lib/customerDirectory.js";
import { CustomerPersonBadges } from "./CustomerPersonBadges.jsx";

function useClientProfile(userId) {
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  const fetchProfile = useCallback(async () => {
    if (!userId) return;
    const { data } = await supabase
      .from("client_profiles")
      .select("*")
      .eq("id", userId)
      .maybeSingle();
    setProfile(data ?? null);
    setLoading(false);
  }, [userId]);

  useEffect(() => { fetchProfile(); }, [fetchProfile]);

  async function updateProfile(updates) {
    const { data: updated, error } = await supabase
      .from("client_profiles")
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq("id", userId)
      .select("id");
    if (error) throw error;
    if (!updated || updated.length === 0) {
      const { error: ie } = await supabase
        .from("client_profiles")
        .insert({ id: userId, ...updates });
      if (ie) throw new Error(`Profile create failed: ${ie.message}`);
    }
    await fetchProfile();
  }

  return { profile, loading, updateProfile, refetch: fetchProfile };
}

// ============================================================
// ABAP CODING STANDARDS
// ============================================================

/** Problem with an object-type prefix: the name it produces breaks the SAP naming rules (or null). */
function prefixNamingProblem(std, objType) {
  const pfx = String((std?.objectTypePrefixes ?? {})[objType] ?? '').trim().toUpperCase();
  if (!pfx) return null;
  const global = std?.namespacePrefix ? `/${String(std.namespacePrefix).toUpperCase()}/` : String(std?.globalPrefix || 'Z').toUpperCase();
  const sample = (/^(Z|Y|\/)/.test(pfx) ? pfx : global + pfx) + 'NAME';
  const probs = sapNamingProblems(objType, sample).filter(p => !/^Too long/.test(p));
  return probs.length ? `${sample}: ${probs[0]}` : null;
}

const ABAP_STANDARDS_DEFAULTS = {
  globalPrefix: 'Z',
  namespacePrefix: '',
  objectTypePrefixes: {
    program: 'R_', class: 'CL_', interface: 'IF_',
    // Tables: no underscore in position 2 or 3 (SAP rule), so 'T' (ZTNAME), not 'ZT_'.
    function_module: '', table: 'T', enhancement: 'E_', badi: 'BD_', other: '',
  },
  authorId: '',
  headerTemplate:
    `*&---------------------------------------------------------------------*\n` +
    `*& Object  : {object_name}\n` +
    `*& Author  : {author}\n` +
    `*& Date    : {date}\n` +
    `*& TR      : {transport}\n` +
    `*& Desc.   : {description}\n` +
    `*&---------------------------------------------------------------------*`,
  changeLogTemplate: `*& {date} {author} {transport}: {change_description}`,
  changeLogLocation: 'top',
  oldCodeHandling: 'comment_block',
  oldCodeBeginMarker: `*-BEGIN OLD: {transport} {date} {author}`,
  oldCodeEndMarker:   `*-END OLD: {transport}`,
  markNewCode: true,
  newCodeBeginMarker: `*-BEGIN NEW: {transport} {date} {author}`,
  newCodeEndMarker:   `*-END NEW: {transport}`,
  abapVersion: 'modern',
  errorHandling: 'subrc',
  selectStyle: 'into_table',
  localVarNaming: true,
  additionalInstructions: '',
};

// ============================================================
// SAP ADT POLICY — 4-layer configuration system
// ============================================================

// Layer 1: MCP operation rules injected into the generation prompt
const SAP_MCP_RULES_DEFAULTS = `== SAP MCP OPERATION RULES (follow exactly) ==

READ RULES:
- Always call GetProgram/GetClass/GetInterface etc. BEFORE writing to check if the object exists and what it contains.
- Use SearchObject to discover related objects you may need to reference.
- Prefer reading the full object source before modifying any part of it.
- Use pagination (startLine/maxLines) for objects larger than 40KB.

WRITE RULES:
- Never use $TMP package for objects that will be transported — always assign to the correct development package.
- Always provide a meaningful description when creating objects.
- For function modules, always check if the function group exists first; create it if not.
- For classes, create the class first, then add methods — never write a method without the class existing.
- For includes, the include name must follow SAP naming conventions (e.g. ZProgramname_INC).
- After writing, verify the object was created successfully by reading it back.

TRANSPORT RULES:
- Every object assigned to a package other than $TMP MUST have a transport request.
- Group logically related objects into the same transport request.
- Do not mix development and customizing objects in the same transport request.
- Always use Workbench transport requests for ABAP code objects.

NAMING RULES:
- Customer objects start with Z or Y (or the configured namespace prefix).
- Do not use SAP-reserved prefixes (no leading spaces, no / unless in a proper namespace).
- Function group names are limited to 26 characters.
- Message class names are limited to 20 characters.
- Data elements and domains follow the ZDE_/ZD_ convention unless configured otherwise.

== END SAP MCP OPERATION RULES ==`;

// Layer 2: Object type → ADT path/URL/metadata configuration
// Templates: {N}=object name uppercase, {FG}=function group, {FM}=function module name
const SAP_ADT_OBJECT_MAP_DEFAULTS = {
  program:       { pathTpl: '/sap/bc/adt/programs/programs/{N}/source/main', urlTpl: '/sap/bc/adt/programs/programs/{N}', objtype: 'PROG/P', createOnly: false, roToolHint: 'getprogram' },
  report:        { pathTpl: '/sap/bc/adt/programs/programs/{N}/source/main', urlTpl: '/sap/bc/adt/programs/programs/{N}', objtype: 'PROG/P', createOnly: false, roToolHint: 'getprogram' },
  include:       { pathTpl: '/sap/bc/adt/programs/includes/{N}/source/main', urlTpl: '/sap/bc/adt/programs/includes/{N}', objtype: 'PROG/I', createOnly: false, roToolHint: 'getinclude' },
  class:         { pathTpl: '/sap/bc/adt/oo/classes/{N}/source/main', urlTpl: '/sap/bc/adt/oo/classes/{N}', objtype: 'CLAS/OC', createOnly: false, roToolHint: 'getclass' },
  function_module: { pathTpl: '/sap/bc/adt/functions/groups/{FG}/fmodules/{FM}/source/main', urlTpl: '/sap/bc/adt/functions/groups/{FG}', objtype: 'FUGR/FF', createOnly: false, roToolHint: 'getfunctiongroup' },
  bapi:          { pathTpl: '/sap/bc/adt/functions/groups/{FG}/fmodules/{FM}/source/main', urlTpl: '/sap/bc/adt/functions/groups/{FG}', objtype: 'FUGR/FF', createOnly: false, roToolHint: 'getfunctiongroup' },
  table:         { pathTpl: '/sap/bc/adt/ddic/tables/{N}/source/main', urlTpl: '/sap/bc/adt/ddic/tables/{N}', objtype: 'TABL/DT', createOnly: false, roToolHint: 'gettable' },
  structure:     { pathTpl: '/sap/bc/adt/ddic/structures/{N}/source/main', urlTpl: '/sap/bc/adt/ddic/structures/{N}', objtype: 'TABL/DS', createOnly: false, roToolHint: 'getstructure' },
  enhancement:   { pathTpl: '/sap/bc/adt/enhancements/{N}/source/main', urlTpl: '/sap/bc/adt/enhancements/{N}', objtype: 'ENHO', createOnly: false, roToolHint: null },
  badi:          { pathTpl: '/sap/bc/adt/enhancements/badi_impl/{N}/source/main', urlTpl: '/sap/bc/adt/enhancements/badi_impl/{N}', objtype: null, createOnly: false, roToolHint: null },
  domain:        { pathTpl: null, urlTpl: '/sap/bc/adt/ddic/domains/{N}', objtype: 'DOMA/DD', createOnly: true, roToolHint: 'getdomain' },
  data_element:  { pathTpl: null, urlTpl: '/sap/bc/adt/ddic/dataelements/{N}', objtype: 'DTEL/DE', createOnly: true, roToolHint: 'getdataelement' },
  message_class: { pathTpl: null, urlTpl: '/sap/bc/adt/messageclass/{N}', objtype: 'MSAG/N', createOnly: true, roToolHint: 'getmessageclass' },
  smartform:     { pathTpl: null, urlTpl: null, objtype: null, createOnly: false, roToolHint: null },
  odata:         { pathTpl: null, urlTpl: null, objtype: null, createOnly: false, roToolHint: null },
  config:        { pathTpl: null, urlTpl: null, objtype: null, createOnly: false, roToolHint: null },
};

// Resolves full object type config with path templates substituted.
// 3-layer merge: DEFAULTS → globalObjectMap (settings['sap_adt_object_map']) → envObjectMap (env.adt_object_map)
function resolveObjectTypeConfig(objectType, objectName, globalObjectMap, envObjectMap) {
  const n  = (objectName ?? '').toUpperCase();
  const fg = n.includes('/') ? n.split('/')[0] : n;
  const fm = n.includes('/') ? n.split('/')[1] : n;
  const dflt   = SAP_ADT_OBJECT_MAP_DEFAULTS[objectType] ?? {};
  const global = (globalObjectMap ?? {})[objectType] ?? {};
  const env    = (envObjectMap ?? {})[objectType] ?? {};
  const merged = { ...dflt, ...global, ...env };
  const res = (tpl) => tpl?.replace(/\{N\}/g, n).replace(/\{FG\}/g, fg).replace(/\{FM\}/g, fm) ?? null;
  return { ...merged, path: res(merged.pathTpl), url: res(merged.urlTpl) };
}

// Layer 3: Write policy toggles (sent with every write request to the bridge)
// Logon language of a SAP environment (env.language): texts written to SAP (message texts, DDIC labels,
// descriptions) are in this language. Empty: the language of the user who runs the write (platform language).
const SAP_LOGON_LANGUAGES = [
  { code: 'ES', en: 'Spanish', es: 'Español' }, { code: 'EN', en: 'English', es: 'Inglés' },
  { code: 'PT', en: 'Portuguese', es: 'Portugués' }, { code: 'DE', en: 'German', es: 'Alemán' },
  { code: 'FR', en: 'French', es: 'Francés' }, { code: 'IT', en: 'Italian', es: 'Italiano' },
];
export function sapLogonLanguage(config) {
  const env = String(config?.language ?? '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(env)) return env;
  let user = '';
  try { user = localStorage.getItem('tc_lang') || ''; } catch { /* private mode */ }
  if (!user && typeof document !== 'undefined') user = document.documentElement.lang || '';
  user = String(user).slice(0, 2).toUpperCase();
  return /^[A-Z]{2}$/.test(user) ? user : 'EN';
}

const SAP_ADT_WRITE_POLICY_DEFAULTS = {
  requirePackage:          false, // Block write if no package configured (objects would go to $TMP)
  packageFromSpec:         true,  // App only: fill an empty package from the approved spec (SAP Implementation tab)
  transportDescFromSpec:   true,  // App only: transport description of the case from the approved spec (SAP Implementation tab)
  syntaxCheckBeforeWrite:  false, // Run syntaxCheckCode before setObjectSource
  stopOnSyntaxError:       true,  // Abort write if syntax check returns errors
  activateAfterWrite:      true,  // Call activateByName after setObjectSource
  verifyAfterWrite:        true,  // Call verifyWithRO after write to confirm object exists in SAP
  autoCreateTransport:     true,  // Auto-create workbench TR when package ≠ $TMP and no TR provided
};

// Layer 4: SAP system capability flags (control which ADT features are available)
const SAP_ADT_CAPABILITIES_DEFAULTS = {
  hasCts:         true,   // Can create transport requests via ADT CTS API
  hasRwMcp:       true,   // R+W MCP server available (mcp-abap-abap-adt-api, 127 tools)
  hasRoMcp:       true,   // R/O MCP server available (mcp-abap-adt, 16 tools)
  hasSyntaxCheck: true,   // syntaxCheckCode tool available in R+W MCP server
  hasActivation:  true,   // activateByName tool available
  netWeaver754:   false,  // SAP NW 7.54+ (enables CDS view and BTP integration tools)
  isS4Hana:       false,  // S/4HANA (enables Behavior definition, Service definition tools)
};

// Layer 5: Pipeline MCP/ADT policy — controls when and how MCP/ADT is used at each pipeline stage
const MCP_ADT_PIPELINE_POLICY_DEFAULTS = {
  // Per-stage options (all stages also honour the MCP server connectivity gate)
  stages: {
    analyze:   { use_mcp: true,  include_mcp_rules: false },
    specs:     { use_mcp: true,  include_mcp_rules: true,  include_capabilities: false },
    blueprint: { use_mcp: false, include_mcp_rules: false, include_capabilities: false },
    implement: { use_mcp: true,  include_mcp_rules: false, include_capabilities: false },
  },
  // Per-object-type mode for blueprint + implement phases
  // 'manual'          → skip entirely (user configures in SAP manually)
  // 'adt-create-only' → create ADT skeleton (no ABAP source); user sets props in SE11/SE91
  // 'ai-generate'     → AI generates ABAP source code, then writes it to SAP via ADT bridge
  object_types: { ...PIPELINE_OBJECT_TYPE_DEFAULTS },
};

// Layer 6: Automatic implementation settings (system_settings.sap_impl_policy).
// Every default equals the value that used to be hard-coded, except blueprint_spec_source.
const SAP_IMPL_POLICY_DEFAULTS = {
  blueprint_spec_source:      'approved', // 'approved' | 'a' | 'b' | 'c' | 'd' — spec preselected for "AI Suggest from Spec"
  blueprint_spec_chars:       12000,      // characters of the spec sent to the blueprint prompt
  blueprint_min_objects:      5,          // "Suggest N-M objects" in the blueprint prompts
  blueprint_max_objects:      15,
  blueprint_max_tokens:       8192,       // max_tokens of the blueprint generation calls
  implementation_model:       '',         // model for ABAP / DDL / DDIC generation ('' = settings.ai_model)
  code_max_tokens:            8000,       // max_tokens of ABAP / DDL source generation
  previous_code_chars:        12000,      // characters of the previous version sent when regenerating
  revise_existing:            'on',       // 'on' | 'off' — an object that already exists in SAP is revised from its current source, not rewritten from scratch
  // Changes to code that already exists in SAP (revising an existing object): mark what is added, comment out
  // what is replaced instead of deleting it, each with its comment.
  modification_rules:         'on',       // 'on' | 'off' — the model gets the marking rules below when it revises an existing object
  modification_old_code:      'comment',  // 'comment' (keep the replaced code commented out) | 'delete'
  modification_mark_begin:    '" BEGIN {tag} {date} {user}: {reason}',
  modification_mark_end:      '" END {tag}',
  modification_mark_commented: '" {tag} {date} {user}: commented out, {reason}',
  modification_tag:           '{case_ref}', // {case_ref} {transport} {case_id}
  modification_check:         'block',    // 'block' | 'warn' | 'off' — before writing: replaced code that is neither kept as a comment nor still in the code, or added code without marks
  // Technical tests (last pipeline step): read-only checks by the AI in the environment chosen
  tech_test_model:            '',         // '' = implementation model
  tech_test_max_tokens:       8000,
  tech_test_max_tool_calls:   40,
  tech_test_keep_runs:        30,         // runs kept in the history of each case
  tech_test_split:            'on',       // 'on' | 'off' — run the technical tests in two AI calls (objects / data and logic), half of the SAP tool calls each
  tech_test_source_objects:   4,          // objects whose source the platform reads by its explicit ADT path and gives to the test (enhancement code)
  tech_test_source_chars:     12000,      // characters of each of those sources
  runtime_confirmations_keep: 20,         // runtime confirmations kept per case
  retry_max_tokens:           32000,      // an AI answer cut by max_tokens (generated code, technical tests, JSON repair) is asked again with at least this (max 64000)
  ui_layer_rule:              '',         // '' = the platform default (moduleHints.js UI_LAYER_RULE): rule added to every SAP investigation
  locked_object_transport:    'use',      // 'use' | 'stop' — object already locked in another transport request: write it there (warning) or stop
  coverage_accept:            'all',      // 'all' | 'leads' | 'off' — who may accept the gaps of a coverage check with a reason
  test_plan_max_scenarios:    60,         // Activities → test plan by scenarios (src/lib/functionalTestPlan.js)
  test_plan_max_tokens:       24000,
  test_plan_spec_chars:       30000,
  tech_report_checklist_min:  3,          // points of the functional tests checklist the AI proposes
  tech_report_checklist_max:  12,
  tech_report_files_max:      10,         // attachments per functional test result
  tech_report_file_mb:        10,         // MB per attachment (storage limit 10)
  tech_report_link_days:      30,         // days the report link is valid
  tech_report_pending_categories: 'Transporte | #60a5fa | transport, orden, liberar, V01, QA, paquete, DS4K\nDatos de prueba | #fbbf24 | FU, unidad de flete, dato, maestro, ubicación, DELETE_IND\nConfiguración | #a78bfa | layout, perfil, customizing, cockpit, filtro, configura\nCódigo | #2dd4bf | abap, código, clase, avisos, sintaxis, método\nAccesos y autorizaciones | #f87171 | autoriza, acceso, permiso, roles\nLimpieza | #94a3b8 | elimin, limpieza, obsolet, bopf, borrad\nPruebas funcionales | #34d399 | prueba, repetir, CT-\nOtros | #cbd5e1 |',
  tech_test_instructions:     '',         // extra instructions for every technical test
  tech_report_standby:        'on',
  tech_report_to_functional:  'on',       // 'on' | 'off' — a report without alternatives and verdict ready / ready with warnings moves the case to Functional Test when sent       // 'on' | 'off' — sending a report with alternatives puts the case on standby until the customer decides
  tech_report_pending_defaults: 'Accesos para mover los objetos a un paquete transportable (incluidos los campos de key user).\nAutorizaciones de los usuarios de prueba en las aplicaciones de la prueba.',
  // Hints per module, added to the technical tests of the cases that mention one of the match terms
  tech_test_module_hints: DEFAULT_MODULE_HINTS,
  keep_prev_versions:         3,          // copies of an object's previous version in SAP kept in the blueprint before the platform overwrites it (0 = off)
  prev_version_on_fail:       'stop',     // 'stop' | 'warn' — when that previous version cannot be read before writing
  prev_version_max_chars:     150000,     // longer sources are kept cut at this length
  existing_object_chars:      40000,
  review_before_write:        'existing',
  coverage_check:             'auto',     // 'auto' (after generating) | 'manual' (button) | 'off' — AI check of the code against the requirement before writing
  coverage_gate:              'confirm',  // 'confirm' | 'block' | 'off' — Write to SAP without a current coverage check, or with gaps
  consumers_context:          'on',       // 'on' | 'off' — the generation sees the blueprint objects that use this one (what they call must stay public)
  preserve_logic:             'warn',     // 'block' | 'warn' | 'off' — existing objects: change only the spec's "Cambios"; other logic changes are deviations
  ref_check:                  'auto',     // 'auto' | 'manual' | 'off' — read-only check in SAP that every table / CDS / class / interface / field used exists and is released
  ref_check_gate:             'block',    // 'block' | 'warn' | 'off' — Write to SAP with a reference that does not exist (or without a current check)
  ref_check_max_tokens:       3000,
  cleanup_delete:             'off',
  cleanup_delete_bopf:        'off',      // 'on' | 'off' — also BOPF cleanup objects (e.g. an enhancement of a standard BO), experimental generic ADT removal      // 'on' | 'off' — the platform may remove cleanup objects in SAP (by ADT, with confirmations)
  prefer_released_cds:        'block',    // 'block' | 'warn' | 'off' — read data through RELEASED CDS views, never standard DB tables when a CDS view exists (also inside Clean Core exceptions)
  exception_language_version: 'auto',     // 'auto' | 'off' — a class that inherits from a standard class (Clean Core exception) is set to Standard ABAP when written
  parent_investigation:       'auto',     // 'auto' | 'off' — subclass of a standard class with generic parameters (ANY TABLE): read in SAP the real row type and its components before generating
  parent_investigation_max_tokens: 4000,
  change_justification:       'on',       // 'on' | 'off' — the coverage check explains each change against SAP and lists leftovers
  coverage_max_tokens:        4000, // 'existing' | 'all' | 'off' — stop after generating and show the changes; write only when the consultant approves      // largest current source sent for revision; a larger object is not rewritten (it would be truncated)
  ddic_definition_max_tokens: 1500,       // max_tokens of the domain / data element definition (JSON)
  activity_code_max_tokens:   4000,       // max_tokens of "Generate" on an implementation activity
  existing_source_chars:      3000,       // characters of the existing SAP source sent when modifying an activity's object
  write_timeout_s:            120,        // timeout of one write request to SAP through the bridge
  write_retries:              0,          // extra tries on network / timeout / 5xx errors (never on SAP validation errors)
  auto_fix_syntax_attempts:   0,          // times the model may fix the code after a syntax error and write again
  transport_description_template: 'Arena: {case_ref} {title}', // {case_ref} {title} {case_id} {date}
  transport_description_max:  60,         // SAP limit for the transport short text is 60
  bridge_poll_s:              10,         // poll interval while waiting for the VM / ADT bridge to reconnect after a restart
  vpn_wait_s:                 8,          // wait after the VPN start command before re-checking the VPN status
  sap_check_attempts:         2,          // attempts of the SAP connectivity check (/sap-info) in the infrastructure check
  sap_check_timeout_s:        35,         // timeout of each SAP connectivity check attempt
  mcp_test_timeout_s:         45,         // timeout of the MCP tool chain test (R+W + R/O) in the infrastructure check
  // Manual objects (custom fields, customizing, BAdI implementations…): checked in SAP with read-only tools
  manual_verify:              'on',       // 'on' | 'off' — "Verify in SAP" on manual objects; automatic objects wait for verified prerequisites
  manual_verify_before_run:   'on',       // 'on' | 'off' — verify the pending manual prerequisites at the start of a run
  manual_verify_on_fail:      'stop',     // 'stop' (nothing is written) | 'dependents' (block only the objects that need it) | 'warn'
  manual_verify_unverifiable: 'continue', // 'continue' | 'fail' — when the read-only tools cannot read the object (e.g. some customizing)
  manual_verify_model:        '',         // '' = implementation model
  manual_verify_max_tokens:   4000,
  autoconfig_keyuser_fields:  'block',    // 'block' | 'allow' — SPRO / BCset / Auto Config on key-user custom fields (ZZ1_ / YY1_)
  autoconfig_packages:        'block',
  existing_detect:            'on',       // 'on' | 'off' — Setup step "Existing objects in SAP": match the case's objects already in SAP to the blueprint
  existing_detect_before_run: 'stop',     // 'stop' | 'warn' | 'off' — at the start of a run, when blueprint objects have an unconfirmed counterpart in SAP
  existing_detect_max_tokens: 6000,
  // Package check (read-only, no AI): the package of each blueprint object in SAP, before releasing the transport
  package_check:              'on',       // 'on' | 'off' — "Package in SAP" card in Results and in Transports → Release
  package_check_on_release:   'block',    // 'block' | 'warn' | 'off' — releasing the case's transport while an object is in a local package
  package_check_local_packages: '$TMP, TEST_YY_KEY_USER_LOCAL', // besides any package starting with $
  existing_detect_max_age_min: 60,        // a run (of one object or all) detects again when the last detection is older than this    // 'block' | 'allow' — SPRO / BCset / Auto Config on package objects (repository, created in ADT / SE21)
};

function implPolicy(settings) {
  return { ...SAP_IMPL_POLICY_DEFAULTS, ...((settings ?? {})['sap_impl_policy'] ?? {}) };
}

// Positive number from the policy, or the default when the stored value is not usable.
function implNum(pol, key, min = 0) {
  const v = pol?.[key];
  if (v === '' || v == null || typeof v === 'boolean') return SAP_IMPL_POLICY_DEFAULTS[key];
  const n = Number(v);
  return Number.isFinite(n) && n >= min ? n : SAP_IMPL_POLICY_DEFAULTS[key];
}

// Manual-object verification in SAP (Settings → SAP MCP ADT Policy → Implementation → Manual objects).
function manualVerifyPolicy(settings) {
  const p = implPolicy(settings);
  return {
    on:           p.manual_verify !== 'off',
    beforeRun:    p.manual_verify_before_run !== 'off',
    onFail:       ['stop', 'dependents', 'warn'].includes(p.manual_verify_on_fail) ? p.manual_verify_on_fail : 'stop',
    unverifiable: p.manual_verify_unverifiable === 'fail' ? 'fail' : 'continue',
    model:        p.manual_verify_model || p.implementation_model || '',
    maxTokens:    implNum(p, 'manual_verify_max_tokens', 512),
  };
}
// Config objects the customizing tools (SPRO guide, BCset, Auto Config script) cannot create.
// Key-user custom fields (ZZ1_ / YY1_) are created and transported only with the key-user apps
// (Custom Fields, Register Extensions for Transport): there is no released ABAP API to create them,
// so a generated script could only read, never create the field.
// Package objects (development packages) are repository objects, not customizing: created in ADT / SE21.
function isPackageObject(obj) {
  const n = String(obj?.name ?? '').trim().toUpperCase();
  const d = String(obj?.description ?? '').replace(/^\s*\[[^\]]*\]\s*/, '').trim();
  return obj?.type === 'package'
    || /^(TRANSPORT_)?(PKG|PACKAGE|DEVC)_/.test(n)
    || /^(paquete|package|development package)\b/i.test(d);
}
function configToolRule(obj, settings) {
  const pol = implPolicy(settings);
  if (pol.autoconfig_packages !== 'allow' && isPackageObject(obj)) {
    return { kind: 'package', tab: 'Package guide (ADT / SE21)', button: 'Generate package guide',
      note: 'Development package: a repository object, not customizing. It is created in ADT (New ABAP Package) or SE21 and recorded in a workbench transport. SPRO, BCset and Auto Config do not apply. Follow the guide, then use "Verify in SAP".' };
  }
  if (pol.autoconfig_keyuser_fields === 'allow') return null;
  if (/^(ZZ1_|YY1_)/i.test(String(obj?.name ?? '').trim())) {
    return { kind: 'keyuser_field', tab: 'Custom Fields app guide', button: 'Generate app guide', note: 'Key-user custom field: it is created and kept in the Custom Fields app and transported with the key-user transport apps. SPRO, BCset and Auto Config do not apply (there is no ABAP API to create it). Follow the app guide, then use "Verify in SAP".' };
  }
  return null;
}

// Whether a manual object counts as in place for the objects that depend on it.
function manualVerifyPasses(o, mv) {
  if (!o) return false;
  if (o.status === 'done' || o.status === 'skipped') return true;
  if (mv.onFail === 'warn') return true;
  return o.sapVerify?.result === 'unverifiable' && mv.unverifiable === 'continue';
}

// ABAP Cloud (BTP) preset — overrides classic ADT paths for CDS-based DDIC types.
// In cloud environments, domain/data_element/table/structure are defined as CDS DDL sources.
const ABAP_CLOUD_ADT_OBJECT_MAP_PRESET = {
  domain:       { pathTpl: '/sap/bc/adt/ddic/ddls/sources/{N}', urlTpl: '/sap/bc/adt/ddic/ddls/{N}', objtype: 'DDLS/DF', createOnly: false },
  data_element: { pathTpl: '/sap/bc/adt/ddic/ddls/sources/{N}', urlTpl: '/sap/bc/adt/ddic/ddls/{N}', objtype: 'DDLS/DE', createOnly: false },
  table:        { pathTpl: '/sap/bc/adt/ddic/ddls/sources/{N}', urlTpl: '/sap/bc/adt/ddic/ddls/{N}', objtype: 'DDLS/TT', createOnly: false },
  structure:    { pathTpl: '/sap/bc/adt/ddic/ddls/sources/{N}', urlTpl: '/sap/bc/adt/ddic/ddls/{N}', objtype: 'DDLS/ST', createOnly: false },
};

// BTP ABAP Cloud hosts look like <id>.abap.<region>.hana.ondemand.com or *.abap.cloud.sap.
// Anything else (an on-premise S/4HANA / NetWeaver / trial) must keep the classic
// dictionary paths; the preset would break domains, data elements, tables and structures.
function looksLikeBtpAbapCloud(env) {
  const h = String(env?.host ?? '').toLowerCase();
  return /\.abap\.[a-z0-9-]+\.hana\.ondemand\.com|abap\.cloud\.sap|\.abap-web\./.test(h) || /btp|abap_cloud|steampunk/i.test(String(env?.type ?? ''));
}

function BtpPresetButton({ env, onApply }) {
  const [confirming, setConfirming] = useState(false);
  const isBtp = looksLikeBtpAbapCloud(env);
  const apply = () => { setConfirming(false); onApply(); };
  return (
    <div className="space-y-2">
      <button onClick={() => (isBtp ? apply() : setConfirming(c => !c))}
        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-blue-200 text-blue-700 hover:bg-blue-50 dark:border-blue-700 dark:text-blue-300 dark:hover:bg-blue-900/20 rounded-xl transition-colors">
        <Sparkles size={11} />Apply ABAP Cloud (BTP) preset
      </button>
      {confirming && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 px-3 py-2.5 space-y-2">
          <p className="text-xs text-amber-800 dark:text-amber-200 flex items-start gap-1.5">
            <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />
            <span>
              <strong>{env?.name || 'This environment'}</strong> looks like an <strong>on-premise</strong> SAP system
              {env?.host ? <> (<span className="font-mono">{String(env.host).replace(/^https?:\/\//, '')}</span>)</> : null}, not SAP BTP ABAP Cloud.
              The preset switches domains, data elements, tables and structures to CDS (DDLS) paths, which on-premise systems
              (S/4HANA, ECC, NetWeaver, the A4H trial) reject — implementations of those objects would fail.
            </span>
          </p>
          <div className="flex gap-2">
            <button onClick={() => setConfirming(false)}
              className="px-3 py-1 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">Keep classic paths</button>
            <button onClick={apply}
              className="px-3 py-1 text-xs font-semibold rounded-lg border border-amber-400 dark:border-amber-500/50 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-500/15">Apply anyway</button>
          </div>
        </div>
      )}
    </div>
  );
}

function resolveAbapStandards(settings, clientId, projectId, caseId) {
  const clientStd  = (settings['abap_standards_client']  ?? {})[clientId]  ?? {};
  const projectStd = (settings['abap_standards_project'] ?? {})[projectId] ?? {};
  const caseStd    = (settings['abap_standards_case']    ?? {})[caseId]    ?? {};
  return {
    ...ABAP_STANDARDS_DEFAULTS,
    ...clientStd,
    objectTypePrefixes: {
      ...ABAP_STANDARDS_DEFAULTS.objectTypePrefixes,
      ...(clientStd.objectTypePrefixes ?? {}),
      ...(projectStd.objectTypePrefixes ?? {}),
      ...(caseStd.objectTypePrefixes ?? {}),
    },
    ...projectStd,
    ...caseStd,
  };
}

function buildAbapStandardsPrompt(standards, objectType, objectName, act, caseData, transportReq, isModification) {
  const today = new Date().toISOString().slice(0, 10);
  const tr = transportReq || '{TRANSPORT}';
  const author = standards.authorId || '{AUTHOR}';

  const header = standards.headerTemplate
    .replace(/{object_name}/g, objectName)
    .replace(/{author}/g, author)
    .replace(/{date}/g, today)
    .replace(/{transport}/g, tr)
    .replace(/{description}/g, act?.description || act?.title || '');

  const changeLog = standards.changeLogTemplate
    .replace(/{date}/g, today)
    .replace(/{author}/g, author)
    .replace(/{transport}/g, tr)
    .replace(/{change_description}/g, act?.title || 'Implementation');

  const typePfx = (standards.objectTypePrefixes ?? {})[objectType] ?? standards.objectTypePrefixes?.other ?? '';
  const globalPfx = standards.namespacePrefix
    ? `/${standards.namespacePrefix}/`
    : (standards.globalPrefix || 'Z');

  const lines = [
    `== ABAP CODING STANDARDS (MANDATORY — follow exactly) ==`,
    ``,
    `NAMING:`,
    `  Global prefix for new objects: ${globalPfx}`,
    typePfx ? `  Object type prefix for ${objectType}: ${typePfx} (e.g. ${/^(Z|Y|\/)/i.test(typePfx) ? '' : globalPfx}${typePfx}${objectName.replace(/^[A-Z\/]+/, '')})` : '',
    standards.localVarNaming ? `  Local variables: lv_ prefix, local structures: ls_, local tables: lt_, field-symbols: <lv_>/<ls_>/<lt_>` : '',
    ``,
    `PROGRAM HEADER (place at the very top):`,
    header,
    ``,
    isModification ? [
      `CHANGE LOG — add this entry in the ${standards.changeLogLocation === 'bottom' ? 'BOTTOM' : 'TOP'} changelog section:`,
      changeLog,
      ``,
      `OLD CODE HANDLING (${standards.oldCodeHandling}):`,
      standards.oldCodeHandling === 'delete'
        ? `  Remove old code entirely — do NOT leave commented-out blocks.`
        : standards.oldCodeHandling === 'keep'
          ? `  Keep old code as-is — do NOT comment it out.`
          : [
              `  Wrap OLD code with markers:`,
              `  ${standards.oldCodeBeginMarker.replace(/{transport}/g, tr).replace(/{date}/g, today).replace(/{author}/g, author)}`,
              `  ... old code ...`,
              `  ${standards.oldCodeEndMarker.replace(/{transport}/g, tr)}`,
            ].join('\n'),
      standards.markNewCode ? [
        ``,
        `NEW CODE MARKERS — wrap new/changed logic with:`,
        `  ${standards.newCodeBeginMarker.replace(/{transport}/g, tr).replace(/{date}/g, today).replace(/{author}/g, author)}`,
        `  ... new code ...`,
        `  ${standards.newCodeEndMarker.replace(/{transport}/g, tr)}`,
      ].join('\n') : '',
    ].filter(Boolean).join('\n') : '',
    ``,
    `ABAP STYLE:`,
    standards.abapVersion === 'modern'
      ? `  Use modern ABAP syntax (inline declarations, string templates, method chaining).`
      : `  Use classic ABAP syntax compatible with older NetWeaver releases. Avoid inline declarations.`,
    standards.errorHandling === 'exceptions'
      ? `  Error handling: use class-based exceptions (cx_* classes).`
      : `  Error handling: check sy-subrc after every database/function call.`,
    standards.selectStyle === 'for_all_entries'
      ? `  SELECT: prefer FOR ALL ENTRIES pattern for multi-row reads.`
      : `  SELECT: use SELECT ... INTO TABLE @DATA(lt_result) pattern.`,
    ``,
    standards.additionalInstructions ? [`ADDITIONAL PROJECT INSTRUCTIONS:`, standards.additionalInstructions, ``].join('\n') : '',
    `== END ABAP CODING STANDARDS ==`,
  ].filter(s => s !== '').join('\n');

  return lines;
}

// ============================================================
// SAP MCP HELPERS
// ============================================================

/**
 * Encode SAP env credentials as a base64 Bearer token for the MCP server.
 * The MCP server decodes this to make ADT calls server-side.
 */
async function buildSapMcpToken(sapConfig, serverTypeOverride) {
  // Password-less (server-side) environments get a short-lived ticket instead (sapCreds.js).
  return sapMcpAuthToken(sapConfig, {
    type:       sapConfig?.type ?? 's4hana',
    proxyUrl:   sapConfig?.proxyUrl ?? '',
    serverType: serverTypeOverride ?? sapConfig?.mcp_type ?? '',
  });
}

/**
 * Build the mcp_servers array for callClaude when a SAP env + MCP server URL are configured.
 * Returns undefined when either is missing so callClaude falls back to plain generation.
 */
/** MCP rules for the prompts: the saved text (Settings → SAP MCP Policy → Rules), else the defaults
 *  that tab shows. An admin who saves an empty text turns the rules off. */
function sapMcpRulesText(settings) {
  const v = settings?.['sap_mcp_rules'];
  return String(v == null ? SAP_MCP_RULES_DEFAULTS : v).trim();
}

/** Options of one pipeline stage (Settings → SAP MCP Policy → Pipeline). */
function pipelineStage(settings, stage) {
  const stored = (settings?.['mcp_adt_pipeline_policy'] ?? {}).stages?.[stage] ?? {};
  return { ...(MCP_ADT_PIPELINE_POLICY_DEFAULTS.stages[stage] ?? {}), ...stored };
}

/** Prompt note with the SAP system's capabilities (Settings → SAP MCP Policy → Capabilities). */
function sapCapabilitiesNote(settings) {
  const c = { ...SAP_ADT_CAPABILITIES_DEFAULTS, ...(settings?.['sap_adt_capabilities'] ?? {}) };
  const yn = v => (v ? 'yes' : 'no');
  return `SAP SYSTEM CAPABILITIES (use only what is available): S/4HANA ${yn(c.isS4Hana)}; NetWeaver 7.54+ (CDS views) ${yn(c.netWeaver754)}; `
    + `transport creation via CTS ${yn(c.hasCts)}; syntax check ${yn(c.hasSyntaxCheck)}; activation ${yn(c.hasActivation)}.`;
}

/** Extra prompt text for a stage: the MCP rules and/or the capabilities, as configured. */
function stagePromptExtras(settings, stage) {
  const st = pipelineStage(settings, stage);
  const rules = sapMcpRulesText(settings);
  return (st.include_mcp_rules && rules ? `\n\nSAP MCP RULES:\n${rules}` : '')
    + (st.include_capabilities ? `\n\n${sapCapabilitiesNote(settings)}` : '');
}

// Blueprint objects the pipeline must not create by ADT, decided when the blueprint is generated:
//  - key-user custom fields (ZZ1_ / YY1_): created in the Custom Fields app → manual;
//  - BAdI implementations (type badi, an enhancement implementation): created in ADT with the wizard,
//    the pipeline generates the implementing class → manual;
//  - SAP standard objects that are only read (CDS views, tables, BAPIs, /SAPNAMESPACE/ objects) → excluded.
// Returns { aiCapable?, status?, prefix } to apply, or null.
function blueprintObjectRule(name, type, customNamespace = '') {
  const n = String(name ?? '').trim().toUpperCase();
  const ns = String(customNamespace ?? '').trim().toUpperCase().replace(/^\/|\/$/g, '');
  const custom = /^(Z|Y)/.test(n) || (ns && n.startsWith(`/${ns}/`));
  if (/^(ZZ1_|YY1_)/.test(n)) return { aiCapable: false, prefix: '[Manual] Campo personalizado de clave de usuario: se crea o mantiene en la app Campos personalizados, no por ADT. ' };
  if (type === 'enhancement') return { aiCapable: false, prefix: '[Manual en SE24/ADT] Implementación de mejora: crear la ampliación (post-método o plug-in al inicio del método) en la clase y el método estándar indicados; su código lo escribe el pipeline (objeto ' + n + '_CODE). ' };
  if (type === 'badi') return { aiCapable: false, prefix: '[Manual en ADT] Implementación de BAdI (ampliación): crear con el asistente de ADT y asignar la clase implementadora que genera el pipeline. ' };
  if (type !== 'config' && n && !custom) return { aiCapable: false, status: 'skipped', prefix: '[Excluido] Objeto estándar de SAP: solo se lee, no se crea ni se modifica. ' };
  return null;
}

/** Rules for the blueprint prompt so the AI proposes only what is built. */
const BLUEPRINT_SCOPE_RULES = `
Rules for the list:
- Include ONLY the chosen solution. When the specification lists alternatives, options 2/3, fallbacks or contingencies, leave them out.
- Do NOT include SAP standard objects that are only read or called (CDS views, standard tables, BAPIs, standard classes): mention them in the description of the object that uses them.
- Key-user custom fields (ZZ1_*, YY1_*) are created in the Custom Fields app: include them with type "config".
- Objects the specification marks "Modify" / "Modificar" ALREADY EXIST in SAP: keep their exact SAP name and start the description with "[Modificar existente] " followed by what changes. Objects marked "Reuse" / "Reutilizar" are used as is: do NOT list them; mention them in the description of the objects that use them.
- For a BAdI, add TWO objects: the BAdI implementation (type "badi", named as in the spec) AND its implementing class (type "class"), whose description states the BAdI, its enhancement spot, the interface, the method to implement and the logic (filters, what it reads and which fields it sets).
- For an implicit enhancement or a class enhancement of a standard object (post-method / pre-method / source code plug-in), add TWO objects: (1) the enhancement implementation, type "enhancement", named as in the spec (e.g. ZXX_EI_...): created BY HAND in SE24 / ADT on the standard class and method — its description states the class, the method, the kind (post-method, or plug-in at the START of the method) and the package / transport; (2) its code, type "enhancement_code", named <name of (1)>_CODE, depending on (1): the pipeline writes the body by ADT — its description states the enhanced class and method, the parameters it uses and the logic.`;

async function buildSapMcpConfig(sapConfig, mcpServerUrl) {
  if (!sapConfig?.host) return undefined;

  // Both ADT servers: the API rejects two MCP entries with the same URL ("MCP server URLs must be
  // unique"), so one entry with the bridge's default server — the same connection the spec analysis
  // (live SAP check) uses, which serves the read tools (searchObject, runQuery, objectStructure…).
  if (sapConfig.mcp_type === 'abap-adt-both') {
    const adtUrl = sapConfig.adt_mcp_url?.trim().replace(/\/mcp\/?$/, '').replace(/\/$/, '');
    if (!adtUrl) return undefined;
    const token = await sapMcpAuthToken(sapConfig, sapConfig.proxyUrl ? { proxyUrl: sapConfig.proxyUrl } : {});
    return [{ type: 'url', url: adtUrl + '/mcp', name: 'sap-tools', ...(token ? { authorization_token: token } : {}) }];
  }

  // Single ADT server (read+write OR read-only)
  if (sapConfig.mcp_type === 'abap-adt' || sapConfig.mcp_type === 'abap-adt-readonly') {
    const adtUrl = sapConfig.adt_mcp_url?.trim().replace(/\/$/, '');
    if (!adtUrl) return undefined;
    const token = await buildSapMcpToken(sapConfig);
    return [{ type: 'url', url: adtUrl + '/mcp', name: 'sap-tools', ...(token ? { authorization_token: token } : {}) }];
  }

  // Default: custom SAP-MCP server
  if (!mcpServerUrl?.trim()) return undefined;
  const token = await buildSapMcpToken(sapConfig);
  if (!token) return undefined;
  return [
    {
      type: 'url',
      url: mcpServerUrl.trim().replace(/\/$/, '') + '/mcp',
      name: 'sap-tools',
      authorization_token: token,
    },
  ];
}

// ============================================================
// SAP API UTILITIES
// ============================================================

async function sapApiRequest(config, path, opts = {}) {
  // Prefer manual proxyUrl or VPN-linked proxy; otherwise call SAP directly.
  let proxyUrl = config.proxyUrl?.trim() || config._vpnProxyUrl?.trim();
  // ABAP ADT environments: the ADT bridge's SAP proxy (it runs the project's VPN and fills in
  // the saved password) — a browser can't reach a customer's private SAP host directly.
  if (!proxyUrl && ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(config.mcp_type) && config.adt_mcp_url?.trim()) {
    proxyUrl = `${config.adt_mcp_url.trim().replace(/\/mcp\/?$/, '').replace(/\/$/, '')}/sap-proxy`;
  }
  // If the stored proxy URL points to our own /api/sap-proxy but on a different
  // deployment URL (e.g. a stale Vercel preview link), rewrite it to the current
  // origin so the request stays same-origin and avoids Vercel SSO redirects.
  if (proxyUrl && /\/api\/sap-proxy\b/.test(proxyUrl)) {
    proxyUrl = `${window.location.origin}/api/sap-proxy`;
  }
  const base = (proxyUrl || config.host.trim()).replace(/\/$/, '');
  const auth = btoa(`${config.username}:${config.password ?? ''}`);
  const headers = {
    Authorization: `Basic ${auth}`,
    Accept: 'application/xml, text/xml, text/plain',
    'sap-client': String(config.client || '100'),
    ...(proxyUrl ? { 'X-Sap-Target': config.host.trim().replace(/\/$/, '') } : {}),
    // VM bridge: token only for its registered URL. Our own /api/sap-proxy: always (it
    // only serves logged-in users and SAP hosts saved in the platform).
    ...(proxyUrl ? await bridgeAuthHeaders(/\/api\/sap-proxy\b/.test(proxyUrl) ? null : base) : {}),
    ...(opts.headers ?? {}),
  };
  const url = `${base}${path}`;
  // Send cookies for same-origin proxy requests (Vercel deployment protection needs them).
  // Omit credentials for direct cross-origin calls to SAP to avoid CORS preflight issues.
  const credentials = proxyUrl ? 'same-origin' : 'omit';
  const res = await fetch(url, { ...opts, headers, credentials });
  return res;
}

async function sapGetCsrfToken(config) {
  const res = await sapApiRequest(config, '/sap/bc/adt/discovery', {
    method: 'GET',
    headers: { 'X-CSRF-Token': 'Fetch', Accept: 'application/atomsvc+xml' },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`CSRF fetch failed HTTP ${res.status}${body ? ': ' + body.slice(0, 120) : ''}`);
  }
  return res.headers.get('X-CSRF-Token') ?? '';
}

// SAP object short texts (adtcore:description) are limited to 60 characters;
// longer ones fail with "The description is too long" (ExceptionInvalidData).
// Collapse whitespace and cut at a word boundary when possible.
// Short text of an object created in SAP (DD01T / DD04T / T100T ...): the definition's own description when there is
// one, else the blueprint description without its context prefix ("Paquete X. Spec C TM-001 (...)."), up to its
// first ':' / ';' / sentence end.
function sapObjectShortText(description, ddicProperties) {
  const own = String(ddicProperties?.description ?? '').trim();
  if (own) return sapShortText(own);
  let s = String(description ?? '').replace(/\s+/g, ' ').trim();
  s = s.replace(/^\[[^\]]*\]\s*/, '').replace(/^Paquete\s+\S+?\.\s*/i, '').replace(/^Package\s+\S+?\.\s*/i, '')
    .replace(/^Spec\b[^.]*?(\([^)]*\))?[^.]*\.\s*/i, '');
  const first = s.split(/\s*[:;]\s|\.\s/)[0] || s;
  return sapShortText(first);
}

function sapShortText(text, max = 60) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp >= max / 2 ? cut.slice(0, sp) : cut).replace(/[\s.,;:(\-–—]+$/, '');
}

// Remove markdown code fences the model may wrap generated source in.
function stripCodeFences(text) {
  const t = String(text ?? '').trim();
  const m = t.match(/^```[\w-]*\s*\n([\s\S]*?)\n?```\s*$/);
  return m ? m[1].trim() : t;
}

// Domains and data elements have no source in ADT: their definition is a set of
// properties (type, length, domain, labels) that the bridge writes after creating them.
// Ask the AI for those properties as JSON. `related` = other blueprint objects.
const _langName = c => ({ ES: 'Spanish', EN: 'English', PT: 'Portuguese', DE: 'German', FR: 'French', IT: 'Italian' })[c] ?? c;
// language: SAP logon language of the write — the texts (labels, fixed values, messages) are written in it.
function buildDdicPropsPrompt(type, obj, caseData, related = [], feedback = '', language = null) {
  if (type === 'message_class') return buildMessageClassPrompt(obj, caseData, feedback, language);
  if (type !== 'domain' && type !== 'data_element') return null;
  const others = (related ?? [])
    .filter(o => o && o.id !== obj.id && ['domain', 'data_element', 'table', 'structure'].includes(o.type))
    .map(o => `- ${o.name} (${o.type})${o.description ? ': ' + String(o.description).slice(0, 160) : ''}`)
    .join('\n');
  const prev = obj.previousCode ? `\nPrevious definition (revise it):\n${String(obj.previousCode).slice(0, 2000)}\n` : '';
  const fb = feedback ? `\nFeedback to apply:\n${feedback}\n` : '';
  const head = `SAP ABAP Dictionary ${type === 'domain' ? 'domain' : 'data element'} ${obj.name}.
Description / spec: ${obj.description ?? ''}
Case: ${caseData?.title ?? ''} · SAP module: ${caseData?.area_sap ?? 'general'}
${others ? `Other objects in this solution:\n${others}\n` : ''}${prev}${fb}`;
  if (type === 'domain') {
    return `${head}
Return ONLY a JSON object (no markdown) with the domain's technical definition:
{"datatype":"CHAR","length":4,"decimals":0,"outputLength":4,"lowercase":false,"fixValues":[{"low":"A","text":"Active"}]}
Rules: datatype is a DDIC type (CHAR, NUMC, DEC, INT4, DATS, TIMS, CURR, QUAN, CUKY, UNIT, LANG, CLNT, STRG, RAW...). Use the length the spec gives; DATS=8, TIMS=6, CUKY=5, UNIT=3, LANG=1, CLNT=3. decimals only for DEC/CURR/QUAN. fixValues only if the spec lists allowed values (low max 10 chars, text max 60), otherwise [].${language ? ` Fixed value texts in ${_langName(language)} (the SAP logon language ${language}).` : ''}`;
  }
  return `${head}
Return ONLY a JSON object (no markdown) with the data element's definition:
{"domain":"ZD_EXAMPLE","dataType":"CHAR","length":4,"decimals":0,"labels":{"short":"Pay code","medium":"Payment code","long":"Payment terms code","heading":"Pay code"}}
Rules: if a domain from the list above (or a standard SAP domain) fits, set "domain" to it and copy its dataType/length; otherwise set "domain":"" and give a DDIC dataType and length directly. Labels: short max 10, medium max 20, long max 40, heading max 55 characters, in ${language ? `${_langName(language)} (the SAP logon language ${language})` : "the case's language"}.`;
}

// Message class: the messages (number + text) the bridge writes after creating the class.
function buildMessageClassPrompt(obj, caseData, feedback = '', language = null) {
  const prev = obj.previousCode ? `\nPrevious messages (revise them):\n${String(obj.previousCode).slice(0, 3000)}\n` : '';
  const fb = feedback ? `\nFeedback to apply:\n${feedback}\n` : '';
  return `SAP message class ${obj.name} (SE91).
Description / spec: ${obj.description ?? ''}
Case: ${caseData?.title ?? ''} · SAP module: ${caseData?.area_sap ?? 'general'}
${prev}${fb}
Return ONLY a JSON object (no markdown) with the messages of the class:
{"messages":[{"msgno":"001","text":"Document &1 sent","selfExplanatory":true}]}
Rules: the messages the description lists, with its numbers and texts, in ${language ? `${_langName(language)} (the SAP logon language ${language}; translate them if the description is in another language)` : 'the language of the description'}; when it gives no numbers, number them 001, 002, … Placeholders &1 … &4 where the description has variables. Text at most 73 characters. Do not invent messages the description does not ask for.`;
}

function parseDdicProps(text) {
  const t = String(text ?? '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('AI did not return a JSON definition');
  return JSON.parse(m[0]);
}

// Prompt for DDIC sources edited as DDL in ADT (S/4HANA table/structure editor).
// Returns null for other types. `related` = other blueprint objects (e.g. data
// elements) the definition should reference.
function buildDdicSourcePrompt(type, obj, caseData, related = []) {
  if (type !== 'table' && type !== 'structure') return null;
  const name = String(obj.name ?? '').toLowerCase();
  const dtels = (related ?? [])
    .filter(o => o && o.id !== obj.id && (o.type === 'data_element' || o.type === 'domain' || o.type === 'structure'))
    .map(o => `- ${o.name} (${o.type})${o.description ? ': ' + String(o.description).slice(0, 140) : ''}`)
    .join('\n');
  const common = `Name: ${obj.name}
Description / spec: ${obj.description ?? ''}
Case: ${caseData?.title ?? ''} · SAP module: ${caseData?.area_sap ?? 'general'}
${dtels ? `\nCustom dictionary objects in this solution — use them where they fit:\n${dtels}\n` : ''}
Rules:
- This is ABAP Dictionary DDL as edited in ADT, NOT a CDS view: never use "define view", "define view entity" or @AbapCatalog.sqlViewName.
- Field names lowercase, max 16 characters.
- Type each field with a data element (custom ones above, or standard SAP ones such as vkorg, vtweg, waers, matnr); use built-in types like abap.char(10) / abap.numc(3) only when no data element fits.
- @EndUserText.label at most 60 characters.
- Output ONLY the DDL source: no markdown fences, no explanations.`;
  if (type === 'table') {
    return `Write the ABAP Dictionary DDL source for the transparent database table ${obj.name} (SAP S/4HANA, ADT table editor).
${common}
- Client-dependent: first field "key mandt : mandt not null;", then the remaining key fields with "key ... not null;", then the non-key fields.
- deliveryClass #C for customizing/configuration tables, #A for application data.

Format:
@EndUserText.label : 'Short description'
@AbapCatalog.enhancement.category : #NOT_EXTENSIBLE
@AbapCatalog.tableCategory : #TRANSPARENT
@AbapCatalog.deliveryClass : #C
@AbapCatalog.dataMaintenance : #ALLOWED
define table ${name} {
  key mandt : mandt not null;
  key <field> : <data element> not null;
  <field>     : <data element>;
}`;
  }
  return `Write the ABAP Dictionary DDL source for the structure ${obj.name} (SAP S/4HANA, ADT structure editor).
${common}
- A structure has no key fields and no mandt.

Format:
@EndUserText.label : 'Short description'
@AbapCatalog.enhancement.category : #NOT_EXTENSIBLE
define structure ${name} {
  <field> : <data element>;
}`;
}

// Description for the one transport a case's objects go into when the bridge has to
// create it (SAP allows 60 characters). Template and length: Settings → SAP MCP ADT Policy → Implementation.
// Default template text for a case (without the case's own description).
function templateTransportDescription(caseData, settings) {
  return caseTransportDescription(caseData, { ...settings, sap_impl_tr_desc: {} });
}

// Transport description of a case's requests: the one set for the case (SAP Implementation setup, or
// taken from the approved spec), else the template of Settings → SAP MCP Policy → Implementation.
function caseTransportDescription(caseData, settings) {
  const pol = implPolicy(settings);
  const own = (settings?.['sap_impl_tr_desc'] ?? {})[caseData?.id];
  const ownText = typeof own === 'string' ? own : own?.text;
  if (String(ownText ?? '').trim()) return sapShortText(String(ownText).trim(), 60);
  const tpl = typeof pol.transport_description_template === 'string' && pol.transport_description_template.trim()
    ? pol.transport_description_template : SAP_IMPL_POLICY_DEFAULTS.transport_description_template;
  const vals = { case_ref: caseData?.case_ref ?? '', title: caseData?.title ?? '', case_id: caseData?.id ?? '', date: new Date().toISOString().slice(0, 10) };
  const text = tpl.replace(/\{(case_ref|title|case_id|date)\}/g, (_, k) => String(vals[k]));
  return sapShortText(text, Math.min(60, implNum(pol, 'transport_description_max', 1)));
}

// Add a transport the pipeline wrote an object into to the case's Transport tab
// list (case_transport_requests). Best-effort: never blocks or fails the write.
async function recordCaseTransport(caseId, requestNumber, objectName, objectType) {
  if (!caseId || !requestNumber) return;
  try {
    const { error } = await supabase.rpc('record_case_transport', {
      p_case_id: caseId, p_request_number: requestNumber,
      p_object_name: objectName ?? null, p_object_type: objectType ?? null,
    });
    if (error) console.warn('record_case_transport failed:', error.message);
  } catch (e) {
    console.warn('record_case_transport failed:', e?.message);
  }
}

// Pipeline status for a successful bridge write. An object only counts as 'done'
// once SAP has activated it and confirmed it exists; otherwise it stays visibly
// unfinished ('inactive' / 'unverified') and dependents remain blocked.
// steps: true = succeeded, false = failed, null = not applicable / skipped by policy.
// Done = written AND activated (AND confirmed). Message classes are active as soon as they
// are created, so activation does not apply to them; everything else must report a
// successful activation - "not attempted" (null) is not done.
const SAP_NO_ACTIVATION_TYPES = new Set(['message_class']);
function sapApplyOutcome(result, objectType) {
  const st = result?.steps ?? {};
  let activated = st.activated !== undefined ? st.activated : (result?.activateError ? false : null);
  if (activated == null && !SAP_NO_ACTIVATION_TYPES.has(objectType)) activated = false;
  const verified  = st.verified !== undefined ? st.verified
    : (result?.verify && !result.verify.skipped ? result.verify.ok === true : null);
  const steps = {
    existed: st.existed ?? null,
    created: st.created ?? null,
    updated: st.updated ?? (st.created ? null : true),
    unlocked: st.unlocked ?? null,
    activated,
    verified,
  };
  const status = activated === false ? 'inactive' : verified === false ? 'unverified' : 'done';
  return { status, steps };
}

const SAP_OUTCOME_HINT = {
  inactive:   'Written to SAP but not activated — see the SAP activation messages, fix the definition and press Retry.',
  unverified: 'Written to SAP but SAP did not confirm it exists — check it in SAP or press Retry.',
};

// Write options from Settings → SAP MCP ADT Policy → Implementation (timeout, retries).
// Tokens for asking again an AI answer cut by max_tokens (Settings → Implementation → retry tokens; at most 64000).
function retryTokens(pol, current) { return Math.min(64000, Math.max(implNum(pol, 'retry_max_tokens', 4000), (Number(current) || 0) * 2)); }

function implWriteOpts(settings, onRetry) {
  const pol = implPolicy(settings);
  return { timeoutS: implNum(pol, 'write_timeout_s', 1), retries: implNum(pol, 'write_retries', 0), lockedTransport: pol.locked_object_transport === 'stop' ? 'stop' : 'use', ...(onRetry ? { onRetry } : {}) };
}

// SAP's syntax error text from a bridge write result (write rejected by the syntax check, or
// written but not activated because of syntax errors); null when it is not a syntax error.
function sapSyntaxErrorText(result) {
  if (!result) return null;
  if (!result.ok && (result.step === 'syntaxCheck' || /syntax/i.test(result.error ?? ''))) return String(result.error ?? '').slice(0, 2000);
  if (result.ok && /syntax/i.test(result.activateError ?? '')) return String(result.activateError).slice(0, 2000);
  return null;
}

async function sapWriteSourceDetail(config, objectType, objectName, source, transportRequest, pkg, description, policy, capabilities, globalObjectMap, opts = {}) {
  const _baseCfg = resolveObjectTypeConfig(objectType, objectName, globalObjectMap, config.adt_object_map);
  // Explicit ADT path of the object (obj.adtPath): it already exists there, so it is never auto-created.
  const objCfg = opts.adtPath
    ? { ..._baseCfg, path: opts.adtPath, url: opts.adtPath.replace(/\/source\/main$/, ''), objtype: opts.adtObjtype || _baseCfg.objtype, createOnly: false, _explicit: true }
    : _baseCfg;
  const path = objCfg.path;
  // No source = "create the skeleton only" (adt-create-only policy, e.g. tables).
  // Use the bridge's create-only path, which treats "already exists" as success and
  // then unlocks/activates/verifies; the source path would try to write a null source.
  const createOnly = (objCfg.createOnly ?? false) || source == null;

  // For types with no ABAP source and not createOnly: must be done manually
  if (!path && !createOnly && !opts.deleteObject) {
    return { ok: false, error: `Object type '${objectType}' (${objectName}) has no ABAP source — create it manually` };
  }

  // ADT bridge mode: enqueue the write job in Supabase.
  // The bridge polls every 3s, applies the write to SAP server-side, and writes back the result.
  // This bypasses the Cloudflare quick tunnel entirely for writes (Vercel IPs get 502 from Cloudflare).
  const proxyUrl = config.proxyUrl?.trim() || config._vpnProxyUrl?.trim();
  const adtWriteBase = proxyUrl?.replace(/\/sap-proxy\/?$/, '');
  if (adtWriteBase && !adtWriteBase.includes('/api/sap-proxy')) {
    // Timeout and retries: Settings → SAP MCP ADT Policy → Implementation (opts from implWriteOpts).
    // Retries only on network errors, timeouts and HTTP 5xx; SAP answers (validation errors) are returned as-is.
    const timeoutMs = Math.max(1, Number(opts.timeoutS) || SAP_IMPL_POLICY_DEFAULTS.write_timeout_s) * 1000;
    const retries = Math.max(0, Math.min(5, Math.floor(Number(opts.retries) || 0)));
    for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch('/api/adt-write', {
        method: 'POST',
        // /api/adt-write forwards the app token to the bridge, which requires it
        headers: { 'Content-Type': 'application/json', ...(await bridgeAuthHeaders()) },
        body: JSON.stringify({
          bridgeUrl: adtWriteBase,
          host: config.host, username: config.username,
          password: config.password, client: config.client || '100',
          // Logon language: the environment's, else the user's (texts are written to SAP in it).
          language: sapLogonLanguage(config),
          path: path || objCfg.url || (opts.deleteObject ? `/remove/${objectName}` : undefined),
          source: createOnly ? '' : source,
          transport: transportRequest,
          // Used only if the bridge has to create a transport (one per case, not per object)
          transportDescription: opts.transportDescription || undefined,
          parentName: pkg || '$TMP',
          name: (opts.adtName || objectName).toUpperCase(),
          // Server-side validation (/api/adt-write): which case and blueprint type this is for
          caseId: opts.caseId || undefined,
          objectType,
          description: sapObjectShortText(description, opts.ddicProperties),
          objtype: objCfg.objtype,
          autoCreate: !!(objCfg.objtype) && !objCfg._explicit,
          createOnly,
          ...(opts.ddicProperties ? { ddicProperties: opts.ddicProperties, overwriteDdic: !!opts.overwriteDdic } : {}),
          ...(opts.abapLanguageVersion ? { abapLanguageVersion: opts.abapLanguageVersion } : {}),
          ...(opts.deleteObject ? { deleteObject: true, ...(opts.allowBopf ? { allowBopf: true } : {}) } : {}),
          ...(opts.lockedTransport === 'stop' ? { lockedTransport: 'stop' } : {}),
          policy: policy ?? SAP_ADT_WRITE_POLICY_DEFAULTS,
          capabilities: capabilities ?? SAP_ADT_CAPABILITIES_DEFAULTS,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const rawText = await r.text();
      let data;
      try { data = JSON.parse(rawText); }
      catch { data = { ok: false, error: `Invalid response from bridge (HTTP ${r.status}): ${rawText.slice(0, 200)}` }; }
      if (r.status >= 500 && data?.ok !== true && attempt < retries) {
        opts.onRetry?.(attempt + 1, `HTTP ${r.status}`);
        await new Promise(res => setTimeout(res, 2000 * (attempt + 1)));
        continue;
      }
      return data;
    } catch (e) {
      if (attempt < retries) {
        opts.onRetry?.(attempt + 1, e.message?.slice(0, 80) || 'network error');
        await new Promise(res => setTimeout(res, 2000 * (attempt + 1)));
        continue;
      }
      return { ok: false, phase: 'write', error: e.message?.slice(0, 120) || 'Queue write failed' };
    }
    }
  }

  // Fallback: direct or Vercel-proxy path (original CSRF + PUT flow)
  let csrfToken = '';
  let csrfError = null;
  try {
    csrfToken = await sapGetCsrfToken(config);
  } catch (e) {
    csrfError = e.message;
  }

  let res;
  try {
    res = await sapApiRequest(config, path, {
      method: 'PUT',
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
        Accept: 'application/xml',
        ...(transportRequest ? { corrNbr: transportRequest } : {}),
      },
      body: source,
    });
  } catch (e) {
    const corsHint = `Load failed — SAP needs CORS configured for PUT requests from ${typeof window !== 'undefined' ? window.location.origin : 'this domain'}. ` +
      `Ask your SAP basis team to allow PUT, X-CSRF-Token, corrNbr in SICF CORS settings.` +
      (csrfError ? ` (CSRF fetch also failed: ${csrfError})` : '');
    return { ok: false, phase: 'write', error: corsHint };
  }

  const body = await res.text().catch(() => '');
  if (!res.ok && res.status === 403 && csrfError) {
    return {
      ok: false, phase: 'csrf', status: res.status,
      error: `SAP requires CSRF token but the prefetch was blocked (likely CORS). ` +
        `Enable X-CSRF-Token in SICF CORS allowed headers. Detail: ${csrfError}`,
    };
  }
  return { ok: res.ok, status: res.status, body: body.slice(0, 200), phase: 'write' };
}

// Map ADT service href patterns → human-readable capability labels
function _inferCapabilities(xml) {
  const caps = [];
  const check = (pattern, label) => { if (pattern.test(xml)) caps.push(label); };
  check(/\/adt\/oo\/classes/,         'OO ABAP (Classes)');
  check(/\/adt\/functions/,           'Function Modules');
  check(/\/adt\/programs/,            'Programs & Reports');
  check(/\/adt\/ddic/,                'DDIC (Tables, Structures, Types)');
  check(/\/adt\/businessservices|\/adt\/odata/i, 'OData / Business Services');
  check(/\/adt\/rap|\/adt\/businessobjects/i,    'RAP (Business Objects)');
  check(/\/adt\/enhancements|\/adt\/badi/i,      'BADIs & Enhancement Spots');
  check(/\/adt\/fiori|\/adt\/ui5/i,              'Fiori / UI5');
  check(/\/adt\/bsp/,                            'BSP Applications');
  check(/\/adt\/atc/,                            'ATC (Code Inspector)');
  check(/\/adt\/abapunit/,                       'ABAP Unit Tests');
  check(/\/adt\/repository\/informationsystem/i, 'Repository Information System');
  return caps;
}

// Detect the most likely ABAP object type from free text (title + description)
function detectSapObjectType(text) {
  const t = (text ?? '').toUpperCase();
  if (/\bclass\b|\/class\b|CL_/.test(t))          return 'class';
  if (/\bfm\b|function.?module|function.?group/.test(t)) return 'function_module';
  if (/\btable\b|dbtable|ddic|structure|data.?element/.test(t)) return 'table';
  if (/\benhancement\b|badi\b|impl(ementation)?\b/.test(t)) return 'enhancement';
  if (/\breport\b|program\b/.test(t))              return 'program';
  return null; // unknown — callers should try multiple types
}

async function sapLiveCheck(config) {
  try {
    const res = await sapApiRequest(config, '/sap/bc/adt/discovery', {
      headers: { Accept: 'application/atomsvc+xml' },
    });
    if (!res.ok) return { error: res.status };
    // The XML declaration (<?xml version="1.0"…?>) is not the SAP release.
    const xml = (await res.text()).replace(/<\?xml[^>]*\?>/g, '');

    // ADT uses namespace-prefixed elements/attrs: <atom:title>, adtcore:release="...", etc.
    // All regexes match the attribute value regardless of prefix (e.g. adtcore:release="757")
    // The first <atom:title> of the discovery document is a service collection (e.g. "BOPF"),
    // not the system — so no title is taken from it.
    let title  = '';
    let ver    = xml.match(/(?::)?release="([^"]+)"/)?.[1] ?? xml.match(/version="([^"]+)"/)?.[1] ?? '';
    let spVer  = xml.match(/(?::)?sp="([^"]+)"/)?.[1] ?? '';
    let sid    = xml.match(/systemId="([^"]+)"/i)?.[1] ?? '';
    let client = xml.match(/(?::)?client="(\d+)"/i)?.[1] ?? xml.match(/sap-client[^=]*=\s*"?(\d{3})/)?.[1] ?? '';

    const capabilities = _inferCapabilities(xml);

    // Second call: software component list + version fallback from system settings
    let components = [];
    try {
      const settRes = await sapApiRequest(config, '/sap/bc/adt/system/settings', {
        headers: { Accept: 'application/xml, application/vnd.sap.adt.system.settings.v2+xml, */*' },
      });
      if (settRes.ok) {
        const settXml = (await settRes.text()).replace(/<\?xml[^>]*\?>/g, '');
        // Also extract version attributes if not found in discovery XML
        if (!ver)    ver    = settXml.match(/(?::)?release="([^"]+)"/)?.[1] ?? settXml.match(/version="([^"]+)"/)?.[1] ?? '';
        if (!spVer)  spVer  = settXml.match(/(?::)?sp="([^"]+)"/)?.[1] ?? '';
        if (!sid)    sid    = settXml.match(/systemId="([^"]+)"/i)?.[1] ?? '';
        if (!client) client = settXml.match(/(?::)?client="(\d+)"/i)?.[1] ?? '';
        // Match <adtbase:softwareComponent name="..."> or <softwareComponent name="...">
        const compMatches = [...settXml.matchAll(/softwareComponent[^>]+name="([^"]+)"/gi)];
        if (compMatches.length) {
          components = compMatches.map(m => m[1]).filter(Boolean);
        } else {
          // Fallback: category-based match
          const alt = [...settXml.matchAll(/name="([^"]+)"[^>]*category="[^"]*software[^"]*"/gi)];
          components = alt.map(m => m[1]).filter(Boolean);
        }
      }
    } catch { /* system/settings is optional — ignore failures */ }

    // Build systemInfo after both calls so we have all available attributes
    const parts = [
      sid ? `SID: ${sid}` : (config?.name ? String(config.name) : title),
      ver && `Release ${ver}`,
      spVer && `SP ${spVer}`,
      client && `Client ${client}`,
    ].filter(Boolean);
    // If no version info from ADT, show top software components as proof of live connection
    const compSummary = !ver && components.length ? `Components: ${components.slice(0, 3).join(', ')}` : '';
    const host = String(config?.host ?? '').replace(/^https?:\/\//, '').replace(/\/$/, '');
    const systemInfo = [parts.join(' | ') || compSummary || 'Connected', host && `(${host})`].filter(Boolean).join(' ');

    return { systemInfo, capabilities, components, sid, client };
  } catch (e) { return { error: 0, message: e?.message ?? String(e) }; }
}

function sapObjectPath(objectType, objectName) {
  const n = (objectName ?? '').toUpperCase();
  switch (objectType) {
    case 'program':
    case 'report':      return `/sap/bc/adt/programs/programs/${n}/source/main`;
    case 'include':     return `/sap/bc/adt/programs/includes/${n}/source/main`;
    case 'class':       return `/sap/bc/adt/oo/classes/${n}/source/main`;
    case 'function_module':
    case 'bapi': {
      const [fg, fm] = n.includes('/') ? n.split('/') : [n, n];
      return `/sap/bc/adt/functions/groups/${fg}/fmodules/${fm}/source/main`;
    }
    case 'table':       return `/sap/bc/adt/ddic/tables/${n}/source/main`;
    case 'structure':   return `/sap/bc/adt/ddic/structures/${n}/source/main`;
    case 'enhancement': return `/sap/bc/adt/enhancements/${n}/source/main`;
    case 'badi':        return `/sap/bc/adt/enhancements/badi_impl/${n}/source/main`;
    // Dictionary objects without ABAP source (properties set via ADT metadata, not source/main)
    case 'domain':
    case 'data_element':
    case 'message_class': return null;
    // Non-ADT objects: must be created manually
    case 'smartform':
    case 'odata':
    case 'config':      return null;
    default:            return `/sap/bc/adt/programs/programs/${n}/source/main`;
  }
}

function sapObjectUrl(objectType, objectName) {
  const n = (objectName ?? '').toUpperCase();
  switch (objectType) {
    case 'program':
    case 'report':      return `/sap/bc/adt/programs/programs/${n}`;
    case 'include':     return `/sap/bc/adt/programs/includes/${n}`;
    case 'class':       return `/sap/bc/adt/oo/classes/${n}`;
    case 'function_module':
    case 'bapi': {
      const [fg] = n.includes('/') ? n.split('/') : [n];
      return `/sap/bc/adt/functions/groups/${fg}`;
    }
    case 'table':       return `/sap/bc/adt/ddic/tables/${n}`;
    case 'structure':   return `/sap/bc/adt/ddic/structures/${n}`;
    case 'enhancement': return `/sap/bc/adt/enhancements/${n}`;
    case 'badi':        return `/sap/bc/adt/enhancements/badi_impl/${n}`;
    case 'domain':      return `/sap/bc/adt/ddic/domains/${n}`;
    case 'data_element':return `/sap/bc/adt/ddic/dataelements/${n}`;
    case 'message_class':return `/sap/bc/adt/messageclass/${n}`;
    default:            return `/sap/bc/adt/programs/programs/${n}`;
  }
}

function sapAdtObjtype(objectType) {
  switch (objectType) {
    case 'program':
    case 'report':      return 'PROG/P';
    case 'include':     return 'PROG/I';
    case 'class':       return 'CLAS/OC';
    case 'function_module':
    case 'bapi':        return 'FUGR/FF';
    case 'enhancement': return 'ENHO';
    case 'domain':      return 'DOMA/DD';
    case 'data_element':return 'DTEL/DE';
    case 'message_class':return 'MSAG/N';
    default:            return null;
  }
}

// Types that are created via ADT metadata (no ABAP source/main), just createObject + activate
function sapIsCreateOnly(objectType) {
  return objectType === 'domain' || objectType === 'data_element' || objectType === 'message_class';
}

// Current source with the reason when there is none: { source } | { notFound: true } | { error }.
// Only an explicit 404 means "not in SAP"; a timeout or another error means "unknown".
async function sapFetchSourceDetail(config, objectType, objectName) {
  const enc = encodeURIComponent(String(objectName ?? '').toLowerCase());
  const path = objectType === 'raw_path' ? String(objectName ?? '')   // explicit ADT source path of the object (obj.adtPath)
    : objectType === 'interface_def' ? `/sap/bc/adt/oo/interfaces/${enc}/source/main`
    : objectType === 'class_def' ? `/sap/bc/adt/oo/classes/${enc}/source/main`   // any class, namespaced too (/SCMTMS/CL_…)
    : objectType === 'structure_def' ? `/sap/bc/adt/ddic/structures/${enc}/source/main`
    : objectType === 'ddls_def' ? `/sap/bc/adt/ddic/ddl/sources/${enc}/source/main`
    : sapObjectPath(objectType, objectName);
  if (!path) return { error: 'no source path for this object type' };
  try {
    const res = await sapApiRequest(config, path, {
      headers: { Accept: 'text/plain, application/vnd.sap.adt.abapsource+text, */*' },
      signal: AbortSignal.timeout(60000),
    });
    if (res.status === 404) return { notFound: true };
    if (!res.ok) return { error: `HTTP ${res.status}` };
    return { source: await res.text() };
  } catch (e) {
    return { error: (e?.name === 'TimeoutError' ? 'timed out' : e?.message) || 'request failed' };
  }
}

// Version history of an object in SAP (ADT "Revision History": the versions in the version database,
// e.g. one per released transport task). Read-only. Returns [{ uri, version, title, date, author }].
async function sapFetchRevisions(config, objectType, objectName) {
  const objUrl = sapObjectUrl(objectType, objectName);
  if (!objUrl) return { error: 'no ADT URL for this object type' };
  try {
    const st = await sapApiRequest(config, objUrl, { headers: { Accept: 'application/*' }, signal: AbortSignal.timeout(60000) });
    if (!st.ok) return { error: `HTTP ${st.status}` };
    const doc = new DOMParser().parseFromString(await st.text(), 'application/xml');
    const REL = 'http://www.sap.com/adt/relations/versions';
    const links = [...doc.getElementsByTagNameNS('*', 'link')].filter(l => l.getAttribute('rel') === REL);
    // A class has one link per include: take the main include's.
    const main = links.find(l => (l.parentNode?.getAttribute?.('class:includeType') ?? '') === 'main') ?? links[0];
    if (!main) return { versions: [] };
    const href = main.getAttribute('href');
    const versionsUrl = href.startsWith('/') ? href : `${objUrl.replace(/\/$/, '')}/${href.replace(/^\.\//, '')}`;
    const res = await sapApiRequest(config, versionsUrl, { headers: { Accept: 'application/atom+xml;type=feed' }, signal: AbortSignal.timeout(60000) });
    if (!res.ok) return { error: `HTTP ${res.status}` };
    const feed = new DOMParser().parseFromString(await res.text(), 'application/xml');
    const versions = [...feed.getElementsByTagNameNS('*', 'entry')].map(e => {
      const q = tag => e.getElementsByTagNameNS('*', tag)[0];
      const vlink = [...e.getElementsByTagNameNS('*', 'link')].find(l => l.getAttribute('adtcore:name'));
      return {
        uri: q('content')?.getAttribute('src') ?? '',
        version: vlink?.getAttribute('adtcore:name') ?? q('id')?.textContent ?? '',
        title: q('title')?.textContent ?? '',
        date: q('updated')?.textContent ?? '',
        author: q('author')?.getElementsByTagNameNS('*', 'name')[0]?.textContent ?? '',
      };
    }).filter(v => v.uri);
    return { versions };
  } catch (e) {
    return { error: (e?.name === 'TimeoutError' ? 'timed out' : e?.message) || 'request failed' };
  }
}
async function sapFetchRevisionSource(config, uri) {
  try {
    const res = await sapApiRequest(config, uri, { headers: { Accept: 'text/plain, */*' }, signal: AbortSignal.timeout(60000) });
    if (!res.ok) return { error: `HTTP ${res.status}` };
    return { source: await res.text() };
  } catch (e) {
    return { error: e?.message || 'request failed' };
  }
}

async function sapFetchSource(config, objectType, objectName) {
  const path = sapObjectPath(objectType, objectName);
  const res = await sapApiRequest(config, path, {
    headers: { Accept: 'text/plain, application/vnd.sap.adt.abapsource+text, */*' },
  });
  if (!res.ok) return null;
  return res.text();
}

async function sapWriteSource(config, objectType, objectName, source, transportRequest) {
  const path = sapObjectPath(objectType, objectName);
  const csrfToken = await sapGetCsrfToken(config);
  const res = await sapApiRequest(config, path, {
    method: 'PUT',
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-CSRF-Token': csrfToken,
      Accept: 'application/xml',
      ...(transportRequest ? { corrNbr: transportRequest } : {}),
    },
    body: source,
  });
  return res.ok;
}

// ============================================================
// SAP INTEGRATION PANEL (ClientProfileView tab)
// ============================================================
const SAP_ENV_TYPE_META = {
  dev: { label: 'Development (DEV)', color: 'bg-blue-100 text-blue-700' },
  qas: { label: 'Quality (QAS)',     color: 'bg-amber-100 text-amber-700' },
  prd: { label: 'Production (PRD)', color: 'bg-red-100 text-red-700' },
  snd: { label: 'Sandbox (SND)',    color: 'bg-green-100 text-green-700' },
};

// Environment form → "Transport defaults": optional env.transportDefaults, the starting values of the
// Transport tab when this environment is selected (empty = TRANSPORT_ENV_DEFAULTS). Saved with the environment.
function EnvTransportDefaults({ env, canEdit, onChange }) {
  const [open, setOpen] = useState(false);
  const td = { ...TRANSPORT_ENV_DEFAULTS, ...(env.transportDefaults ?? {}) };
  const set = (k, v) => onChange({ ...td, [k]: v });
  const selCls = "w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100";
  const rows = [
    { k: 'mode', label: 'Transport mode', desc: 'External = between systems; internal = between clients of the same system.', opts: [['external', 'External (different systems)'], ['internal', 'Internal (same system)']] },
    { k: 'stopOnError', label: 'Stop on error', desc: 'Pause the import / release sequence when a transport fails.', opts: [['true', 'Yes'], ['false', 'No']] },
    { k: 'type', label: 'Request type', desc: 'Type preselected when a transport request is added by hand.', opts: [['workbench', 'Workbench'], ['customizing', 'Customizing']] },
    { k: 'bcsetTarget', label: 'BC set target', desc: 'System type preselected for a new BC set / building block.', opts: [['ecc', 'SAP ECC'], ['s4_onprem', 'S/4HANA On-Prem'], ['s4_cloud', 'S/4HANA Cloud']] },
    { k: 'activate', label: 'BC set activation', desc: 'U = update (keep existing values), O = overwrite all values.', opts: [['U', 'U — Update'], ['O', 'O — Overwrite']] },
  ];
  return (
    <div className="border-t border-gray-100 dark:border-gray-700 pt-3">
      <button type="button" onClick={() => setOpen(o => !o)} className="flex items-center gap-2 w-full text-left group">
        <ChevronRight size={12} className={`text-gray-400 transition-transform ${open ? 'rotate-90' : ''}`} />
        <span className="text-xs font-semibold text-gray-400 uppercase tracking-wide group-hover:text-gray-600 dark:group-hover:text-gray-300">Transport defaults</span>
        {env.transportDefaults && (
          <span className="ml-auto text-[10px] bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 px-2 py-0.5 rounded-full">custom</span>
        )}
      </button>
      {open && (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-gray-400 leading-snug">Starting values of the Transport tab when this environment is selected. Saved with the environment.</p>
          {rows.map(({ k, label, desc, opts }) => (
            <div key={k} className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
              <div>
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">{label}</p>
                <p className="text-[11px] text-gray-400 leading-snug">{desc}</p>
              </div>
              <select value={String(td[k])} disabled={!canEdit} className={selCls}
                onChange={e => set(k, k === 'stopOnError' ? e.target.value === 'true' : e.target.value)}>
                {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
          ))}
          {env.transportDefaults && canEdit && (
            <button type="button" onClick={() => onChange(undefined)} className="text-xs text-red-600 dark:text-red-400 hover:text-red-600">
              Use the standard defaults
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function SapIntegrationPanel({ clientId, auth, editable = null }) {
  const { t, lang } = useT();
  const ssCtx = useSystemSettings();
  const allConfigs = ssCtx.settings['sap_integration'] ?? {};
  const clientRaw = allConfigs[clientId] ?? {};

  // Backward compat: old format was flat { host, client, ... } — migrate to environments array
  const initialEnvs = clientRaw.environments ?? (
    clientRaw.host ? [{ id: 'default', name: 'Default', envType: 'dev', ...clientRaw }] : []
  );

  // Client-scoped VPN / DB connections
  const { connections: clientConns, addConnection: addClientConn } = useDbConnections(clientId);

  const [environments, setEnvironments] = useState(initialEnvs);
  const [expandedId, setExpandedId] = useState(null);
  const [testStates, setTestStates] = useState({});
  const [testErrors, setTestErrors] = useState({});
  const [adtWarnings, setAdtWarnings] = useState({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [showPasswords, setShowPasswords] = useState({});
  const [expandedAdtPaths, setExpandedAdtPaths] = useState({});
  const [vmCfgExpanded, setVmCfgExpanded] = useState({});
  const [addVpnFormEnvId, setAddVpnFormEnvId] = useState(null);
  const [vpnDraft, setVpnDraft] = useState({ conn_name: '', remote_gateway: '', username: '', password: '', trusted_cert: '' });
  const [addVpnSaving, setAddVpnSaving] = useState(false);

  const _permEdit = usePermissions(auth).can('edit_sap_setup') || auth.isClient;
  const canEdit = editable ?? _permEdit;

  async function saveEnvironments(envs) {
    setSaving(true);
    // Passwords go to the protected server-side store; the settings keep only has_password.
    let stored;
    try { stored = await storeSapEnvPasswords(clientId, envs); }
    catch (e) { setSaving(false); alert(e.message); return; }
    setEnvironments(stored);
    try { await ssCtx.setSapIntegrationEntry(clientId, { ...(allConfigs[clientId] ?? {}), environments: stored }); }
    catch (e) { setSaving(false); alert(e.message); return; }
    setSaving(false); setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  }

  // Copy of an environment (e.g. same system, another client): every setting except the password,
  // which is kept server-side per environment and must be entered again. Saved with "Save".
  function copyEnvironment(env) {
    const { password, has_password, ...rest } = env ?? {};
    const copy = { ...rest, id: crypto.randomUUID(), name: `${env.name || 'Environment'} (${lang === 'es' ? 'copia' : 'copy'})`, password: '' };
    const i = environments.findIndex(e => e.id === env.id);
    setEnvironments([...environments.slice(0, i + 1), copy, ...environments.slice(i + 1)]);
    setExpandedId(copy.id);
  }

  function addEnvironment() {
    const newEnv = {
      id: crypto.randomUUID(),
      name: 'New Environment',
      envType: 'dev',
      host: '',
      client: '100',
      username: '',
      password: '',
      proxyUrl: '',
      type: 's4hana',
      liveCheckOnGenerate: false,
      autoImplementEnabled: false,
    };
    const updated = [...environments, newEnv];
    setEnvironments(updated);
    setExpandedId(newEnv.id);
  }

  function updateEnvField(id, field, value) {
    setEnvironments(prev => prev.map(e => e.id === id ? { ...e, [field]: value } : e));
    setTestStates(p => ({ ...p, [id]: null }));
  }

  function deleteEnv(id) {
    const updated = environments.filter(e => e.id !== id);
    setEnvironments(updated);
    if (expandedId === id) setExpandedId(null);
    saveEnvironments(updated);
  }

  function enrichEnvWithVpn(env) {
    const linkedConn = env.connectionId ? (clientConns ?? []).find(c => c.id === env.connectionId) : null;
    const vpnProxyUrl = linkedConn?.db_type === 'vpn' ? linkedConn.meta?.proxy_url?.trim() : null;
    return vpnProxyUrl ? { ...env, _vpnProxyUrl: vpnProxyUrl } : env;
  }

  async function testConnection(env) {
    setTestStates(p => ({ ...p, [env.id]: 'testing' }));
    setTestErrors(p => ({ ...p, [env.id]: null }));
    setAdtWarnings(p => ({ ...p, [env.id]: null }));
    const enriched = enrichEnvWithVpn(env);
    const effectiveProxy = enriched.proxyUrl?.trim() || enriched._vpnProxyUrl;
    try {
      const result = await sapLiveCheck(enriched);
      if (result && !result.error) {
        setTestStates(p => ({ ...p, [env.id]: 'ok' }));
        if (env.type === 'ecc') setAdtWarnings(p => ({ ...p, [env.id]: 'active' }));
      } else {
        setTestStates(p => ({ ...p, [env.id]: 'fail' }));
        const status = result?.error;
        if (env.type === 'ecc' && status === 404) setAdtWarnings(p => ({ ...p, [env.id]: 'inactive' }));
        if (env.type === 'ecc' && status === 403) setAdtWarnings(p => ({ ...p, [env.id]: 'no_auth' }));
        const statusMsg = status === 401 ? 'HTTP 401 — Wrong username, password or client (MANDT).'
          : status === 403 ? 'HTTP 403 — User lacks ADT authorizations in SAP.'
          : status === 404 ? 'HTTP 404 — ADT service not active. Enable /sap/bc/adt in SICF.'
          : status ? `HTTP ${status} — SAP returned an error.`
          : result?.message ? `Proxy error: ${result.message}`
          : null;
        setTestErrors(p => ({ ...p, [env.id]: effectiveProxy
          ? (statusMsg ?? 'SAP returned an error. Check credentials and client number.')
          : 'Failed — SAP may be blocking browser requests (CORS). Set a Proxy URL or enable CORS on your SAP system.' }));
      }
    } catch (e) {
      setTestStates(p => ({ ...p, [env.id]: 'fail' }));
      const msg = e?.message ?? String(e);
      setTestErrors(p => ({ ...p, [env.id]: /fetch|network|cors|failed to fetch/i.test(msg)
        ? 'Network error — SAP is likely blocking browser requests (CORS). Set a Proxy URL above.'
        : msg }));
    }
  }

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-bold text-gray-900 text-base flex items-center gap-2">
            <Code2 size={16} className="text-blue-600" />{t('sap.integration_title')}
          </h3>
          <p className="text-xs text-gray-400 mt-0.5">{t('sap.integration_subtitle')}</p>
        </div>
        {canEdit && (
          <button onClick={addEnvironment}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-xl transition-colors">
            <Plus size={13} />{t('sap.add_environment')}
          </button>
        )}
      </div>

      {/* Client-level live check override + permissions */}
      {(() => {
        const clientLiveCheckAll = ssCtx.settings['sap_client_live_check'] ?? {};
        const clientLiveCheck = clientLiveCheckAll[clientId] ?? null;
        const clientPermsAll = ssCtx.settings['sap_client_live_check_perms'] ?? {};
        const clientPerms = clientPermsAll[clientId] ?? {};
        const allowProjectOverride = clientPerms.allowProject !== false;
        const allowCaseOverride = clientPerms.allowCase !== false;

        async function saveClientLiveCheck(val) {
          await ssCtx.setSetting('sap_client_live_check', { ...clientLiveCheckAll, [clientId]: val });
        }
        async function togglePerm(key) {
          const current = clientPerms[key] !== false;
          await ssCtx.setSetting('sap_client_live_check_perms', {
            ...clientPermsAll,
            [clientId]: { ...clientPerms, [key]: !current },
          });
        }

        return (
          <div className="border border-gray-100 dark:border-gray-700 rounded-xl p-4 bg-gray-50/50 dark:bg-gray-800/30 space-y-4">
            <div>
              <p className="text-sm font-semibold text-gray-800 dark:text-gray-100 flex items-center gap-1.5 mb-0.5">
                <Zap size={13} className="text-blue-500" />{t('sap.live_check_label')}
              </p>
              <p className="text-xs text-gray-400">{t('sap.live_check_desc')}</p>
            </div>
            <div className="flex gap-2">
              {[
                { val: null,  label: 'Default',  desc: 'Use system-level setting' },
                { val: true,  label: 'Enabled',  desc: 'Force live check ON for this client' },
                { val: false, label: 'Disabled', desc: 'Force live check OFF for this client' },
              ].map(opt => (
                <button key={String(opt.val)}
                  onClick={canEdit ? () => saveClientLiveCheck(opt.val) : undefined}
                  disabled={!canEdit}
                  title={opt.desc}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 disabled:cursor-not-allowed
                    ${clientLiveCheck === opt.val
                      ? opt.val === false ? 'bg-amber-100 border-amber-400 text-amber-800'
                        : opt.val === true  ? 'bg-green-100 border-green-400 text-green-800'
                        : 'bg-blue-100 border-blue-400 text-blue-800'
                      : 'bg-white dark:bg-gray-700 border-gray-200 dark:border-gray-600 text-gray-500 hover:border-gray-400'}`}>
                  {opt.label}
                </button>
              ))}
            </div>
            {clientLiveCheck === true && environments.length === 0 && (
              <p className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1">
                <AlertTriangle size={11} /> Add an SAP environment below so the live check has a system to connect to.
              </p>
            )}
            <div className="border-t border-gray-100 dark:border-gray-700 pt-3 space-y-2">
              <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Override Permissions</p>
              {[
                { key: 'allowProject', label: 'Allow project-level override', value: allowProjectOverride },
                { key: 'allowCase',    label: 'Allow case-level override',    value: allowCaseOverride },
              ].map(({ key, label, value }) => (
                <div key={key} className="flex items-center justify-between gap-4">
                  <span className="text-xs text-gray-600 dark:text-gray-300">{label}</span>
                  <button type="button" onClick={canEdit ? () => togglePerm(key) : undefined}
                    className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ${canEdit ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'} ${value ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600'}`}>
                    <span className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${value ? 'translate-x-4' : 'translate-x-0'}`} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      <EnvUsesCard environments={environments} canEdit={canEdit} saving={saving} lang={lang} onChange={next => saveEnvironments(next)} />

      {environments.length === 0 ? (
        <div className="text-center py-10 border border-dashed border-gray-200 rounded-xl text-gray-400 text-sm">
          {t('sap.no_environments')}
        </div>
      ) : (
        <div className="space-y-3">
          {environments.map(env => {
            const isExpanded = expandedId === env.id;
            const typeMeta = SAP_ENV_TYPE_META[env.envType] ?? SAP_ENV_TYPE_META.dev;
            const testStatus = testStates[env.id];
            const testError  = testErrors[env.id];
            return (
              <div key={env.id} className={`border rounded-xl overflow-hidden transition-all ${isExpanded ? 'border-blue-200' : 'border-gray-100 dark:border-gray-700'}`}>
                <div className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors"
                  onClick={() => setExpandedId(isExpanded ? null : env.id)}>
                  <ChevronRight size={14} className={`flex-shrink-0 text-gray-400 transition-transform ${isExpanded ? 'rotate-90' : ''}`} />
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full flex-shrink-0 ${typeMeta.color}`}>{typeMeta.label}</span>
                  <span className="font-semibold text-sm text-gray-800 flex-1 min-w-[7rem] truncate" title={env.name || ''}>{env.name || 'Unnamed'}</span>
                    {env.client && <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200 flex-shrink-0" title={lang === 'es' ? 'Mandante' : 'Client'}>{lang === 'es' ? 'Mandante' : 'Client'} {env.client}</span>}
                  {env.host && <span className="text-xs text-gray-400 truncate hidden 2xl:block max-w-[180px]" title={env.host}>{env.host}</span>}
                  {testStatus === 'ok'   && <CheckCircle2 size={13} className="text-green-500 flex-shrink-0" />}
                  {testStatus === 'fail' && <XCircle size={13} className="text-red-600 dark:text-red-400 flex-shrink-0" />}
                  {canEdit && (<>
                    <button onClick={e => { e.stopPropagation(); copyEnvironment(env); }} title={lang === 'es' ? 'Copiar ambiente (sin la contraseña)' : 'Copy environment (without the password)'}
                      className="text-xs text-gray-500 hover:text-blue-600 flex-shrink-0 ml-1 px-2 py-1 rounded hover:bg-blue-50 inline-flex items-center gap-1">
                      <Copy size={12} />{lang === 'es' ? 'Copiar' : 'Copy'}
                    </button>
                    <button onClick={e => { e.stopPropagation(); deleteEnv(env.id); }}
                      className="text-xs text-red-600 dark:text-red-400 hover:text-red-600 flex-shrink-0 ml-1 px-2 py-1 rounded hover:bg-red-50">
                      {t('sap.delete_env')}
                    </button></>
                  )}
                </div>

                {isExpanded && (
                  <div className="px-4 pb-4 pt-2 border-t border-gray-100 dark:border-gray-700 bg-gray-50/40 dark:bg-black/20 space-y-4">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.env_name')}</label>
                        <input value={env.name} onChange={e => updateEnvField(env.id, 'name', e.target.value)} disabled={!canEdit}
                          className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500" />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.env_type')}</label>
                        <select value={env.envType} onChange={e => updateEnvField(env.id, 'envType', e.target.value)} disabled={!canEdit}
                          className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100">
                          <option value="dev">Development (DEV)</option>
                          <option value="qas">Quality / Testing (QAS)</option>
                          <option value="prd">Production (PRD)</option>
                          <option value="snd">Sandbox (SND)</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Connection</div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.conn_host')}</label>
                          <input value={env.host} onChange={e => updateEnvField(env.id, 'host', e.target.value)} disabled={!canEdit}
                            className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500"
                            placeholder={t('sap.conn_ph_host')} />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.conn_client')}</label>
                          <input value={env.client} onChange={e => updateEnvField(env.id, 'client', e.target.value)} disabled={!canEdit}
                            className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500"
                            placeholder={t('sap.conn_ph_client')} />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{lang === 'es' ? 'Idioma de conexión' : 'Logon language'}</label>
                          <select value={env.language ?? ''} onChange={e => updateEnvField(env.id, 'language', e.target.value)} disabled={!canEdit}
                            title={lang === 'es' ? 'Idioma con el que la plataforma entra a SAP: los textos (mensajes, etiquetas, descripciones) se escriben en este idioma. Sin valor: el idioma del usuario.' : 'Language the platform logs on to SAP with: texts (messages, labels, descriptions) are written in it. Empty: the user\'s language.'}
                            className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100">
                            <option value="">{lang === 'es' ? 'Idioma del usuario' : "User's language"}</option>
                            {SAP_LOGON_LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.code} — {lang === 'es' ? l.es : l.en}</option>)}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.conn_username')}</label>
                          <input value={env.username} onChange={e => updateEnvField(env.id, 'username', e.target.value)} disabled={!canEdit}
                            className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100"
                            autoComplete="off" />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.conn_password')}</label>
                          <div className="relative">
                            <input type={showPasswords[env.id] ? 'text' : 'password'} value={env.password ?? ''} placeholder={env.has_password ? 'Saved securely — type to replace' : ''} onChange={e => updateEnvField(env.id, 'password', e.target.value)} disabled={!canEdit}
                              className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 pr-9 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100"
                              autoComplete="new-password" />
                            <button type="button" onClick={() => setShowPasswords(p => ({ ...p, [env.id]: !p[env.id] }))}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200">
                              {showPasswords[env.id] ? <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" /></svg> : <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>}
                            </button>
                          </div>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.conn_type')}</label>
                          <select value={env.type} onChange={e => updateEnvField(env.id, 'type', e.target.value)} disabled={!canEdit}
                            className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100">
                            <option value="s4hana">SAP S/4HANA</option>
                            <option value="ecc">SAP ECC / NetWeaver</option>
                            <option value="btp">SAP BTP</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.conn_proxy')}</label>
                          <input value={env.proxyUrl} onChange={e => updateEnvField(env.id, 'proxyUrl', e.target.value)} disabled={!canEdit}
                            className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500"
                            placeholder={t('sap.conn_ph_proxy')} />
                        </div>
                      </div>
                    </div>

                    {/* VPN / network mode */}
                    <div className="space-y-2">
                      <label className="block text-xs font-medium text-gray-600 dark:text-gray-400">Network / VPN Mode</label>
                      <div className="flex gap-2">
                        {[
                          { value: 'platform', label: 'Platform VPN', desc: 'VM manages VPN connection (openfortivpn)' },
                          { value: 'user',     label: 'User VPN',     desc: 'Local VPN client (FortiClient) — platform skips VPN check' },
                          { value: 'project',  label: 'Project VPN',  desc: 'This environment\'s own VPN, isolated on the VM (several customers at once)' },
                        ].map(opt => {
                          const active = (env.vpn_mode ?? 'platform') === opt.value;
                          return (
                            <button key={opt.value} type="button" disabled={!canEdit}
                              onClick={() => updateEnvField(env.id, 'vpn_mode', opt.value)}
                              title={opt.desc}
                              className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-medium rounded-lg border transition-colors ${active ? 'bg-blue-500/20 border-blue-500/40 text-blue-600 dark:text-blue-300' : 'bg-white dark:bg-gray-700 border-gray-200 dark:border-gray-600 text-gray-500 hover:bg-gray-50'} disabled:opacity-50`}>
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                      {env.vpn_mode === 'project' ? (
                        <ProjectVpnSelector env={env} scopeKeys={[clientId]} ownScopeKey={clientId} canEdit={canEdit}
                          onChange={id => updateEnvField(env.id, 'vpn_profile_id', id)} />
                      ) : (env.vpn_mode ?? 'platform') === 'platform' ? (
                        <div className="space-y-1.5">
                          <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-400 cursor-pointer">
                            <input type="checkbox" checked={env.vpn_required === false} disabled={!canEdit}
                              onChange={e => updateEnvField(env.id, 'vpn_required', e.target.checked ? false : true)} className="accent-blue-500" />
                            No VPN needed — the VM reaches this SAP system directly
                          </label>
                          <select value={env.connectionId ?? ''} onChange={e => updateEnvField(env.id, 'connectionId', e.target.value)} disabled={!canEdit}
                            className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100">
                            <option value="">— None (no VPN credentials) —</option>
                            {(clientConns ?? []).filter(c => c.db_type === 'vpn').map(c => (
                              <option key={c.id} value={c.id}>VPN — {c.meta?.conn_name || c.host}</option>
                            ))}
                          </select>
                          {canEdit && (
                            <button onClick={() => { setAddVpnFormEnvId(addVpnFormEnvId === env.id ? null : env.id); setVpnDraft({ conn_name: '', remote_gateway: '', username: '', password: '', trusted_cert: '' }); }}
                              className="flex items-center gap-1 text-[11px] text-blue-500 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 transition-colors">
                              <Plus size={11} />{addVpnFormEnvId === env.id ? 'Cancel' : 'Add VPN connection'}
                            </button>
                          )}
                          {addVpnFormEnvId === env.id && (
                            <div className="border border-blue-200 dark:border-blue-800 rounded-xl p-3 space-y-2 bg-blue-50/40 dark:bg-blue-900/10">
                              <p className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wide">New VPN Connection</p>
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                <div>
                                  <label className="block text-[10px] text-gray-500 dark:text-gray-400 mb-0.5">Name</label>
                                  <input value={vpnDraft.conn_name} onChange={e => setVpnDraft(d => ({ ...d, conn_name: e.target.value }))}
                                    placeholder="e.g. ADMOSA FortiGate"
                                    className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white dark:bg-gray-700 dark:text-gray-100" />
                                </div>
                                <div>
                                  <label className="block text-[10px] text-gray-500 dark:text-gray-400 mb-0.5">Gateway (host or IP)</label>
                                  <input value={vpnDraft.remote_gateway} onChange={e => setVpnDraft(d => ({ ...d, remote_gateway: e.target.value }))}
                                    placeholder="vpn.example.com"
                                    className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white dark:bg-gray-700 dark:text-gray-100" />
                                </div>
                                <div>
                                  <label className="block text-[10px] text-gray-500 dark:text-gray-400 mb-0.5">Username</label>
                                  <input value={vpnDraft.username} onChange={e => setVpnDraft(d => ({ ...d, username: e.target.value }))}
                                    autoComplete="off"
                                    className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white dark:bg-gray-700 dark:text-gray-100" />
                                </div>
                                <div>
                                  <label className="block text-[10px] text-gray-500 dark:text-gray-400 mb-0.5">Password</label>
                                  <input type="password" value={vpnDraft.password} onChange={e => setVpnDraft(d => ({ ...d, password: e.target.value }))}
                                    autoComplete="new-password"
                                    className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white dark:bg-gray-700 dark:text-gray-100" />
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-[10px] text-gray-500 dark:text-gray-400 mb-0.5">Trusted Cert (optional)</label>
                                  <input value={vpnDraft.trusted_cert} onChange={e => setVpnDraft(d => ({ ...d, trusted_cert: e.target.value }))}
                                    placeholder="SHA256 hash or leave blank"
                                    className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500" />
                                </div>
                              </div>
                              <button disabled={!vpnDraft.remote_gateway || addVpnSaving}
                                onClick={async () => {
                                  if (!vpnDraft.remote_gateway) return;
                                  setAddVpnSaving(true);
                                  try {
                                    const newConn = await addClientConn({ db_type: 'vpn', host: vpnDraft.remote_gateway, username: vpnDraft.username, meta: { conn_name: vpnDraft.conn_name, remote_gateway: vpnDraft.remote_gateway, password: vpnDraft.password, trusted_cert: vpnDraft.trusted_cert, vpn_client: 'openfortivpn' } });
                                    setAddVpnFormEnvId(null);
                                  } catch (e) { /* ignore */ } finally { setAddVpnSaving(false); }
                                }}
                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50 transition-colors">
                                {addVpnSaving ? <RefreshCw size={10} className="animate-spin" /> : <Plus size={10} />}
                                {addVpnSaving ? 'Saving…' : 'Save VPN Connection'}
                              </button>
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-gray-400">Connect via FortiClient or local VPN before testing SAP. Platform skips VPN check.</p>
                      )}
                    </div>

                    {/* MCP server type + ADT bridge URL */}
                    <div className="space-y-2">
                      <label className="block text-xs font-medium text-gray-600 dark:text-gray-400">MCP Server Type</label>
                      <div className="flex gap-3">
                        {[
                          { value: 'custom',       label: 'Custom SAP-MCP',        desc: 'Your existing VM server (default)' },
                          { value: 'abap-adt-both', label: 'ABAP ADT Community',   desc: '143 tools · read+write + read-only · lock, activate, browse, transport' },
                        ].map(opt => (
                          <label key={opt.value} className={`flex-1 flex items-start gap-2 border rounded-xl px-3 py-2 cursor-pointer transition-colors ${(env.mcp_type ?? 'custom') === opt.value ? 'border-blue-400 bg-blue-50 dark:bg-blue-900/20' : 'border-gray-200 dark:border-gray-600 hover:border-gray-300'} ${!canEdit ? 'pointer-events-none opacity-60' : ''}`}>
                            <input type="radio" name={`mcp_type_${env.id}`} value={opt.value} disabled={!canEdit}
                              checked={(env.mcp_type ?? 'custom') === opt.value}
                              onChange={() => updateEnvField(env.id, 'mcp_type', opt.value)}
                              className="mt-0.5 accent-blue-500" />
                            <div>
                              <p className="text-xs font-medium text-gray-700 dark:text-gray-200">{opt.label}</p>
                              <p className="text-xs text-gray-400">{opt.desc}</p>
                            </div>
                          </label>
                        ))}
                      </div>
                      {(env.mcp_type === 'abap-adt' || env.mcp_type === 'abap-adt-readonly' || env.mcp_type === 'abap-adt-both') && (
                        <div>
                          <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
                            ABAP ADT Bridge URL <span className="text-red-600 dark:text-red-400">*</span>
                          </label>
                          {(() => {
                            const envBridgePort = env.bridge_port_override || (env.envType === 'dev' ? (ssCtx.settings['sap_vm_config']?.bridge_port_dev ?? 3102) : (ssCtx.settings['sap_vm_config']?.bridge_port_prod ?? 3101));
                            return (<>
                          <div className="flex gap-2 items-center">
                            <input value={env.adt_mcp_url ?? ''} onChange={e => updateEnvField(env.id, 'adt_mcp_url', e.target.value)} disabled={!canEdit}
                              placeholder={`https://your-tunnel.trycloudflare.com (port ${envBridgePort})`}
                              className="flex-1 min-w-0 border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500" />
                            <button title="Fetch latest URL from Supabase registry"
                              onClick={async () => {
                                try {
                                  const { data } = await supabase.from('system_settings').select('value').eq('key', 'adt_bridge_tunnel_url').maybeSingle();
                                  if (data?.value) updateEnvField(env.id, 'adt_mcp_url', data.value.trim().replace(/\/$/, ''));
                                } catch {}
                              }}
                              className="shrink-0 p-2 rounded-lg border border-gray-200 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400 transition-colors">
                              <RefreshCw size={13} />
                            </button>
                          </div>
                          <p className="text-xs text-gray-400 mt-0.5">
                            The ADT bridge runs on the platform VM and is published at a fixed address (e.g. <code className="text-blue-600 dark:text-blue-400">https://bridge.arenasolutionsplatform.com</code>), registered in Supabase automatically. The ↻ button loads the registered address.
                          </p>
                            </>);
                          })()}
                        </div>
                      )}
                    </div>

                    {/* VM Config Override */}
                    <div className="border border-gray-100 dark:border-gray-700 rounded-xl overflow-hidden">
                      <button onClick={() => setVmCfgExpanded(p => ({ ...p, [env.id]: !p[env.id] }))}
                        className="flex items-center gap-2 w-full px-3 py-2 text-left hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                        <ChevronRight size={12} className={`text-gray-400 transition-transform ${vmCfgExpanded[env.id] ? 'rotate-90' : ''}`} />
                        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">VM Config</span>
                        <span className="text-[10px] text-gray-400 dark:text-gray-500 font-normal">(optional — overrides global defaults)</span>
                        {(env.vm_host_override || env.ssh_user_override || env.bridge_port_override) && (
                          <span className="ml-auto text-[10px] bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 px-2 py-0.5 rounded-full">overridden</span>
                        )}
                      </button>
                      {vmCfgExpanded[env.id] && (
                        <div className="px-3 pb-3 pt-1 border-t border-gray-100 dark:border-gray-700 grid grid-cols-1 gap-2 sm:grid-cols-3 bg-gray-50/50 dark:bg-black/10">
                          <div>
                            <label className="block text-[10px] font-medium text-gray-500 dark:text-gray-400 mb-1">VM Host / Public IP</label>
                            <input value={env.vm_host_override ?? ''} onChange={e => updateEnvField(env.id, 'vm_host_override', e.target.value)} disabled={!canEdit}
                              placeholder={ssCtx.settings['sap_vm_config']?.vm_host || 'e.g. 52.10.3.5'}
                              className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500" />
                          </div>
                          <div>
                            <label className="block text-[10px] font-medium text-gray-500 dark:text-gray-400 mb-1">SSH User</label>
                            <input value={env.ssh_user_override ?? ''} onChange={e => updateEnvField(env.id, 'ssh_user_override', e.target.value)} disabled={!canEdit}
                              placeholder={ssCtx.settings['sap_vm_config']?.vm_ssh_user || 'ubuntu'}
                              className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500" />
                          </div>
                          <div>
                            <label className="block text-[10px] font-medium text-gray-500 dark:text-gray-400 mb-1">Bridge Port</label>
                            <input type="number" value={env.bridge_port_override ?? ''} onChange={e => updateEnvField(env.id, 'bridge_port_override', e.target.value ? Number(e.target.value) : '')} disabled={!canEdit}
                              placeholder={String(env.envType === 'dev' ? (ssCtx.settings['sap_vm_config']?.bridge_port_dev ?? 3102) : (ssCtx.settings['sap_vm_config']?.bridge_port_prod ?? 3101))}
                              className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500" />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Infra status check */}
                    <EnvInfraStatusCard env={env} enrichEnvWithVpn={enrichEnvWithVpn} projectConns={clientConns ?? []} globalMcpUrl={ssCtx.settings['sap_mcp_server_url']} onUpdateMcpUrl={(url) => updateEnvField(env.id, 'mcp_server_url', url)} onUpdateAdtUrl={(url) => updateEnvField(env.id, 'adt_mcp_url', url)} />

                    {canEdit && (
                      <div className="space-y-1">
                        <div className="flex items-center gap-3">
                          <button onClick={() => testConnection(env)} disabled={testStatus === 'testing' || !env.host || !env.username}
                            className="px-4 py-2 text-sm font-semibold bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 dark:text-gray-200 rounded-xl disabled:opacity-50 transition-colors">
                            {testStatus === 'testing' ? t('sap.testing') : t('sap.test_connection')}
                          </button>
                          {testStatus === 'ok'   && <span className="text-sm text-green-600 font-medium flex items-center gap-1"><CheckCircle2 size={14} />{t('sap.test_ok')}</span>}
                          {testStatus === 'fail' && <span className="text-sm text-red-500 font-medium flex items-center gap-1"><XCircle size={14} />{t('sap.test_fail')}</span>}
                        </div>
                        {testStatus === 'fail' && testError && (
                          <p className="text-xs text-red-500 leading-snug max-w-sm">{testError}</p>
                        )}
                        {env.type === 'ecc' && adtWarnings[env.id] === 'active' && (
                          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-700 text-xs text-green-700 dark:text-green-300">
                            <CheckCircle2 size={12} className="flex-shrink-0 mt-0.5" />
                            <span><strong>ADT is active</strong> on this ECC system — auto-implementation and Auto Config will work.</span>
                          </div>
                        )}
                        {env.type === 'ecc' && adtWarnings[env.id] === 'inactive' && (
                          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 text-xs text-amber-700 dark:text-amber-300">
                            <AlertTriangle size={12} className="flex-shrink-0 mt-0.5" />
                            <span><strong>ADT is not activated</strong> on this ECC system. Auto-implementation and Auto Config will fall back to manual SE38 steps.<br />
                            To enable: open <strong>SICF</strong>, activate service path <strong>/sap/bc/adt</strong> and all sub-nodes, then assign auth object <strong>S_ADT_ALL</strong> to your SAP user.</span>
                          </div>
                        )}
                        {env.type === 'ecc' && adtWarnings[env.id] === 'no_auth' && (
                          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 text-xs text-amber-700 dark:text-amber-300">
                            <AlertTriangle size={12} className="flex-shrink-0 mt-0.5" />
                            <span><strong>ADT is active</strong> but this user lacks authorization. Assign auth object <strong>S_ADT_ALL</strong> (or role <strong>SAP_BC_DWB_ABAPDEVELOPER</strong>) in SU01/PFCG.</span>
                          </div>
                        )}
                      </div>
                    )}

                    <EnvUseChecks env={env} environments={environments} canEdit={canEdit} lang={lang} onChange={next => setEnvironments(next)} />

                    <div className="space-y-2 border-t border-gray-100 dark:border-gray-700 pt-3">
                      <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Features</div>
                      {[
                        { key: 'liveCheckOnGenerate', labelKey: 'sap.live_check_label', descKey: 'sap.live_check_desc', color: 'bg-blue-600' },
                        { key: 'autoImplementEnabled', labelKey: 'sap.auto_impl_label', descKey: 'sap.auto_impl_desc', color: 'bg-amber-500' },
                        { key: 'allowTestData', labelKey: 'sap.test_data_label', descKey: 'sap.test_data_desc', color: 'bg-violet-600' },
                      ].map(({ key, labelKey, descKey, color }) => (
                        <div key={key} className="flex items-start gap-4 p-3 rounded-xl border border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800/60">
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold text-gray-800 dark:text-gray-100">{t(labelKey)}</p>
                            <p className="text-xs text-gray-400 mt-0.5 leading-snug">{t(descKey)}</p>
                          </div>
                          <button disabled={!canEdit}
                            onClick={() => updateEnvField(env.id, key, !env[key])}
                            className={`relative inline-flex h-6 w-11 flex-shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 disabled:opacity-50 ${env[key] ? color : 'bg-gray-200 dark:bg-gray-600'}`}
                            role="switch" aria-checked={env[key]}>
                            <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${env[key] ? 'translate-x-5' : 'translate-x-0'}`} />
                          </button>
                        </div>
                      ))}
                    </div>

                    {/* ADT Object Paths — per-environment overrides */}
                    <div className="border-t border-gray-100 dark:border-gray-700 pt-3">
                      <button
                        onClick={() => setExpandedAdtPaths(p => ({ ...p, [env.id]: !p[env.id] }))}
                        className="flex items-center gap-2 w-full text-left group">
                        <ChevronRight size={12} className={`text-gray-400 transition-transform ${expandedAdtPaths[env.id] ? 'rotate-90' : ''}`} />
                        <span className="text-xs font-semibold text-gray-400 uppercase tracking-wide group-hover:text-gray-600 dark:group-hover:text-gray-300">ADT Object Paths</span>
                        {Object.keys(env.adt_object_map ?? {}).length > 0 && (
                          <span className="ml-auto text-[10px] bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 px-2 py-0.5 rounded-full">
                            {Object.keys(env.adt_object_map ?? {}).length} override{Object.keys(env.adt_object_map ?? {}).length !== 1 ? 's' : ''}
                          </span>
                        )}
                      </button>

                      {expandedAdtPaths[env.id] && (
                        <div className="mt-3 space-y-3">
                          <p className="text-xs text-gray-400 leading-snug">
                            Override ADT paths for this environment only. ABAP Cloud (BTP) uses CDS DDL paths for DDIC types.
                          </p>
                          {canEdit && (
                            <BtpPresetButton env={env} onApply={() => updateEnvField(env.id, 'adt_object_map', { ...(env.adt_object_map ?? {}), ...ABAP_CLOUD_ADT_OBJECT_MAP_PRESET })} />
                          )}
                          <div className="space-y-1.5">
                            {Object.entries({ ...ABAP_CLOUD_ADT_OBJECT_MAP_PRESET, ...(env.adt_object_map ?? {}) }).map(([type]) => {
                              const envEntry = (env.adt_object_map ?? {})[type] ?? {};
                              const dflt = SAP_ADT_OBJECT_MAP_DEFAULTS[type] ?? {};
                              const globalEntry = (ssCtx.settings['sap_adt_object_map'] ?? {})[type] ?? {};
                              const effective = { ...dflt, ...globalEntry, ...envEntry };
                              const hasOverride = Object.keys(envEntry).length > 0;
                              return (
                                <div key={type} className={`rounded-lg border px-3 py-2 ${hasOverride ? 'border-blue-200 bg-blue-50/40 dark:bg-blue-900/10 dark:border-blue-800' : 'border-gray-100 dark:border-gray-700'}`}>
                                  <div className="flex items-center justify-between mb-1">
                                    <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">{type}</span>
                                    {hasOverride && canEdit && (
                                      <button
                                        onClick={() => {
                                          const newMap = { ...(env.adt_object_map ?? {}) };
                                          delete newMap[type];
                                          updateEnvField(env.id, 'adt_object_map', newMap);
                                        }}
                                        className="text-[10px] text-red-600 dark:text-red-400 hover:text-red-600">reset</button>
                                    )}
                                  </div>
                                  <input
                                    value={envEntry.pathTpl ?? ''}
                                    placeholder={effective.pathTpl ?? 'default path'}
                                    disabled={!canEdit}
                                    onChange={e => {
                                      const val = e.target.value.trim();
                                      const cur = { ...(env.adt_object_map ?? {})[type] ?? {} };
                                      if (val) cur.pathTpl = val; else delete cur.pathTpl;
                                      updateEnvField(env.id, 'adt_object_map', { ...(env.adt_object_map ?? {}), [type]: cur });
                                    }}
                                    className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2.5 py-1 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500"
                                  />
                                </div>
                              );
                            })}
                          </div>
                          {Object.keys(env.adt_object_map ?? {}).length > 0 && canEdit && (
                            <button onClick={() => updateEnvField(env.id, 'adt_object_map', {})} className="text-xs text-red-600 dark:text-red-400 hover:text-red-600">
                              Clear all overrides for this environment
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <EnvTransportDefaults env={env} canEdit={canEdit} onChange={v => updateEnvField(env.id, 'transportDefaults', v)} />

                    {canEdit && (
                      <div className="flex items-center gap-3">
                        <button onClick={() => saveEnvironments(environments)} disabled={saving}
                          className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl disabled:opacity-50 transition-colors">
                          {saving ? '…' : t('sap.save_config')}
                        </button>
                        {saved && <span className="text-sm text-green-600 font-medium flex items-center gap-1"><CheckCircle2 size={14} />Saved</span>}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Override Permissions */}
      <div className="border-t border-gray-100 dark:border-gray-700 pt-5">
        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">Override Permissions</p>
        <div className="space-y-3">
          {[
            { key: 'allowProjectEnvOverride', label: 'Allow projects to override environment settings', desc: 'Projects can override any environment setting (MCP type, ADT URL, VPN mode, credentials) per project without changing the customer environment default' },
          ].map(({ key, label, desc }) => (
            <div key={key} className="flex items-start gap-4 p-3 rounded-xl border border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800/60">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-gray-800 dark:text-gray-100">{label}</p>
                <p className="text-xs text-gray-400 mt-0.5 leading-snug">{desc}</p>
              </div>
              {(() => {
                const val = clientRaw[key] ?? clientRaw['allowProjectAdtOverride'] ?? true;
                return (
                  <button disabled={!canEdit}
                    onClick={() => ssCtx.setSapIntegrationEntry(clientId, { ...clientRaw, [key]: !val }).catch(e => alert(e.message))}
                    className={`relative inline-flex h-6 w-11 flex-shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 disabled:opacity-50 ${val ? 'bg-blue-600' : 'bg-gray-200 dark:bg-gray-600'}`}
                    role="switch" aria-checked={val}>
                    <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${val ? 'translate-x-5' : 'translate-x-0'}`} />
                  </button>
                );
              })()}
            </div>
          ))}
        </div>
      </div>

      {/* AI model in use — read from settings, never hardcoded */}
      {(() => {
        const aiModel = ssCtx.settings["ai_model"];
        // Same labels as the model list in Settings → AI.
        const MODEL_LABELS = {
          "claude-haiku-4-5-20251001":  t("model.haiku45_label"),
          "claude-haiku-5-5":           t("model.haiku55_label"),
          "claude-sonnet-4-6":          t("model.sonnet46_label"),
          "claude-sonnet-5-5":          t("model.sonnet55_label"),
          "claude-opus-5-5":            t("model.opus55_label"),
        };
        const displayName = aiModel
          ? (MODEL_LABELS[aiModel] ?? aiModel)
          : t("sys.model_label");
        return (
          <div className="border-t border-gray-100 pt-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles size={13} className="text-purple-500 flex-shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-gray-700">AI for Code Generation</p>
                <p className="text-[11px] text-gray-400 mt-0.5 leading-snug">Used for ABAP generation &amp; analysis · Configure in Settings → Generation</p>
              </div>
            </div>
            <span className="flex-shrink-0 text-xs font-semibold text-purple-700 bg-purple-50 border border-purple-100 rounded-lg px-2.5 py-1 whitespace-nowrap">
              {aiModel ? displayName : <span className="text-gray-400 font-normal">Not set</span>}
            </span>
          </div>
        );
      })()}
    </div>
  );
}

// ============================================================
// PROJECT SAP ENVIRONMENT SELECTOR
// ============================================================

// Per-environment override form — manages its own draft state
function EnvOverrideForm({ env, override, onSave, onClear }) {
  const [draft, setDraft] = useState(() => ({
    mcp_type:      override.mcp_type      ?? '',
    adt_mcp_url:   override.adt_mcp_url   ?? '',
    vpn_mode:      override.vpn_mode      ?? '',
    mcp_server_url: override.mcp_server_url ?? '',
  }));
  const [saving, setSaving] = useState(false);
  const [saved,  setSaved]  = useState(false);
  const hasAnyOverride = Object.values(override).some(v => v !== '' && v != null);

  function f(key, val) { setDraft(p => ({ ...p, [key]: val })); }

  async function handleSave() {
    setSaving(true);
    const cleaned = Object.fromEntries(Object.entries(draft).filter(([, v]) => v !== '' && v != null));
    await onSave(cleaned);
    setSaving(false); setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="px-4 pb-4 pt-3 bg-amber-50/30 dark:bg-amber-900/10 border-t border-amber-100 dark:border-amber-800 space-y-3">
      <p className="text-xs text-amber-700 dark:text-amber-400 font-medium flex items-center gap-1.5">
        Project overrides — leave blank to use the customer environment default.
        {hasAnyOverride && <span className="ml-auto text-amber-700 bg-amber-100 dark:bg-amber-800 dark:text-amber-300 px-1.5 py-0.5 rounded text-[10px] font-semibold">Overrides active</span>}
      </p>

      {/* MCP Server Type */}
      <div className="space-y-1.5">
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-400">MCP Server Type</label>
        <div className="flex gap-2 flex-wrap">
          {[
            { value: '', label: `Default (${env.mcp_type ?? 'custom'})` },
            { value: 'custom', label: 'Custom SAP-MCP' },
            { value: 'abap-adt-both', label: 'ABAP ADT Community' },
          ].map(opt => (
            <label key={opt.value} className={`flex items-center gap-1.5 border rounded-lg px-2.5 py-1.5 cursor-pointer text-xs transition-colors ${draft.mcp_type === opt.value ? 'border-blue-400 bg-blue-50 dark:bg-blue-900/20' : 'border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 hover:border-gray-300'}`}>
              <input type="radio" checked={draft.mcp_type === opt.value} onChange={() => f('mcp_type', opt.value)} className="accent-blue-500" />
              <span className="text-gray-700 dark:text-gray-200">{opt.label}</span>
            </label>
          ))}
        </div>
      </div>

      {/* ADT Bridge URL */}
      <div>
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">ABAP ADT Bridge URL</label>
        <div className="flex gap-2 items-center">
          <input value={draft.adt_mcp_url} onChange={e => f('adt_mcp_url', e.target.value)}
            placeholder={env.adt_mcp_url || 'https://your-tunnel.trycloudflare.com'}
            className="flex-1 min-w-0 border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white dark:bg-gray-700 dark:text-gray-100" />
          <button onClick={async () => {
            try {
              const { data } = await supabase.from('system_settings').select('value').eq('key', 'adt_bridge_tunnel_url').maybeSingle();
              if (data?.value) f('adt_mcp_url', data.value.trim().replace(/\/$/, ''));
            } catch {}
          }} className="shrink-0 p-1.5 rounded-lg border border-gray-200 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 transition-colors" title="Fetch latest from Supabase registry">
            <RefreshCw size={12} />
          </button>
        </div>
      </div>

      {/* VPN Mode */}
      <div className="space-y-1">
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-400">VPN Mode</label>
        <div className="flex gap-2 flex-wrap">
          {[
            { value: '', label: `Default (${env.vpn_mode ?? 'platform'})` },
            { value: 'platform', label: 'Platform VPN' },
            { value: 'user', label: 'User VPN' },
          ].map(opt => (
            <label key={opt.value} className={`flex items-center gap-1.5 border rounded-lg px-2.5 py-1.5 cursor-pointer text-xs transition-colors ${draft.vpn_mode === opt.value ? 'border-blue-400 bg-blue-50 dark:bg-blue-900/20' : 'border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 hover:border-gray-300'}`}>
              <input type="radio" checked={draft.vpn_mode === opt.value} onChange={() => f('vpn_mode', opt.value)} className="accent-blue-500" />
              <span className="text-gray-700 dark:text-gray-200">{opt.label}</span>
            </label>
          ))}
        </div>
      </div>

      {/* VM MCP Server URL */}
      <div>
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">VM MCP Server URL <span className="font-normal text-gray-400">(port 3100)</span></label>
        <input value={draft.mcp_server_url} onChange={e => f('mcp_server_url', e.target.value)}
          placeholder={env.mcp_server_url || 'https://your-vm.trycloudflare.com'}
          className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white dark:bg-gray-700 dark:text-gray-100" />
      </div>

      {/* SAP user: not overridable here (passwords are stored server-side per environment). */}
      <p className="text-[11px] text-gray-500 dark:text-gray-400">
        The SAP user and password come from the environment. To use a different SAP user, add it as its own environment.
      </p>

      {/* Actions */}
      <div className="flex items-center gap-3 pt-1">
        <button onClick={handleSave} disabled={saving}
          className="px-3 py-1.5 text-xs font-semibold bg-blue-600 text-white rounded-xl hover:bg-blue-700 disabled:opacity-50 transition-colors">
          {saving ? 'Saving…' : 'Save overrides'}
        </button>
        {hasAnyOverride && (
          <button onClick={onClear} className="text-xs text-gray-400 hover:text-red-500 transition-colors">
            Clear all overrides
          </button>
        )}
        {saved && <span className="text-xs text-green-600 font-medium flex items-center gap-1"><CheckCircle2 size={11} />Saved</span>}
      </div>
    </div>
  );
}

function ProjectSapEnvPanel({ projectId, clientId, auth }) {
  const { t } = useT();
  const ssCtx = useSystemSettings();
  const [standardsOpen, setStandardsOpen] = useState(false);
  const [expandedEnvId, setExpandedEnvId] = useState(null);
  const { settings } = ssCtx;
  const clientSapData    = (settings['sap_integration'] ?? {})[clientId] ?? {};
  const rawEnvs          = clientSapData.environments ?? (clientSapData.host ? [{ id: 'default', name: 'Default', envType: 'dev', ...clientSapData }] : []);
  const overrideAllowed  = clientSapData.allowProjectEnvOverride ?? clientSapData.allowProjectAdtOverride ?? true;
  const sapProjectEnv    = settings['sap_project_env']              ?? {};
  const sapProjectEnvs   = settings['sap_project_envs']             ?? {};
  const sapProjectOverrides = settings['sap_project_env_overrides'] ?? {}; // { [projectId]: { [envId]: {...} } }
  const projectOverrides = sapProjectOverrides[projectId] ?? {};
  const activeEnvId      = sapProjectEnv[projectId] ?? rawEnvs[0]?.id ?? '';
  const assignedIds      = sapProjectEnvs[projectId] ?? (activeEnvId ? [activeEnvId] : []);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved]   = useState(false);

  const activeEnv         = rawEnvs.find(e => e.id === activeEnvId) ?? rawEnvs[0] ?? null;
  const effectiveActiveEnv = activeEnv ? { ...activeEnv, ...(projectOverrides[activeEnv.id] ?? {}) } : null;
  const activeHasOverride  = activeEnv && Object.keys(projectOverrides[activeEnv.id] ?? {}).length > 0;

  async function saveAssignment(newActiveId, newAssignedIds) {
    setSaving(true);
    try {
      await ssCtx.setSapProjectSetting('sap_project_env', projectId, newActiveId || null);
      await ssCtx.setSapProjectSetting('sap_project_envs', projectId, newAssignedIds ?? []);
    } catch (e) { setSaving(false); alert(e.message); return; }
    setSaving(false); setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  function handleToggle(envId) {
    const isAssigned = assignedIds.includes(envId);
    if (isAssigned) {
      if (assignedIds.length <= 1 || envId === activeEnvId) return;
      saveAssignment(activeEnvId, assignedIds.filter(id => id !== envId));
    } else {
      saveAssignment(activeEnvId || envId, [...assignedIds, envId]);
    }
  }

  function handleSetActive(envId) {
    const newAssigned = assignedIds.includes(envId) ? assignedIds : [...assignedIds, envId];
    saveAssignment(envId, newAssigned);
  }

  async function saveEnvOverride(envId, overrideFields) {
    try { await ssCtx.setSapProjectSetting('sap_project_env_overrides', projectId, { ...projectOverrides, [envId]: overrideFields }); }
    catch (e) { alert(e.message); }
  }

  async function clearEnvOverride(envId) {
    const updated = { ...projectOverrides };
    delete updated[envId];
    try { await ssCtx.setSapProjectSetting('sap_project_env_overrides', projectId, updated); }
    catch (e) { alert(e.message); }
  }

  // Project-level live check override: null = inherit from client/global, true = on, false = off
  const sapProjectLiveCheck = settings['sap_project_live_check'] ?? {};
  const projectLiveCheck = sapProjectLiveCheck[projectId] ?? null;
  async function saveProjectLiveCheck(val) {
    try { await ssCtx.setSapProjectSetting('sap_project_live_check', projectId, val); }
    catch (e) { alert(e.message); }
  }

  // Check if client permits project-level override
  const clientPerms = (settings['sap_client_live_check_perms'] ?? {})[clientId] ?? {};
  const clientAllowsProjectOverride = clientPerms.allowProject !== false;
  const clientAllowsCaseOverride = clientPerms.allowCase !== false;

  // Project-level "allow case override" permission
  const sapProjectAllowCaseOverride = settings['sap_project_allow_case_override'] ?? {};
  const projectAllowsCaseOverride = sapProjectAllowCaseOverride[projectId] !== false;
  async function toggleProjectAllowCaseOverride() {
    try { await ssCtx.setSapProjectSetting('sap_project_allow_case_override', projectId, !projectAllowsCaseOverride); }
    catch (e) { alert(e.message); }
  }

  const canEdit = usePermissions(auth).can('edit_sap_setup');

  if (!rawEnvs.length) {
    return (
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-10 text-center space-y-2">
        <Code2 size={36} className="text-gray-400 mx-auto" />
        <p className="text-sm font-semibold text-gray-700">{t('sap.no_environments')}</p>
        <p className="text-xs text-gray-400">{t('sap.integration_subtitle')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Project-level SAP live check override */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-3">
        <div>
          <h3 className="font-bold text-gray-900 text-base flex items-center gap-2">
            <Zap size={16} className="text-blue-600" />{t('sap.live_check_label')}
          </h3>
          <p className="text-xs text-gray-400 mt-0.5">Override the client-level live check default for this project only.</p>
        </div>
        {clientAllowsProjectOverride ? (
          <>
            <div className="flex gap-2">
              {[
                { val: null,  label: 'Default',  desc: 'Inherit from client / global setting' },
                { val: true,  label: 'Enabled',  desc: 'Always run live check for cases in this project' },
                { val: false, label: 'Disabled', desc: 'Skip live check for all cases in this project' },
              ].map(opt => (
                <button key={String(opt.val)}
                  onClick={canEdit ? () => saveProjectLiveCheck(opt.val) : undefined}
                  disabled={!canEdit}
                  title={opt.desc}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 disabled:cursor-not-allowed
                    ${projectLiveCheck === opt.val
                      ? opt.val === false ? 'bg-amber-100 border-amber-400 text-amber-800'
                        : opt.val === true  ? 'bg-green-100 border-green-400 text-green-800'
                        : 'bg-blue-100 border-blue-400 text-blue-800'
                      : 'bg-white border-gray-200 text-gray-500 hover:border-gray-400'}`}>
                  {opt.label}
                </button>
              ))}
            </div>
            {projectLiveCheck !== null && (
              <p className="text-xs text-gray-500">
                {projectLiveCheck ? '✓ Live SAP check forced ON for this project' : <><Ico i={_LAlertTriangle} />Live SAP check forced OFF for this project</>}
              </p>
            )}
          </>
        ) : (
          <p className="text-xs text-amber-600 flex items-center gap-1.5">
            <AlertTriangle size={12} /> The client has not allowed project-level overrides for SAP live check.
          </p>
        )}
        {clientAllowsCaseOverride && (
          <div className="border-t border-gray-100 pt-3 flex items-center justify-between gap-4">
            <span className="text-xs text-gray-600">Allow case-level override</span>
            <button type="button" onClick={canEdit ? toggleProjectAllowCaseOverride : undefined}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ${canEdit ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'} ${projectAllowsCaseOverride ? 'bg-blue-600' : 'bg-gray-300'}`}>
              <span className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${projectAllowsCaseOverride ? 'translate-x-4' : 'translate-x-0'}`} />
            </button>
          </div>
        )}
      </div>

      {/* Active environment card */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-4">
        <h3 className="font-bold text-gray-900 text-base flex items-center gap-2">
          <Code2 size={16} className="text-blue-600" />{t('sap.project_env_label')}
        </h3>
        {effectiveActiveEnv ? (
          <div className="p-4 bg-gray-50 rounded-xl border border-gray-100">
            <div className="flex items-center gap-2 mb-2">
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${(SAP_ENV_TYPE_META[effectiveActiveEnv.envType] ?? SAP_ENV_TYPE_META.dev).color}`}>
                {(SAP_ENV_TYPE_META[effectiveActiveEnv.envType] ?? SAP_ENV_TYPE_META.dev).label}
              </span>
              <span className="font-semibold text-sm text-gray-800">{effectiveActiveEnv.name}</span>
              {activeHasOverride && (
                <span className="text-[10px] font-semibold text-amber-600 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">Project overrides active</span>
              )}
              <span className="ml-auto text-[10px] font-semibold text-blue-600 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full">Active</span>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-gray-500">
              <div><span className="font-medium text-gray-600">Host:</span> {effectiveActiveEnv.host || '—'}</div>
              <div><span className="font-medium text-gray-600">Client:</span> {effectiveActiveEnv.client || '—'}</div>
              <div><span className="font-medium text-gray-600">User:</span> {effectiveActiveEnv.username || '—'}</div>
              <div><span className="font-medium text-gray-600">System:</span> {effectiveActiveEnv.type?.toUpperCase() || '—'}</div>
            </div>
          </div>
        ) : (
          <p className="text-sm text-gray-400">{t('sap.project_env_none')}</p>
        )}
        {saved && <span className="text-sm text-green-600 font-medium flex items-center gap-1"><CheckCircle2 size={14} />Saved</span>}
      </div>

      {/* All environments — checkbox to assign, chevron to expand overrides */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
        <div className="flex items-center justify-between mb-3">
          <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{t('sap.environments')}</h4>
          <span className="text-xs text-gray-400">{assignedIds.length}/{rawEnvs.length} assigned</span>
        </div>
        <div className="space-y-2">
          {rawEnvs.map(env => {
            const meta       = SAP_ENV_TYPE_META[env.envType] ?? SAP_ENV_TYPE_META.dev;
            const isAssigned = assignedIds.includes(env.id);
            const isActive   = env.id === activeEnvId;
            const canRemove  = isAssigned && !isActive && assignedIds.length > 1;
            const isExpanded = expandedEnvId === env.id;
            const hasOverride = isAssigned && Object.keys(projectOverrides[env.id] ?? {}).length > 0;
            return (
              <div key={env.id} className={`border rounded-xl overflow-hidden transition-all ${isActive ? 'border-blue-200' : isAssigned ? 'border-green-100' : 'border-gray-100'}`}>
                {/* Row header */}
                <div className={`flex items-center gap-3 px-4 py-3 ${isActive ? 'bg-blue-50' : isAssigned ? 'bg-green-50' : 'bg-white'}`}>
                  {/* Toggle switch — enable/disable env for this project */}
                  <button
                    onClick={() => handleToggle(env.id)}
                    disabled={saving || (!canRemove && isAssigned)}
                    title={isAssigned ? (canRemove ? 'Remove from project' : 'Cannot remove active or last') : 'Add to project'}
                    role="switch" aria-checked={isAssigned}
                    className={`flex-shrink-0 relative inline-flex h-5 w-9 rounded-full border-2 border-transparent transition-colors duration-200
                      ${isAssigned ? 'bg-green-500' : 'bg-gray-200 dark:bg-gray-600'}
                      ${(!canRemove && isAssigned) ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}>
                    <span className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow ring-0 transition-transform duration-200 ${isAssigned ? 'translate-x-4' : 'translate-x-0'}`} />
                  </button>
                  {/* Env info — click to set as active */}
                  <button onClick={() => isAssigned ? handleSetActive(env.id) : handleToggle(env.id)}
                    className="flex items-center gap-3 flex-1 min-w-0 text-left">
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full flex-shrink-0 ${meta.color}`}>{meta.label}</span>
                    <span className="font-medium text-sm text-gray-800 flex-1 truncate">{env.name}</span>
                    <span className="text-xs text-gray-400 hidden sm:block truncate max-w-[120px]">{env.host}</span>
                  </button>
                  {/* Active / Set active */}
                  {isActive
                    ? <span className="text-[10px] font-semibold text-blue-600 bg-blue-100 px-2 py-0.5 rounded-full flex-shrink-0">Active</span>
                    : isAssigned
                      ? <span className="text-[10px] text-green-600 font-medium flex-shrink-0 cursor-pointer hover:text-blue-600"
                          onClick={() => handleSetActive(env.id)}>Set active</span>
                      : null}
                  {/* Override badge */}
                  {hasOverride && (
                    <span className="text-[10px] font-semibold text-amber-600 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-full flex-shrink-0">OVR</span>
                  )}
                  {/* Override expand — only when override allowed and env is assigned */}
                  {overrideAllowed && isAssigned && (
                    <button
                      onClick={() => setExpandedEnvId(p => p === env.id ? null : env.id)}
                      title={isExpanded ? 'Close overrides' : 'Edit project-level overrides'}
                      className="shrink-0 p-1 rounded hover:bg-black/5 transition-colors">
                      <ChevronRight size={13} className={`text-gray-400 transition-transform ${isExpanded ? 'rotate-90' : ''}`} />
                    </button>
                  )}
                </div>
                {/* Override form — collapsible */}
                {overrideAllowed && isExpanded && isAssigned && (
                  <EnvOverrideForm
                    env={env}
                    override={projectOverrides[env.id] ?? {}}
                    onSave={fields => saveEnvOverride(env.id, fields)}
                    onClear={() => clearEnvOverride(env.id)}
                  />
                )}
              </div>
            );
          })}
        </div>
        <p className="text-xs text-gray-400 mt-3">
          Check environments to assign them to this project. Click <strong>Set active</strong> to use one for SAP writes.
          {overrideAllowed && <> Click <strong>›</strong> to override any environment setting for this project only.</>}
        </p>
      </div>

      {/* ABAP Coding Standards */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <button
          onClick={() => setStandardsOpen(p => !p)}
          className="flex items-center gap-2 w-full px-6 py-4 text-left hover:bg-gray-50 transition-colors">
          <FileCode2 size={15} className="text-amber-600 flex-shrink-0" />
          <span className="font-bold text-gray-900 text-sm flex-1">{t('abap.tab_title')}</span>
          <ChevronRight size={14} className={`text-gray-400 transition-transform ${standardsOpen ? 'rotate-90' : ''}`} />
        </button>
        {standardsOpen && (
          <div className="border-t border-gray-100">
            <AbapStandardsPanel level="project" entityId={projectId} clientId={clientId} auth={auth} />
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================
// ABAP STANDARDS DOCUMENT SECTION
// ============================================================
function AbapTemplateSection({ projectId, canEdit }) {
  const ssCtx = useSystemSettings();
  const allConfigs = ssCtx.settings['sap_integration'] ?? {};
  const storageKey = `proj_${projectId}`;
  const projCfg = allConfigs[storageKey] ?? {};

  // Support legacy single-object and new array format
  const rawSaved = projCfg.abap_templates ?? (projCfg.abap_template ? [projCfg.abap_template] : []);

  const [projectDocs, setProjectDocs] = useState([]);
  const [selected, setSelected]       = useState('');
  const [uploading, setUploading]     = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    async function loadDocs() {
      const { data: cases } = await supabase.from('cases').select('id').eq('project_id', projectId);
      if (!cases?.length) return;
      const { data: docs } = await supabase.from('case_documents')
        .select('id, file_name, file_url, file_type, file_size_kb')
        .in('case_id', cases.map(c => c.id))
        .order('created_at', { ascending: false });
      setProjectDocs((docs ?? []).filter(d =>
        /\.(docx?|pdf|md|txt)$/i.test(d.file_name ?? '') ||
        /word|pdf|markdown|plain/i.test(d.file_type ?? '')
      ));
    }
    loadDocs();
  }, [projectId]);

  async function saveTemplates(list) {
    const { abap_template: _legacy, ...rest } = projCfg ?? {};
    try { await ssCtx.setSapIntegrationEntry(storageKey, { ...rest, abap_templates: list }); }
    catch (e) { alert(e.message); }
  }

  async function handleSelect(docId) {
    setSelected(docId);
    if (!docId) return;
    const doc = projectDocs.find(d => d.id === docId);
    if (!doc) return;
    const already = rawSaved.some(t => t.url === doc.file_url);
    if (!already) await saveTemplates([...rawSaved, { name: doc.file_name, url: doc.file_url, size_kb: doc.file_size_kb, source: 'case_doc' }]);
    setSelected('');
  }

  async function handleUpload(e) {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    setUploading(true);
    const added = [];
    for (const file of files) {
      try {
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const path = `project-templates/${projectId}/${Date.now()}-${safeName}`;
        const { error } = await supabase.storage.from('case-documents').upload(path, file, { upsert: false });
        if (error) throw error;
        const { data: { publicUrl } } = supabase.storage.from('case-documents').getPublicUrl(path);
        added.push({ name: file.name, url: publicUrl, size_kb: Math.round(file.size / 1024), source: 'upload' });
      } catch (err) { alert(`${file.name}: ${err.message}`); }
    }
    if (added.length) await saveTemplates([...rawSaved, ...added]);
    setUploading(false);
    if (fileRef.current) fileRef.current.value = '';
  }

  async function handleRemove(idx) {
    await saveTemplates(rawSaved.filter((_, i) => i !== idx));
  }

  // Docs not yet added
  const availableDocs = projectDocs.filter(d => !rawSaved.some(t => t.url === d.file_url));

  return (
    <div className="bg-white dark:bg-gray-800/60 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm p-5 space-y-4">
      <div className="flex items-center gap-2">
        <FileText size={15} className="text-amber-500" />
        <h3 className="font-bold text-gray-900 dark:text-gray-100 text-sm">ABAP Standards Documents</h3>
      </div>
      <p className="text-xs text-gray-400 leading-snug -mt-2">
        Attach your customer's ABAP naming conventions, coding standards, or transport strategy documents.
        They will be included as context when generating functional specs for this project.
      </p>

      {rawSaved.length > 0 && (
        <div className="space-y-2">
          {rawSaved.map((tmpl, idx) => (
            <div key={idx} className="flex items-center gap-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-xl px-4 py-3">
              <FileText size={16} className="text-amber-600 flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-gray-800 dark:text-gray-100 truncate">{tmpl.name}</p>
                {tmpl.size_kb && <p className="text-xs text-gray-400">{tmpl.size_kb} KB</p>}
              </div>
              <a href={tmpl.url} target="_blank" rel="noreferrer"
                className="text-xs text-amber-600 hover:text-amber-800 font-medium px-2 py-1 rounded hover:bg-amber-100 dark:hover:bg-amber-800/30 transition-colors">
                View
              </a>
              {canEdit && (
                <button onClick={() => handleRemove(idx)} className="text-gray-300 hover:text-red-400 transition-colors ml-1">
                  <X size={15} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {canEdit && (
        <div className="flex items-center gap-2 flex-wrap">
          {availableDocs.length > 0 && (
            <div className="flex-1 min-w-[200px]">
              <select value={selected} onChange={e => handleSelect(e.target.value)}
                className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm bg-white dark:bg-gray-700 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-amber-400">
                <option value="">— Add from project documents —</option>
                {availableDocs.map(d => (
                  <option key={d.id} value={d.id}>{d.file_name}</option>
                ))}
              </select>
            </div>
          )}
          <button onClick={() => fileRef.current?.click()} disabled={uploading}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-gray-200 dark:border-gray-600 rounded-xl text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50">
            {uploading ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
            {uploading ? 'Uploading…' : 'Upload files'}
          </button>
          <input ref={fileRef} type="file" accept=".doc,.docx,.pdf,.md,.txt" multiple className="hidden" onChange={handleUpload} />
        </div>
      )}

      {rawSaved.length === 0 && !canEdit && (
        <p className="text-xs text-gray-400 italic">No documents attached.</p>
      )}
    </div>
  );
}

function McpRestartButton({ mcpUrl }) {
  const { settings: _rbSettings } = useSystemSettings();
  // Settings → SAP MCP ADT Policy → Implementation → "Bridge poll interval"
  const _pollMs = implNum(implPolicy(_rbSettings), 'bridge_poll_s', 1) * 1000;
  const [state, setState] = useState('idle'); // idle | restarting | queued | done | error
  const [msg, setMsg] = useState('');
  const pollRef = useRef(null);
  const base = (mcpUrl || '').replace(/\/mcp\/?$/, '').replace(/\/$/, '').trim();
  if (!base) return null;

  async function restart() {
    if (state === 'restarting' || state === 'queued') return;
    clearTimeout(pollRef.current);
    setState('restarting');
    setMsg('');

    // 1. Try direct restart if the server is reachable
    try {
      const r = await fetch(`${base}/restart`, { method: 'POST', headers: await bridgeAuthHeaders(base), signal: AbortSignal.timeout(5000) });
      if (r.ok) { setState('done'); setMsg(''); setTimeout(() => setState('idle'), 3000); return; }
    } catch { /* tunnel is down — fall through to queue */ }

    // 2. Fallback: write restart request to Supabase queue
    const requestTs = Date.now();
    try {
      await supabase.from('system_settings').upsert(
        { key: 'vm_restart_requested', value: { ts: requestTs } },
        { onConflict: 'key' }
      );
    } catch {
      setState('error'); setMsg('Could not reach server or Supabase');
      setTimeout(() => { setState('idle'); setMsg(''); }, 4000);
      return;
    }

    setState('queued');
    setMsg('Restart requested — waiting for VM…');
    let elapsed = 0;
    const maxWait = 120000;
    const poll = async () => {
      try {
        const { data } = await supabase
          .from('vm_tunnel_registry')
          .select('tunnel_url, updated_at')
          .order('updated_at', { ascending: false })
          .limit(1).maybeSingle();
        if (data?.updated_at && new Date(data.updated_at).getTime() > requestTs) {
          setState('done'); setMsg('Reconnected ✓');
          setTimeout(() => { setState('idle'); setMsg(''); }, 4000);
          return;
        }
      } catch { /* ignore */ }
      elapsed += _pollMs;
      if (elapsed >= maxWait) {
        setState('error'); setMsg('Timed out — check VM');
        setTimeout(() => { setState('idle'); setMsg(''); }, 5000);
        return;
      }
      setMsg(`Waiting for VM… (${Math.round((maxWait - elapsed) / 1000)}s)`);
      pollRef.current = setTimeout(poll, _pollMs);
    };
    pollRef.current = setTimeout(poll, _pollMs);
  }

  const label = state === 'restarting' ? 'Restarting…'
    : state === 'queued' ? 'Queued…'
    : state === 'done' ? (msg || 'Done ✓')
    : state === 'error' ? 'Failed'
    : 'Restart VM';

  return (
    <div className="shrink-0 flex flex-col items-end gap-0.5">
      <button onClick={restart} disabled={state === 'restarting' || state === 'queued'} title="Restart VM MCP server tunnel"
        className={`flex items-center gap-1 px-2.5 py-2 rounded-xl border text-xs font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed
          ${state === 'done' ? 'border-green-300 text-green-600 bg-green-50 dark:bg-green-900/20 dark:border-green-700'
          : state === 'error' ? 'border-orange-300 text-orange-500 bg-orange-50 dark:bg-orange-900/20'
          : state === 'queued' ? 'border-blue-300 text-blue-600 bg-blue-50 dark:bg-blue-900/20'
          : 'border-gray-200 dark:border-gray-600 text-gray-500 dark:text-gray-400 hover:text-blue-600 hover:border-blue-300 bg-white dark:bg-gray-700'}`}>
        <RefreshCw size={13} className={(state === 'restarting' || state === 'queued') ? 'animate-spin' : ''} />
        <span className="hidden sm:inline">{label}</span>
      </button>
      {msg && state === 'queued' && (
        <span className="text-[10px] text-blue-500 dark:text-blue-400 max-w-[180px] text-right leading-tight">{msg}</span>
      )}
      {msg && state === 'error' && (
        <span className="text-[10px] text-orange-500 max-w-[180px] text-right leading-tight">{msg}</span>
      )}
    </div>
  );
}

function EnvInfraStatusCard({ env, enrichEnvWithVpn, projectConns, globalMcpUrl, onUpdateMcpUrl, onUpdateAdtUrl }) {
  const STORAGE_KEY = `infra_v2_${env.id}`;
  const bundledVersion = mcpScript.match(/version:\s*'([^']+)'/)?.[1] ?? '?';
  const { settings: sysSettings } = useSystemSettings();
  // Settings → SAP MCP ADT Policy → Implementation: bridge / VPN / SAP check timings
  const _hp = implPolicy(sysSettings);
  const bridgePollMs     = implNum(_hp, 'bridge_poll_s', 1) * 1000;
  const vpnWaitMs        = implNum(_hp, 'vpn_wait_s', 0) * 1000;
  const sapCheckAttempts = Math.max(1, Math.min(10, Math.floor(implNum(_hp, 'sap_check_attempts', 1))));
  const sapCheckTimeoutMs = implNum(_hp, 'sap_check_timeout_s', 1) * 1000;
  const mcpTestTimeoutMs = implNum(_hp, 'mcp_test_timeout_s', 1) * 1000;
  const diagnosisModel = sysSettings['analysis_model'] ?? sysSettings['ai_model'] ?? 'claude-haiku-5-5';
  const infraCfgRaw = sysSettings['infra_check_settings'] ?? {};
  // Pick the correct per-type sub-key; fall back to flat format for backwards compat
  const infraIsUserVpn = env.vpn_mode === 'user';
  const infraTypeKey   = infraIsUserVpn ? 'user_vpn' : 'platform_vpn';
  const infraTyped     = infraCfgRaw[infraTypeKey] ?? (infraCfgRaw.vm ? infraCfgRaw : null);
  const infraCfg = {
    vm:  { enabled: infraTyped?.vm?.enabled  ?? (!infraIsUserVpn), autoSolve: infraTyped?.vm?.autoSolve  ?? true },
    vpn: { enabled: infraTyped?.vpn?.enabled ?? (!infraIsUserVpn), autoSolve: infraTyped?.vpn?.autoSolve ?? true, vpnLoop: infraTyped?.vpn?.vpnLoop ?? true },
    mcp: { enabled: infraTyped?.mcp?.enabled ?? true,              autoSolve: infraTyped?.mcp?.autoSolve ?? true },
    sap: { enabled: infraTyped?.sap?.enabled ?? true,              autoSolve: infraTyped?.sap?.autoSolve ?? false },
  };

  const emptyNodes = () => ({
    vm:  { status: 'idle', detail: '', log: [] },
    vpn: { status: 'idle', detail: '', log: [] },
    mcp: { status: 'idle', detail: '', log: [], extra: {} },
    sap: { status: 'idle', detail: '', log: [], extra: {} },
  });

  const loadPersisted = () => {
    try { const raw = localStorage.getItem(STORAGE_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
  };

  const [running, setRunning] = useState(false);
  const [nodes, setNodes] = useState(() => loadPersisted()?.nodes ?? emptyNodes());
  const [checkedAt, setCheckedAt] = useState(() => loadPersisted()?.checkedAt ?? null);
  const [expanded, setExpanded] = useState({});
  const [stoppedAt, setStoppedAt] = useState(null);
  const [deploying, setDeploying] = useState(false);
  const [deployMsg, setDeployMsg] = useState('');
  const [showSetupPanel, setShowSetupPanel] = useState(false);
  const [setupCopied, setSetupCopied] = useState(null);
  const [stoppingVpn, setStoppingVpn] = useState(false);
  const [stopVpnMsg, setStopVpnMsg] = useState(null);
  const [restartingVm, setRestartingVm] = useState(false);
  const [restartVmMsg, setRestartVmMsg] = useState('');
  const restartVmPollRef = useRef(null);
  const [restartingAdt, setRestartingAdt] = useState(false);
  const [restartAdtMsg, setRestartAdtMsg] = useState('');
  const restartAdtPollRef = useRef(null);
  const [aiDiagnosis, setAiDiagnosis] = useState(() => { try { const s = localStorage.getItem(STORAGE_KEY); return s ? JSON.parse(s)?.aiDiagnosis ?? null : null; } catch { return null; } });
  const [diagnosing, setDiagnosing] = useState(false);
  const cancelRef = useRef(false);

  const isAdtMcpMode = env.mcp_type === 'abap-adt' || env.mcp_type === 'abap-adt-readonly' || env.mcp_type === 'abap-adt-both';
  const getMcpBase = () => {
    if (isAdtMcpMode) {
      return (env.adt_mcp_url?.trim() || '').replace(/\/mcp\/?$/, '').replace(/\/$/, '').trim();
    }
    return (env.mcp_server_url?.trim() || globalMcpUrl || '').replace(/\/mcp\/?$/, '').replace(/\/$/, '').trim();
  };

  useEffect(() => {
    if (checkedAt) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ nodes, checkedAt, aiDiagnosis })); } catch {}
    }
  }, [nodes, checkedAt, aiDiagnosis]);

  function ts() { return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }

  // Because React state batches, we use a local mutable ref during the run
  const liveNodes = useRef(emptyNodes());

  function setLiveNode(key, patch) {
    liveNodes.current = { ...liveNodes.current, [key]: { ...liveNodes.current[key], ...patch } };
    setNodes({ ...liveNodes.current });
  }

  function addLog(key, msg, level = 'info') {
    const entry = { ts: ts(), msg, level };
    const node = liveNodes.current[key];
    const newLog = [...(node.log || []), entry];
    liveNodes.current = { ...liveNodes.current, [key]: { ...node, log: newLog } };
    setNodes({ ...liveNodes.current });
  }

  async function diagnoseFailure(nodeKey, diagContext = {}) {
    setDiagnosing(true);
    try {
      const nodeMeta = { vm: 'Virtual Machine', vpn: 'VPN', mcp: 'MCP Server', sap: 'SAP Connection' };
      const failedNode = liveNodes.current[nodeKey];
      const logText = failedNode.log?.map(e => `  [${e.level.toUpperCase()}] ${e.ts}  ${e.msg}`).join('\n') || '  (no log)';
      const prevPassed = ['vm', 'vpn', 'mcp', 'sap']
        .filter(k => k !== nodeKey && liveNodes.current[k].status === 'ok')
        .map(k => `  ${nodeMeta[k]}: OK — ${liveNodes.current[k].detail}`)
        .join('\n') || '  (none)';

      const { preDiag, postDiag } = diagContext;
      let diagSection = '';
      if (postDiag) {
        diagSection = `\n\nActual VM diagnostic output (post-crash):\n${String(postDiag).slice(0, 2000)}`;
      } else if (preDiag?.journal) {
        diagSection = `\n\nVM diagnostic data (captured before restart):\nJournal: ${preDiag.journal.slice(0, 600)}\nPort: ${preDiag.portDetail || 'N/A'}\nMemory: ${preDiag.memory || 'N/A'}\nNode procs: ${preDiag.nodeProcs || 'none'}`;
      }

      const prompt = `Arena Solution Platform infrastructure check failed at: ${nodeMeta[nodeKey]}
Error: ${failedNode.detail}
Log:
${logText}
Prior nodes that passed:
${prevPassed}${diagSection}

Give 3-5 numbered steps to fix this. Be brief and specific. No preamble.`;

      const result = await callClaude({ feature: 'sap_diagnostics', 
        model: diagnosisModel,
        system: 'You are a DevOps assistant for Arena Solution Platform. The stack: Node.js MCP server on AWS EC2 Ubuntu, exposed via Cloudflare Quick Tunnel, FortiClient VPN to SAP. Diagnose and give concrete fix steps.',
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 1200,
      });
      if (result) setAiDiagnosis(result.trim());
      else setAiDiagnosis('AI returned empty response. Check the VM logs in the node detail above.');
    } catch (e) {
      addLog(nodeKey, `AI diagnosis error: ${e.message?.slice(0, 80) || 'unknown'}`, 'error');
      const rawLogs = diagContext.postDiag
        ? String(diagContext.postDiag).slice(0, 800)
        : diagContext.preDiag?.journal
          ? `Journal:\n${diagContext.preDiag.journal.slice(0, 500)}`
          : null;
      setAiDiagnosis(
        `AI diagnosis failed: ${e.message?.slice(0, 100) || 'unknown error'}` +
        (rawLogs ? `\n\nRaw VM logs:\n${rawLogs}` : '')
      );
    } finally { setDiagnosing(false); }
  }

  async function run() {
    if (running) return;
    cancelRef.current = false;
    setRunning(true);
    setStoppedAt(null);
    setAiDiagnosis(null);
    setDeployMsg('');
    const now = new Date().toISOString();
    setCheckedAt(now);

    const fresh = emptyNodes();
    liveNodes.current = fresh;
    setNodes({ ...fresh });

    let currentMcpBase = getMcpBase();
    let vmStatusData = null;

    // User VPN + ADT: bridge runs on laptop — VM and VPN nodes don't apply
    const runLaptopBridgeMode = env.vpn_mode === 'user' && isAdtMcpMode;
    // Platform VPN + ADT: VM runs the ADT bridge; VPN managed by VM MCP server (port 3100)
    // vmMcpBase = VM MCP server URL (for VPN/status); currentMcpBase = ADT bridge URL (for ABAP ops)
    const isPlatformAdtMode = isAdtMcpMode && !runLaptopBridgeMode;
    let vmMcpBase = isPlatformAdtMode
      ? (env.mcp_server_url?.trim() || globalMcpUrl || '').replace(/\/mcp\/?$/, '').replace(/\/$/, '').trim()
      : currentMcpBase;

    // Auto-discover ADT bridge URL from Supabase registry when not manually configured
    if (isAdtMcpMode && !currentMcpBase) {
      try {
        const { data: regRow } = await supabase.from('system_settings').select('value').eq('key', 'adt_bridge_tunnel_url').maybeSingle();
        if (regRow?.value?.trim()) {
          currentMcpBase = regRow.value.trim().replace(/\/$/, '');
          addLog('vm', `Auto-discovered ADT bridge URL from registry: ${currentMcpBase}`, 'info');
          if (onUpdateAdtUrl) onUpdateAdtUrl(currentMcpBase);
        }
      } catch {}
    }

    // ── Node 1: VM ────────────────────────────────────────────────
    if (runLaptopBridgeMode) {
      // skip — no VM involved in this mode
    } else if (!infraCfg.vm.enabled) {
      setLiveNode('vm', { status: 'warning', detail: 'Disabled in settings', log: [{ ts: ts(), msg: 'Node disabled in platform settings', level: 'warn' }] });
    } else {
    setLiveNode('vm', { status: 'checking', detail: 'Connecting…', log: [] });

    // Platform ADT: check VM MCP server URL first, then ADT bridge URL separately
    if (isPlatformAdtMode && !vmMcpBase) {
      setLiveNode('vm', { status: 'error', detail: 'No VM MCP Server URL configured' });
      addLog('vm', 'No VM MCP Server URL — configure it in SAP integration settings (shown when Platform VPN + ADT Community is selected)', 'error');
      setStoppedAt('vm');
      setRunning(false);
      diagnoseFailure('vm');
      return;
    }
    if (!currentMcpBase) {
      const urlLabel = isPlatformAdtMode ? 'No ABAP ADT Bridge URL configured' : (isAdtMcpMode ? 'No ABAP ADT Bridge URL configured' : 'No MCP server URL configured');
      setLiveNode('vm', { status: 'error', detail: urlLabel });
      addLog('vm', isPlatformAdtMode ? 'No ABAP ADT Bridge URL — configure it in SAP integration settings' : (isAdtMcpMode ? 'No ABAP ADT Bridge URL — configure "ADT Bridge URL" in SAP integration settings' : 'No MCP server URL — configure it in SAP integration settings'), 'error');
      setStoppedAt('vm');
      setRunning(false);
      diagnoseFailure('vm');
      return;
    }

    addLog('vm', `Connecting to ${vmMcpBase}${isPlatformAdtMode ? ' (VM MCP server)' : (isAdtMcpMode ? ' (ABAP ADT Bridge)' : '')}…`);

    const tryFetchStatus = async (base) => {
      try {
        const r = await fetch(`${base}/status`, { signal: AbortSignal.timeout(8000) });
        if (r.ok) return await r.json();
        const h = await fetch(`${base}/health`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
        if (h?.ok) { const hd = await h.json(); return { vm: true, mcp: true, vpn: null, version: hd?.version }; }
        return null;
      } catch { return null; }
    };

    vmStatusData = await tryFetchStatus(vmMcpBase);

    if (!vmStatusData && infraCfg.vm.autoSolve) {
      setLiveNode('vm', { ...liveNodes.current.vm, status: 'fixing', detail: 'Refreshing tunnel URL…' });
      addLog('vm', 'VM unreachable — looking up latest tunnel URL from registry…', 'warn');
      try {
        const { data } = await supabase
          .from('vm_tunnel_registry')
          .select('tunnel_url, updated_at')
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (data?.tunnel_url) {
          const freshUrl = data.tunnel_url.replace(/\/$/, '');
          const ageMins = Math.round((Date.now() - new Date(data.updated_at).getTime()) / 60000);
          addLog('vm', `Found URL in registry (${ageMins}m ago): ${freshUrl} — retrying…`);
          vmMcpBase = freshUrl;
          if (!isPlatformAdtMode) { currentMcpBase = freshUrl; if (onUpdateMcpUrl) onUpdateMcpUrl(freshUrl); }
          vmStatusData = await tryFetchStatus(vmMcpBase);
        } else {
          addLog('vm', 'No URL in registry — cloudflared may not be running on VM', 'error');
        }
      } catch (e) {
        addLog('vm', `Registry lookup failed: ${e.message?.slice(0, 60)}`, 'error');
      }
    }

    if (!vmStatusData) {
      setLiveNode('vm', { ...liveNodes.current.vm, status: 'error', detail: 'VM unreachable — check AWS console or tunnel' });
      addLog('vm', 'Could not reach VM after URL refresh. Check AWS console.', 'error');
      setStoppedAt('vm');
      setRunning(false);
      diagnoseFailure('vm');
      return;
    }

    const serverVer = vmStatusData?.version ?? null;
    setLiveNode('vm', { ...liveNodes.current.vm, status: 'ok', detail: `Online${serverVer ? ` · v${serverVer}` : ''}` });
    addLog('vm', `VM responded OK${serverVer ? ` (server v${serverVer})` : ''}`, 'success');
    } // end infraCfg.vm.enabled

    if (cancelRef.current) { setRunning(false); return; }

    // ── Node 2: VPN ───────────────────────────────────────────────
    if (runLaptopBridgeMode) {
      // Check FortiClient via the bridge /status endpoint (detects utun interfaces on Mac)
      setLiveNode('vpn', { status: 'checking', detail: 'Checking FortiClient VPN…', log: [] });
      addLog('vpn', 'Checking FortiClient VPN status via ADT bridge…');
      try {
        let statusRes = await fetch(`${currentMcpBase}/status`, { signal: AbortSignal.timeout(6000) }).catch(() => null);

        // If bridge unreachable, try auto-detecting a new tunnel URL from system_settings
        if (!statusRes?.ok) {
          addLog('vpn', 'Bridge unreachable — checking registry for updated tunnel URL…', 'warn');
          try {
            const { data: sData } = await supabase
              .from('system_settings')
              .select('value, updated_at')
              .eq('key', 'adt_bridge_tunnel_url')
              .maybeSingle();
            if (sData?.value) {
              const freshUrl = sData.value.replace(/\/$/, '');
              const ageMins = Math.round((Date.now() - new Date(sData.updated_at).getTime()) / 60000);
              if (freshUrl !== currentMcpBase) {
                addLog('vpn', `Found new bridge URL (${ageMins}m ago): ${freshUrl}`);
                currentMcpBase = freshUrl;
                if (onUpdateMcpUrl) onUpdateMcpUrl(freshUrl);
                statusRes = await fetch(`${currentMcpBase}/status`, { signal: AbortSignal.timeout(6000) }).catch(() => null);
              }
            } else {
              addLog('vpn', 'No URL in registry. Configure ~/.adt-bridge.env with Supabase creds so start-local.sh auto-registers.', 'warn');
            }
          } catch {}
        }

        if (statusRes?.ok) {
          const sd = await statusRes.json();
          if (sd.vpn) {
            setLiveNode('vpn', { status: 'ok', detail: sd.vpnDetail || 'FortiClient connected' });
            addLog('vpn', sd.vpnDetail || 'FortiClient VPN connected', 'success');
          } else {
            setLiveNode('vpn', { status: 'warning', detail: sd.vpnDetail || 'FortiClient not detected — connect to ADMOSA VPN' });
            addLog('vpn', sd.vpnDetail || 'FortiClient not detected. Connect to ADMOSA VPN before testing SAP.', 'warn');
          }
        } else {
          setLiveNode('vpn', { status: 'error', detail: 'ADT bridge unreachable — is start-local.sh running?' });
          addLog('vpn', 'Cannot reach ADT bridge. Run vm-mcp-adt/start-local.sh on your laptop and update ADT Bridge URL in settings.', 'error');
          setStoppedAt('vpn');
          setRunning(false);
          return;
        }
      } catch (e) {
        setLiveNode('vpn', { status: 'warning', detail: 'VPN status check failed' });
        addLog('vpn', `VPN check error: ${e.message?.slice(0, 60)}`, 'warn');
      }
    } else if (env.vpn_mode === 'project') {
      // Project VPN: the bridge connects this environment's own VPN in its isolated network space.
      // The project VPN runs inside the ADT bridge: use the bridge's registered (current) URL —
      // the saved one goes stale whenever the tunnel restarts.
      setLiveNode('mcp', { status: 'checking', detail: 'Checking ABAP ADT Bridge…', log: [], extra: {} });
      try {
        const { data: sData } = await supabase.from('system_settings').select('value').eq('key', 'adt_bridge_tunnel_url').maybeSingle();
        const reg = typeof sData?.value === 'string' ? sData.value.trim().replace(/\/$/, '') : '';
        if (reg && reg !== currentMcpBase) {
          addLog('mcp', `Using the bridge's registered URL: ${reg}`, 'info');
          currentMcpBase = reg;
          if (onUpdateAdtUrl) onUpdateAdtUrl(reg);
        }
      } catch {}
      const bridgeHealth = currentMcpBase
        ? await fetch(`${currentMcpBase}/health`, { signal: AbortSignal.timeout(8000) }).then(r => r.ok ? r.json() : null).catch(() => null)
        : null;
      if (!bridgeHealth) {
        setLiveNode('mcp', { ...liveNodes.current.mcp, status: 'error', detail: 'ADT bridge not responding — is vm-mcp-adt running on the VM?' });
        addLog('mcp', `ADT bridge not responding at ${currentMcpBase || '(no URL)'}`, 'error');
        setStoppedAt('mcp'); setRunning(false); diagnoseFailure('mcp');
        return;
      }
      {
        const rwOk = bridgeHealth.servers?.['abap-adt']?.available !== false;
        const roOk = bridgeHealth.servers?.['abap-adt-readonly']?.available !== false;
        setLiveNode('mcp', { ...liveNodes.current.mcp, status: (rwOk && roOk) ? 'ok' : 'warning',
          detail: `ADT bridge ${bridgeHealth.version ? `v${bridgeHealth.version}` : 'running'} · R+W ${rwOk ? '✓' : '✗'} · R/O ${roOk ? '✓' : '✗'}` });
        addLog('mcp', `ADT bridge OK at ${currentMcpBase}`, 'success');
      }
      setLiveNode('vpn', { status: 'checking', detail: 'Connecting the project VPN…', log: [] });
      addLog('vpn', 'Project VPN — connecting through the ADT bridge (isolated network space on the VM)…');
      const r = await projectVpnAction({ ...env, adt_mcp_url: currentMcpBase || env.adt_mcp_url }, 'connect');
      if (r?.mode === 'direct') {
        setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'warning', detail: 'No VPN profile chosen for this environment' });
        addLog('vpn', 'This environment is in Project VPN mode but has no VPN profile — choose one and save.', 'warn');
      } else if (r?.ok && r.vpn?.state === 'up') {
        const ip = r.vpn.iface ? ` · ${r.vpn.iface}` : '';
        setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'ok', detail: `${r.vpn.name ?? 'Project VPN'} connected${ip}` });
        addLog('vpn', `Project VPN "${r.vpn.name}" connected${ip}`, 'success');
      } else {
        setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'error', detail: r?.error?.slice(0, 120) || 'Project VPN did not connect' });
        addLog('vpn', `Project VPN: ${r?.error ?? 'did not connect'}`, 'error');
        setStoppedAt('vpn');
        setRunning(false);
        diagnoseFailure('vpn');
        return;
      }
    } else if (!infraCfg.vpn.enabled) {
      setLiveNode('vpn', { status: 'warning', detail: 'Disabled in settings', log: [{ ts: ts(), msg: 'Node disabled in platform settings', level: 'warn' }] });
    } else {
    const isUserVpn = env.vpn_mode === 'user';
    const vpnLoopEnabled = infraCfg.vpn.vpnLoop !== false; // default true

    // User VPN mode + VPN loop disabled → stop VM VPN so it doesn't conflict with laptop FortiClient
    if (isUserVpn && !vpnLoopEnabled && vmMcpBase) {
      setLiveNode('vpn', { status: 'fixing', detail: 'Stopping VM VPN (loop disabled — user manages VPN)…', log: [] });
      addLog('vpn', 'VPN loop is OFF — stopping VM openfortivpn to avoid conflicting with FortiClient…', 'warn');
      try {
        await fetch(`${vmMcpBase}/vpn/stop`, { method: 'POST', headers: await bridgeAuthHeaders(vmMcpBase), signal: AbortSignal.timeout(10000) });
        addLog('vpn', 'VM openfortivpn stopped.', 'success');
      } catch (e) {
        addLog('vpn', `Could not stop VM VPN: ${e.message?.slice(0, 60)}`, 'warn');
      }
    }

    // Platform VPN + ADT: check ADT bridge health BEFORE starting VPN
    if (isPlatformAdtMode && infraCfg.mcp.enabled) {
      setLiveNode('mcp', { status: 'checking', detail: 'Checking ABAP ADT Bridge…', log: [], extra: {} });
      addLog('mcp', 'Checking ABAP ADT Bridge health before VPN start…');
      let adtHealth = await fetch(`${currentMcpBase}/health`, { signal: AbortSignal.timeout(6000) })
        .then(r => r.ok ? r.json() : null).catch(() => null);
      // If health failed, try Supabase-registered URL (bridge may have restarted with a new tunnel URL)
      if (!adtHealth) {
        try {
          const { data: sData } = await supabase.from('system_settings').select('value, updated_at').eq('key', 'adt_bridge_tunnel_url').maybeSingle();
          if (sData?.value) {
            const freshUrl = sData.value.replace(/\/$/, '');
            const ageMins = Math.round((Date.now() - new Date(sData.updated_at).getTime()) / 60000);
            if (freshUrl && freshUrl !== currentMcpBase) {
              addLog('mcp', `Trying registered URL (${ageMins}m ago): ${freshUrl}…`);
              currentMcpBase = freshUrl;
              if (onUpdateAdtUrl) onUpdateAdtUrl(freshUrl);
              adtHealth = await fetch(`${currentMcpBase}/health`, { signal: AbortSignal.timeout(6000) }).then(r => r.ok ? r.json() : null).catch(() => null);
            }
          }
        } catch {}
      }
      if (!adtHealth) {
        setLiveNode('mcp', { ...liveNodes.current.mcp, status: 'error', detail: 'ADT bridge not responding — run start-vm.sh on the VM first' });
        addLog('mcp', 'ABAP ADT Bridge is not responding. Run vm-mcp-adt/start-vm.sh on the VM.', 'error');
        setStoppedAt('mcp');
        setRunning(false);
        diagnoseFailure('mcp');
        return;
      }
      addLog('mcp', `Bridge URL: ${currentMcpBase}`, 'info');
      const rwOk = adtHealth.servers?.['abap-adt']?.available !== false;
      const roOk = adtHealth.servers?.['abap-adt-readonly']?.available !== false;
      addLog('mcp', `MCP R+W subprocess (127 tools): ${rwOk ? 'binary found ✓' : 'NOT FOUND ✗ — clone mcp-abap-abap-adt-api into ~/techcase/'}`, rwOk ? 'success' : 'error');
      addLog('mcp', `MCP R/O subprocess (16 tools):  ${roOk ? 'binary found ✓' : 'NOT FOUND ✗ — clone mcp-abap-adt into ~/techcase/'}`, roOk ? 'success' : 'error');
      // Probe runtime pool state (sessions + spawned clients)
      try {
        // The pool details (SAP host / user) are returned only with the app login.
        const probeData = await fetch(`${currentMcpBase}/mcp-probe`, { headers: { ...(await bridgeAuthHeaders(currentMcpBase).catch(() => ({}))) }, signal: AbortSignal.timeout(5000) }).then(r => r.ok ? r.json() : null).catch(() => null);
        if (probeData) {
          addLog('mcp', `Active MCP sessions: ${probeData.activeSessions ?? 0} | Pool clients: ${probeData.poolClients ?? 0}${probeData.activeSessions > 0 ? ' ← live context available ✓' : ' ← will spawn on first use'}`, probeData.activeSessions > 0 ? 'success' : 'info');
          if (probeData.poolKeys?.length) addLog('mcp', `Pool: ${probeData.poolKeys.join(', ')}`, 'info');
        }
      } catch {}
      setLiveNode('mcp', { ...liveNodes.current.mcp, status: (rwOk && roOk) ? 'ok' : 'warning', detail: `ADT bridge ${adtHealth.version ? `v${adtHealth.version}` : 'running'} · R+W ${rwOk ? '✓' : '✗'} · R/O ${roOk ? '✓' : '✗'}`, log: liveNodes.current.mcp.log ?? [] });
      addLog('mcp', `ADT bridge OK${adtHealth.version ? ` (v${adtHealth.version})` : ''}`, 'success');
    }

    setLiveNode('vpn', { status: 'checking', detail: isUserVpn ? 'Reading VPN status (user-managed mode)…' : 'Reading VPN status from VM…', log: liveNodes.current.vpn.log ?? [] });
    addLog('vpn', isUserVpn ? 'User-managed VPN mode — checking status (informational only)…' : 'Reading VPN status from VM…');

    const vpnActive = vmStatusData?.vpn;
    const vpnSvc = vmStatusData?.vpnService || '';
    const laptopTunnel = vmStatusData?.laptopTunnel;
    const laptopTunnelDetail = vmStatusData?.laptopTunnelDetail || '';

    // ── ADT mode VPN check ────────────────────────────────────────
    if (env.vpn_required === false && !isUserVpn) {
      // SAP system reachable directly from the VM (e.g. same AWS network) — nothing to start.
      setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'ok', detail: 'Not required — SAP reachable without VPN' });
      addLog('vpn', 'This environment is marked "No VPN needed" — VPN not checked or started.', 'success');
    } else if (isAdtMcpMode && isUserVpn) {
      // User VPN + ADT: bridge runs on the laptop alongside FortiClient.
      // Trust the user; VPN detection on Mac (utun) may return false even when connected.
      if (vpnActive || laptopTunnel) {
        setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'ok', detail: vpnActive ? `FortiClient connected (${vpnSvc || 'utun'})` : 'Laptop SOCKS5 tunnel active' });
        addLog('vpn', 'FortiClient VPN active on laptop — ADT bridge will reach SAP directly.', 'success');
      } else {
        // Can't detect VPN (Mac utun not visible to /status on older bridge) — warn, continue
        setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'warning', detail: 'VPN status undetected — ensure FortiClient is connected' });
        addLog('vpn', 'Could not detect FortiClient on laptop. Make sure you are connected to ADMOSA VPN before running SAP checks.', 'warn');
      }
    } else if (isAdtMcpMode && laptopTunnel) {
      setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'ok', detail: 'Laptop SOCKS5 tunnel active — SAP routed via FortiClient' });
      addLog('vpn', `Laptop tunnel active: SAP traffic routed through SOCKS5 proxy on VM → FortiClient on laptop`, 'success');
    } else if (isPlatformAdtMode && vpnActive) {
      // Platform VPN + ADT: VM openfortivpn is running — good
      setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'ok', detail: `VM VPN connected${vpnSvc ? ` (${vpnSvc})` : ''}` });
      addLog('vpn', `VM VPN active${vpnSvc ? `: ${vpnSvc}` : ''}`, 'success');
    } else if (vpnActive === null || vpnActive === undefined) {
      const vpnUnknownDetail = isAdtMcpMode ? 'VPN status not reported by ADT bridge' : (isUserVpn ? 'Not reported by local MCP server' : 'Status unknown — update MCP server');
      const vpnUnknownLog = isAdtMcpMode ? 'ADT bridge does not report VPN status. Ensure VM VPN is connected so the bridge can reach SAP.' : (isUserVpn ? 'Local MCP server does not report VPN status — connect FortiClient before testing SAP.' : 'VPN status unavailable (old server). Deploy latest to enable monitoring.');
      setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'warning', detail: vpnUnknownDetail });
      addLog('vpn', vpnUnknownLog, 'warn');
    } else if (vpnActive === true && !isUserVpn) {
      setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'ok', detail: `Connected${vpnSvc ? ` (${vpnSvc})` : ''}` });
      addLog('vpn', `VPN active${vpnSvc ? `: ${vpnSvc}` : ''}`, 'success');
    } else if (vpnActive === true && isUserVpn && !vpnLoopEnabled) {
      // VM VPN is still running after our stop attempt — warn but continue
      setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'warning', detail: 'VM VPN still active — may conflict with your FortiClient session' });
      addLog('vpn', 'VM openfortivpn is still running. This may cause your FortiClient to disconnect. Consider stopping it manually on the VM.', 'warn');
    } else if (isUserVpn) {
      // User VPN mode: VM openfortivpn not running is expected — warn but continue
      const detail = vpnLoopEnabled ? 'Not active on VM — user manages VPN via FortiClient' : 'VM VPN stopped — using FortiClient on laptop';
      setLiveNode('vpn', { ...liveNodes.current.vpn, status: vpnLoopEnabled ? 'warning' : 'ok', detail });
      addLog('vpn', vpnLoopEnabled ? 'VM openfortivpn not running. Expected in user-managed mode — make sure FortiClient is connected on your side.' : 'VM VPN is off. FortiClient on your laptop handles the VPN.', vpnLoopEnabled ? 'warn' : 'success');
    } else if (!infraCfg.vpn.autoSolve && !isPlatformAdtMode) {
      // Non-Platform ADT: respect autoSolve setting
      setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'error', detail: 'VPN inactive — auto-solve disabled in settings' });
      addLog('vpn', 'VPN inactive. Auto-solve is off — enable it in platform settings to auto-start.', 'warn');
      setStoppedAt('vpn');
      setRunning(false);
      diagnoseFailure('vpn');
      return;
    } else {
      addLog('vpn', 'VPN inactive — attempting to start…', 'warn');
      setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'fixing', detail: 'Starting VPN…' });

      const vpnConn = projectConns?.find(c => c.db_type === 'vpn');
      let startBody = null;
      if (vpnConn) {
        const rawHost = vpnConn.meta?.remote_gateway?.trim() || vpnConn.host?.trim() || '';
        const [gHost, gPort] = rawHost.includes(':') ? rawHost.split(':') : [rawHost, String(vpnConn.port || '443')];
        startBody = JSON.stringify({
          host: gHost, port: gPort,
          username: vpnConn.username || '',
          password: vpnConn.meta?.password || '',
          trusted_cert: vpnConn.meta?.trusted_cert || '',
        });
        addLog('vpn', `Using VPN connection "${vpnConn.meta?.conn_name || vpnConn.host}"…`);
      } else {
        addLog('vpn', 'No VPN connection configured in project — trying start without credentials', 'warn');
      }

      let startOk = false;
      try {
        const sr = await fetch(`${vmMcpBase}/vpn/start`, {
          method: 'POST',
          headers: { ...(startBody ? { 'Content-Type': 'application/json' } : {}), ...(await bridgeAuthHeaders(vmMcpBase)) },
          body: startBody ?? undefined,
          signal: AbortSignal.timeout(35000),
        });
        const sd = await sr.json();
        if (sd.ok === false) {
          const errMsg = sd.error || 'Unknown error';
          const isCredErr = /password|auth|credential|denied/i.test(errMsg);
          addLog('vpn', `VPN start failed: ${errMsg}`, 'error');
          if (isCredErr) addLog('vpn', 'Authentication error — check VPN credentials in project settings', 'error');
          setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'error', detail: `Cannot start: ${errMsg.slice(0, 80)}` });
          setStoppedAt('vpn');
          setRunning(false);
          diagnoseFailure('vpn');
          return;
        }
        if (sd.vpn === true) {
          startOk = true;
        } else {
          addLog('vpn', `Start command sent — waiting ${Math.round(vpnWaitMs / 1000)}s for tunnel…`);
          await new Promise(r => setTimeout(r, vpnWaitMs));
          const rechk = await fetch(`${vmMcpBase}/status`, { signal: AbortSignal.timeout(8000) }).then(r => r.json()).catch(() => null);
          startOk = rechk?.vpn === true;
        }
      } catch (e) {
        addLog('vpn', `VPN start request failed: ${e.message?.slice(0, 80)}`, 'error');
        setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'error', detail: `Start failed: ${e.message?.slice(0, 60)}` });
        setStoppedAt('vpn');
        setRunning(false);
        diagnoseFailure('vpn');
        return;
      }

      if (!startOk) {
        setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'error', detail: 'VPN still inactive after start attempt' });
        addLog('vpn', 'VPN failed to connect. Check credentials and gateway. Infrastructure check stopped.', 'error');
        setStoppedAt('vpn');
        setRunning(false);
        diagnoseFailure('vpn');
        return;
      }
      setLiveNode('vpn', { ...liveNodes.current.vpn, status: 'ok', detail: 'VPN started successfully' });
      addLog('vpn', 'VPN connected', 'success');
    }
    } // end infraCfg.vpn.enabled

    if (cancelRef.current) { setRunning(false); return; }

    // ── Node 3: MCP ───────────────────────────────────────────────
    // Platform ADT: ADT bridge already checked before VPN — skip
    if (isPlatformAdtMode) {
      // already done
    } else if (!infraCfg.mcp.enabled) {
      setLiveNode('mcp', { status: 'warning', detail: 'Disabled in settings', log: [{ ts: ts(), msg: 'Node disabled in platform settings', level: 'warn' }], extra: {} });
    } else {
    const mcpLabel = isAdtMcpMode ? 'ABAP ADT Bridge' : 'MCP server';
    setLiveNode('mcp', { status: 'checking', detail: `Checking ${mcpLabel}…`, log: [], extra: {} });
    addLog('mcp', `Checking ${mcpLabel} health…`);

    let healthData = null;
    let preDiag = null;
    try {
      const hr = await fetch(`${currentMcpBase}/health`, { signal: AbortSignal.timeout(6000) });
      if (hr.ok) healthData = await hr.json();
    } catch {}

    if (!healthData && !infraCfg.mcp.autoSolve) {
      setLiveNode('mcp', { ...liveNodes.current.mcp, status: 'error', detail: 'MCP health check failed — auto-solve disabled in settings' });
      addLog('mcp', 'Health check failed. Auto-solve is off — enable it in platform settings to auto-restart.', 'warn');
      setStoppedAt('mcp');
      setRunning(false);
      diagnoseFailure('mcp');
      return;
    }
    if (!healthData) {
      addLog('mcp', 'Health check failed — attempting restart…', 'warn');
      setLiveNode('mcp', { ...liveNodes.current.mcp, status: 'fixing', detail: 'Restarting MCP server…' });

      // Grab diagnostics before restart while server may still respond to requests
      try {
        const dr = await fetch(`${currentMcpBase}/diagnostics`, { headers: await bridgeAuthHeaders(currentMcpBase), signal: AbortSignal.timeout(4000) });
        if (dr.ok) { preDiag = await dr.json(); addLog('mcp', 'Pre-restart diagnostics captured', 'info'); }
      } catch {}

      // Step 1: send /restart (works if process is alive but unhealthy; also tries systemctl)
      const restartSent = await fetch(`${currentMcpBase}/restart`, { method: 'POST', headers: await bridgeAuthHeaders(currentMcpBase), signal: AbortSignal.timeout(5000) })
        .then(r => r.ok).catch(() => false);
      addLog('mcp', restartSent ? 'Restart command accepted — polling for recovery…' : 'Server unreachable — waiting for systemd auto-restart…');

      // Step 2: poll /health every 3s for up to 45s (covers systemd RestartSec + startup time)
      const pollStart = Date.now();
      const pollTimeout = 45000;
      while (Date.now() - pollStart < pollTimeout && !cancelRef.current) {
        await new Promise(r => setTimeout(r, 3000));
        const elapsed = Math.round((Date.now() - pollStart) / 1000);
        const rhr = await fetch(`${currentMcpBase}/health`, { signal: AbortSignal.timeout(4000) }).catch(() => null);
        if (rhr?.ok) {
          healthData = await rhr.json();
          addLog('mcp', `MCP recovered after ${elapsed}s`, 'success');
          break;
        }
        setLiveNode('mcp', { ...liveNodes.current.mcp, status: 'fixing', detail: `Waiting for restart… (${elapsed}s / 45s)` });
        if (elapsed % 9 === 0) addLog('mcp', `Still restarting… (${elapsed}s)`);
      }

      // Step 3: if still dead, check if tunnel URL changed (Cloudflare restart generates new URL)
      if (!healthData) {
        addLog('mcp', 'MCP still unreachable — checking if tunnel URL changed…', 'warn');
        try {
          if (isAdtMcpMode) {
            // ADT mode: bridge registers its URL in system_settings on startup
            const { data: sData } = await supabase
              .from('system_settings')
              .select('value, updated_at')
              .eq('key', 'adt_bridge_tunnel_url')
              .maybeSingle();
            if (sData?.value) {
              const freshUrl = sData.value.replace(/\/$/, '');
              const ageMins = Math.round((Date.now() - new Date(sData.updated_at).getTime()) / 60000);
              if (freshUrl !== currentMcpBase) {
                addLog('mcp', `New ADT bridge URL (${ageMins}m ago): ${freshUrl} — retrying…`);
                currentMcpBase = freshUrl;
                if (onUpdateMcpUrl) onUpdateMcpUrl(freshUrl);
                const rhr2 = await fetch(`${currentMcpBase}/health`, { signal: AbortSignal.timeout(6000) }).catch(() => null);
                if (rhr2?.ok) { healthData = await rhr2.json(); addLog('mcp', 'ADT bridge reached via updated tunnel URL ✓', 'success'); }
              } else {
                addLog('mcp', 'Registered URL matches current — bridge may be down or not running', 'warn');
              }
            } else {
              addLog('mcp', isPlatformAdtMode ? 'No URL in registry — run vm-mcp-adt/start-vm.sh on the VM and add SUPABASE_URL + SUPABASE_SERVICE_KEY to its .env' : 'No URL in registry — start-local.sh may not have Supabase creds configured', 'warn');
            }
          } else {
            const { data: tData } = await supabase
              .from('vm_tunnel_registry')
              .select('tunnel_url, updated_at')
              .order('updated_at', { ascending: false })
              .limit(1).maybeSingle();
            if (tData?.tunnel_url) {
              const freshUrl = tData.tunnel_url.replace(/\/$/, '');
              if (freshUrl !== currentMcpBase) {
                addLog('mcp', `New tunnel URL: ${freshUrl} — retrying…`);
                currentMcpBase = freshUrl;
                if (onUpdateMcpUrl) onUpdateMcpUrl(freshUrl);
                const rhr2 = await fetch(`${currentMcpBase}/health`, { signal: AbortSignal.timeout(6000) }).catch(() => null);
                if (rhr2?.ok) { healthData = await rhr2.json(); addLog('mcp', 'MCP reached via new tunnel URL', 'success'); }
              }
            }
          }
        } catch {}
      }

      // Step 4: last resort — queue restart command via Supabase (VM polls this every 60s)
      if (!healthData) {
        addLog('mcp', 'Queuing restart command via Supabase (VM polls every 60s)…', 'warn');
        setLiveNode('mcp', { ...liveNodes.current.mcp, status: 'fixing', detail: 'Queued restart — polling for VM response…' });
        try {
          const { error: qErr } = await supabase
            .from('vm_command_queue')
            .insert({ command: 'restart_mcp', status: 'pending' });
          if (!qErr) {
            addLog('mcp', 'Restart queued ✓ — VM will execute within 60s. Polling for 90s more…');
            const qPollStart = Date.now();
            while (Date.now() - qPollStart < 90000 && !cancelRef.current) {
              await new Promise(r => setTimeout(r, 5000));
              const elapsed2 = Math.round((Date.now() - qPollStart) / 1000);
              const rhr3 = await fetch(`${currentMcpBase}/health`, { signal: AbortSignal.timeout(4000) }).catch(() => null);
              if (rhr3?.ok) {
                healthData = await rhr3.json();
                addLog('mcp', `MCP recovered ${elapsed2}s after queue restart`, 'success');
                break;
              }
              setLiveNode('mcp', { ...liveNodes.current.mcp, status: 'fixing', detail: `Queue restart pending… (${elapsed2}s / 90s)` });
            }
          } else {
            addLog('mcp', `Queue write failed: ${qErr.message?.slice(0, 60)} — create vm_command_queue table in Supabase`, 'error');
          }
        } catch (qe) {
          addLog('mcp', `Queue unavailable: ${qe.message?.slice(0, 60)}`, 'warn');
        }
      }
    }

    if (!healthData) {
      setLiveNode('mcp', { ...liveNodes.current.mcp, status: 'error', detail: 'MCP server unresponsive — SAP calls will fail' });
      addLog('mcp', 'MCP server not responding. SAP check skipped.', 'error');
      setStoppedAt('mcp');
      setRunning(false);
      // Async: fetch VM crash logs via queue, then run AI diagnosis with real data
      (async () => {
        let postDiag = null;
        try {
          const { data: dqData, error: dqErr } = await supabase
            .from('vm_command_queue')
            .insert({ command: 'get_diagnostics', status: 'pending' })
            .select('id').single();
          if (!dqErr && dqData?.id) {
            addLog('mcp', 'Fetching VM crash logs… (up to 90s)', 'info');
            const t0 = Date.now();
            while (Date.now() - t0 < 90000) {
              await new Promise(r => setTimeout(r, 5000));
              const { data: qRow } = await supabase
                .from('vm_command_queue').select('status, result').eq('id', dqData.id).single();
              if (qRow?.status === 'done' && qRow?.result) {
                postDiag = qRow.result;
                addLog('mcp', 'VM crash logs received ✓ — running AI analysis…', 'success');
                break;
              }
            }
            if (!postDiag) addLog('mcp', 'VM logs timed out — using available data for analysis', 'warn');
          }
        } catch {}
        diagnoseFailure('mcp', { preDiag, postDiag });
      })();
      return;
    }

    const deployedVer = healthData?.version ?? null;
    // In ADT mode there's no "bundled version" to compare against — skip mismatch check
    const verMismatch = !isAdtMcpMode && deployedVer && bundledVersion && bundledVersion !== '?' && deployedVer !== bundledVersion;
    const mcpExtra = { deployedVersion: deployedVer, bundledVersion, needsDeploy: verMismatch };

    if (verMismatch) {
      setLiveNode('mcp', { ...liveNodes.current.mcp, status: 'warning', detail: `v${deployedVer} running — v${bundledVersion} available`, extra: mcpExtra });
      addLog('mcp', `Version mismatch: deployed v${deployedVer}, bundled v${bundledVersion} — use Deploy button to update`, 'warn');
    } else if (isAdtMcpMode && healthData?.servers) {
      // Show both ADT server statuses in one node
      const rw = healthData.servers['abap-adt'];
      const ro = healthData.servers['abap-adt-readonly'];
      const rwOk = rw?.available !== false;
      const roOk = ro?.available !== false;
      const allOk = rwOk && roOk;
      const detail = `v${deployedVer ?? '?'} · read+write (${rw?.tools ?? 127} tools) ${rwOk ? '✓' : '✗'} · read-only (${ro?.tools ?? 16} tools) ${roOk ? '✓' : '✗'}`;
      setLiveNode('mcp', { ...liveNodes.current.mcp, status: allOk ? 'ok' : 'warning', detail, extra: mcpExtra });
      addLog('mcp', `${mcpLabel} OK (v${deployedVer ?? '?'})`, 'success');
      addLog('mcp', `read+write (${rw?.tools ?? 127} tools): ${rwOk ? 'found ✓' : 'NOT FOUND ✗ — clone mcp-abap-abap-adt-api into ~/techcase/'}`, rwOk ? 'success' : 'error');
      addLog('mcp', `read-only (${ro?.tools ?? 16} tools): ${roOk ? 'found ✓' : 'NOT FOUND ✗ — clone mcp-abap-adt into ~/techcase/'}`, roOk ? 'success' : 'error');
    } else {
      setLiveNode('mcp', { ...liveNodes.current.mcp, status: 'ok', detail: `v${deployedVer ?? '?'} running`, extra: mcpExtra });
      addLog('mcp', `${mcpLabel} OK (v${deployedVer ?? '?'})`, 'success');
    }
    } // end infraCfg.mcp.enabled

    if (cancelRef.current) { setRunning(false); return; }

    // ── Node 4: SAP ───────────────────────────────────────────────
    if (!infraCfg.sap.enabled) {
      setLiveNode('sap', { status: 'warning', detail: 'Disabled in settings', log: [{ ts: ts(), msg: 'Node disabled in platform settings', level: 'warn' }], extra: {} });
    } else {
    setLiveNode('sap', { status: 'checking', detail: 'Testing SAP ADT connection…', log: [], extra: {} });
    addLog('sap', `Chain: ${currentMcpBase} → /sap-info (MCP subprocess) → ${env.host || '(no host)'}…`);

    if (!env.host || !env.username || !sapHasPassword(env)) {
      setLiveNode('sap', { ...liveNodes.current.sap, status: 'warning', detail: 'No SAP credentials configured' });
      addLog('sap', 'Host, username or password not configured — skipping SAP check', 'warn');
    } else {
      const doSapCheck = async () => {
        const r = await fetch(`${currentMcpBase}/sap-info`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(await bridgeAuthHeaders(currentMcpBase)) },
          body: JSON.stringify({ host: env.host, username: env.username, password: env.password, client: env.client || '100' }),
          signal: AbortSignal.timeout(sapCheckTimeoutMs),
        });
        return r.json();
      };

      // ── Step 1: direct HTTP connectivity check (informational) ──────────────────
      let sapResult = null;
      let sapDirectErr = null;
      for (let _att = 1; _att <= sapCheckAttempts; _att++) {
        try {
          if (_att > 1) await new Promise(r => setTimeout(r, 2000));
          sapResult = await doSapCheck(); sapDirectErr = null;
          break;
        } catch (e) {
          sapDirectErr = e.message?.slice(0, 60);
          if (_att < sapCheckAttempts) addLog('sap', `Direct HTTP check attempt ${_att} failed (${sapDirectErr}) — retrying…`, 'warn');
        }
      }

      // ── Step 2: MCP tool chain test (ADT mode) — always run regardless of direct check ─
      let mcpTest = null;
      if (isAdtMcpMode && currentMcpBase) {
        addLog('sap', 'Testing MCP subprocess tool chain (R+W + R/O)…');
        setLiveNode('sap', { ...liveNodes.current.sap, status: 'checking', detail: 'Testing MCP tool chain…' });
        try {
          const tr = await fetch(`${currentMcpBase}/mcp-test`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(await bridgeAuthHeaders(currentMcpBase)) },
            body: JSON.stringify({ host: env.host, username: env.username, password: env.password, client: env.client || '100' }),
            signal: AbortSignal.timeout(mcpTestTimeoutMs),
          });
          if (tr.ok) {
            mcpTest = await tr.json();
          } else if (tr.status === 404) {
            addLog('sap', 'MCP test endpoint not found — restart bridge (start-vm.sh) to pick up latest server.js', 'warn');
          } else {
            addLog('sap', `MCP test: bridge returned HTTP ${tr.status}`, 'warn');
          }
        } catch (e) {
          addLog('sap', `MCP tool chain test failed: ${e.message?.slice(0, 100)}`, 'error');
        }
      }

      // ── Decide overall SAP node status ────────────────────────────────────────
      const directOk  = sapResult?.ok === true;
      const directErr = !sapResult || sapResult.ok === false;
      const rwOk = mcpTest?.rw?.ok;
      const roOk = mcpTest?.ro?.ok;
      const mcpOk = rwOk || roOk;

      if (mcpTest) {
        const directLabel = directOk ? `ADT ✓` : (sapDirectErr ? `ADT ✗ (${sapDirectErr})` : `ADT ✗ HTTP ${sapResult?.status || 'err'}`);
        const detail = `${directLabel} · R+W ${rwOk ? `✓ ${mcpTest.rw.tools}t` : '✗'} · R/O ${roOk ? `✓ ${mcpTest.ro.tools}t` : '✗'}`;
        addLog('sap', `Direct HTTP to SAP: ${directOk ? 'OK ✓' : `FAILED (${sapDirectErr || sapResult?.error || `HTTP ${sapResult?.status}`})`}`, directOk ? 'success' : 'warn');
        addLog('sap', `MCP R+W (mcp-abap-abap-adt-api): ${rwOk ? `✓ ${mcpTest.rw.tools} tools` : `✗ ${mcpTest.rw?.error || 'failed'}`}`, rwOk ? 'success' : 'error');
        addLog('sap', `MCP R/O (mcp-abap-adt):           ${roOk ? `✓ ${mcpTest.ro.tools} tools` : `✗ ${mcpTest.ro?.error || 'failed'}`}`, roOk ? 'success' : 'error');
        const overallStatus = mcpOk ? (directOk ? 'ok' : 'warning') : (directOk ? 'warning' : 'error');
        if (!directOk && mcpOk) addLog('sap', 'Direct HTTP to SAP timed out but MCP subprocesses can reach SAP — implementation will work normally.', 'warn');
        setLiveNode('sap', { ...liveNodes.current.sap, status: overallStatus, detail, extra: { rwTools: mcpTest.rw?.tools, roTools: mcpTest.ro?.tools } });
      } else if (directOk) {
        const info = sapResult.systemInfo || `Connected (${env.host})`;
        addLog('sap', `SAP ADT reachable: ${info}`, 'success');
        setLiveNode('sap', { ...liveNodes.current.sap, status: 'ok', detail: info, extra: { systemInfo: info } });
      } else if (!sapResult) {
        const sapErrDetail = isAdtMcpMode
          ? 'SAP unreachable from VM — check VPN and SAP host'
          : 'SAP unreachable — network or timeout error';
        setLiveNode('sap', { ...liveNodes.current.sap, status: 'error', detail: sapErrDetail });
        addLog('sap', isAdtMcpMode
          ? `SAP unreachable via both direct HTTP and MCP. VPN active but SAP host may be wrong or refusing connections. Detail: ${sapDirectErr || 'timeout'}`
          : `SAP unreachable after ${sapCheckAttempts} attempt${sapCheckAttempts === 1 ? '' : 's'}`, 'error');
      } else {
        const code = sapResult.status;
        const errMsg = sapResult.error || `HTTP ${code || 'error'}`;
        setLiveNode('sap', { ...liveNodes.current.sap, status: 'error', detail: errMsg });
        addLog('sap', `SAP error: ${errMsg}`, 'error');
        if (code === 401) addLog('sap', 'Wrong credentials — check username and password', 'error');
        else if (code === 403) addLog('sap', 'No ADT authorization — check user roles in SAP', 'error');
        else if (code === 404) addLog('sap', 'ADT service not active — check SICF in SAP', 'error');
      }
    }
    } // end infraCfg.sap.enabled

    setRunning(false);
  }

  async function deployServer() {
    const base = getMcpBase();
    if (!base || deploying) return;
    setDeploying(true);
    setDeployMsg('Deploying…');
    try {
      // text/plain (no CORS preflight) with the app token inside the body, so this also
      // works against older servers that don't allow the X-App-Token header yet.
      const r = await fetch(`${base}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ script: mcpScript, appToken: await appAccessToken() }),
        signal: AbortSignal.timeout(25000),
      }).then(res => res.json()).catch(e => ({ ok: false, error: e.message }));
      if (r.ok) {
        setDeployMsg('Deployed — restarting server…');
        await new Promise(resolve => setTimeout(resolve, 4500));
        setDeployMsg('');
        run();
      } else {
        setDeployMsg(`Failed: ${r.error?.slice(0, 80) || 'unknown'}`);
      }
    } catch (e) {
      setDeployMsg(`Error: ${e.message?.slice(0, 60)}`);
    } finally {
      setDeploying(false);
    }
  }

  async function restartVmBridge() {
    if (restartingVm) return;
    clearTimeout(restartVmPollRef.current);
    setRestartingVm(true);
    const requestTs = Date.now();
    setRestartVmMsg('Sending restart command…');
    try {
      await supabase.from('system_settings').upsert(
        { key: 'vm_restart_requested', value: { ts: requestTs } },
        { onConflict: 'key' }
      );
    } catch (e) {
      setRestartVmMsg(`Could not send restart command: ${e.message?.slice(0, 60)}`);
      setRestartingVm(false);
      return;
    }
    setRestartVmMsg('Restart requested — waiting for VM to reconnect…');
    let elapsed = 0;
    const maxWait = 120000;
    const pollInterval = bridgePollMs;
    const poll = async () => {
      try {
        const { data } = await supabase
          .from('vm_tunnel_registry')
          .select('tunnel_url, updated_at')
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (data?.updated_at && new Date(data.updated_at).getTime() > requestTs) {
          if (onUpdateMcpUrl) onUpdateMcpUrl(data.tunnel_url);
          setRestartVmMsg('');
          setRestartingVm(false);
          run();
          return;
        }
      } catch { /* best-effort */ }
      elapsed += pollInterval;
      if (elapsed >= maxWait) {
        setRestartVmMsg('VM did not reconnect within 2 min — check AWS console or start-sap-mcp-tunnel.sh on VM');
        setRestartingVm(false);
        return;
      }
      const rem = Math.round((maxWait - elapsed) / 1000);
      setRestartVmMsg(`Waiting for VM to reconnect… (${rem}s)`);
      restartVmPollRef.current = setTimeout(poll, pollInterval);
    };
    restartVmPollRef.current = setTimeout(poll, pollInterval);
  }

  async function restartAdtBridge() {
    if (restartingAdt) return;
    clearTimeout(restartAdtPollRef.current);
    setRestartingAdt(true);
    const requestTs = Date.now();
    setRestartAdtMsg('Sending restart command…');

    // Write restart signal to Supabase — the bridge process (dev or prod)
    // polls whichever Supabase instance this frontend is connected to,
    // so the right bridge picks it up automatically.
    try {
      await supabase.from('system_settings').upsert(
        { key: 'adt_bridge_restart_requested', value: { ts: requestTs } },
        { onConflict: 'key' }
      );
    } catch (e) {
      setRestartAdtMsg(`Could not send restart command: ${e.message?.slice(0, 60)}`);
      setRestartingAdt(false);
      return;
    }

    // Also call the VM MCP endpoint to start the bridge if it isn't running yet
    // (handles cold-start without needing SSH). Runs in parallel — errors are silent
    // since the Supabase signal is the primary mechanism.
    const base = getMcpBase();
    if (base) {
      fetch(`${base}/adt-bridge/start-dev`, { method: 'POST', headers: await bridgeAuthHeaders(base) }).catch(() => {});
    }

    setRestartAdtMsg('Restart requested — waiting for bridge to reconnect…');
    let prevUrl = '';
    try { const { data: _pd } = await supabase.from('system_settings').select('value').eq('key', 'adt_bridge_tunnel_url').maybeSingle(); prevUrl = _pd?.value ?? ''; } catch { prevUrl = ''; }
    let elapsed = 0;
    const maxWait = 120000;
    const poll = async () => {
      try {
        const { data } = await supabase.from('system_settings').select('value').eq('key', 'adt_bridge_tunnel_url').maybeSingle();
        const newUrl = data?.value ?? '';
        if (newUrl && newUrl !== prevUrl) {
          if (onUpdateAdtUrl) onUpdateAdtUrl(newUrl);
          setRestartAdtMsg('');
          setRestartingAdt(false);
          run();
          return;
        }
      } catch { /* ignore */ }
      elapsed += bridgePollMs;
      if (elapsed >= maxWait) {
        setRestartAdtMsg('ADT bridge did not reconnect within 2 min — check VM');
        setRestartingAdt(false);
        return;
      }
      setRestartAdtMsg(`Waiting for bridge to reconnect… (${Math.round((maxWait - elapsed) / 1000)}s)`);
      restartAdtPollRef.current = setTimeout(poll, bridgePollMs);
    };
    restartAdtPollRef.current = setTimeout(poll, bridgePollMs);
  }

  const isUserVpnMode = env.vpn_mode === 'user';
  // Per-env VM overrides take precedence over global sap_vm_config
  const vmHost     = env.vm_host_override    || sysSettings['sap_vm_config']?.vm_host     || '<VM_HOST>';
  const vmSshUser  = env.ssh_user_override   || sysSettings['sap_vm_config']?.vm_ssh_user  || 'ubuntu';
  const bridgePort = env.bridge_port_override || (env.envType === 'dev' ? (sysSettings['sap_vm_config']?.bridge_port_dev ?? 3102) : (sysSettings['sap_vm_config']?.bridge_port_prod ?? 3101));
  const socksPort  = env.socks_port_override  || sysSettings['sap_vm_config']?.socks_port  || 1080;
  const SETUP_STEPS = isUserVpnMode && isAdtMcpMode
    ? [
        { label: '1. Clone repo on your laptop (once)', cmd: 'git clone https://github.com/munozed-gif/techcase.git' },
        { label: '2. Install cloudflared (once)', cmd: 'brew install cloudflared' },
        { label: '3. Start ADT bridge + tunnel (FortiClient must be connected)', cmd: 'cd techcase/vm-mcp-adt && ./start-local.sh' },
        { label: '4. Copy the tunnel URL into SAP Config → ADT Bridge URL', cmd: '' },
      ]
    : isUserVpnMode
    ? [
        { label: '1. Clone repo on your laptop (once)', cmd: 'git clone https://github.com/munozed-gif/techcase.git' },
        { label: '2. Start MCP server + tunnel', cmd: 'cd techcase/sap-mcp-server && ./start-local.sh' },
      ]
    : [
        { label: '1. SSH into your VM', cmd: `ssh ${vmSshUser}@${vmHost}` },
        { label: '2. Clone repo on the VM (once)', cmd: 'git clone https://github.com/munozed-gif/techcase.git /home/ubuntu/techcase' },
        { label: '3. Install dependencies', cmd: 'cd /home/ubuntu/techcase/sap-mcp-server && npm install' },
        { label: '4. Start service', cmd: 'sudo systemctl start sap-mcp && sudo systemctl enable sap-mcp' },
        { label: '5. Check service status', cmd: 'sudo systemctl status sap-mcp' },
      ];

  const copySetupCmd = async (cmd, idx) => {
    try { await navigator.clipboard.writeText(cmd); } catch { /* ignore */ }
    setSetupCopied(idx);
    setTimeout(() => setSetupCopied(s => s === idx ? null : s), 1800);
  };

  // User VPN + ADT = bridge runs on laptop; VM and VPN nodes don't apply
  const laptopBridgeMode = isUserVpnMode && isAdtMcpMode;
  // Platform VPN + ADT = VM runs both bridge and VPN; check ADT bridge before starting VPN
  const isPlatformAdtMode = isAdtMcpMode && !laptopBridgeMode;
  const NODE_META = isPlatformAdtMode
    ? [
        { key: 'vm',  label: 'Virtual Machine' },
        { key: 'mcp', label: 'ABAP ADT Bridge' },
        { key: 'vpn', label: 'VPN' },
        { key: 'sap', label: 'SAP Connection' },
      ]
    : [
        !laptopBridgeMode && { key: 'vm',  label: 'Virtual Machine' },
        { key: 'vpn', label: laptopBridgeMode ? 'FortiClient VPN' : 'VPN' },
        { key: 'mcp', label: laptopBridgeMode ? 'ADT Bridge (Laptop)' : 'MCP Server' },
        { key: 'sap', label: 'SAP Connection' },
      ].filter(Boolean);

  async function stopVmVpn() {
    const base = getMcpBase();
    if (!base || stoppingVpn) return;
    setStoppingVpn(true);
    setStopVpnMsg(null);
    try {
      const r = await fetch(`${base}/vpn/stop`, {
        method: 'POST',
        headers: await bridgeAuthHeaders(base),
        signal: AbortSignal.timeout(12000),
      }).then(res => res.json()).catch(e => ({ ok: false, error: e.message }));
      setStopVpnMsg(r.ok ? '✓ VM VPN stopped' : `✗ ${r.error?.slice(0, 60) || 'Failed'}`);
      setTimeout(() => setStopVpnMsg(null), 4000);
    } catch (e) {
      setStopVpnMsg(`✗ ${e.message?.slice(0, 60)}`);
      setTimeout(() => setStopVpnMsg(null), 4000);
    } finally {
      setStoppingVpn(false);
    }
  }

  const statusIcon = (status) => {
    if (status === 'checking' || status === 'fixing') return <RefreshCw size={14} className="animate-spin text-blue-600 dark:text-blue-400" />;
    if (status === 'ok')      return <CheckCircle2 size={14} className="text-green-500" />;
    if (status === 'warning') return <AlertTriangle size={14} className="text-amber-600 dark:text-amber-400" />;
    if (status === 'error')   return <XCircle size={14} className="text-red-600 dark:text-red-400" />;
    return <span className="inline-block w-3.5 h-3.5 rounded-full border-2 border-gray-200 dark:border-gray-600" />;
  };

  const statusPill = (status) => {
    const cls = 'text-[10px] font-semibold px-1.5 py-0.5 rounded-full leading-none';
    if (status === 'checking') return <span className={`${cls} bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-300`}>Checking…</span>;
    if (status === 'fixing')   return <span className={`${cls} bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-300`}>Fixing…</span>;
    if (status === 'ok')       return <span className={`${cls} bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300`}>OK</span>;
    if (status === 'warning')  return <span className={`${cls} bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-300`}>Warning</span>;
    if (status === 'error')    return <span className={`${cls} bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-300`}>Error</span>;
    return <span className={`${cls} bg-gray-50 dark:bg-gray-700 text-gray-400 dark:text-gray-500`}>Pending</span>;
  };

  const logColor = (level) => ({
    info:    'text-gray-500 dark:text-gray-400',
    warn:    'text-amber-500 dark:text-amber-400',
    error:   'text-red-500 dark:text-red-400',
    success: 'text-green-600 dark:text-green-400',
  }[level] ?? 'text-gray-500 dark:text-gray-400');

  const nodeBg = (status) =>
    status === 'ok'       ? 'border-green-100 dark:border-green-900/40 bg-green-50/40 dark:bg-green-900/10'
    : status === 'error'  ? 'border-red-100 dark:border-red-900/40 bg-red-50/30 dark:bg-red-900/10'
    : status === 'warning'? 'border-amber-100 dark:border-amber-900/40 bg-amber-50/20 dark:bg-amber-900/10'
    : (status === 'checking' || status === 'fixing') ? 'border-blue-100 dark:border-blue-800/40 bg-blue-50/20 dark:bg-blue-900/10'
    : 'border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800/20';

  const lastCheckedLabel = checkedAt
    ? (() => {
        const diffMs = Date.now() - new Date(checkedAt).getTime();
        const diffMins = Math.floor(diffMs / 60000);
        if (diffMins < 1) return 'just now';
        if (diffMins < 60) return `${diffMins}m ago`;
        return new Date(checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      })()
    : null;

  const overallStatus = () => {
    const statuses = Object.values(nodes).map(n => n.status);
    if (statuses.every(s => s === 'idle')) return null;
    if (statuses.some(s => s === 'error')) return 'error';
    if (statuses.some(s => s === 'warning')) return 'warning';
    if (statuses.every(s => s === 'ok')) return 'all-ok';
    return null;
  };

  const overall = overallStatus();

  return (
    <div className="mt-3">
      {/* Concurrency warning — shown when using global fallback VM with platform VPN */}
      {(env.vpn_mode ?? 'platform') === 'platform' && !env.mcp_server_url?.trim() && infraCfg.vm.enabled && (
        <div className="flex items-start gap-2 mb-2 px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700">
          <AlertTriangle size={11} className="shrink-0 mt-0.5 text-amber-500" />
          <p className="text-[10px] text-amber-700 dark:text-amber-300 leading-snug">
            Using global VM — multiple environments sharing this VM may queue VPN checks. Set a per-environment MCP Server URL above for full isolation.
          </p>
        </div>
      )}
      {/* Header bar */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <button
          onClick={running ? () => { cancelRef.current = true; setRunning(false); } : run}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-all
            ${running
              ? 'border-red-200 dark:border-red-700 text-red-600 dark:text-red-400 hover:border-red-400 bg-white dark:bg-gray-800'
              : 'border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:border-blue-300 hover:text-blue-600 bg-white dark:bg-gray-800'
            }`}
        >
          {running
            ? <><X size={12} className="shrink-0" /> Stop</>
            : <><Activity size={12} className="shrink-0" /> Check Infrastructure</>
          }
        </button>
        <div className="flex items-center gap-2">
          {overall === 'all-ok' && <span className="text-[10px] font-medium text-green-600 dark:text-green-400 flex items-center gap-1"><CheckCircle2 size={10} /> All systems OK</span>}
          {overall === 'error' && <span className="text-[10px] font-medium text-red-500 flex items-center gap-1"><XCircle size={10} /> Issue detected</span>}
          {overall === 'warning' && <span className="text-[10px] font-medium text-amber-500 flex items-center gap-1"><AlertTriangle size={10} /> Warnings</span>}
          {lastCheckedLabel && <span className="text-[10px] text-gray-400 dark:text-gray-500">{lastCheckedLabel}</span>}
        </div>
      </div>

      {/* Node pipeline */}
      <div className="space-y-1">
        {NODE_META.map(({ key, label }, idx) => {
          const node = nodes[key];
          const isExpandedLog = !!expanded[key];
          const hasLog = node.log?.length > 0;
          const showDeploy = key === 'mcp' && !isPlatformAdtMode && (node.extra?.needsDeploy || node.status === 'error');
          const showRestartAdt = key === 'mcp' && isPlatformAdtMode && node.status === 'error';
          const showSetup = key === 'vm' && node.status === 'error';
          const showStopVpn = key === 'vpn' && !!getMcpBase() && !laptopBridgeMode && env.vpn_mode !== 'project' && node.status === 'ok' && env.vpn_required !== false;
          const showLaptopTunnel = key === 'vpn' && laptopBridgeMode;

          return (
            <div key={key} className={`rounded-lg border transition-colors ${nodeBg(node.status)}`}>
              {/* Node row */}
              <div className="flex flex-wrap sm:flex-nowrap items-start gap-2.5 px-3 py-2">
                <div className="shrink-0 mt-0.5">{statusIcon(node.status)}</div>
                <span className="shrink-0 mt-0.5 w-4 h-4 rounded-full bg-gray-100 dark:bg-gray-700 text-[9px] font-bold text-gray-500 dark:text-gray-400 flex items-center justify-center leading-none">{idx + 1}</span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">{label}</span>
                    {statusPill(node.status)}
                  </div>
                  {node.detail && (
                    <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 leading-snug break-words">{node.detail}</p>
                  )}
                </div>
                {/* Action buttons: their own line on phones, so the detail text keeps its width. */}
                {(showStopVpn || showRestartAdt || showSetup || showDeploy) && (
                <div className="order-last sm:order-none basis-full sm:basis-auto flex flex-wrap gap-1.5 pl-[3.25rem] sm:pl-0">
                {showStopVpn && (
                  <button onClick={stopVmVpn} disabled={stoppingVpn}
                    className="shrink-0 flex items-center gap-1 px-2 py-1 rounded text-[10px] font-semibold bg-red-600 hover:bg-red-700 text-white disabled:opacity-50 transition-colors">
                    {stoppingVpn ? <RefreshCw size={9} className="animate-spin" /> : <X size={9} />}
                    {stoppingVpn ? 'Stopping…' : 'Stop VM VPN'}
                  </button>
                )}
                {showRestartAdt && (
                  <button onClick={restartAdtBridge} disabled={restartingAdt || running}
                    className="shrink-0 flex items-center gap-1 px-2 py-1 rounded text-[10px] font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 transition-colors">
                    <RefreshCw size={9} className={restartingAdt ? 'animate-spin' : ''} />
                    {restartingAdt ? 'Restarting…' : 'Restart Bridge'}
                  </button>
                )}
                {showSetup && !isUserVpnMode && (
                  <button onClick={restartVmBridge} disabled={restartingVm || running}
                    className="shrink-0 flex items-center gap-1 px-2 py-1 rounded text-[10px] font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 transition-colors">
                    <RefreshCw size={9} className={restartingVm ? 'animate-spin' : ''} />
                    {restartingVm ? 'Restarting…' : 'Restart VM'}
                  </button>
                )}
                {showSetup && (
                  <button onClick={() => setShowSetupPanel(v => !v)}
                    className={`shrink-0 flex items-center gap-1 px-2 py-1 rounded text-[10px] font-semibold transition-colors ${showSetupPanel ? 'bg-amber-500/20 border border-amber-500/40 text-amber-300' : 'bg-amber-600 hover:bg-amber-700 text-white'}`}>
                    <Terminal size={9} />
                    {showSetupPanel ? 'Hide setup' : 'Setup MCP'}
                  </button>
                )}
                {showDeploy && (
                  <button onClick={deployServer} disabled={deploying}
                    className="shrink-0 flex items-center gap-1 px-2 py-1 rounded text-[10px] font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 transition-colors">
                    {deploying ? <RefreshCw size={9} className="animate-spin" /> : <Upload size={9} />}
                    {deploying ? 'Deploying…' : 'Deploy'}
                  </button>
                )}
                </div>
                )}
                {hasLog && (
                  <button onClick={() => setExpanded(e => ({ ...e, [key]: !e[key] }))}
                    className="shrink-0 p-1 text-gray-300 dark:text-gray-600 hover:text-gray-500 dark:hover:text-gray-400 transition-colors">
                    <ChevronDown size={12} className={`transition-transform duration-150 ${isExpandedLog ? 'rotate-180' : ''}`} />
                  </button>
                )}
              </div>

              {/* Setup MCP panel */}
              {showSetup && showSetupPanel && (
                <div className="border-t border-amber-200/30 dark:border-amber-800/30 px-3 pb-3 pt-2.5 space-y-2">
                  <p className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                    <Terminal size={9} />
                    {isUserVpnMode
                      ? 'Run these commands in your laptop terminal:'
                      : 'Run these commands on the VM (via SSH):'}
                  </p>
                  {isUserVpnMode && !isAdtMcpMode && (
                    <p className="text-[10px] text-blue-400/80 leading-snug -mt-1">
                      <code className="font-mono">start-local.sh</code> auto-registers the tunnel URL — the platform will find it automatically.
                    </p>
                  )}
                  {isUserVpnMode && isAdtMcpMode && (
                    <p className="text-[10px] text-blue-400/80 leading-snug -mt-1">
                      Run on your laptop while <strong className="text-gray-900 dark:text-white">FortiClient is connected</strong>. The ADT bridge talks to SAP directly via your VPN.
                    </p>
                  )}
                  {SETUP_STEPS.map((step, si) => (
                    <div key={si} className="space-y-0.5">
                      <p className="text-[9px] text-gray-400 dark:text-gray-500 uppercase tracking-wider font-semibold">{step.label}</p>
                      <div className="flex items-center gap-1.5 bg-gray-100 dark:bg-black/30 dark:bg-black/50 rounded px-2 py-1.5">
                        <code className="flex-1 text-[10px] font-mono text-green-700 dark:text-green-300 break-all leading-snug">{step.cmd}</code>
                        <button
                          onClick={() => copySetupCmd(step.cmd, si)}
                          className="shrink-0 p-0.5 text-gray-500 hover:text-gray-300 transition-colors"
                          title="Copy">
                          {setupCopied === si
                            ? <CheckCircle2 size={10} className="text-green-600 dark:text-green-400" />
                            : <Copy size={10} />}
                        </button>
                      </div>
                    </div>
                  ))}
                  <p className="text-[10px] text-gray-400 dark:text-gray-500 leading-snug pt-0.5">
                    After setup, run <strong className="text-gray-300">Check Infrastructure</strong> again.
                  </p>
                </div>
              )}

              {/* Stop VPN feedback */}
              {showStopVpn && stopVpnMsg && (
                <div className="px-10 pb-2">
                  <p className={`text-[10px] ${stopVpnMsg.startsWith('✓') ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>{stopVpnMsg}</p>
                </div>
              )}

              {/* Restart ADT bridge feedback */}
              {key === 'mcp' && restartAdtMsg && (
                <div className="px-10 pb-2">
                  <p className="text-[10px] text-blue-600 dark:text-blue-400 flex items-center gap-1">
                    {restartingAdt && <RefreshCw size={8} className="animate-spin shrink-0" />}
                    {restartAdtMsg}
                  </p>
                </div>
              )}


              {/* Restart VM feedback */}
              {key === 'vm' && restartVmMsg && (
                <div className="px-10 pb-2">
                  <p className="text-[10px] text-blue-600 dark:text-blue-400 flex items-center gap-1">
                    {restartingVm && <RefreshCw size={8} className="animate-spin shrink-0" />}
                    {restartVmMsg}
                  </p>
                </div>
              )}

              {/* Laptop SOCKS5 tunnel setup (ADT mode only) */}
              {showLaptopTunnel && (
                <div className="border-t border-blue-200/30 dark:border-blue-800/30 px-3 pb-3 pt-2.5 space-y-2">
                  <p className="text-[10px] font-semibold text-blue-500 dark:text-blue-400 flex items-center gap-1.5">
                    <Terminal size={9} />
                    Laptop tunnel — route SAP traffic via FortiClient
                  </p>
                  <p className="text-[10px] text-gray-400 dark:text-gray-500 leading-snug -mt-1">
                    openfortivpn cannot authenticate to this FortiGate (SAML/SSO).
                    Instead, create a SOCKS5 proxy on your laptop and tunnel it to the VM.
                    Run these commands on your <strong className="text-gray-300">laptop</strong> while FortiClient is connected:
                  </p>
                  {[
                    { label: '1. Install microsocks (once, Mac)', cmd: 'brew install microsocks' },
                    { label: '2. Start SOCKS5 proxy on laptop', cmd: 'microsocks -p 8888 &' },
                    { label: '3. Tunnel it to VM (keep terminal open)', cmd: `ssh -R 127.0.0.1:${socksPort}:127.0.0.1:8888 ${vmSshUser}@${vmHost} -N` },
                  ].map((step, si) => (
                    <div key={si} className="space-y-0.5">
                      <p className="text-[9px] text-gray-400 dark:text-gray-500 uppercase tracking-wider font-semibold">{step.label}</p>
                      <div className="flex items-center gap-1.5 bg-gray-100 dark:bg-black/30 dark:bg-black/50 rounded px-2 py-1.5">
                        <code className="flex-1 text-[10px] font-mono text-green-700 dark:text-green-300 break-all leading-snug">{step.cmd}</code>
                        <button
                          onClick={() => { try { navigator.clipboard.writeText(step.cmd); } catch {} }}
                          className="shrink-0 p-0.5 text-gray-500 hover:text-gray-300 transition-colors"
                          title="Copy">
                          <Copy size={10} />
                        </button>
                      </div>
                    </div>
                  ))}
                  <p className="text-[10px] text-gray-400 dark:text-gray-500 leading-snug pt-0.5">
                    After running all 3 commands, click <strong className="text-gray-300">Check Infrastructure</strong> — the VPN node will show &ldquo;Laptop tunnel active&rdquo;.
                  </p>
                </div>
              )}

              {/* Deploy message */}
              {showDeploy && deployMsg && (
                <div className="px-10 pb-2">
                  <p className={`text-[10px] ${deployMsg.startsWith('Failed') || deployMsg.startsWith('Error') ? 'text-red-600 dark:text-red-400' : 'text-blue-600 dark:text-blue-400'}`}>{deployMsg}</p>
                </div>
              )}

              {/* Collapsible log */}
              {isExpandedLog && hasLog && (
                <div className="border-t border-gray-100 dark:border-gray-700/50 px-3 pt-2 pb-2.5">
                  <div className="space-y-0.5">
                    {node.log.map((entry, i) => (
                      <div key={i} className="flex items-start gap-2 font-mono">
                        <span className="shrink-0 text-[10px] text-gray-300 dark:text-gray-600 tabular-nums">{entry.ts}</span>
                        <span className={`text-[10px] ${logColor(entry.level)}`}>{entry.msg}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Stop banner + AI diagnosis */}
      {stoppedAt && !running && (
        <div className="mt-1.5 rounded-lg border border-red-100 dark:border-red-800/50 bg-red-50 dark:bg-red-900/20 overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-2">
            <AlertTriangle size={12} className="text-red-600 dark:text-red-400 shrink-0" />
            <p className="text-[11px] text-red-600 dark:text-red-400">
              Stopped at <strong>{NODE_META.find(n => n.key === stoppedAt)?.label}</strong>
              {diagnosing ? ' — asking AI for diagnosis…' : aiDiagnosis ? ' — see steps below' : ''}
            </p>
            {diagnosing && <RefreshCw size={10} className="animate-spin text-blue-600 dark:text-blue-400 ml-auto shrink-0" />}
          </div>
          {(diagnosing || aiDiagnosis) && (
            <div className="border-t border-red-100 dark:border-red-800/30 px-3 py-2.5">
              {diagnosing && !aiDiagnosis && (
                <div className="flex items-center gap-2">
                  <RefreshCw size={10} className="animate-spin text-blue-600 dark:text-blue-400" />
                  <span className="text-[11px] text-blue-500 dark:text-blue-400">Analyzing issue with AI…</span>
                </div>
              )}
              {aiDiagnosis && (
                <>
                  <p className="text-[10px] font-semibold text-gray-400 dark:text-gray-500 mb-1.5 uppercase tracking-wide">AI Diagnosis</p>
                  <div className="text-[11px] text-gray-700 dark:text-gray-300 whitespace-pre-wrap leading-relaxed">{aiDiagnosis}</div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}


function VpnStatusBanner({ linkedConn, isVpn, mcpUrl, env }) {
  const [checking, setChecking] = useState(false);
  const [infra, setInfra] = useState(null); // null | { vm, vpn, sap }

  async function checkAll() {
    const base = (mcpUrl ?? '').trim().replace(/\/mcp\/?$/, '').replace(/\/$/, '');
    setChecking(true);
    setInfra(null);
    let vm = false, vpn = false, sap = false;

    // 1. VM + VPN via /status
    if (base) {
      try {
        const res = await fetch(`${base}/status`, { signal: AbortSignal.timeout(8000) });
        if (res.ok) { const d = await res.json(); vm = true; vpn = d.vpn === true; }
        else if (res.status === 404) {
          const h = await fetch(`${base}/health`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
          if (h?.ok) { vm = true; vpn = null; }
        }
      } catch { /* vm stays false */ }
    }

    // 2. SAP connection check (only if we have credentials)
    if (env?.host && env?.username && sapHasPassword(env)) {
      try {
        const result = await sapLiveCheck(env);
        sap = !result?.error;
      } catch { sap = false; }
    }

    setInfra({ vm, vpn, sap });
    setChecking(false);
  }

  const dot = (val, label) => (
    <span className="flex items-center gap-1 text-xs">
      {val === true  ? <CheckCircle2 size={12} className="text-green-500" />
       : val === false ? <XCircle size={12} className="text-red-600 dark:text-red-400" />
       : <AlertTriangle size={12} className="text-gray-300" />}
      <span className={val === true ? 'text-green-700 dark:text-green-400' : val === false ? 'text-red-500' : 'text-gray-400'}>{label}</span>
    </span>
  );

  return (
    <div className="flex items-start gap-2 bg-blue-50 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800 rounded-xl px-3 py-2.5 text-xs text-blue-700 dark:text-blue-300">
      <Activity size={13} className="mt-0.5 flex-shrink-0" />
      <div className="flex-1 min-w-0">
        {isVpn ? (
          <span>
            Connect via <strong>{linkedConn.meta?.conn_name || 'VPN'}</strong>
            {linkedConn.meta?.remote_gateway ? <> — gateway: <strong>{linkedConn.meta.remote_gateway}</strong></> : ''}
            {linkedConn.meta?.vpn_client ? ` (${linkedConn.meta.vpn_client})` : ''} before testing.
          </span>
        ) : (
          <span>Using <strong>{linkedConn.db_type.toUpperCase()}</strong> connection at <strong>{linkedConn.host}</strong>.</span>
        )}
        <div className="mt-1.5 flex items-center gap-2 flex-wrap">
          <button
            onClick={checkAll}
            disabled={checking}
            className="flex items-center gap-1 px-2 py-0.5 rounded-md border border-blue-200 dark:border-blue-700 bg-white dark:bg-gray-800 text-blue-600 dark:text-blue-400 hover:border-blue-400 disabled:opacity-50 transition-all"
          >
            {checking ? <RefreshCw size={10} className="animate-spin" /> : <Activity size={10} />}
            Check connection
          </button>
          {infra && (
            <div className="flex items-center gap-3 bg-white dark:bg-gray-800 border border-blue-100 dark:border-blue-700 rounded-md px-2 py-0.5">
              {dot(infra.vm,  'VM')}
              {isVpn && dot(infra.vpn, infra.vpn === null ? 'VPN?' : 'VPN')}
              {dot(infra.sap, 'SAP')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// PROJECT-OWNED SAP PANEL (no client linked)
// ============================================================
function ProjectOwnSapPanel({ projectId, auth, createdBy }) {
  const { t, lang } = useT();
  const ssCtx = useSystemSettings();
  const allConfigs = ssCtx.settings['sap_integration'] ?? {};
  const storageKey = `proj_${projectId}`;
  const projectRaw = allConfigs[storageKey] ?? {};
  const initialEnvs = projectRaw.environments ?? (projectRaw.host ? [{ id: 'default', name: 'Default', envType: 'dev', ...projectRaw }] : []);

  const { projectConns } = useProjectDbConnections(projectId);

  const [environments, setEnvironments] = useState(initialEnvs);
  const [expandedId, setExpandedId] = useState(null);
  const [testStates, setTestStates] = useState({});
  const [testErrors, setTestErrors] = useState({});
  const [adtWarnings, setAdtWarnings] = useState({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [showPasswords, setShowPasswords] = useState({});
  const [infraChecks, setInfraChecks] = useState({}); // { [envId]: { checking, vm, vpn, sap } }
  const [expandedAdtPaths, setExpandedAdtPaths] = useState({});
  const [standardsOpen, setStandardsOpen] = useState(false);
  const [vmCfgExpanded, setVmCfgExpanded] = useState({});

  const sapProjectEnv = ssCtx.settings['sap_project_env'] ?? {};
  const selectedEnvId = sapProjectEnv[projectId] ?? '';

  const canEdit = usePermissions(auth).can('edit_sap_setup') || createdBy === auth.user?.id;

  async function saveEnvironments(envs) {
    setSaving(true);
    // Passwords go to the protected server-side store; the settings keep only has_password.
    let stored;
    try { stored = await storeSapEnvPasswords(storageKey, envs); }
    catch (e) { setSaving(false); alert(e.message); return; }
    setEnvironments(stored);
    try { await ssCtx.setSapIntegrationEntry(storageKey, { ...(allConfigs[storageKey] ?? {}), environments: stored }); }
    catch (e) { setSaving(false); alert(e.message); return; }
    setSaving(false); setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  }

  async function handleSelectDefault(envId) {
    try { await ssCtx.setSapProjectSetting('sap_project_env', projectId, envId || null); }
    catch (e) { alert(e.message); }
  }

  // Copy of an environment (e.g. same system, another client): every setting except the password,
  // which is kept server-side per environment and must be entered again. Saved with "Save".
  function copyEnvironment(env) {
    const { password, has_password, ...rest } = env ?? {};
    const copy = { ...rest, id: crypto.randomUUID(), name: `${env.name || 'Environment'} (${lang === 'es' ? 'copia' : 'copy'})`, password: '' };
    const i = environments.findIndex(e => e.id === env.id);
    setEnvironments([...environments.slice(0, i + 1), copy, ...environments.slice(i + 1)]);
    setExpandedId(copy.id);
  }

  function addEnvironment() {
    const newEnv = {
      id: crypto.randomUUID(),
      name: 'New Environment',
      envType: 'dev',
      host: '',
      client: '100',
      username: '',
      password: '',
      proxyUrl: '',
      type: 's4hana',
      liveCheckOnGenerate: false,
      autoImplementEnabled: false,
    };
    const updated = [...environments, newEnv];
    setEnvironments(updated);
    setExpandedId(newEnv.id);
  }

  function updateEnvField(id, field, value) {
    setEnvironments(prev => prev.map(e => e.id === id ? { ...e, [field]: value } : e));
    setTestStates(p => ({ ...p, [id]: null }));
  }

  function deleteEnv(id) {
    const updated = environments.filter(e => e.id !== id);
    setEnvironments(updated);
    if (expandedId === id) setExpandedId(null);
    saveEnvironments(updated);
  }

  function enrichEnvWithVpn(env) {
    const linkedConn = env.connectionId ? projectConns.find(c => c.id === env.connectionId) : null;
    const vpnProxyUrl = linkedConn?.db_type === 'vpn' ? linkedConn.meta?.proxy_url?.trim() : null;
    return vpnProxyUrl ? { ...env, _vpnProxyUrl: vpnProxyUrl } : env;
  }


  async function checkInfra(env, e) {
    e.stopPropagation();
    const linkedConn = env.connectionId ? projectConns.find(c => c.id === env.connectionId) : null;
    const isVpn = linkedConn?.db_type === 'vpn';
    const mcpUrl = (env.mcp_server_url?.trim() || ssCtx.settings['sap_mcp_server_url'] || '').trim().replace(/\/mcp\/?$/, '').replace(/\/$/, '');
    setInfraChecks(p => ({ ...p, [env.id]: { checking: true } }));
    let vm = false, vpn = null, sap = false;
    if (mcpUrl) {
      try {
        const res = await fetch(mcpUrl + '/status', { signal: AbortSignal.timeout(8000) });
        if (res.ok) { const d = await res.json(); vm = true; vpn = isVpn ? d.vpn === true : null; }
        else if (res.status === 404) {
          const h = await fetch(mcpUrl + '/health', { signal: AbortSignal.timeout(5000) }).catch(() => null);
          if (h?.ok) { vm = true; }
        }
      } catch { /* vm stays false */ }
    }
    if (env.host && env.username && sapHasPassword(env)) {
      try {
        const enriched = enrichEnvWithVpn(env);
        const sapCfg = mcpUrl && !enriched.proxyUrl?.trim() && !enriched._vpnProxyUrl
          ? { ...enriched, proxyUrl: `${mcpUrl}/sap-proxy` }
          : enriched;
        const r = await sapLiveCheck(sapCfg);
        sap = r && r.error == null;
      } catch { sap = false; }
    }
    setInfraChecks(p => ({ ...p, [env.id]: { checking: false, vm, vpn, sap, isVpn } }));
  }

  async function testConnection(env) {
    setTestStates(p => ({ ...p, [env.id]: 'testing' }));
    setTestErrors(p => ({ ...p, [env.id]: null }));
    setAdtWarnings(p => ({ ...p, [env.id]: null }));
    try {
      const enriched = enrichEnvWithVpn(env);
      const effectiveProxy = enriched.proxyUrl?.trim() || enriched._vpnProxyUrl;
      const result = await sapLiveCheck(enriched);
      if (result && !result.error) {
        setTestStates(p => ({ ...p, [env.id]: 'ok' }));
        if (env.type === 'ecc') setAdtWarnings(p => ({ ...p, [env.id]: 'active' }));
      } else {
        setTestStates(p => ({ ...p, [env.id]: 'fail' }));
        const status = result?.error;
        if (env.type === 'ecc' && status === 404) setAdtWarnings(p => ({ ...p, [env.id]: 'inactive' }));
        if (env.type === 'ecc' && status === 403) setAdtWarnings(p => ({ ...p, [env.id]: 'no_auth' }));
        const statusMsg = status === 401 ? 'HTTP 401 — Wrong username, password or client (MANDT).'
          : status === 403 ? 'HTTP 403 — User lacks ADT authorizations in SAP.'
          : status === 404 ? 'HTTP 404 — ADT service not active. Enable /sap/bc/adt in SICF.'
          : status ? `HTTP ${status} — SAP returned an error.`
          : result?.message ? `Proxy error: ${result.message}`
          : null;
        setTestErrors(p => ({ ...p, [env.id]: effectiveProxy
          ? (statusMsg ?? 'SAP returned an error. Check credentials and client number.')
          : 'Failed — SAP may be blocking browser requests (CORS). Set a Proxy URL or enable CORS on your SAP system.' }));
      }
    } catch (e) {
      setTestStates(p => ({ ...p, [env.id]: 'fail' }));
      const msg = e?.message ?? String(e);
      setTestErrors(p => ({ ...p, [env.id]: /fetch|network|cors|failed to fetch/i.test(msg)
        ? 'Network error — SAP is likely blocking browser requests (CORS). Set a Proxy URL above.'
        : msg }));
    }
  }

  return (
    <div className="space-y-4">
      {/* Info banner */}
      <div className="bg-blue-50 border border-blue-100 rounded-xl px-4 py-3 flex items-start gap-2.5">
        <Code2 size={14} className="text-blue-500 flex-shrink-0 mt-0.5" />
        <p className="text-xs text-blue-700 leading-snug">
          <span className="font-semibold">Project-owned SAP environments.</span>{' '}
          These credentials are stored for this project and are used for all cases that don't have a client linked.
        </p>
      </div>

      <EnvUsesCard environments={environments} canEdit={canEdit} saving={saving} lang={lang} onChange={next => saveEnvironments(next)} />

      {/* Credential management */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-bold text-gray-900 text-base flex items-center gap-2">
              <Code2 size={16} className="text-blue-600" />{t('sap.integration_title')}
            </h3>
            <p className="text-xs text-gray-400 mt-0.5">{t('sap.integration_subtitle')}</p>
          </div>
          {canEdit && (
            <button onClick={addEnvironment}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-xl transition-colors">
              <Plus size={13} />{t('sap.add_environment')}
            </button>
          )}
        </div>

        {environments.length === 0 ? (
          <div className="text-center py-10 border border-dashed border-gray-200 rounded-xl text-gray-400 text-sm">
            {t('sap.no_environments')}
          </div>
        ) : (
          <div className="space-y-3">
            {environments.map(env => {
              const isExpanded = expandedId === env.id;
              const typeMeta = SAP_ENV_TYPE_META[env.envType] ?? SAP_ENV_TYPE_META.dev;
              const testStatus = testStates[env.id];
              const testError  = testErrors[env.id];
              const isDefault = env.id === (selectedEnvId || environments[0]?.id);
              return (
                <div key={env.id} className={`border rounded-xl overflow-hidden transition-all ${isExpanded ? 'border-blue-200' : 'border-gray-100 dark:border-gray-700'}`}>
                  <div className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors"
                    onClick={() => setExpandedId(isExpanded ? null : env.id)}>
                    <ChevronRight size={14} className={`flex-shrink-0 text-gray-400 transition-transform ${isExpanded ? 'rotate-90' : ''}`} />
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full flex-shrink-0 ${typeMeta.color}`}>{typeMeta.label}</span>
                    <span className="font-semibold text-sm text-gray-800 dark:text-gray-100 flex-1 min-w-[7rem] truncate" title={env.name || ''}>{env.name || 'Unnamed'}</span>
                    {env.client && <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200 flex-shrink-0" title={lang === 'es' ? 'Mandante' : 'Client'}>{lang === 'es' ? 'Mandante' : 'Client'} {env.client}</span>}
                    {isDefault && <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-green-100 text-green-700 flex-shrink-0">Default</span>}
                    {env.host && <span className="text-xs text-gray-400 truncate hidden 2xl:block max-w-[180px]" title={env.host}>{env.host}</span>}
                    {testStatus === 'ok'   && <CheckCircle2 size={13} className="text-green-500 flex-shrink-0" />}
                    {testStatus === 'fail' && <XCircle size={13} className="text-red-600 dark:text-red-400 flex-shrink-0" />}
                    {/* Infra status dots */}
                    {(() => {
                      const ic = infraChecks[env.id];
                      if (!ic || ic.checking) return (
                        ic?.checking
                          ? <RefreshCw size={12} className="animate-spin text-gray-400 flex-shrink-0" />
                          : null
                      );
                      const dot = (val) => val === true
                        ? <CheckCircle2 size={12} className="text-green-500" />
                        : val === false
                        ? <XCircle size={12} className="text-red-600 dark:text-red-400" />
                        : <span className="w-2 h-2 rounded-full bg-gray-200 inline-block" />;
                      return (
                        <span className="flex items-center gap-1 flex-shrink-0 ml-1" title="VM / VPN / SAP">
                          {dot(ic.vm)}{ic.isVpn && dot(ic.vpn)}{dot(ic.sap)}
                        </span>
                      );
                    })()}
                    <button onClick={e => checkInfra(env, e)}
                      title="Check VM, VPN and SAP connection"
                      className="flex-shrink-0 p-1 rounded text-gray-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors">
                      <Activity size={13} />
                    </button>
                    {canEdit && !isDefault && (
                      <button onClick={e => { e.stopPropagation(); handleSelectDefault(env.id); }}
                        className="text-xs text-blue-500 hover:text-blue-700 flex-shrink-0 ml-1 px-2 py-1 rounded hover:bg-blue-50">
                        Set default
                      </button>
                    )}
                    {canEdit && (<>
                      <button onClick={e => { e.stopPropagation(); copyEnvironment(env); }} title={lang === 'es' ? 'Copiar ambiente (sin la contraseña)' : 'Copy environment (without the password)'}
                        className="text-xs text-gray-500 hover:text-blue-600 flex-shrink-0 ml-1 px-2 py-1 rounded hover:bg-blue-50 inline-flex items-center gap-1">
                        <Copy size={12} />{lang === 'es' ? 'Copiar' : 'Copy'}
                      </button>
                      <button onClick={e => { e.stopPropagation(); deleteEnv(env.id); }}
                        className="text-xs text-red-600 dark:text-red-400 hover:text-red-600 flex-shrink-0 ml-1 px-2 py-1 rounded hover:bg-red-50">
                        {t('sap.delete_env')}
                      </button></>
                    )}
                  </div>

                  {isExpanded && (
                    <div className="px-4 pb-4 pt-2 border-t border-gray-100 dark:border-gray-700 bg-gray-50/40 dark:bg-black/20 space-y-4">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.env_name')}</label>
                          <input value={env.name} onChange={e => updateEnvField(env.id, 'name', e.target.value)} disabled={!canEdit}
                            className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500" />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.env_type')}</label>
                          <select value={env.envType} onChange={e => updateEnvField(env.id, 'envType', e.target.value)} disabled={!canEdit}
                            className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100">
                            <option value="dev">Development (DEV)</option>
                            <option value="qas">Quality / Testing (QAS)</option>
                            <option value="prd">Production (PRD)</option>
                            <option value="snd">Sandbox (SND)</option>
                          </select>
                        </div>
                      </div>

                      <div>
                        <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Connection</div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.conn_host')}</label>
                            <input value={env.host} onChange={e => updateEnvField(env.id, 'host', e.target.value)} disabled={!canEdit}
                              className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500"
                              placeholder={t('sap.conn_ph_host')} />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.conn_client')}</label>
                            <input value={env.client} onChange={e => updateEnvField(env.id, 'client', e.target.value)} disabled={!canEdit}
                              className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500"
                              placeholder={t('sap.conn_ph_client')} />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{lang === 'es' ? 'Idioma de conexión' : 'Logon language'}</label>
                            <select value={env.language ?? ''} onChange={e => updateEnvField(env.id, 'language', e.target.value)} disabled={!canEdit}
                              title={lang === 'es' ? 'Idioma con el que la plataforma entra a SAP: los textos (mensajes, etiquetas, descripciones) se escriben en este idioma. Sin valor: el idioma del usuario.' : 'Language the platform logs on to SAP with: texts (messages, labels, descriptions) are written in it. Empty: the user\'s language.'}
                              className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100">
                              <option value="">{lang === 'es' ? 'Idioma del usuario' : "User's language"}</option>
                              {SAP_LOGON_LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.code} — {lang === 'es' ? l.es : l.en}</option>)}
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.conn_username')}</label>
                            <input value={env.username} onChange={e => updateEnvField(env.id, 'username', e.target.value)} disabled={!canEdit}
                              className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100"
                              autoComplete="off" />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.conn_password')}</label>
                            <div className="relative">
                              <input type={showPasswords[env.id] ? 'text' : 'password'} value={env.password ?? ''} placeholder={env.has_password ? 'Saved securely — type to replace' : ''} onChange={e => updateEnvField(env.id, 'password', e.target.value)} disabled={!canEdit}
                                className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 pr-9 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100"
                                autoComplete="new-password" />
                              <button type="button" onClick={() => setShowPasswords(p => ({ ...p, [env.id]: !p[env.id] }))}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200">
                                {showPasswords[env.id] ? <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" /></svg> : <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>}
                              </button>
                            </div>
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.conn_type')}</label>
                            <select value={env.type} onChange={e => updateEnvField(env.id, 'type', e.target.value)} disabled={!canEdit}
                              className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100">
                              <option value="s4hana">SAP S/4HANA</option>
                              <option value="ecc">SAP ECC / NetWeaver</option>
                              <option value="btp">SAP BTP</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('sap.conn_proxy')}</label>
                            <input value={env.proxyUrl} onChange={e => updateEnvField(env.id, 'proxyUrl', e.target.value)} disabled={!canEdit}
                              className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500"
                              placeholder={t('sap.conn_ph_proxy')} />
                          </div>
                        </div>
                        {/* Network connection selector */}
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Network Connection <span className="text-gray-400 font-normal">(optional — VPN or tunnel to reach this SAP)</span></label>
                          {/* VPN mode toggle */}
                          <div className="flex gap-1 mb-2">
                            {[
                              { value: 'platform', label: 'Platform VPN', icon: <Monitor size={12} />, desc: 'VM manages VPN (openfortivpn)' },
                              { value: 'user',     label: 'User VPN',     icon: <Laptop size={12} />,  desc: 'FortiClient or local VPN — platform skips VPN check' },
                              { value: 'project',  label: 'Project VPN',  icon: <Lock size={12} />,    desc: 'This project\'s own VPN, isolated on the VM (several customers at once)' },
                            ].map(opt => {
                              const active = (env.vpn_mode ?? 'platform') === opt.value;
                              return (
                                <button key={opt.value} type="button" disabled={!canEdit}
                                  onClick={() => updateEnvField(env.id, 'vpn_mode', opt.value)}
                                  title={opt.desc}
                                  className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-medium rounded-lg border transition-colors ${active ? 'bg-blue-500/20 border-blue-500/40 text-blue-700 dark:text-blue-300' : 'bg-gray-50 dark:bg-white/5 border-gray-200 dark:border-gray-600 text-gray-500 hover:bg-gray-100 dark:hover:bg-white/10'} disabled:opacity-50`}>
                                  {opt.icon}{opt.label}
                                </button>
                              );
                            })}
                          </div>
                          {env.vpn_mode === 'project' ? (
                            <ProjectVpnSelector env={env} scopeKeys={[storageKey]} ownScopeKey={storageKey} canEdit={canEdit}
                              onChange={id => updateEnvField(env.id, 'vpn_profile_id', id)} />
                          ) : (env.vpn_mode ?? 'platform') === 'platform' ? (
                            <div className="space-y-1.5">
                              <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-400 cursor-pointer">
                                <input type="checkbox" checked={env.vpn_required === false} disabled={!canEdit}
                                  onChange={e => updateEnvField(env.id, 'vpn_required', e.target.checked ? false : true)} className="accent-blue-500" />
                                No VPN needed — the VM reaches this SAP system directly
                              </label>
                            <select value={env.connectionId ?? ''} onChange={e => updateEnvField(env.id, 'connectionId', e.target.value)} disabled={!canEdit}
                              className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100">
                              <option value="">— None —</option>
                              {projectConns.map(c => (
                                <option key={c.id} value={c.id}>
                                  {c.db_type === 'vpn' ? 'VPN' : c.db_type.toUpperCase()} — {c.host}{c.port ? `:${c.port}` : ''}{c.meta?.conn_name ? ` (${c.meta.conn_name})` : ''}
                                </option>
                              ))}
                            </select>
                            </div>
                          ) : (
                            <p className="text-xs text-gray-400 bg-blue-500/5 border border-blue-500/20 rounded-lg px-3 py-2">
                              Platform VPN check skipped — connect via your local VPN client before testing SAP. MCP proxy is still used for SAP API calls.
                            </p>
                          )}
                        </div>
                        <div className="sm:col-span-2">
                          {(() => {
                            const isAdtEnv = env.mcp_type === 'abap-adt' || env.mcp_type === 'abap-adt-readonly' || env.mcp_type === 'abap-adt-both';
                            const isPlatformAdtEnv = isAdtEnv && (env.vpn_mode ?? 'platform') === 'platform';
                            if (isAdtEnv && !isPlatformAdtEnv) return null; // User VPN + ADT: no VM MCP URL needed
                            return (
                              <>
                                <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
                                  {isPlatformAdtEnv
                                    ? <>VM MCP Server URL <span className="text-gray-400 font-normal">(port 3100 — for VPN management)</span></>
                                    : <>SAP MCP Server URL <span className="text-gray-400 font-normal">(optional — overrides global setting)</span></>
                                  }
                                </label>
                                <div className="flex gap-2 items-center">
                                  <input value={env.mcp_server_url ?? ''} onChange={e => updateEnvField(env.id, 'mcp_server_url', e.target.value)} disabled={!canEdit}
                                    placeholder={ssCtx.settings['sap_mcp_server_url'] ? `Global: ${ssCtx.settings['sap_mcp_server_url']}` : 'https://your-mcp-server.trycloudflare.com'}
                                    className="flex-1 min-w-0 border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500" />
                                  <McpRestartButton mcpUrl={env.mcp_server_url?.trim() || ssCtx.settings['sap_mcp_server_url']} />
                                </div>
                                <p className="text-xs text-gray-400 mt-0.5">
                                  {isPlatformAdtEnv
                                    ? 'Your existing VM MCP server URL (sap-mcp-server, port 3100). Used for VPN management during infra check.'
                                    : 'Leave blank to use the global MCP server URL from AI Configuration settings.'
                                  }
                                </p>
                              </>
                            );
                          })()}
                          {/* MCP server type selector */}
                          <div className="mt-2 space-y-2">
                            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400">MCP Server Type</label>
                            <div className="flex gap-3">
                              {[
                                { value: 'custom', label: 'Custom SAP-MCP', desc: 'Your existing VM server (default)' },
                                { value: 'abap-adt-both', label: 'ABAP ADT Community', desc: '143 tools · read+write + read-only · lock, activate, browse, transport' },
                              ].map(opt => (
                                <label key={opt.value} className={`flex-1 flex items-start gap-2 border rounded-xl px-3 py-2 cursor-pointer transition-colors ${(env.mcp_type ?? 'custom') === opt.value ? 'border-blue-400 bg-blue-50 dark:bg-blue-900/20' : 'border-gray-200 dark:border-gray-600 hover:border-gray-300'} ${!canEdit ? 'pointer-events-none opacity-60' : ''}`}>
                                  <input type="radio" name={`mcp_type_${env.id}`} value={opt.value} disabled={!canEdit}
                                    checked={(env.mcp_type ?? 'custom') === opt.value}
                                    onChange={() => updateEnvField(env.id, 'mcp_type', opt.value)}
                                    className="mt-0.5 accent-blue-500" />
                                  <div>
                                    <p className="text-xs font-medium text-gray-700 dark:text-gray-200">{opt.label}</p>
                                    <p className="text-xs text-gray-400">{opt.desc}</p>
                                  </div>
                                </label>
                              ))}
                            </div>
                            {(env.mcp_type === 'abap-adt' || env.mcp_type === 'abap-adt-readonly' || env.mcp_type === 'abap-adt-both') && (
                              <div>
                                <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
                                  ABAP ADT Bridge URL <span className="text-red-600 dark:text-red-400">*</span>
                                </label>
                                {(() => {
                                  const envBridgePort = env.bridge_port_override || (env.envType === 'dev' ? (ssCtx.settings['sap_vm_config']?.bridge_port_dev ?? 3102) : (ssCtx.settings['sap_vm_config']?.bridge_port_prod ?? 3101));
                                  return (<>
                                <div className="flex gap-2 items-center">
                                  <input value={env.adt_mcp_url ?? ''} onChange={e => updateEnvField(env.id, 'adt_mcp_url', e.target.value)} disabled={!canEdit}
                                    placeholder={`https://your-tunnel.trycloudflare.com (port ${envBridgePort})`}
                                    className="flex-1 min-w-0 border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500" />
                                  <button title="Fetch latest URL from Supabase registry"
                                    onClick={async () => {
                                      try {
                                        const { data } = await supabase.from('system_settings').select('value').eq('key', 'adt_bridge_tunnel_url').maybeSingle();
                                        if (data?.value) updateEnvField(env.id, 'adt_mcp_url', data.value.trim().replace(/\/$/, ''));
                                      } catch {}
                                    }}
                                    className="shrink-0 p-2 rounded-lg border border-gray-200 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400 transition-colors">
                                    <RefreshCw size={13} />
                                  </button>
                                </div>
                                <p className="text-xs text-gray-400 mt-0.5">
                                  {env.vpn_mode === 'user'
                                    ? <>Run <code className="text-blue-600 dark:text-blue-400">vm-mcp-adt/start-local.sh</code> on your laptop (FortiClient must be connected) — the tunnel URL is printed on startup and auto-registered.</>
                                    : <>The ADT bridge runs on the platform VM and is published at a fixed address (e.g. <code className="text-blue-600 dark:text-blue-400">https://bridge.arenasolutionsplatform.com</code>), registered in Supabase automatically. The ↻ button loads the registered address.</>
                                  }
                                </p>
                                  </>);
                                })()}
                              </div>
                            )}
                          </div>
                          {/* VM Config Override */}
                          <div className="mt-3 border border-gray-100 dark:border-gray-700 rounded-xl overflow-hidden">
                            <button onClick={() => setVmCfgExpanded(p => ({ ...p, [env.id]: !p[env.id] }))}
                              className="flex items-center gap-2 w-full px-3 py-2 text-left hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                              <ChevronRight size={12} className={`text-gray-400 transition-transform ${vmCfgExpanded[env.id] ? 'rotate-90' : ''}`} />
                              <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">VM Config</span>
                              <span className="text-[10px] text-gray-400 dark:text-gray-500 font-normal">(optional — overrides global defaults)</span>
                              {(env.vm_host_override || env.ssh_user_override || env.bridge_port_override) && (
                                <span className="ml-auto text-[10px] bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 px-2 py-0.5 rounded-full">overridden</span>
                              )}
                            </button>
                            {vmCfgExpanded[env.id] && (
                              <div className="px-3 pb-3 pt-1 border-t border-gray-100 dark:border-gray-700 grid grid-cols-1 gap-2 sm:grid-cols-3 bg-gray-50/50 dark:bg-black/10">
                                <div>
                                  <label className="block text-[10px] font-medium text-gray-500 dark:text-gray-400 mb-1">VM Host / Public IP</label>
                                  <input value={env.vm_host_override ?? ''} onChange={e => updateEnvField(env.id, 'vm_host_override', e.target.value)} disabled={!canEdit}
                                    placeholder={ssCtx.settings['sap_vm_config']?.vm_host || 'e.g. 52.10.3.5'}
                                    className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500" />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-medium text-gray-500 dark:text-gray-400 mb-1">SSH User</label>
                                  <input value={env.ssh_user_override ?? ''} onChange={e => updateEnvField(env.id, 'ssh_user_override', e.target.value)} disabled={!canEdit}
                                    placeholder={ssCtx.settings['sap_vm_config']?.vm_ssh_user || 'ubuntu'}
                                    className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500" />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-medium text-gray-500 dark:text-gray-400 mb-1">Bridge Port</label>
                                  <input type="number" value={env.bridge_port_override ?? ''} onChange={e => updateEnvField(env.id, 'bridge_port_override', e.target.value ? Number(e.target.value) : '')} disabled={!canEdit}
                                    placeholder={String(env.envType === 'dev' ? (ssCtx.settings['sap_vm_config']?.bridge_port_dev ?? 3102) : (ssCtx.settings['sap_vm_config']?.bridge_port_prod ?? 3101))}
                                    className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500" />
                                </div>
                              </div>
                            )}
                          </div>
                          {/* Detailed infra status check */}
                          <EnvInfraStatusCard env={env} enrichEnvWithVpn={enrichEnvWithVpn} projectConns={projectConns} globalMcpUrl={ssCtx.settings['sap_mcp_server_url']} onUpdateMcpUrl={(url) => updateEnvField(env.id, 'mcp_server_url', url)} onUpdateAdtUrl={(url) => updateEnvField(env.id, 'adt_mcp_url', url)} />
                        </div>
                      </div>

                      {/* VPN / connection banner */}
                      {(() => {
                        // Project VPN: the bridge connects it itself — the old 'connect before testing' hint doesn't apply.
                        if (env.vpn_mode === 'project') return null;
                        const linkedConn = env.connectionId ? projectConns.find(c => c.id === env.connectionId) : null;
                        if (!linkedConn) return null;
                        const isVpn = linkedConn.db_type === 'vpn';
                        const effectiveMcpUrl = env.mcp_server_url?.trim() || ssCtx.settings['sap_mcp_server_url'];
                        return <VpnStatusBanner linkedConn={linkedConn} isVpn={isVpn} mcpUrl={effectiveMcpUrl} env={enrichEnvWithVpn(env)} />;
                      })()}

                      {canEdit && (
                        <div className="space-y-1">
                          <div className="flex items-center gap-3">
                            <button onClick={() => testConnection(env)} disabled={testStatus === 'testing' || !env.host || !env.username}
                              className="px-4 py-2 text-sm font-semibold bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 dark:text-gray-200 rounded-xl disabled:opacity-50 transition-colors">
                              {testStatus === 'testing' ? t('sap.testing') : t('sap.test_connection')}
                            </button>
                            {testStatus === 'ok'   && <span className="text-sm text-green-600 font-medium flex items-center gap-1"><CheckCircle2 size={14} />{t('sap.test_ok')}</span>}
                            {testStatus === 'fail' && <span className="text-sm text-red-500 font-medium flex items-center gap-1"><XCircle size={14} />{t('sap.test_fail')}</span>}
                          </div>
                          {testStatus === 'fail' && testError && (() => {
                            const linkedConn = env.connectionId ? projectConns.find(c => c.id === env.connectionId) : null;
                            const vpnHint = linkedConn?.db_type === 'vpn'
                              ? ` Make sure you're connected to "${linkedConn.meta?.conn_name || 'VPN'}" first.`
                              : '';
                            return <p className="text-xs text-red-500 leading-snug max-w-sm">{testError}{vpnHint}</p>;
                          })()}
                          {env.type === 'ecc' && adtWarnings[env.id] === 'active' && (
                            <div className="flex items-start gap-2 p-2.5 rounded-lg bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-700 text-xs text-green-700 dark:text-green-300">
                              <CheckCircle2 size={12} className="flex-shrink-0 mt-0.5" />
                              <span><strong>ADT is active</strong> on this ECC system — auto-implementation and Auto Config will work.</span>
                            </div>
                          )}
                          {env.type === 'ecc' && adtWarnings[env.id] === 'inactive' && (
                            <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 text-xs text-amber-700 dark:text-amber-300">
                              <AlertTriangle size={12} className="flex-shrink-0 mt-0.5" />
                              <span><strong>ADT is not activated</strong> on this ECC system. Auto-implementation and Auto Config will fall back to manual SE38 steps.<br />
                              To enable: open <strong>SICF</strong>, activate service path <strong>/sap/bc/adt</strong> and all sub-nodes, then assign auth object <strong>S_ADT_ALL</strong> to your SAP user.</span>
                            </div>
                          )}
                          {env.type === 'ecc' && adtWarnings[env.id] === 'no_auth' && (
                            <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 text-xs text-amber-700 dark:text-amber-300">
                              <AlertTriangle size={12} className="flex-shrink-0 mt-0.5" />
                              <span><strong>ADT is active</strong> but this user lacks authorization. Assign auth object <strong>S_ADT_ALL</strong> (or role <strong>SAP_BC_DWB_ABAPDEVELOPER</strong>) in SU01/PFCG.</span>
                            </div>
                          )}
                        </div>
                      )}

                      <EnvUseChecks env={env} environments={environments} canEdit={canEdit} lang={lang} onChange={next => setEnvironments(next)} />

                      <div className="space-y-2 border-t border-gray-100 dark:border-gray-700 pt-3">
                        <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Features</div>
                        {[
                          { key: 'liveCheckOnGenerate', labelKey: 'sap.live_check_label', descKey: 'sap.live_check_desc', color: 'bg-blue-600' },
                          { key: 'autoImplementEnabled', labelKey: 'sap.auto_impl_label', descKey: 'sap.auto_impl_desc', color: 'bg-amber-500' },
                          { key: 'allowTestData', labelKey: 'sap.test_data_label', descKey: 'sap.test_data_desc', color: 'bg-violet-600' },
                        ].map(({ key, labelKey, descKey, color }) => (
                          <div key={key} className="flex items-start gap-4 p-3 rounded-xl border border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800/60">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold text-gray-800 dark:text-gray-100">{t(labelKey)}</p>
                              <p className="text-xs text-gray-400 mt-0.5 leading-snug">{t(descKey)}</p>
                            </div>
                            <button disabled={!canEdit}
                              onClick={() => updateEnvField(env.id, key, !env[key])}
                              className={`relative inline-flex h-6 w-11 flex-shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 disabled:opacity-50 ${env[key] ? color : 'bg-gray-200 dark:bg-gray-600'}`}
                              role="switch" aria-checked={env[key]}>
                              <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${env[key] ? 'translate-x-5' : 'translate-x-0'}`} />
                            </button>
                          </div>
                        ))}
                      </div>

                      {/* ADT Object Paths — per-environment overrides */}
                      <div className="border-t border-gray-100 dark:border-gray-700 pt-3">
                        <button
                          onClick={() => setExpandedAdtPaths(p => ({ ...p, [env.id]: !p[env.id] }))}
                          className="flex items-center gap-2 w-full text-left group">
                          <ChevronRight size={12} className={`text-gray-400 transition-transform ${expandedAdtPaths[env.id] ? 'rotate-90' : ''}`} />
                          <span className="text-xs font-semibold text-gray-400 uppercase tracking-wide group-hover:text-gray-600 dark:group-hover:text-gray-300">ADT Object Paths</span>
                          {Object.keys(env.adt_object_map ?? {}).length > 0 && (
                            <span className="ml-auto text-[10px] bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 px-2 py-0.5 rounded-full">
                              {Object.keys(env.adt_object_map ?? {}).length} override{Object.keys(env.adt_object_map ?? {}).length !== 1 ? 's' : ''}
                            </span>
                          )}
                        </button>

                        {expandedAdtPaths[env.id] && (
                          <div className="mt-3 space-y-3">
                            <p className="text-xs text-gray-400 leading-snug">
                              Override ADT paths for this environment only. ABAP Cloud (BTP) uses CDS DDL paths for DDIC types.
                            </p>
                            {canEdit && (
                              <BtpPresetButton env={env} onApply={() => updateEnvField(env.id, 'adt_object_map', { ...(env.adt_object_map ?? {}), ...ABAP_CLOUD_ADT_OBJECT_MAP_PRESET })} />
                            )}
                            <div className="space-y-1.5">
                              {Object.entries({ ...ABAP_CLOUD_ADT_OBJECT_MAP_PRESET, ...(env.adt_object_map ?? {}) }).map(([type]) => {
                                const envEntry = (env.adt_object_map ?? {})[type] ?? {};
                                const dflt = SAP_ADT_OBJECT_MAP_DEFAULTS[type] ?? {};
                                const globalEntry = (ssCtx.settings['sap_adt_object_map'] ?? {})[type] ?? {};
                                const effective = { ...dflt, ...globalEntry, ...envEntry };
                                const hasOverride = Object.keys(envEntry).length > 0;
                                return (
                                  <div key={type} className={`rounded-lg border px-3 py-2 ${hasOverride ? 'border-blue-200 bg-blue-50/40 dark:bg-blue-900/10 dark:border-blue-800' : 'border-gray-100 dark:border-gray-700'}`}>
                                    <div className="flex items-center justify-between mb-1">
                                      <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">{type}</span>
                                      {hasOverride && canEdit && (
                                        <button
                                          onClick={() => {
                                            const newMap = { ...(env.adt_object_map ?? {}) };
                                            delete newMap[type];
                                            updateEnvField(env.id, 'adt_object_map', newMap);
                                          }}
                                          className="text-[10px] text-red-600 dark:text-red-400 hover:text-red-600">reset</button>
                                      )}
                                    </div>
                                    <input
                                      value={envEntry.pathTpl ?? ''}
                                      placeholder={effective.pathTpl ?? 'default path'}
                                      disabled={!canEdit}
                                      onChange={e => {
                                        const val = e.target.value.trim();
                                        const cur = { ...(env.adt_object_map ?? {})[type] ?? {} };
                                        if (val) cur.pathTpl = val; else delete cur.pathTpl;
                                        updateEnvField(env.id, 'adt_object_map', { ...(env.adt_object_map ?? {}), [type]: cur });
                                      }}
                                      className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2.5 py-1 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-500"
                                    />
                                  </div>
                                );
                              })}
                            </div>
                            {Object.keys(env.adt_object_map ?? {}).length > 0 && canEdit && (
                              <button onClick={() => updateEnvField(env.id, 'adt_object_map', {})} className="text-xs text-red-600 dark:text-red-400 hover:text-red-600">
                                Clear all overrides for this environment
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <EnvTransportDefaults env={env} canEdit={canEdit} onChange={v => updateEnvField(env.id, 'transportDefaults', v)} />

                      {canEdit && (
                        <div className="flex items-center gap-3">
                          <button onClick={() => saveEnvironments(environments)} disabled={saving}
                            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl disabled:opacity-50 transition-colors">
                            {saving ? '…' : t('sap.save_config')}
                          </button>
                          {saved && <span className="text-sm text-green-600 font-medium flex items-center gap-1"><CheckCircle2 size={14} />Saved</span>}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ABAP Standards — collapsible (documents + coding standards) */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm overflow-hidden">
        <button
          onClick={() => setStandardsOpen(p => !p)}
          className="flex items-center gap-2 w-full px-5 py-3.5 text-left hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
          <ChevronRight size={14} className={`text-gray-400 transition-transform flex-shrink-0 ${standardsOpen ? 'rotate-90' : ''}`} />
          <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">ABAP Standards</span>
        </button>
        {standardsOpen && (
          <div className="border-t border-gray-100 dark:border-gray-700 space-y-0">
            <AbapTemplateSection projectId={projectId} canEdit={canEdit} />
            <AbapStandardsPanel level="project" entityId={projectId} clientId={null} auth={auth} />
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================
// ABAP STANDARDS PANEL
// ============================================================
function AbapStandardsPanel({ level, entityId, clientId, projectId, auth }) {
  const { t } = useT();
  const ssCtx = useSystemSettings();
  const { settings } = ssCtx;
  // Clients can edit their own company-level standards; admins/managers can edit at any level
  const canEdit = auth.isAdmin || auth.isManager || (level === 'client' && auth.isClient);

  const settingKey = level === 'client'  ? 'abap_standards_client'
                   : level === 'project' ? 'abap_standards_project'
                   :                       'abap_standards_case';

  // Resolve inherited for display purposes
  const resolvedBase = resolveAbapStandards(
    settings,
    level === 'client'  ? entityId : (clientId ?? ''),
    level === 'project' ? entityId : (projectId ?? ''),
    level === 'case'    ? entityId : '',
  );

  const currentMap = settings[settingKey] ?? {};
  const current = currentMap[entityId] ?? {};

  const [form, setForm] = useState(() => ({ ...resolvedBase, ...current }));
  const [saving, setSaving] = useState(false);
  const [saved,  setSaved]  = useState(false);

  function f(key, value) { setForm(p => ({ ...p, [key]: value })); }
  function fPfx(objType, value) {
    setForm(p => ({ ...p, objectTypePrefixes: { ...(p.objectTypePrefixes ?? {}), [objType]: value } }));
  }

  async function handleSave() {
    setSaving(true);
    const toSave = { ...form };
    await ssCtx.setSetting(settingKey, { ...currentMap, [entityId]: toSave });
    setSaving(false); setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  }

  const inputCls = "w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 bg-white font-mono";
  const labelCls = "block text-xs font-medium text-gray-600 mb-1";
  const sectionCls = "space-y-4 pt-5 border-t border-gray-100 first:border-t-0 first:pt-0";

  const OBJECT_TYPES_FOR_PREFIX = ['program','class','interface','function_module','table','enhancement','badi','other'];

  if (level === 'case') {
    // Compact version for the case implementation tab
    return (
      <div className="bg-amber-50 border border-amber-100 rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2">
          <FileCode2 size={14} className="text-amber-600 flex-shrink-0" />
          <span className="text-xs font-semibold text-amber-700 uppercase tracking-wide">{t('abap.tab_title')}</span>
          <span className="text-xs text-amber-500 ml-auto">{t('abap.inherited_hint')}</span>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>{t('abap.global_prefix')}</label>
            <input value={form.globalPrefix} onChange={e => f('globalPrefix', e.target.value)} disabled={!canEdit}
              className={inputCls} maxLength={10} />
          </div>
          <div>
            <label className={labelCls}>{t('abap.author_id')}</label>
            <input value={form.authorId} onChange={e => f('authorId', e.target.value)} disabled={!canEdit}
              className={inputCls} maxLength={40} />
          </div>
        </div>
        <div>
          <label className={labelCls}>{t('abap.ai_instructions')}</label>
          <textarea value={form.additionalInstructions} onChange={e => f('additionalInstructions', e.target.value)}
            disabled={!canEdit} rows={2}
            className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 bg-white resize-none"
            placeholder={t('abap.ai_instructions_ph')} />
        </div>
        {canEdit && (
          <div className="flex items-center gap-3">
            <button onClick={handleSave} disabled={saving}
              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-xl disabled:opacity-50 transition-colors">
              {saving ? '…' : t('abap.save')}
            </button>
            {saved && <span className="text-xs text-green-600 font-medium flex items-center gap-1"><CheckCircle2 size={12} />{t('abap.saved')}</span>}
          </div>
        )}
      </div>
    );
  }

  const templates = ssCtx.settings['abap_standards_templates'] ?? [];
  const [selectedTplId, setSelectedTplId] = useState('');
  const [tplApplied, setTplApplied] = useState(false);

  function applyTemplate() {
    const tpl = templates.find(t => t.id === selectedTplId);
    if (!tpl) return;
    const { id: _id, name: _name, ...fields } = tpl;
    setForm(p => ({
      ...p,
      ...fields,
      objectTypePrefixes: {
        ...(p.objectTypePrefixes ?? {}),
        ...(fields.objectTypePrefixes ?? {}),
      },
    }));
    setSelectedTplId('');
    setTplApplied(true);
    setTimeout(() => setTplApplied(false), 3000);
  }

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-0">
      <div className="mb-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h3 className="font-bold text-gray-900 text-base flex items-center gap-2">
              <FileCode2 size={16} className="text-amber-600" />{t('abap.tab_title')}
            </h3>
            <p className="text-xs text-gray-400 mt-0.5">{t('abap.tab_subtitle')}</p>
            {level !== 'client' && (
              <p className="text-xs text-blue-500 mt-1">{t('abap.inherited_hint')}</p>
            )}
          </div>
          {canEdit && templates.length > 0 && (
            <div className="flex items-center gap-2 flex-shrink-0">
              <select value={selectedTplId} onChange={e => setSelectedTplId(e.target.value)}
                className="border border-gray-200 rounded-xl px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 bg-white">
                <option value="">{t('abap.select_template')}</option>
                {templates.map(tpl => <option key={tpl.id} value={tpl.id}>{tpl.name}</option>)}
              </select>
              <button onClick={applyTemplate} disabled={!selectedTplId}
                className="px-3 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-800 text-sm font-semibold rounded-xl disabled:opacity-40 transition-colors">
                {t('abap.apply_template')}
              </button>
            </div>
          )}
        </div>
        {tplApplied && (
          <p className="text-xs text-amber-700 font-medium mt-2 flex items-center gap-1">
            <CheckCircle2 size={12} />{t('abap.template_applied')}
          </p>
        )}
      </div>

      <div className={sectionCls}>
        <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{t('abap.section_naming')}</h4>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={labelCls}>{t('abap.global_prefix')}</label>
            <input value={form.globalPrefix} onChange={e => f('globalPrefix', e.target.value)} disabled={!canEdit}
              className={inputCls} maxLength={10} placeholder="Z" />
          </div>
          <div>
            <label className={labelCls}>{t('abap.namespace_prefix')}</label>
            <input value={form.namespacePrefix} onChange={e => f('namespacePrefix', e.target.value)} disabled={!canEdit}
              className={inputCls} maxLength={20} placeholder="MYNAMESPACE" />
          </div>
        </div>
        <div>
          <label className={labelCls}>{t('abap.object_type_prefixes')}</label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {OBJECT_TYPES_FOR_PREFIX.map(ot => (
              <div key={ot}>
                <label className="block text-[10px] text-gray-500 mb-0.5 capitalize">{ot.replace('_', ' ')}</label>
                <input value={(form.objectTypePrefixes ?? {})[ot] ?? ''} onChange={e => fPfx(ot, e.target.value)}
                  disabled={!canEdit} className={inputCls} maxLength={10} placeholder="—" />
                {prefixNamingProblem(form, ot) && <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-0.5 flex items-start gap-1"><AlertTriangle size={10} className="mt-0.5 flex-shrink-0" />{prefixNamingProblem(form, ot)}</p>}
              </div>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button disabled={!canEdit} onClick={() => f('localVarNaming', !form.localVarNaming)}
            className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 disabled:opacity-50 ${form.localVarNaming ? 'bg-blue-600' : 'bg-gray-200'}`}
            role="switch" aria-checked={form.localVarNaming}>
            <span className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-200 ${form.localVarNaming ? 'translate-x-4' : 'translate-x-0'}`} />
          </button>
          <span className="text-sm text-gray-700">{t('abap.local_var_naming')}</span>
        </div>
      </div>

      <div className={sectionCls}>
        <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{t('abap.section_header')}</h4>
        <div>
          <label className={labelCls}>{t('abap.author_id')}</label>
          <input value={form.authorId} onChange={e => f('authorId', e.target.value)} disabled={!canEdit}
            className={inputCls} maxLength={40} placeholder="JSMITH" />
        </div>
        <div>
          <label className={labelCls}>{t('abap.header_template')} <span className="text-gray-400 font-normal">({`{object_name} {author} {date} {transport} {description}`})</span></label>
          <textarea value={form.headerTemplate} onChange={e => f('headerTemplate', e.target.value)}
            disabled={!canEdit} rows={7}
            className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 bg-white font-mono resize-y" />
        </div>
      </div>

      <div className={sectionCls}>
        <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{t('abap.section_changelog')}</h4>
        <div>
          <label className={labelCls}>{t('abap.changelog_template')} <span className="text-gray-400 font-normal">({`{date} {author} {transport} {change_description}`})</span></label>
          <input value={form.changeLogTemplate} onChange={e => f('changeLogTemplate', e.target.value)}
            disabled={!canEdit} className={inputCls} />
        </div>
        <div>
          <label className={labelCls}>{t('abap.changelog_location')}</label>
          <select value={form.changeLogLocation} onChange={e => f('changeLogLocation', e.target.value)}
            disabled={!canEdit}
            className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 bg-white">
            <option value="top">{t('abap.changelog_top')}</option>
            <option value="bottom">{t('abap.changelog_bottom')}</option>
          </select>
        </div>
      </div>

      <div className={sectionCls}>
        <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{t('abap.section_modifications')}</h4>
        <div>
          <label className={labelCls}>{t('abap.old_code_handling')}</label>
          <select value={form.oldCodeHandling} onChange={e => f('oldCodeHandling', e.target.value)}
            disabled={!canEdit}
            className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 bg-white">
            <option value="comment_block">{t('abap.old_code_comment')}</option>
            <option value="delete">{t('abap.old_code_delete')}</option>
            <option value="keep">{t('abap.old_code_keep')}</option>
          </select>
        </div>
        {form.oldCodeHandling === 'comment_block' && (
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>{t('abap.old_code_begin')}</label>
              <input value={form.oldCodeBeginMarker} onChange={e => f('oldCodeBeginMarker', e.target.value)}
                disabled={!canEdit} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>{t('abap.old_code_end')}</label>
              <input value={form.oldCodeEndMarker} onChange={e => f('oldCodeEndMarker', e.target.value)}
                disabled={!canEdit} className={inputCls} />
            </div>
          </div>
        )}
        <div className="flex items-center gap-3">
          <button disabled={!canEdit} onClick={() => f('markNewCode', !form.markNewCode)}
            className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 disabled:opacity-50 ${form.markNewCode ? 'bg-blue-600' : 'bg-gray-200'}`}
            role="switch" aria-checked={form.markNewCode}>
            <span className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-200 ${form.markNewCode ? 'translate-x-4' : 'translate-x-0'}`} />
          </button>
          <span className="text-sm text-gray-700">{t('abap.mark_new_code')}</span>
        </div>
        {form.markNewCode && (
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>{t('abap.new_code_begin')}</label>
              <input value={form.newCodeBeginMarker} onChange={e => f('newCodeBeginMarker', e.target.value)}
                disabled={!canEdit} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>{t('abap.new_code_end')}</label>
              <input value={form.newCodeEndMarker} onChange={e => f('newCodeEndMarker', e.target.value)}
                disabled={!canEdit} className={inputCls} />
            </div>
          </div>
        )}
      </div>

      <div className={sectionCls}>
        <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{t('abap.section_style')}</h4>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className={labelCls}>{t('abap.abap_version')}</label>
            <select value={form.abapVersion} onChange={e => f('abapVersion', e.target.value)} disabled={!canEdit}
              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 bg-white">
              <option value="modern">{t('abap.version_modern')}</option>
              <option value="classic">{t('abap.version_classic')}</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>{t('abap.error_handling')}</label>
            <select value={form.errorHandling} onChange={e => f('errorHandling', e.target.value)} disabled={!canEdit}
              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 bg-white">
              <option value="subrc">{t('abap.error_subrc')}</option>
              <option value="exceptions">{t('abap.error_exceptions')}</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>{t('abap.select_style')}</label>
            <select value={form.selectStyle} onChange={e => f('selectStyle', e.target.value)} disabled={!canEdit}
              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 bg-white">
              <option value="into_table">{t('abap.select_into_table')}</option>
              <option value="for_all_entries">{t('abap.select_fae')}</option>
            </select>
          </div>
        </div>
      </div>

      <div className={sectionCls}>
        <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{t('abap.section_ai')}</h4>
        <div>
          <label className={labelCls}>{t('abap.ai_instructions')}</label>
          <textarea value={form.additionalInstructions} onChange={e => f('additionalInstructions', e.target.value)}
            disabled={!canEdit} rows={4}
            className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 bg-white resize-y"
            placeholder={t('abap.ai_instructions_ph')} />
        </div>
      </div>

      {canEdit && (
        <div className="flex items-center gap-3 pt-5 border-t border-gray-100">
          <button onClick={handleSave} disabled={saving}
            className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-xl disabled:opacity-50 transition-colors">
            {saving ? '…' : t('abap.save')}
          </button>
          {saved && <span className="text-sm text-green-600 font-medium flex items-center gap-1"><CheckCircle2 size={14} />{t('abap.saved')}</span>}
        </div>
      )}
    </div>
  );
}

// ============================================================
// ABAP TEMPLATES (platform-level CRUD)
// ============================================================
function AbapTemplatesSection({ auth }) {
  const { t } = useT();
  const ssCtx = useSystemSettings();
  const { settings } = ssCtx;
  const canEdit = auth.isAdmin || auth.isManager;

  const templates = settings['abap_standards_templates'] ?? [];
  const [editingId, setEditingId] = useState(null); // null=list, 'new'=new form, uuid=edit form
  const [editName, setEditName] = useState('');
  const [editForm, setEditForm] = useState({ ...ABAP_STANDARDS_DEFAULTS });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  function startNew() {
    setEditingId('new');
    setEditName('');
    setEditForm({ ...ABAP_STANDARDS_DEFAULTS });
  }

  function startEdit(tpl) {
    setEditingId(tpl.id);
    setEditName(tpl.name);
    setEditForm({ ...ABAP_STANDARDS_DEFAULTS, ...tpl });
  }

  function cancelEdit() { setEditingId(null); setSaved(false); }

  function f(key, value) { setEditForm(p => ({ ...p, [key]: value })); }
  function fPfx(objType, value) {
    setEditForm(p => ({ ...p, objectTypePrefixes: { ...(p.objectTypePrefixes ?? {}), [objType]: value } }));
  }

  async function handleSave() {
    if (!editName.trim()) return;
    setSaving(true);
    let updated;
    if (editingId === 'new') {
      const newTpl = { id: crypto.randomUUID(), name: editName.trim(), ...editForm };
      updated = [...templates, newTpl];
    } else {
      updated = templates.map(t => t.id === editingId ? { ...t, name: editName.trim(), ...editForm } : t);
    }
    await ssCtx.setSetting('abap_standards_templates', updated);
    setSaving(false); setSaved(true);
    setTimeout(() => { setSaved(false); setEditingId(null); }, 1200);
  }

  async function handleDelete(id) {
    if (!window.confirm(t('abap_tpl.confirm_delete'))) return;
    await ssCtx.setSetting('abap_standards_templates', templates.filter(t => t.id !== id));
  }

  const inputCls = "w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white font-mono";
  const labelCls = "block text-xs font-medium text-gray-600 mb-1";
  const sectionCls = "space-y-4 pt-4 border-t border-gray-100";
  const OBJECT_TYPES_FOR_PREFIX = ['program','class','interface','function_module','table','enhancement','badi','other'];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-bold text-gray-900 text-base flex items-center gap-2">
            <FileCode2 size={16} className="text-amber-600" />{t('abap_tpl.title')}
          </h3>
          <p className="text-xs text-gray-400 mt-0.5">{t('abap_tpl.subtitle')}</p>
        </div>
        {canEdit && editingId === null && (
          <button onClick={startNew}
            className="flex items-center gap-1.5 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-xl transition-colors">
            <Plus size={14} />{t('abap_tpl.new')}
          </button>
        )}
      </div>

      {/* Template list */}
      {editingId === null && (
        templates.length === 0
          ? <div className="bg-gray-50 border border-gray-100 rounded-2xl p-8 text-center text-sm text-gray-400">{t('abap_tpl.no_templates')}</div>
          : <div className="space-y-2">
              {templates.map(tpl => (
                <div key={tpl.id} className="bg-white border border-gray-100 rounded-2xl px-5 py-4 flex items-center gap-3 shadow-sm">
                  <FileCode2 size={16} className="text-amber-500 flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-gray-800 text-sm truncate">{tpl.name}</p>
                    <p className="text-xs text-gray-400 mt-0.5 truncate">
                      Prefix: {tpl.globalPrefix || 'Z'} · {tpl.abapVersion === 'modern' ? 'Modern ABAP' : 'Classic ABAP'} · {tpl.errorHandling === 'exceptions' ? 'cx_* exceptions' : 'sy-subrc'}
                    </p>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button onClick={() => startEdit(tpl)}
                        className="px-3 py-1.5 text-xs font-semibold text-blue-600 hover:bg-blue-50 rounded-lg transition-colors">
                        {t('abap_tpl.edit')}
                      </button>
                      <button onClick={() => handleDelete(tpl.id)}
                        className="px-3 py-1.5 text-xs font-semibold text-red-500 hover:bg-red-50 rounded-lg transition-colors">
                        {t('abap_tpl.delete')}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
      )}

      {/* Edit / New form */}
      {editingId !== null && (
        <div className="bg-white border border-amber-200 rounded-2xl p-6 shadow-sm space-y-0">
          <div className="mb-4">
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('abap_tpl.name')}</label>
            <input value={editName} onChange={e => setEditName(e.target.value)}
              placeholder={t('abap_tpl.name_ph')}
              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 bg-white font-semibold" />
          </div>

          {/* ── Naming ── */}
          <div className={sectionCls}>
            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{t('abap.section_naming')}</h4>
            <div className="grid grid-cols-2 gap-4">
              <div><label className={labelCls}>{t('abap.global_prefix')}</label>
                <input value={editForm.globalPrefix} onChange={e => f('globalPrefix', e.target.value)} className={inputCls} maxLength={10} placeholder="Z" /></div>
              <div><label className={labelCls}>{t('abap.namespace_prefix')}</label>
                <input value={editForm.namespacePrefix} onChange={e => f('namespacePrefix', e.target.value)} className={inputCls} maxLength={20} /></div>
            </div>
            <div>
              <label className={labelCls}>{t('abap.object_type_prefixes')}</label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {OBJECT_TYPES_FOR_PREFIX.map(ot => (
                  <div key={ot}>
                    <label className="block text-[10px] text-gray-500 mb-0.5 capitalize">{ot.replace('_',' ')}</label>
                    <input value={(editForm.objectTypePrefixes ?? {})[ot] ?? ''} onChange={e => fPfx(ot, e.target.value)} className={inputCls} maxLength={10} placeholder="—" />
                    {prefixNamingProblem(editForm, ot) && <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-0.5 flex items-start gap-1"><AlertTriangle size={10} className="mt-0.5 flex-shrink-0" />{prefixNamingProblem(editForm, ot)}</p>}
                  </div>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button onClick={() => f('localVarNaming', !editForm.localVarNaming)}
                className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors ${editForm.localVarNaming ? 'bg-blue-600' : 'bg-gray-200'}`}
                role="switch" aria-checked={editForm.localVarNaming}>
                <span className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${editForm.localVarNaming ? 'translate-x-4' : 'translate-x-0'}`} />
              </button>
              <span className="text-sm text-gray-700">{t('abap.local_var_naming')}</span>
            </div>
          </div>

          {/* ── Header ── */}
          <div className={sectionCls}>
            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{t('abap.section_header')}</h4>
            <div><label className={labelCls}>{t('abap.author_id')}</label>
              <input value={editForm.authorId} onChange={e => f('authorId', e.target.value)} className={inputCls} maxLength={40} placeholder="JSMITH" /></div>
            <div>
              <label className={labelCls}>{t('abap.header_template')}</label>
              <textarea value={editForm.headerTemplate} onChange={e => f('headerTemplate', e.target.value)} rows={7}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white font-mono resize-y" />
            </div>
          </div>

          {/* ── Change Log ── */}
          <div className={sectionCls}>
            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{t('abap.section_changelog')}</h4>
            <div><label className={labelCls}>{t('abap.changelog_template')}</label>
              <input value={editForm.changeLogTemplate} onChange={e => f('changeLogTemplate', e.target.value)} className={inputCls} /></div>
            <div><label className={labelCls}>{t('abap.changelog_location')}</label>
              <select value={editForm.changeLogLocation} onChange={e => f('changeLogLocation', e.target.value)}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white">
                <option value="top">{t('abap.changelog_top')}</option>
                <option value="bottom">{t('abap.changelog_bottom')}</option>
              </select>
            </div>
          </div>

          {/* ── Modification rules ── */}
          <div className={sectionCls}>
            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{t('abap.section_modifications')}</h4>
            <div><label className={labelCls}>{t('abap.old_code_handling')}</label>
              <select value={editForm.oldCodeHandling} onChange={e => f('oldCodeHandling', e.target.value)}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white">
                <option value="comment_block">{t('abap.old_code_comment')}</option>
                <option value="delete">{t('abap.old_code_delete')}</option>
                <option value="keep">{t('abap.old_code_keep')}</option>
              </select>
            </div>
            {editForm.oldCodeHandling === 'comment_block' && (
              <div className="grid grid-cols-2 gap-4">
                <div><label className={labelCls}>{t('abap.old_code_begin')}</label>
                  <input value={editForm.oldCodeBeginMarker} onChange={e => f('oldCodeBeginMarker', e.target.value)} className={inputCls} /></div>
                <div><label className={labelCls}>{t('abap.old_code_end')}</label>
                  <input value={editForm.oldCodeEndMarker} onChange={e => f('oldCodeEndMarker', e.target.value)} className={inputCls} /></div>
              </div>
            )}
            <div className="flex items-center gap-3">
              <button onClick={() => f('markNewCode', !editForm.markNewCode)}
                className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors ${editForm.markNewCode ? 'bg-blue-600' : 'bg-gray-200'}`}
                role="switch" aria-checked={editForm.markNewCode}>
                <span className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${editForm.markNewCode ? 'translate-x-4' : 'translate-x-0'}`} />
              </button>
              <span className="text-sm text-gray-700">{t('abap.mark_new_code')}</span>
            </div>
            {editForm.markNewCode && (
              <div className="grid grid-cols-2 gap-4">
                <div><label className={labelCls}>{t('abap.new_code_begin')}</label>
                  <input value={editForm.newCodeBeginMarker} onChange={e => f('newCodeBeginMarker', e.target.value)} className={inputCls} /></div>
                <div><label className={labelCls}>{t('abap.new_code_end')}</label>
                  <input value={editForm.newCodeEndMarker} onChange={e => f('newCodeEndMarker', e.target.value)} className={inputCls} /></div>
              </div>
            )}
          </div>

          {/* ── Style ── */}
          <div className={sectionCls}>
            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{t('abap.section_style')}</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div><label className={labelCls}>{t('abap.abap_version')}</label>
                <select value={editForm.abapVersion} onChange={e => f('abapVersion', e.target.value)}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white">
                  <option value="modern">{t('abap.version_modern')}</option>
                  <option value="classic">{t('abap.version_classic')}</option>
                </select>
              </div>
              <div><label className={labelCls}>{t('abap.error_handling')}</label>
                <select value={editForm.errorHandling} onChange={e => f('errorHandling', e.target.value)}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white">
                  <option value="subrc">{t('abap.error_subrc')}</option>
                  <option value="exceptions">{t('abap.error_exceptions')}</option>
                </select>
              </div>
              <div><label className={labelCls}>{t('abap.select_style')}</label>
                <select value={editForm.selectStyle} onChange={e => f('selectStyle', e.target.value)}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white">
                  <option value="into_table">{t('abap.select_into_table')}</option>
                  <option value="for_all_entries">{t('abap.select_fae')}</option>
                </select>
              </div>
            </div>
          </div>

          {/* ── AI Instructions ── */}
          <div className={sectionCls}>
            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{t('abap.section_ai')}</h4>
            <div><label className={labelCls}>{t('abap.ai_instructions')}</label>
              <textarea value={editForm.additionalInstructions} onChange={e => f('additionalInstructions', e.target.value)} rows={3}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white resize-y"
                placeholder={t('abap.ai_instructions_ph')} />
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-3 pt-4 border-t border-gray-100">
            <button onClick={handleSave} disabled={saving || !editName.trim()}
              className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-xl disabled:opacity-50 transition-colors">
              {saving ? '…' : t('abap_tpl.save')}
            </button>
            {saved && <span className="text-sm text-green-600 font-medium flex items-center gap-1"><CheckCircle2 size={14} />Saved</span>}
            <button onClick={cancelEdit}
              className="px-4 py-2 text-sm font-semibold text-gray-500 hover:text-gray-700 rounded-xl transition-colors ml-auto">
              {t('abap_tpl.cancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// SAP BLUEPRINT CANVAS — constants, helpers, components
// ============================================================

const BP_PHASES = [
  { id: 'config',      label: 'Customizing',     desc: 'SPRO / IMG configuration',   headerCls: 'bg-orange-50 dark:bg-orange-900/30 border-b-2 border-orange-200 dark:border-orange-800', bodyCls: 'bg-orange-50/40 dark:bg-orange-900/20', textCls: 'text-orange-700 dark:text-orange-300' },
  { id: 'dictionary',  label: 'Data Dictionary', desc: 'Tables, structures, domains', headerCls: 'bg-violet-50 dark:bg-violet-900/30 border-b-2 border-violet-200 dark:border-violet-800', bodyCls: 'bg-violet-50/40 dark:bg-violet-900/20', textCls: 'text-violet-700 dark:text-violet-300' },
  { id: 'development', label: 'Development',     desc: 'Programs, classes, FMs',      headerCls: 'bg-blue-50 dark:bg-blue-900/30 border-b-2 border-blue-200 dark:border-blue-800',       bodyCls: 'bg-blue-50/40 dark:bg-blue-900/20',     textCls: 'text-blue-700 dark:text-blue-300'     },
  { id: 'integration', label: 'Integration',     desc: 'RFCs, BAPIs, OData',         headerCls: 'bg-cyan-50 dark:bg-cyan-900/30 border-b-2 border-cyan-200 dark:border-cyan-800',       bodyCls: 'bg-cyan-50/40 dark:bg-cyan-900/20',     textCls: 'text-cyan-700 dark:text-cyan-300'     },
  { id: 'enhancement', label: 'Enhancement',     desc: 'BAdIs, user exits',           headerCls: 'bg-amber-50 dark:bg-amber-900/30 border-b-2 border-amber-200 dark:border-amber-800',  bodyCls: 'bg-amber-50/40 dark:bg-amber-900/20',   textCls: 'text-amber-700 dark:text-amber-300'   },
  { id: 'ui',          label: 'UI / Output',     desc: 'Reports, forms, Fiori',       headerCls: 'bg-pink-50 dark:bg-pink-900/30 border-b-2 border-pink-200 dark:border-pink-800',     bodyCls: 'bg-pink-50/40 dark:bg-pink-900/20',     textCls: 'text-pink-700 dark:text-pink-300'     },
];

// Short hash of a source, to know whether a coverage check belongs to the current code.
function codeHash(text) {
  let h = 5381;
  const t = String(text ?? '');
  for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0;
  return `${t.length}:${(h >>> 0).toString(36)}`;
}

// ── Generation context and checks before writing (Settings → SAP MCP ADT Policy → Implementation) ──
// ADT source path of an object: obj.adtPath (e.g. an enhancement implementation whose ADT resource differs from
// the type's default, /sap/bc/adt/enhancements/enhoxhh/<name>/source/main) wins over the type map.
// An "enhancement_code" object (<ENHO>_CODE) is the code of an enhancement implementation created by hand
// (object <ENHO>): its source lives in the ENHO itself.
const enhoNameOf = obj => String(obj?.name ?? '').replace(/_CODE$/i, '');
function objAdt(obj) {
  if (obj?.adtPath) return { path: obj.adtPath, objtype: obj.adtObjtype || undefined, name: obj.adtName || (obj.type === 'enhancement_code' ? enhoNameOf(obj) : undefined) };
  if (obj?.type === 'enhancement_code') {
    const n = enhoNameOf(obj);
    return { path: `/sap/bc/adt/enhancements/enhoxhh/${n.toLowerCase()}/source/main`, objtype: 'ENHO/XHH', name: n };
  }
  return null;
}
// The code object (<ENHO>_CODE) always depends on its enhancement implementation (<ENHO>, created by hand).
function linkEnhancementCode(objs) {
  if (!Array.isArray(objs)) return objs;
  return objs.map(o => {
    if (o?.type !== 'enhancement_code') return o;
    const enho = objs.find(x => x !== o && x.type === 'enhancement' && String(x.name ?? '').toUpperCase() === enhoNameOf(o).toUpperCase());
    if (!enho || (o.dependsOn ?? []).includes(enho.id)) return o;
    return { ...o, dependsOn: [...(o.dependsOn ?? []), enho.id] };
  });
}
// The source of an enhancement implementation (ADT /enhancements/enhox…) may only contain ENHANCEMENT … ENDENHANCEMENT
// blocks: "Source code outside of enhancements cannot be saved". Comment lines generated before the first block
// (e.g. the object header) are moved inside it; anything after the last ENDENHANCEMENT is dropped.
function enhancementBlocksOnly(code) {
  const lines = String(code ?? '').replace(/\r\n/g, '\n').split('\n');
  const first = lines.findIndex(l => /^\s*ENHANCEMENT\s+\d+/i.test(l));
  let last = -1;
  lines.forEach((l, i) => { if (/^\s*ENDENHANCEMENT\s*\./i.test(l)) last = i; });
  if (first < 0 || last < first) return { code: String(code ?? ''), changed: false };
  const before = lines.slice(0, first).filter(l => l.trim() && /^\s*[*"]/.test(l));
  const out = [lines[first], ...before, ...lines.slice(first + 1, last + 1)];
  const next = out.join('\n');
  return { code: next, changed: next !== String(code ?? '') };
}
const isEnhancementSource = obj => obj?.type === 'enhancement_code' || /\/adt\/enhancements\/enhox/i.test(obj?.adtPath ?? '');
const objSrcRead = obj => { const a = objAdt(obj); return a ? ['raw_path', a.path] : [obj?.type, obj?.name]; };

// ABAP language version an object must have. A Clean Core exception — a class that inherits from a
// standard (non-customer) class, e.g. a view exit subclass — cannot be "ABAP for Cloud Development"
// (only released objects allowed there): it is created / switched to Standard ABAP.
// obj.abapLanguageVersion ('standard' | 'cloud') set by hand wins over the automatic rule.
function objLanguageVersion(obj, pol) {
  if (obj?.abapLanguageVersion === 'standard' || obj?.abapLanguageVersion === 'cloud') return obj.abapLanguageVersion;
  if ((pol?.exception_language_version ?? 'auto') === 'off' || obj?.type !== 'class') return null;
  const parent = String(obj.parentClass || (String(obj.generatedCode ?? '').match(/INHERITING\s+FROM\s+([\/\w]+)/i) ?? [])[1] || '').toUpperCase();
  return parent && !/^(Z|Y)/.test(parent) ? 'standard' : null;
}

// Blueprint objects that use this one (their description or code names it): what they call must stay public.
function consumersOf(obj, objs) {
  const nm = String(obj?.name ?? '').trim().toUpperCase();
  if (nm.length < 4) return [];
  return (objs ?? []).filter(x => x && x.id !== obj.id && x.status !== 'skipped' && !x.obsolete
    && `${x.description ?? ''}\n${x.generatedCode ?? ''}`.toUpperCase().includes(nm));
}
function consumersBlock(obj, objs) {
  const cons = consumersOf(obj, objs);
  if (!cons.length) return '';
  return `\n\nOBJECTS OF THE SOLUTION THAT USE ${obj.name} (they call it — keep every method, type and constant they use, with the same name and signature, in the PUBLIC SECTION; a component they call must never be PROTECTED or PRIVATE, or they will not compile):\n`
    + cons.map(x => `- ${x.name} (${x.type}): ${String(x.description ?? '').replace(/\s+/g, ' ').slice(0, 600)}`).join('\n');
}
// Facts already verified in the system for this object: passed technical-test steps that name it and the
// runtime confirmation of the customer decision. The generation must keep the logic they verified.
function verifiedFactsFor(obj, settings, caseId) {
  const tt = settings?.sap_tech_tests?.[caseId] ?? {};
  const nm = String(obj?.name ?? '').toUpperCase();
  const facts = [];
  const run = (tt.runs ?? []).find(r => r.verdict && r.verdict !== 'error');
  for (const s of run?.steps ?? []) {
    if (s.result === 'pass' && nm && `${s.title}\n${s.how}\n${s.evidence}\n${s.detail}`.toUpperCase().includes(nm))
      facts.push(`- Technical test ${String(run.at ?? '').slice(0, 10)} step ${s.n} "${s.title}" PASSED: ${String(s.evidence || s.detail || s.how).replace(/\s+/g, ' ').slice(0, 500)}`);
  }
  const inv = tt.decision_investigation;
  if (inv?.runtime?.note) facts.push(`- Runtime confirmation of the chosen alternative (${String(inv.runtime.at ?? '').slice(0, 10)}): ${inv.runtime.note}`);
  for (const o of inv?.objects ?? []) {
    if (nm && String(o.name ?? '').toUpperCase() === nm && o.evidence) facts.push(`- Investigation of the chosen alternative: ${o.action} ${o.name} — ${o.purpose}${o.evidence ? ` [evidence: ${o.evidence}]` : ''}`);
  }
  return facts.slice(0, 12);
}
function preserveLogicBlock(obj, facts) {
  return `\n\nPRESERVE THE VERIFIED LOGIC (the object exists and its current logic was tested): change ONLY what the description lists as changes for this object (its "Cambios" / "Changes" points) and what the reviewer notes ask. Every other statement — SELECTs and the views / tables / fields they read, joins, conditions, the order of the derivation, messages — stays exactly as it is, even if you would write it differently. Never replace a data source (table / CDS view) or a field that works with another one unless the description asks for it.`
    + (facts.length ? `\nVERIFIED FACTS (they are true in the system — keep the logic they confirm):\n${facts.join('\n')}` : '');
}
// Names of the repository objects the code uses (tables / CDS views, classes, interfaces, types), for the check in SAP.
function codeReferences(code) {
  const t = String(code ?? '').replace(/^\*.*$/gm, '').replace(/".*$/gm, '');
  const out = new Map();
  const add = (n, kind) => {
    const k = String(n ?? '').toUpperCase().replace(/[.,:]$/, '');
    if (/^(?:[lgm][vstoacr]_|[iecr][vst]_|[lgm]o_)/i.test(k)) return;   // local variables and parameters
    if (!k || k.length < 3 || /^(ABAP_|SY|ME|DATA|TYPE|TABLE|STANDARD|SORTED|HASHED|STRING|XSTRING|I|N|C|D|T|P|F|ABAP_BOOL)$/.test(k)) return;
    if (!out.has(k)) out.set(k, kind);
  };
  for (const m of t.matchAll(/\b(?:FROM|JOIN)\s+([\/\w]+)/gi)) add(m[1], 'table_or_cds');
  for (const m of t.matchAll(/\bINTERFACES\s+([\/\w]+)/gi)) add(m[1], 'interface');
  for (const m of t.matchAll(/\bINHERITING\s+FROM\s+([\/\w]+)/gi)) add(m[1], 'class');
  for (const m of t.matchAll(/(?<![\/\w])([\/\w]+)=>/g)) add(m[1], 'class_or_interface');
  for (const m of t.matchAll(/\b(?:NEW|CAST|REF\s+TO)\s+([\/\w]+)\s*\(?/gi)) add(m[1], 'class_or_interface');
  for (const m of t.matchAll(/\bTYPE\s+(?:(?:STANDARD|SORTED|HASHED)\s+TABLE\s+OF\s+|TABLE\s+OF\s+|RANGE\s+OF\s+|REF\s+TO\s+)?([\/\w]+)-(\w+)/gi)) add(`${m[1]}-${m[2]}`, 'field');
  for (const m of t.matchAll(/\bTYPE\s+(?:(?:STANDARD|SORTED|HASHED)\s+TABLE\s+OF\s+|TABLE\s+OF\s+)?([\/\w]+)(?![\/\w=-])/gi)) {
    const n = m[1];
    if (/^(?:[ZY]|\/|I_|C_|R_|CL_|IF_)/i.test(n) && !/^(?:TY_|TT_|TS_|LTY_|GTY_)/i.test(n)) add(n, 'type');
  }
  return [...out.entries()].map(([name, kind]) => ({ name, kind })).filter(x => !/^(?:LCL_|LIF_|ME)$/i.test(x.name)).slice(0, 40);
}

// JSON in an AI answer: the first object that has the key, also when text follows it or it was cut
// (open strings / arrays / objects are closed). null when nothing usable is found.
function parseJsonLoose(text, key) {
  const t = String(text ?? '');
  const starts = [];
  for (let i = t.indexOf('{'); i >= 0 && starts.length < 20; i = t.indexOf('{', i + 1)) starts.push(i);
  for (const st of starts) {
    const stack = []; let inStr = false, esc = false, end = -1;
    for (let i = st; i < t.length; i++) {
      const ch = t[i];
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === '{' || ch === '[') stack.push(ch === '{' ? '}' : ']');
      else if (ch === '}' || ch === ']') { stack.pop(); if (!stack.length) { end = i; break; } }
    }
    let cand = end >= 0 ? t.slice(st, end + 1) : t.slice(st);
    if (end < 0) {   // cut: drop a dangling key / comma, close the string and the open brackets
      cand = (inStr ? cand + '"' : cand).replace(/,\s*("[^"]*"\s*:?\s*)?$/, '').replace(/:\s*$/, ': null') + stack.reverse().join('');
    }
    try { const o = JSON.parse(cand); if (o && typeof o === 'object' && (!key || key in o)) { if (end < 0) Object.defineProperty(o, '_cut', { value: true }); return o; } } catch { /* next start */ }
  }
  return null;
}

// Line diff (LCS) between the version in SAP and the proposal, for the review before writing.
// Returns [{ t: ' ' | '-' | '+', l }]; null when the sources are too large to compare here.
// ── Changes to existing code: marking rules (prompt) and the check before writing ──
function modificationVals(pol, { caseData, transport, user } = {}) {
  const base = {
    case_ref: caseData?.case_ref || (String(caseData?.title ?? '').match(/^\s*([A-Z][A-Z0-9]{0,9}-\d{1,6})\b/) ?? [])[1] || '',
    case_id: caseData?.id ?? '', transport: transport ?? '', date: new Date().toISOString().slice(0, 10), user: user ?? '',
  };
  const fill = t => String(t ?? '').replace(/\{(case_ref|case_id|transport|date|user|tag)\}/g, (_, k) => String(base[k] ?? ''));
  base.tag = fill(pol.modification_tag || '{case_ref}').trim() || base.case_ref || 'ARENA';
  return { ...base, fill };
}
function modificationRulesText(pol, vals) {
  if (pol.modification_rules === 'off') return '';
  const m = t => vals.fill(t).replace(/\{reason\}/g, '<short reason>');
  const commentOld = pol.modification_old_code !== 'delete';
  return `\n\nRULES FOR CHANGING THIS EXISTING CODE (mandatory — the platform checks them before writing):
1. Every block of code you ADD (statements, methods, declarations) goes between these two comment lines, on their own lines and with the indentation of the code:
   ${m(pol.modification_mark_begin)}
   ...added code...
   ${m(pol.modification_mark_end)}
   The reason says in a few words what the block does for this change.
${commentOld ? `2. Code you REPLACE or that is no longer needed is NOT deleted: comment it out where it was — every line starts with * in column 1 (or " before the code) — right after this comment line:
   ${m(pol.modification_mark_commented)}
   and put the new code that replaces it after it, between the BEGIN / END marks of rule 1. Never delete existing statements.
3. Code that already complies stays exactly as it is (same lines, names and order). Comments written earlier, including old code already commented out, stay as they are.
4. In a new method of an existing class, mark the whole method with BEGIN / END.` : `2. Code you replace may be deleted, but mark the new code with BEGIN / END as in rule 1.
3. Code that already complies stays exactly as it is.`}`;
}
// Lines of the previous version that are code (not comments, not blank) and are found neither in the new
// code (moved / unchanged) nor commented out in it. Plus: added code lines with no BEGIN mark at all.
function modificationCheck(prevSrc, newSrc, pol, vals) {
  if (pol.modification_check === 'off' || prevSrc == null || newSrc == null) return { problems: [] };
  // The final "," or "." of a chained statement changes when the chain ends earlier or later (e.g. a TYPES chain
  // whose last type was commented out): that line was not removed.
  const norm = l => String(l ?? '').replace(/^\s*\*+/, '').replace(/^\s*"+/, '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/\s*[.,]$/, '');
  const isComment = l => /^\*/.test(l) || /^\s*"/.test(l);
  const prevLines = String(prevSrc).replace(/\r\n/g, '\n').split('\n');
  const newLines = String(newSrc).replace(/\r\n/g, '\n').split('\n');
  const inNew = new Set(newLines.map(norm).filter(Boolean));
  const trivial = t => t.length < 4 || /^(end\w*|else|endif|endloop|endmethod|endclass|endtry|endcase|endwhile|enddo|endselect|endform)\s*\.?$/.test(t);
  // Lines between this case's own BEGIN … END marks in the previous version were added by this same case
  // (e.g. an earlier attempt): they are not pre-existing code to protect and may be rewritten.
  const _tagRe = new RegExp(String(vals.tag ?? '').replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'), 'i');
  const ownLines = new Set();
  if (vals.tag) {
    let inOwn = false;
    prevLines.forEach((l, i) => {
      if (isComment(l) && /\bBEGIN\b/i.test(l) && _tagRe.test(l)) { inOwn = true; return; }
      if (isComment(l) && /\bEND\b/i.test(l) && _tagRe.test(l)) { inOwn = false; return; }
      if (inOwn) ownLines.add(i);
    });
  }
  const lost = [];
  if (pol.modification_old_code !== 'delete') {
    for (const [_i, l] of prevLines.entries()) {
      if (ownLines.has(_i)) continue;
      if (!l.trim() || isComment(l)) continue;
      const t = norm(l);
      if (trivial(t) || inNew.has(t)) continue;
      lost.push(l.trim());
    }
  }
  const diff = lineDiff(prevSrc, newSrc) ?? [];
  const addedCode = diff.filter(d => d.t === '+' && d.l.trim() && !isComment(d.l)).length;
  const tagRe = new RegExp(String(vals.tag).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'), 'i');
  const marked = newLines.some(l => isComment(l) && /begin/i.test(l) && tagRe.test(l));
  const problems = [];
  if (lost.length) problems.push({ kind: 'lost', lines: lost.slice(0, 30), count: lost.length });
  if (pol.modification_rules !== 'off' && addedCode > 0 && !marked) problems.push({ kind: 'unmarked', count: addedCode });
  return { problems, lost, addedCode, marked };
}
function modificationProblemText(problems, es = false) {
  return problems.map(p => p.kind === 'lost'
    ? (es ? `${p.count} línea(s) de código anterior se quitaron sin dejarlas comentadas (p. ej. "${p.lines[0]}")` : `${p.count} line(s) of the previous code were removed without leaving them commented out (e.g. "${p.lines[0]}")`)
    : (es ? `${p.count} línea(s) de código agregadas sin la marca BEGIN / END del caso` : `${p.count} added code line(s) without the case's BEGIN / END mark`)).join('; ');
}

// ADT cannot store comments of a class IMPLEMENTATION that are outside METHOD … ENDMETHOD (between methods,
// before the first one or after the last one): "The class contains unknown comments which can't be stored".
// Move each such block inside the next method (right after its METHOD line) or, at the end, inside the last one.
function classCommentsInside(code) {
  const lines = String(code ?? '').replace(/\r\n/g, '\n').split('\n');
  const isComment = l => /^\*/.test(l) || /^\s*"/.test(l);
  const out = [];
  let inImpl = false, inMethod = false, pending = [], moved = 0, lastEndMethod = -1;
  for (const l of lines) {
    if (!inImpl) { out.push(l); if (/^\s*CLASS\s+\S+\s+IMPLEMENTATION\b/i.test(l)) inImpl = true; continue; }
    if (inMethod) { out.push(l); if (/^\s*ENDMETHOD\s*\./i.test(l)) { inMethod = false; lastEndMethod = out.length - 1; } continue; }
    if (/^\s*METHOD\s+\S+/i.test(l)) {
      out.push(l);
      if (pending.length) { out.push(...pending); moved += pending.length; pending = []; }
      inMethod = true; continue;
    }
    if (/^\s*ENDCLASS\s*\./i.test(l)) {
      if (pending.length && lastEndMethod >= 0) { out.splice(lastEndMethod, 0, ...pending); moved += pending.length; pending = []; }
      out.push(...pending); pending = [];
      out.push(l); inImpl = false; continue;
    }
    if (isComment(l)) { pending.push(l); continue; }
    out.push(l);   // blank line or code
  }
  // Comments after the last ENDCLASS of the source: inside the last method too.
  const tail = [];
  while (out.length && (isComment(out[out.length - 1]) || !out[out.length - 1].trim())) tail.unshift(out.pop());
  const tailComments = tail.filter(isComment);
  if (tailComments.length && lastEndMethod >= 0) { out.splice(lastEndMethod, 0, ...tailComments); moved += tailComments.length; }
  else out.push(...tail.filter(isComment));
  return { code: out.join('\n'), moved };
}

function lineDiff(oldText, newText) {
  const a = String(oldText ?? '').replace(/\r\n/g, '\n').split('\n');
  const b = String(newText ?? '').replace(/\r\n/g, '\n').split('\n');
  if (a.length * b.length > 4_000_000) return null;
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    dp[i][j] = a[i].trimEnd() === b[j].trimEnd() ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i].trimEnd() === b[j].trimEnd()) { out.push({ t: ' ', l: b[j] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ t: '-', l: a[i++] });
    else out.push({ t: '+', l: b[j++] });
  }
  while (i < n) out.push({ t: '-', l: a[i++] });
  while (j < m) out.push({ t: '+', l: b[j++] });
  return out;
}

const BP_TYPES = {
  config:         { label: 'Customizing (SPRO)', short: 'CFG',  ai: false, phase: 'config'      },
  table:          { label: 'Table',              short: 'TABL', ai: true,  phase: 'dictionary'  },
  structure:      { label: 'Structure',          short: 'STRU', ai: true,  phase: 'dictionary'  },
  domain:         { label: 'Domain',             short: 'DOMA', ai: false, phase: 'dictionary'  },
  data_element:   { label: 'Data Element',       short: 'DTEL', ai: false, phase: 'dictionary'  },
  message_class:  { label: 'Message Class',      short: 'MSG',  ai: true,  phase: 'dictionary'  },
  program:        { label: 'Program',            short: 'PROG', ai: true,  phase: 'development' },
  include:        { label: 'Include',            short: 'INCL', ai: true,  phase: 'development' },
  class:          { label: 'Class',              short: 'CLAS', ai: true,  phase: 'development' },
  function_module:{ label: 'Function Module',    short: 'FM',   ai: true,  phase: 'development' },
  bapi:           { label: 'BAPI / RFC',         short: 'RFC',  ai: true,  phase: 'integration' },
  odata:          { label: 'OData Service',      short: 'ODATA',ai: false, phase: 'integration' },
  badi:           { label: 'BAdI Impl',          short: 'BADI', ai: true,  phase: 'enhancement' },
  enhancement:    { label: 'Enhancement',        short: 'ENHO', ai: true,  phase: 'enhancement' },
  enhancement_code: { label: 'Enhancement code', short: 'ENHC', ai: true, phase: 'enhancement' },
  report:         { label: 'Report (ALV)',        short: 'RPT',  ai: true,  phase: 'ui'          },
  smartform:      { label: 'SmartForm',          short: 'SF',   ai: false, phase: 'ui'          },
};

const BP_STATUS_STYLE = {
  planned:    'border-gray-300 bg-white text-gray-700',
  generating: 'border-blue-400 bg-blue-50 text-blue-700',
  generated:  'border-teal-400 bg-teal-50 text-teal-700',
  review:     'border-violet-500 bg-violet-50 text-violet-700',
  applying:   'border-amber-400 bg-amber-50 text-amber-700',
  inactive:   'border-orange-400 bg-orange-50 text-orange-700',
  unverified: 'border-purple-400 bg-purple-50 text-purple-700',
  done:       'border-green-500 bg-green-50 text-green-700',
  error:      'border-red-500 bg-red-50 text-red-700',
  blocked:    'border-gray-200 bg-gray-50 text-gray-400',
  manual:     'border-orange-300 bg-orange-50 text-orange-700',
  skipped:    'border-yellow-300 bg-yellow-50 text-yellow-700',
  removed:    'border-green-400 bg-green-50 text-green-700',   // cleanup object verified as removed from SAP
  to_remove:  'border-red-300 bg-red-50 text-red-700',         // cleanup object still to remove from SAP
};
// Status shown for an object: a cleanup object (obsolete) is "removed" once SAP confirms it is gone, else "to remove".
const bpShownStatus = o => (o?.obsolete ? (o.cleanupVerify?.result === 'deleted' ? 'removed' : 'to_remove') : o?.status);

function topoSort(objects) {
  const map = Object.fromEntries(objects.map(o => [o.id, o]));
  const visited = new Set();
  const result = [];
  function visit(obj) {
    if (visited.has(obj.id)) return;
    visited.add(obj.id);
    (obj.dependsOn ?? []).forEach(depId => { if (map[depId]) visit(map[depId]); });
    result.push(obj);
  }
  objects.forEach(visit);
  return result;
}

function AddEditBlueprintObjectModal({ existing, allObjects, onSave, onClose }) {
  const isEdit = !!existing;
  const blank = { name: '', type: 'program', phase: 'development', description: '', aiCapable: true, dependsOn: [], order: allObjects.length + 1, transport: '', };
  const [form, setForm] = useState(existing ? { ...existing } : blank);

  function f(field, val) {
    setForm(p => {
      const next = { ...p, [field]: val };
      if (field === 'type' && BP_TYPES[val]) {
        next.phase = BP_TYPES[val].phase;
        next.aiCapable = BP_TYPES[val].ai;
      }
      return next;
    });
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b border-gray-100">
          <h3 className="font-bold text-gray-900">{isEdit ? 'Edit Object' : 'Add Blueprint Object'}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
        </div>
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Name</label>
              <input value={form.name} onChange={e => f('name', e.target.value.toUpperCase())}
                placeholder={form.type === 'config' ? 'PAYMENT_TERMS_CONFIG' : 'ZPROG_ORDER'}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-400" />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Type</label>
              <select value={form.type} onChange={e => f('type', e.target.value)}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-400">
                {Object.entries(BP_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Phase</label>
              <select value={form.phase} onChange={e => f('phase', e.target.value)}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-400">
                {BP_PHASES.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Order</label>
              <input type="number" min={1} value={form.order} onChange={e => f('order', parseInt(e.target.value) || 1)}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Description</label>
            <textarea value={form.description} onChange={e => f('description', e.target.value)} rows={2}
              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 resize-none" />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Transport Request</label>
            <input value={form.transport ?? ''} onChange={e => f('transport', e.target.value.toUpperCase())}
              placeholder="DEVK900123"
              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-400" />
          </div>
          {form.type === 'config' ? (
            <div className="rounded-xl border border-orange-200 bg-orange-50 px-3 py-2.5 text-xs text-orange-800 leading-relaxed">
              <strong>Customizing (SPRO/IMG)</strong> — configured manually in DEV via transaction SPRO. No ABAP code is generated. SAP creates the customizing transport automatically. Use the <strong>Transports tab</strong> to move it to QA/PRD.
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <input type="checkbox" id="bp-ai" checked={form.aiCapable} onChange={e => f('aiCapable', e.target.checked)}
                className="rounded" />
              <label htmlFor="bp-ai" className="text-sm text-gray-700">AI can generate ABAP code</label>
            </div>
          )}
          {allObjects.filter(o => o.id !== existing?.id).length > 0 && (
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Depends On</label>
              <div className="border border-gray-200 rounded-xl p-2 max-h-32 overflow-y-auto space-y-1">
                {allObjects.filter(o => o.id !== existing?.id).map(o => (
                  <label key={o.id} className="flex items-center gap-2 text-xs cursor-pointer hover:bg-gray-50 p-1 rounded">
                    <input type="checkbox"
                      checked={(form.dependsOn ?? []).includes(o.id)}
                      onChange={e => f('dependsOn', e.target.checked
                        ? [...(form.dependsOn ?? []), o.id]
                        : (form.dependsOn ?? []).filter(id => id !== o.id))} />
                    <span className="font-mono text-blue-700">{o.name}</span>
                    <span className="text-gray-400">{BP_TYPES[o.type]?.short ?? o.type}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="flex items-center gap-3 p-5 border-t border-gray-100">
          <button onClick={() => form.name.trim() && onSave(form)}
            disabled={!form.name.trim()}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl disabled:opacity-50 transition-colors">
            {isEdit ? 'Save Changes' : 'Add Object'}
          </button>
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-500 hover:text-gray-700 rounded-xl transition-colors ml-auto">Cancel</button>
        </div>
      </div>
    </div>
  );
}

// Arena-styled confirmation before writing objects to a SAP system.
const SAP_WRITE_TYPE_LABEL = {
  domain: 'Domain', data_element: 'Data element', table: 'Table', structure: 'Structure',
  class: 'Class', interface: 'Interface', program: 'Report', report: 'Report', function_module: 'Function module',
  message_class: 'Message class', cds_view: 'CDS view', enhancement: 'Enhancement', badi: 'BAdI', config: 'Customizing',
};
function SapWriteConfirmDialog({ request, sapConfig, packageName, transport, onClose }) {
  useEffect(() => {
    if (!request) return;
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [request, onClose]);
  if (!request) return null;
  const objs = request.objects ?? [];
  const single = objs.length === 1;
  const confirm = () => { onClose(); request.onConfirm(); };
  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm"
      onClick={onClose} role="dialog" aria-modal="true">
      <div onClick={e => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl overflow-hidden border border-blue-500/30 bg-white dark:bg-[#0d1526] shadow-2xl shadow-blue-950/40">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-blue-600/15 via-indigo-500/10 to-transparent border-b border-gray-100 dark:border-white/10 flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center shrink-0 shadow-lg shadow-blue-600/30">
            <Zap size={18} className="text-white" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {single ? `Write ${objs[0].name} to SAP?` : `Write ${objs.length} objects to SAP?`}
            </h3>
            <p className="text-xs text-gray-500 dark:text-blue-200/60 mt-0.5">
              Auto-implement is on. The objects are created or updated, activated and verified directly in the system below.
            </p>
          </div>
        </div>

        <div className="px-5 py-4 space-y-4">
          {/* Target system */}
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="col-span-3 rounded-xl border border-gray-100 dark:border-white/10 bg-gray-50 dark:bg-white/5 px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-gray-400 dark:text-white/40">SAP system</div>
              <div className="font-semibold text-gray-800 dark:text-white truncate">{sapConfig?.name || 'SAP'}{sapConfig?.client ? ` · client ${sapConfig.client}` : ''}</div>
              <div className="font-mono text-[11px] text-gray-500 dark:text-white/50 truncate">{sapConfig?.host}</div>
            </div>
            <div className="col-span-3 sm:col-span-1 rounded-xl border border-gray-100 dark:border-white/10 bg-gray-50 dark:bg-white/5 px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-gray-400 dark:text-white/40">Package</div>
              <div className="font-mono font-semibold text-gray-800 dark:text-white truncate">{packageName || '$TMP'}</div>
            </div>
            <div className="col-span-3 sm:col-span-2 rounded-xl border border-gray-100 dark:border-white/10 bg-gray-50 dark:bg-white/5 px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-gray-400 dark:text-white/40">Transport</div>
              <div className="font-mono font-semibold text-gray-800 dark:text-white truncate">
                {transport || (packageName && !packageName.startsWith('$') ? 'New request for this case' : 'None (local objects)')}
              </div>
            </div>
          </div>

          {/* Objects */}
          <div>
            <div className="text-[10px] uppercase tracking-wider text-gray-400 dark:text-white/40 mb-1.5">Objects</div>
            {objs.length === 0 ? (
              <p className="text-xs text-gray-500 dark:text-white/50">None of the selected objects can be written automatically.</p>
            ) : (
              <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                {objs.map(o => (
                  <div key={o.id ?? o.name} className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 bg-blue-500/5 dark:bg-blue-400/10 border border-blue-500/10 dark:border-blue-400/15">
                    <Code2 size={12} className="text-blue-500 dark:text-blue-300 shrink-0" />
                    <span className="font-mono text-xs font-semibold text-gray-800 dark:text-white truncate">{o.name}</span>
                    <span className="ml-auto text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white/70 dark:bg-white/10 text-gray-500 dark:text-white/60 shrink-0">
                      {SAP_WRITE_TYPE_LABEL[o.type] ?? o.type}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-start gap-2 text-[11px] text-amber-700 dark:text-amber-300/80 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">
            <AlertTriangle size={13} className="shrink-0 mt-0.5" />
            <span>Existing objects with these names are overwritten. Each object is marked done only after SAP confirms it.</span>
          </div>
        </div>

        {/* Actions */}
        <div className="px-5 py-3.5 border-t border-gray-100 dark:border-white/10 flex justify-end gap-2 bg-gray-50/60 dark:bg-white/[0.02]">
          <button onClick={onClose}
            className="px-4 py-2 text-sm font-medium rounded-xl text-gray-600 dark:text-white/70 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors">
            Cancel
          </button>
          <button onClick={confirm} disabled={objs.length === 0} autoFocus
            className="px-4 py-2 text-sm font-semibold rounded-xl text-white bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 shadow-lg shadow-blue-600/30 disabled:opacity-40 flex items-center gap-1.5 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-transparent">
            <Upload size={14} /> {single ? 'Write to SAP' : `Write ${objs.length} to SAP`}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Values to type in ADT's Business Configuration generator for a manual BC object (see lib/bcWizard.js).
function BcWizardCard({ obj, objects, packageName, transport, L }) {
  const v = bcWizardValues(obj, objects, { packageName, transport });
  const [copied, setCopied] = useState(null);
  const copy = async (key, text) => { try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(null), 1500); } catch { /* clipboard not available */ } };
  const Val = ({ k, value, warn }) => (
    <button type="button" onClick={() => copy(k, value)} title={L('Copy', 'Copiar')}
      className={`font-mono text-left hover:underline ${warn ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-white/90'}`}>
      {value || '—'}{copied === k ? <span className="ml-1 font-sans text-[10px] text-green-600">{L('copied', 'copiado')}</span> : null}
    </button>
  );
  return (
    <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-xs dark:border-blue-900/50 dark:bg-blue-900/10">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold text-blue-900 dark:text-blue-200">{L('Values for the ADT Business Configuration wizard', 'Valores para el asistente de Business Configuration de ADT')}</p>
        <button type="button" onClick={() => copy('all', bcWizardText(v))} className="rounded-md border border-blue-200 bg-white px-2 py-0.5 text-[11px] text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:bg-transparent dark:text-blue-300">
          {copied === 'all' ? L('Copied', 'Copiado') : L('Copy all', 'Copiar todo')}
        </button>
      </div>
      <p className="mt-1 text-gray-600 dark:text-white/60">{L(
        'In ADT: right-click the base table → Generate ABAP Repository Objects… → Business Configuration Maintenance Object. Type these names; click a value to copy it.',
        'En ADT: clic derecho en la tabla base → Generate ABAP Repository Objects… → Business Configuration Maintenance Object. Escribe estos nombres; haz clic en un valor para copiarlo.')}</p>
      <table className="mt-2 w-full">
        <tbody>
          {v.rows.filter(r => !r.key.includes('-')).map(r => (
            <tr key={r.key} className="border-t border-blue-100 align-top dark:border-white/10">
              <td className="py-1 pr-3 text-gray-600 dark:text-white/60">{L(r.label[0], r.label[1])}</td>
              <td className="py-1"><Val k={r.key} value={r.value} warn={r.tooLong} />{r.tooLong ? <span className="ml-1 text-red-600">{L('too long', 'demasiado largo')}</span> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {v.tables.length > 0 ? (
        <table className="mt-2 w-full">
          <thead><tr className="text-left text-gray-500 dark:text-white/40"><th className="py-1 pr-2">{L('Table', 'Tabla')}</th><th className="py-1 pr-2">{L('Draft table', 'Tabla draft')}</th><th className="py-1 pr-2">{L('CDS entity', 'Entidad CDS')}</th><th className="py-1 pr-2">{L('Projection', 'Proyección')}</th><th className="py-1">Alias</th></tr></thead>
          <tbody>
            {v.tables.map(t => (
              <tr key={t.table} className="border-t border-blue-100 align-top dark:border-white/10">
                <td className="py-1 pr-2"><Val k={`${t.table}-t`} value={t.table} warn={t.table.length > 16} /></td>
                <td className="py-1 pr-2"><Val k={`${t.table}-d`} value={t.draft} warn={t.draft.length > 16} />{t.draftInBlueprint ? <span className="block text-[10px] text-amber-700 dark:text-amber-300">{L('already in the blueprint: the wizard must reuse it', 'ya está en el blueprint: el asistente debe reutilizarla')}</span> : null}</td>
                <td className="py-1 pr-2"><Val k={`${t.table}-e`} value={t.entity} warn={t.entity.length > 30} /></td>
                <td className="py-1 pr-2"><Val k={`${t.table}-p`} value={t.projection} warn={t.projection.length > 30} /></td>
                <td className="py-1"><Val k={`${t.table}-a`} value={t.alias} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="mt-2 text-amber-700 dark:text-amber-300">{L('No base table: add the tables this object maintains as its dependencies (Edit).', 'Sin tabla base: agrega como dependencias las tablas que mantiene este objeto (Editar).')}</p>}
      <p className="mt-2 text-[11px] text-gray-500 dark:text-white/40">{L(
        'Suggested names follow the project naming; package, transport and the BC object come from the case. If the wizard rejects a name, change it there and update the blueprint so the verification in SAP looks for the same objects.',
        'Los nombres sugeridos siguen la nomenclatura del proyecto; el paquete, la orden y el objeto de BC vienen del caso. Si el asistente rechaza un nombre, cámbialo allí y actualiza el blueprint para que la verificación en SAP busque los mismos objetos.')}</p>
    </div>
  );
}

function SapBlueprintCanvas({ caseData, auth, activities, sapConfig, autoImplEnabled, genModel, transportReq, packageReq, ssCtx, configOps, onTransportCreated, runSignal, existingSlot, checklistSlots, environments = [], enrichEnv = e => e, contextEnvId = null }) {
  const { settings } = ssCtx;
  const caseId = caseData.id;
  const bpKey = 'sap_blueprint';
  // Interface language (English / Spanish) for the texts of this panel.
  const { lang: uiLang } = useT();
  const L = (en, es) => (uiLang === 'es' ? es : en);

  const saved = (settings[bpKey] ?? {})[caseId] ?? {};
  const [objects, setObjects] = useState(saved.objects ?? []);
  const [stopOnError, setStopOnError] = useState(saved.stopOnError ?? true);
  const [running, setRunning] = useState(false);
  const [writeConfirm, setWriteConfirm] = useState(null); // { objects, onConfirm }
  const [runLog, setRunLog] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [checkedIds, setCheckedIds] = useState(new Set());
  const [showModal, setShowModal] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [transportView, setTransportView] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [hoveredId, setHoveredId] = useState(null);
  const containerRef = useRef(null);
  const stopRef = useRef(false);

  // Role-based access
  const userRole = auth?.profile?.role ?? auth?.role ?? '';
  // Settings → Implementation → who may accept coverage gaps.
  const canAcceptGaps = (pa => pa === 'all' || (pa === 'leads' && ['admin', 'manager', 'area_leader', 'project_manager'].includes(userRole)))(implPolicy(settings).coverage_accept ?? 'all');
  const isReadOnly = ['client', 'invited_client'].includes(userRole);
  const isFunctional = ['key_user', 'project_manager', 'internal_consultant'].includes(userRole);
  // Who can write to SAP: Settings → Roles & Perms → "Run SAP implementation".
  const canDevelop = usePermissions(auth).can('run_sap_implementation');

  // Blueprint templates
  const [showTemplates, setShowTemplates] = useState(false);
  const [bpTemplates, setBpTemplates] = useState([]);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [showSaveTemplate, setShowSaveTemplate] = useState(false);

  // Reviewer
  const [reviewerEmail, setReviewerEmail] = useState('');
  const [reviewerUserId, setReviewerUserId] = useState(null);
  const [reviewerName, setReviewerName] = useState('');
  const [reviewerAvatar, setReviewerAvatar] = useState(null);
  const [reviewerInput, setReviewerInput] = useState('');
  const [reviewerLookup, setReviewerLookup] = useState(null); // null | 'searching' | { found, user, isFunctional }
  const reviewerDebounce = useRef(null);
  const [reviewerSaving, setReviewerSaving] = useState(false);
  const [parentConsultant, setParentConsultant] = useState(null);
  const [approvalLinkCopied, setApprovalLinkCopied] = useState(false);
  const [genLinkLoading, setGenLinkLoading] = useState(false);
  const [syncingReviews, setSyncingReviews] = useState(false);
  const [syncedCount, setSyncedCount] = useState(null);

  // NL → Blueprint
  const [showNlModal, setShowNlModal] = useState(false);
  const [nlText, setNlText] = useState('');
  const [nlGenerating, setNlGenerating] = useState(false);

  // AI Suggest from Spec
  const [showSpecPickerModal, setShowSpecPickerModal] = useState(false);
  // Preselected spec: Settings → SAP MCP ADT Policy → Implementation → "Blueprint spec source"
  const _bpSpecDefault = implPolicy(settings).blueprint_spec_source;
  const [bpSpecChoice, setBpSpecChoice] = useState(_bpSpecDefault);
  useEffect(() => { setBpSpecChoice(_bpSpecDefault); }, [_bpSpecDefault]);
  const [bpSpecGenerating, setBpSpecGenerating] = useState(false);

  // Load reviewer info on mount
  useEffect(() => {
    async function loadReviewer() {
      const { data: c } = await supabase
        .from('cases')
        .select('reviewer_email, reviewer_user_id, reviewer_name, parent_case_id')
        .eq('id', caseId)
        .single();
      if (!c) return;
      if (c.reviewer_email) setReviewerEmail(c.reviewer_email);
      if (c.reviewer_user_id) setReviewerUserId(c.reviewer_user_id);
      if (c.reviewer_user_id) {
        const { data: u } = await supabase.from('users').select('full_name, avatar_url').eq('id', c.reviewer_user_id).single();
        if (u?.full_name && !c.reviewer_name) setReviewerName(u.full_name);
        if (u?.avatar_url) setReviewerAvatar(u.avatar_url);
      }
      if (c.reviewer_name) setReviewerName(c.reviewer_name);
      if (c.parent_case_id) {
        const { data: parent } = await supabase
          .from('cases')
          .select('case_assignments(users(full_name, email))')
          .eq('id', c.parent_case_id)
          .single();
        const consultant = parent?.case_assignments?.[0]?.users;
        if (consultant) setParentConsultant(consultant);
      }
    }
    loadReviewer();
  }, [caseId]);

  function handleReviewerInputChange(val) {
    setReviewerInput(val);
    setReviewerLookup(null);
    clearTimeout(reviewerDebounce.current);
    const clean = val.trim().toLowerCase();
    if (!clean.includes('@') || !clean.includes('.')) return;
    reviewerDebounce.current = setTimeout(async () => {
      setReviewerLookup('searching');
      const { data } = await supabase
        .from('users')
        .select('id, full_name, email, role, avatar_url')
        .eq('email', clean)
        .maybeSingle();
      if (!data) { setReviewerLookup({ found: false }); return; }
      const FUNCTIONAL = ['key_user', 'project_manager', 'internal_consultant'];
      setReviewerLookup({ found: true, user: data, isFunctional: FUNCTIONAL.includes(data.role) });
    }, 500);
  }

  async function saveReviewer() {
    const email = reviewerInput.trim().toLowerCase();
    if (!email) return;
    setReviewerSaving(true);
    const userId = (reviewerLookup?.found && reviewerLookup?.isFunctional)
      ? reviewerLookup.user.id
      : null;
    const name = reviewerLookup?.user?.full_name ?? null;
    await supabase.from('cases').update({
      reviewer_email: email,
      reviewer_user_id: userId,
      reviewer_name: name,
    }).eq('id', caseId);
    setReviewerEmail(email);
    setReviewerUserId(userId);
    setReviewerName(reviewerLookup?.user?.full_name ?? '');
    setReviewerAvatar(reviewerLookup?.user?.avatar_url ?? null);

    // Add platform reviewer to case_key_users so they can access the case
    if (userId) {
      const { error: ckuErr } = await supabase.from('case_key_users')
        .upsert(
          { case_id: caseId, user_id: userId, area: 'reviewer' },
          { onConflict: 'case_id,user_id' }
        );
      if (ckuErr) console.warn('case_key_users upsert:', ckuErr.message, ckuErr.details);
    }

    setReviewerInput('');
    setReviewerLookup(null);
    setReviewerSaving(false);
  }

  async function generateApprovalLink() {
    const email = parentConsultant?.email ?? reviewerEmail;
    if (!email) return;
    setGenLinkLoading(true);
    try {
      // Look for any existing request for this case (any status)
      let { data: existing } = await supabase
        .from('approval_requests')
        .select('id, token, status')
        .eq('case_id', caseId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const reviewerMeta = {
        reviewer_email: email,
        reviewer_name: reviewerName || null,
        reviewer_avatar_url: reviewerAvatar || null,
      };

      if (existing && existing.status !== 'pending') {
        // Reactivate it — reset to pending and refresh expiry
        await supabase
          .from('approval_requests')
          .update({
            ...reviewerMeta,
            status: 'pending',
            expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          })
          .eq('id', existing.id);
      } else if (existing) {
        // Update reviewer info in case it changed
        await supabase.from('approval_requests').update(reviewerMeta).eq('id', existing.id);
      }

      if (!existing) {
        const { data: created, error: insErr } = await supabase
          .from('approval_requests')
          .insert({ ...reviewerMeta, case_id: caseId, project_id: caseData.project_id ?? null })
          .select('id, token, status')
          .single();
        if (insErr) { alert('Could not create review link: ' + insErr.message); return; }
        existing = created;
      }

      if (!existing?.token) { alert('Review link generation failed — no token returned.'); return; }

      // Sync all pending_review objects into approval_request_objects
      const pendingObjs = objects.filter(o => o.approval_status === 'pending_review');
      if (pendingObjs.length > 0) {
        await supabase.from('approval_request_objects').upsert(
          pendingObjs.map(o => ({
            approval_request_id: existing.id,
            object_id:          o.id,
            object_name:        o.name,
            object_type:        o.type,
            object_description: o.description ?? null,
            object_phase:       o.phase ?? null,
          })),
          { onConflict: 'approval_request_id,object_id', ignoreDuplicates: false }
        );
      }

      const link = `${window.location.origin}/approve/${existing.token}`;
      await navigator.clipboard.writeText(link);
      setApprovalLinkCopied(true);
      setTimeout(() => setApprovalLinkCopied(false), 2500);
    } catch (e) {
      alert('Review link error: ' + e.message);
    } finally {
      setGenLinkLoading(false);
    }
  }

  async function syncReviews() {
    setSyncingReviews(true);
    setSyncedCount(null);
    const { data: req } = await supabase
      .from('approval_requests')
      .select('id')
      .eq('case_id', caseId)
      .eq('status', 'pending')
      .maybeSingle();
    if (!req) { setSyncingReviews(false); return; }

    const { data: decisions } = await supabase
      .from('approval_request_objects')
      .select('object_id, decision, rejection_reason, decided_at')
      .eq('approval_request_id', req.id)
      .not('decision', 'is', null);

    if (!decisions?.length) { setSyncingReviews(false); setSyncedCount(0); return; }

    let count = 0;
    const next = objects.map(o => {
      const d = decisions.find(d => d.object_id === o.id);
      if (!d) return o;
      count++;
      return { ...o, approval_status: d.decision, approved_by: 'reviewer', approved_at: d.decided_at, rejected_reason: d.rejection_reason ?? o.rejected_reason };
    });
    setObjects(next);
    saveBlueprint(next);
    setSyncedCount(count);
    setSyncingReviews(false);
  }

  async function loadBpTemplates() {
    const { data } = await supabase
      .from('case_templates')
      .select('id, name, description, template_data, created_at')
      .eq('category', 'blueprint')
      .order('created_at', { ascending: false });
    setBpTemplates(data ?? []);
  }

  async function saveAsTemplate() {
    if (!templateName.trim() || objects.length === 0) return;
    setSavingTemplate(true);
    await supabase.from('case_templates').insert({
      name: templateName.trim(),
      category: 'blueprint',
      description: `${objects.length} objects`,
      template_data: { objects: objects.map(o => ({ ...o, status: 'planned', generatedCode: null, appliedAt: null, error: null, approval_status: 'draft', approved_by: null, approved_at: null })) },
      is_global: false,
      created_by: auth?.user?.id ?? null,
    });
    setSavingTemplate(false);
    setTemplateName('');
    setShowSaveTemplate(false);
  }

  async function applyTemplate(tpl) {
    const tplObjects = (tpl.template_data?.objects ?? []).map(o => ({ ...o, id: crypto.randomUUID(), status: 'planned', generatedCode: null, appliedAt: null, error: null, approval_status: 'draft' }));
    const next = [...objects, ...tplObjects];
    setObjects(next);
    await saveBlueprint(next);
    setShowTemplates(false);
  }

  const bpSaveSeq = useRef(0);
  // Writes of this case's blueprint entry run one after another, in the order they were made:
  // two quick updates (e.g. "generated" then "review") must never reach the database reversed.
  const bpWriteChain = useRef(Promise.resolve());
  // The entry as last written by this screen: every write starts from it, so saving the objects never
  // drops the run history or the existing-objects check written just before (and vice versa).
  const bpEntryRef = useRef(null);
  const bpEntry = () => bpEntryRef.current ?? ((ssCtx.settings[bpKey] ?? {})[caseId] ?? {});
  async function bpPut(value) { await ssCtx.setSettingEntry(bpKey, caseId, value); bpEntryRef.current = value; }
  function bpWrite(task) {
    const run = bpWriteChain.current.then(task, task);
    bpWriteChain.current = run.catch(() => {});
    return run;
  }
  function saveBlueprint(newObjects, newStopOnError) {
    newObjects = linkEnhancementCode(newObjects);
    return bpWrite(() => saveBlueprintNow(newObjects, newStopOnError));
  }
  async function saveBlueprintNow(newObjects, newStopOnError) {
    const seq = ++bpSaveSeq.current;
    const value = { ...bpEntry(), objects: newObjects, stopOnError: newStopOnError ?? stopOnError };
    try {
      // A dropped connection ("Load failed" / "Failed to fetch") is retried; a refusal from the database is not.
      for (let attempt = 0; ; attempt++) {
        try { await bpPut(value); break; }
        catch (err) {
          const network = /load failed|failed to fetch|networkerror|network request failed|fetch/i.test(String(err?.message ?? err));
          if (!network || attempt >= 3) throw err;
          if (seq !== bpSaveSeq.current) return;   // a newer save carries the latest objects: never resend an older copy
          await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
        }
      }
    } catch (e) {
      // Refused by the database guard (e.g. approving without being a reviewer).
      alert(`The blueprint was not saved: ${e?.message ?? e}`);
      ssCtx.reload?.();
    }
  }

  // Run history: one record per canvas run, shown in the pipeline's Logs > Run History.
  const runLogRef = useRef([]);
  // Exact prompt sent to the AI for each object in the current run (objId -> entry).
  const runPromptsRef = useRef({});
  const PROMPT_MAX = 20000;
  function notePrompt(obj, entry) {
    const e = { ...entry, prompt: String(entry.prompt ?? '').slice(0, PROMPT_MAX), at: new Date().toISOString() };
    runPromptsRef.current = { ...runPromptsRef.current, [obj.id]: e };
    updateObj(obj.id, { lastPrompt: e });
  }
  const objectsRef = useRef(objects);
  objectsRef.current = objects;
  function recordRun(meta) {
    {
      const prev = objectsRef.current;
      const ids = new Set(meta.objectIds);
      const outcomes = prev.filter(o => ids.has(o.id)).map(o => ({
        id: o.id, name: o.name, type: o.type, status: o.status ?? 'planned',
        error: o.error || null, transport: o.appliedTransport || null, package: o.appliedPackage || null,
        steps: o.sapSteps || null, appliedAt: o.appliedAt || null, hasCode: !!o.generatedCode,
        ...(runPromptsRef.current[o.id] ? { ai: runPromptsRef.current[o.id] } : {}),
      }));
      const cur = bpEntry();
      const runs = [...(cur.runs ?? []), {
        runId: crypto.randomUUID(), runNumber: (cur.runs?.length ?? 0) + 1,
        startedAt: meta.startedAt, finishedAt: new Date().toISOString(),
        transport: meta.transport || null, stoppedReason: meta.stoppedReason || null,
        objects: outcomes, log: runLogRef.current.slice(-200),
      }].slice(-30)
        // Keep the full prompts for the last 10 runs only, so the case record stays small.
        .map((r, i, arr) => i < arr.length - 10
          ? { ...r, objects: (r.objects ?? []).map(o => o.ai ? { ...o, ai: { ...o.ai, prompt: undefined, trimmed: true } } : o) }
          : r);
      bpWrite(() => bpPut({ ...bpEntry(), objects: objectsRef.current, stopOnError, runs })).catch(e => console.warn('[blueprint] save run failed', e?.message));
      notifyRunComplete(runs[runs.length - 1]);
    }
  }

  // "Notify Reviewer on Complete" (pipeline Setup): email the blueprint reviewer and notify managers.
  function notifyRunComplete(run) {
    if (!(ssCtx.settings['sap_impl_setup']?.[caseId]?.notifyOnComplete)) return;
    const objs = run?.objects ?? [];
    if (!objs.length) return;
    const n = st => objs.filter(o => o.status === st).length;
    const notOk = objs.filter(o => !['done', 'manual', 'skipped'].includes(o.status));
    const summary = `${n('done')} done${notOk.length ? `, ${notOk.length} not done` : ''}${run.transport ? ` · transport ${run.transport}` : ''}`;
    const title = `SAP implementation run ${run.runNumber} — ${caseData.title}`;
    const rows = objs.map(o => `<tr><td style="padding:2px 8px;font-family:monospace">${o.name}</td><td style="padding:2px 8px">${o.type}</td><td style="padding:2px 8px">${o.status}${o.error ? ' — ' + String(o.error).replace(/</g, '&lt;').slice(0, 160) : ''}</td></tr>`).join('');
    const html = buildEmailHtml({
      title: 'SAP implementation finished',
      bodyHtml: `<p>Run ${run.runNumber} of <strong>${caseData.title}</strong> finished: ${summary}.</p><table style="border-collapse:collapse;font-size:13px">${rows}</table>`,
      footerNote: 'Sent because "Notify Reviewer on Complete" is on for this case.',
    });
    if (reviewerEmail) sendEmail(reviewerEmail, title, html).catch(() => {});
    if (reviewerUserId) notify(reviewerUserId, 'SAP implementation finished', `${caseData.title}: ${summary}`, 'case_update').catch(() => {});
    notifyManagers('SAP implementation finished', `${caseData.title}: ${summary}`, 'case_update').catch(() => {});
  }

  // Latest updates per object, written synchronously. A run reads dependency statuses and
  // freshly generated definitions from here: the `objects` state captured when the run
  // started never sees the updates made during that run.
  const liveRef = useRef({});
  function liveObj(o) { return o ? { ...o, ...(liveRef.current[o.id] ?? {}) } : o; }
  function updateObj(id, updates) {
    liveRef.current[id] = { ...(liveRef.current[id] ?? {}), ...updates };
    setObjects(prev => {
      const next = prev.map(o => o.id === id ? { ...o, ...updates } : o);
      saveBlueprint(next);
      return next;
    });
  }

  // Before the platform overwrites an object that already exists in SAP: read its current source and keep a
  // copy in the blueprint (sapPrevVersions, newest first, the last keep_prev_versions). Returns false when the
  // write must not go ahead (the current version could not be read and prev_version_on_fail = stop).
  async function keepSapPrevVersion(obj, cfg, newCode) {
    const pol = implPolicy(settings);
    const keep = Math.min(20, Math.floor(implNum(pol, 'keep_prev_versions', 0)));
    if ((!keep && pol.modification_check === 'off') || !newCode || !obj?.name) return true;
    const r = await sapFetchSourceDetail(cfg, ...objSrcRead(obj));
    if (r.notFound) return true;                      // new object: nothing to keep
    if (r.error || r.source == null) {
      if (pol.prev_version_on_fail === 'warn') { addLog(`${obj.name}: ! its current version in SAP could not be read (${r.error ?? 'no source'}) — written without keeping a copy.`, 'warn'); return true; }
      updateObj(obj.id, { status: 'error', error: `Its current version in SAP could not be read (${r.error ?? 'no source'}), so no copy could be kept and it was not written. Check the SAP connection and try again (or set "When the previous version cannot be read" to Warn).` });
      addLog(`${obj.name}: ✗ could not read its current version in SAP (${r.error ?? 'no source'}) — not written, so the previous version is not lost.`, 'error');
      return false;
    }
    const src = String(r.source);
    if (!src.trim()) return true;
    // Changes to existing code: replaced code kept as a comment, added code marked (modification_check)
    // A version the platform wrote itself that never activated (an own draft) is not "existing code" to keep:
    // compare with the version that was in SAP before that draft.
    const _norm = t => String(t ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim();
    const _draft = liveRef.current[obj.id]?.draftBase ?? obj.draftBase;
    const _ownDraft = _draft && _draft.hash === codeHash(_norm(src));
    const _mcBase = (liveRef.current[obj.id]?.rebuildBase ?? obj.rebuildBase)?.source ?? (_ownDraft ? _draft.base : src);
    // Remember what is written now and the version it replaces, in case this write does not activate.
    updateObj(obj.id, { draftBase: { hash: codeHash(_norm(newCode)), base: _ownDraft ? _draft.base : src, at: new Date().toISOString() } });
    if (_ownDraft) addLog(L(`${obj.name}: the version in SAP is the platform's own unactivated draft — changes are checked against the version before it.`, `${obj.name}: la versión en SAP es un borrador propio de la plataforma sin activar — los cambios se comparan con la versión anterior a él.`), 'applying');
    const _mc = modificationCheck(_mcBase, newCode, pol, modificationVals(pol, { caseData, transport: obj.transport || transportReq || '', user: auth?.profile?.full_name ?? '' }));
    if (_mc.problems.length && codeHash(_mcBase) !== codeHash(newCode)) {
      const _txt = modificationProblemText(_mc.problems);
      if (pol.modification_check === 'block') {
        updateObj(obj.id, { status: 'error', error: `Changes to existing code: ${_txt}. Not written — regenerate it (the rules are in the prompt) or set "Check of changes to existing code" to Warn.` });
        addLog(`${obj.name}: ✗ changes to existing code: ${_txt} — not written.`, 'error');
        return false;
      }
      addLog(`${obj.name}: ! changes to existing code: ${_txt}.`, 'warn');
    }
    const hash = codeHash(src);
    if (hash === codeHash(newCode)) return true;      // SAP already has this code
    const prev = (liveRef.current[obj.id]?.sapPrevVersions ?? obj.sapPrevVersions ?? []);
    if (prev[0]?.hash === hash) return true;          // this version is already kept
    const max = Math.floor(implNum(pol, 'prev_version_max_chars', 1000));
    const entry = { at: new Date().toISOString(), by: auth?.profile?.full_name ?? auth?.user?.email ?? null,
      env: cfg?.name ?? null, transport: obj.appliedTransport ?? obj.transport ?? null, hash, chars: src.length,
      truncated: src.length > max, source: src.slice(0, max) };
    if (!keep) return true;
    updateObj(obj.id, { sapPrevVersions: [entry, ...prev].slice(0, keep) });
    addLog(`${obj.name}: previous version in SAP kept (${src.length} characters) before writing.`, 'info');
    return true;
  }

  function submitForReview(id) {
    updateObj(id, { approval_status: 'pending_review' });
  }

  function approveObj(id) {
    updateObj(id, { approval_status: 'approved', approved_by: auth?.user?.id, approved_at: new Date().toISOString() });
  }

  function rejectObj(id, reason = '') {
    updateObj(id, { approval_status: 'rejected', rejected_reason: reason, approved_by: auth?.user?.id, approved_at: new Date().toISOString() });
  }

  function addLog(msg, status) {
    const entry = { msg, status, ts: new Date().toLocaleTimeString() };
    runLogRef.current = [...runLogRef.current, entry];
    setRunLog(p => [...p, entry]);
  }


  function handleAiSuggest() {
    setShowSpecPickerModal(true);
  }

  async function handleAiSuggestFromSpec() {
    const prevAiObjs = objects.filter(o => o.aiSuggested);
    const legacyObjs = objects.filter(o => !o.aiSuggested);
    // Objects already worked on (generated / written in SAP): an object the new spec keeps keeps its status and code
    // (matched by name); one it no longer uses stays in the list, skipped and marked for cleanup.
    // (skipped objects were never built; the package of the case is kept even when the new list does not name it.)
    const isPackageObj = o => o?.type === 'package' || blueprintObjectRule(o?.name, o?.type)?.kind === 'package' || /^TRANSPORT_PKG_/i.test(o?.name ?? '')
      || String(o?.name ?? '').toUpperCase() === String(packageReq ?? '').toUpperCase();
    const worked = objects.filter(o => !o.obsolete && o.status !== 'skipped' && !isPackageObj(o) && (o.status !== 'planned' || o.generatedCode || o.appliedAt));
    if (worked.length > 0) {
      if (!window.confirm(`El blueprint tiene ${worked.length} objeto(s) ya trabajados (generados o escritos en SAP). Se actualizará con la spec: los que la spec mantiene conservan su estado y código; los que ya no usa quedan marcados "Limpieza" para eliminarlos antes del transporte. ¿Continuar?`)) return;
    } else if (objects.length > 0) {
      const edited = objects.filter(o => o.status !== 'planned' || o.generatedCode);
      let msg;
      if (prevAiObjs.length > 0) {
        msg = edited.length > 0
          ? `Replace ${prevAiObjs.length} AI-suggested objects (${edited.length} modified)? Manually added objects will be kept.`
          : `Replace ${prevAiObjs.length} AI-suggested objects with a new set? Manually added objects will be kept.`;
      } else {
        msg = edited.length > 0
          ? `The blueprint has ${legacyObjs.length} existing objects (${edited.length} modified). Regenerate will replace all of them. Continue?`
          : `The blueprint has ${legacyObjs.length} existing objects. Regenerate will replace all of them. Continue?`;
      }
      if (!window.confirm(msg)) return;
    }

    setBpSpecGenerating(true);
    try {
      // Fetch spec content from case_specifications
      const { data: specRow } = await supabase
        .from('case_specifications')
        .select('notes')
        .eq('case_id', caseData.id)
        .order('created_at', { ascending: false }).limit(1)
        .maybeSingle();
      const notes = specRow?.notes ? JSON.parse(specRow.notes) : {};
      const _implPol = implPolicy(settings);
      // 'approved' = the spec signed off / sent to the customer, falling back C → A → B → D
      // (same rule as the development plan, src/lib/devPlanBase.js).
      const _specKey = bpSpecChoice === 'approved'
        ? (pickPlanSpec(specRow, { dev_plan_settings: { base: 'approved', fallback: ['c', 'a', 'b', 'd'], full_spec: true } })?.key ?? 'a')
        : bpSpecChoice;
      const specContent = notes[`spec${_specKey.toUpperCase()}`] ?? '';

      // Fetch prototype doc if it exists
      const { data: protoDocs } = await supabase
        .from('case_documents')
        .select('name, file_url')
        .eq('case_id', caseData.id)
        .ilike('note', '%Prototype%')
        .limit(1);
      const hasPrototype = (protoDocs?.length ?? 0) > 0;

      const specLabel = { a: 'ABAP Custom Development', b: 'Standard SAP', c: 'Customer Proposal', d: 'Client Specification' }[_specKey] ?? _specKey.toUpperCase();

      const contextSection = specContent
        ? `\n\n## Functional/Technical Specification (${specLabel})\n${specContent.slice(0, implNum(_implPol, 'blueprint_spec_chars', 1))}`
        : `\nCase: ${caseData.title}\nDescription: ${caseData.description ?? ''}\nSAP Module: ${caseData.area_sap ?? 'general'}\nActivities: ${activities.slice(0, 15).map(a => a.title).join(', ')}`;

      const workedNote = worked.length ? `\n\nOBJECTS ALREADY BUILT FOR THIS CASE (previous blueprint; some are already in SAP):\n${worked.map(o => `- ${o.name} (${o.type}, ${o.status})`).join('\n')}\nIf the specification keeps one of them (Action Reuse or Modify), use EXACTLY the same name. Do NOT include the objects the specification marks to remove (Action Remove / Eliminar) nor the ones the new solution does not use: the platform marks them for cleanup.` : '';
      const protoNote = hasPrototype ? '\n\nNote: A UI prototype has also been generated for this case — factor that into the UI/Fiori objects if relevant.' : '';

      const prompt = `You are an SAP architect. Based on the specification below, identify ALL SAP objects needed to implement this case — both custom ABAP development AND SPRO/IMG customizing configuration.${contextSection}${workedNote}${protoNote}

Include BOTH:
1. ABAP development objects (programs, classes, BAdIs, tables, etc.)
2. Customizing/SPRO objects (type "config") — any IMG setting, movement type, account key, payment term, plant config, etc.

For config objects: use a short uppercase descriptor as name (e.g. MT_901, PAYMENT_TERMS_30D). Include the source entry to copy from in the description if applicable.

Return ONLY a valid JSON array (no markdown, no explanation). Each object must have:
- name: string
- type: one of [${Object.keys(BP_TYPES).join(', ')}]
- phase: one of [config, dictionary, development, integration, enhancement, ui]
- description: string
- aiCapable: boolean (always false for type "config")
- dependsOn: array of names of other objects in this list this depends on

Suggest ${implNum(_implPol, 'blueprint_min_objects', 1)}-${implNum(_implPol, 'blueprint_max_objects', 1)} objects covering the full scope.${BLUEPRINT_SCOPE_RULES}${stagePromptExtras(settings, 'blueprint')}`;

      const _bpStage = pipelineStage(settings, 'blueprint');
      const _bpIsAdt = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(sapConfig?.mcp_type);
      const _bpMcp = _bpStage.use_mcp && !_bpIsAdt && sapConfig ? await buildSapMcpConfig(sapConfig, sapConfig?.mcp_server_url?.trim() || settings['sap_mcp_server_url'] || '').catch(() => undefined) : undefined;
      const resp = await callClaude({ feature: 'blueprint', 
        model: genModel,
        system: 'You are an expert SAP architect. Return only valid JSON arrays, no markdown.',
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        ...(_bpMcp?.length ? { mcp_servers: _bpMcp } : {}),
        max_tokens: implNum(_implPol, 'blueprint_max_tokens', 256),
      });
      const raw = typeof resp === 'string' ? resp : (resp.content?.[0]?.text ?? '');
      const parsed = JSON.parse(raw.replace(/```json?/g, '').replace(/```/g, '').trim());
      const _bpStoredPP = settings['mcp_adt_pipeline_policy'] ?? {};
      const _bpObjTypes = { ...MCP_ADT_PIPELINE_POLICY_DEFAULTS.object_types, ...(_bpStoredPP.object_types ?? {}) };
      const nameToId = {};
      const byName = new Map(worked.map(o => [String(o.name).toUpperCase(), o]));
      const newObjs = parsed.map((item, i) => {
        const prev = byName.get(String(item.name ?? '').toUpperCase());
        const id = prev?.id ?? crypto.randomUUID();
        nameToId[item.name] = id;
        const _resolvedType = BP_TYPES[item.type] ? item.type : 'program';
        const _objMode = _bpObjTypes[_resolvedType] ?? (item.aiCapable ? 'ai-generate' : 'manual');
        const _rule = blueprintObjectRule(item.name, _resolvedType, resolveAbapStandards(settings, caseData.client_id, caseData.project_id, caseData.id)?.namespacePrefix);
        return {
          id,
          name: item.name,
          type: _resolvedType,
          phase: (item.phase && BP_PHASES.some(p => p.id === item.phase)) ? item.phase : (BP_TYPES[_resolvedType]?.phase ?? 'development'),
          description: (_rule?.prefix ?? '') + (item.description ?? ''),
          ...(/^\s*\[(modificar existente|modify existing)/i.test(item.description ?? '') ? { existingInSap: true } : {}),
          aiCapable: _rule ? _rule.aiCapable : _objMode !== 'manual',
          dependsOn: [],
          order: i + 1,
          status: _rule?.status ?? 'planned',
          error: null,
          transport: transportReq ?? '',
          generatedCode: null,
          appliedAt: null,
          aiSuggested: true,
          // Kept by the new spec: same object, with its status, code and history.
          ...(prev ? { ...prev, phase: (item.phase && BP_PHASES.some(p => p.id === item.phase)) ? item.phase : prev.phase,
                       description: (_rule?.prefix ?? '') + (item.description ?? prev.description ?? ''), order: i + 1, dependsOn: [], aiSuggested: true,
                       // What the new spec asks of the object changed: its code from the previous spec is not proposed again;
                       // it is generated anew (from the version in SAP when it was already written).
                       ...((_rule?.prefix ?? '') + (item.description ?? '') !== (prev.description ?? '') && ['review', 'generated', 'done', 'error', 'inactive', 'unverified'].includes(prev.status)
                         ? { status: 'planned', generatedCode: null, error: null, specChangedAt: new Date().toISOString(), prevSpecStatus: prev.status } : {}) } : {}),
        };
      });
      parsed.forEach((item, i) => {
        if (item.dependsOn?.length) {
          newObjs[i].dependsOn = item.dependsOn.map(n => nameToId[n]).filter(Boolean);
        }
      });
      const usedIds = new Set(newObjs.map(o => o.id));
      const today = new Date().toISOString().slice(0, 10);
      // Built before but not in the new spec: kept, skipped and marked for cleanup.
      const cleanup = worked.filter(o => !usedIds.has(o.id)).map(o => ({ ...o, obsolete: true, prevStatus: o.status, status: 'skipped',
        description: `[Limpieza] No forma parte de la solución de la spec actualizada (${today}): eliminarlo de SAP o sacarlo de la orden antes del transporte. ${String(o.description ?? '').replace(/^\[Limpieza\][^.]*\.[^.]*\.\s*/, '')}` }));
      // Objects the spec marks "Remove" that the previous blueprint did not have (created outside the platform):
      // added for cleanup too, so the list of what to take out before the transport is complete.
      const knownNames = new Set([...newObjs, ...cleanup, ...objects].map(o => String(o.name).toUpperCase()));
      const specRemoved = readSpecObjects(specContent).objects.filter(o => o.action === 'remove' && /^[A-Z0-9_/]+$/i.test(o.name) && !knownNames.has(String(o.name).toUpperCase()))
        .map((o, i) => ({ id: crypto.randomUUID(), name: o.name, type: BP_TYPES[o.type] ? o.type : (/class|clase/i.test(o.type) ? 'class' : /badi|enho/i.test(o.type) ? 'badi' : 'config'),
          phase: 'development', description: `[Limpieza] La spec actualizada (${today}) lo marca para eliminar: eliminarlo de SAP o sacarlo de la orden antes del transporte. ${o.description ?? ''}`.trim(),
          aiCapable: false, dependsOn: [], order: newObjs.length + cleanup.length + i + 1, status: 'skipped', obsolete: true, prevStatus: 'external',
          error: null, transport: transportReq ?? '', generatedCode: null, appliedAt: null, aiSuggested: true }));
      // Packages and objects already skipped keep their place untouched.
      const keptAsIs = objects.filter(o => !usedIds.has(o.id) && (isPackageObj(o) || o.status === 'skipped') && !o.obsolete);
      const kept = (prevAiObjs.length > 0 ? objects.filter(o => !o.aiSuggested) : []).filter(o => !usedIds.has(o.id) && !cleanup.some(c => c.id === o.id) && !keptAsIs.some(k => k.id === o.id));
      const next = [...newObjs, ...cleanup, ...specRemoved, ...keptAsIs, ...kept];
      setObjects(next);
      await saveBlueprint(next);
      setShowSpecPickerModal(false);
    } catch (e) {
      alert('AI suggest failed: ' + e.message);
    } finally {
      setBpSpecGenerating(false);
    }
  }

  async function handleNlGenerate() {
    if (!nlText.trim()) return;
    setNlGenerating(true);
    const _implPol = implPolicy(settings);
    const prompt = `You are an SAP architect. Based on this description, generate a complete set of SAP implementation objects needed.

Description: ${nlText}
SAP Module context: ${caseData.area_sap ?? 'general'}

Return ONLY a valid JSON array (no markdown, no explanation). Each object must have:
- name: string (short uppercase identifier, e.g. ZMM_PROC_REPORT, MT_901, PAYMENT_TERMS_30D)
- type: one of [${Object.keys(BP_TYPES).join(', ')}]
- phase: one of [config, dictionary, development, integration, enhancement, ui]
- description: string
- aiCapable: boolean (always false for type "config")
- dependsOn: array of names of other objects in this list this depends on

Suggest ${implNum(_implPol, 'blueprint_min_objects', 1)}-${implNum(_implPol, 'blueprint_max_objects', 1)} objects covering the full scope of the described solution.${BLUEPRINT_SCOPE_RULES}${stagePromptExtras(settings, 'blueprint')}`;
    try {
      const _nlStage = pipelineStage(settings, 'blueprint');
      const _nlIsAdt = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(sapConfig?.mcp_type);
      const _nlMcp = _nlStage.use_mcp && !_nlIsAdt && sapConfig ? await buildSapMcpConfig(sapConfig, sapConfig?.mcp_server_url?.trim() || settings['sap_mcp_server_url'] || '').catch(() => undefined) : undefined;
      const resp = await callClaude({ feature: 'blueprint', 
        model: genModel,
        system: 'You are an expert SAP architect. Return only valid JSON arrays, no markdown.',
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        ...(_nlMcp?.length ? { mcp_servers: _nlMcp } : {}),
        max_tokens: implNum(_implPol, 'blueprint_max_tokens', 256),
      });
      const raw = typeof resp === 'string' ? resp : (resp.content?.[0]?.text ?? '');
      const parsed = JSON.parse(raw.replace(/```json?/g, '').replace(/```/g, '').trim());
      const _nlStoredPP = settings['mcp_adt_pipeline_policy'] ?? {};
      const _nlObjTypes = { ...MCP_ADT_PIPELINE_POLICY_DEFAULTS.object_types, ...(_nlStoredPP.object_types ?? {}) };
      const nameToId = {};
      const newObjs = parsed.map((item, i) => {
        const id = crypto.randomUUID();
        nameToId[item.name] = id;
        const _resolvedType = BP_TYPES[item.type] ? item.type : 'program';
        const _objMode = _nlObjTypes[_resolvedType] ?? (item.aiCapable ? 'ai-generate' : 'manual');
        const _rule = blueprintObjectRule(item.name, _resolvedType, resolveAbapStandards(settings, caseData.client_id, caseData.project_id, caseData.id)?.namespacePrefix);
        return {
          id,
          name: item.name,
          type: _resolvedType,
          phase: (item.phase && BP_PHASES.some(p => p.id === item.phase)) ? item.phase : (BP_TYPES[_resolvedType]?.phase ?? 'development'),
          description: (_rule?.prefix ?? '') + (item.description ?? ''),
          ...(/^\s*\[(modificar existente|modify existing)/i.test(item.description ?? '') ? { existingInSap: true } : {}),
          aiCapable: _rule ? _rule.aiCapable : _objMode !== 'manual',
          dependsOn: [],
          order: i + 1,
          status: _rule?.status ?? 'planned',
          error: null,
          transport: transportReq ?? '',
          generatedCode: null,
          appliedAt: null,
          aiSuggested: true,
        };
      });
      parsed.forEach((item, i) => {
        if (item.dependsOn?.length) {
          newObjs[i].dependsOn = item.dependsOn.map(n => nameToId[n]).filter(Boolean);
        }
      });
      const prevAiObjs = objects.filter(o => o.aiSuggested);
      const kept = prevAiObjs.length > 0 ? objects.filter(o => !o.aiSuggested) : [];
      const next = [...newObjs, ...kept];
      setObjects(next);
      await saveBlueprint(next);
      setShowNlModal(false);
      setNlText('');
    } catch (e) {
      alert('Generation failed: ' + e.message);
    } finally {
      setNlGenerating(false);
    }
  }

  // ── Coverage check: generated code against what was requested ──
  const [coverageRunning, setCoverageRunning] = useState(() => new Set());
  async function runCoverageCheck(objIn) {
    const o = liveObj(objectsRef.current.find(x => x.id === objIn.id) ?? objIn);
    if (!o?.generatedCode) return null;
    const pol = implPolicy(settings);
    setCoverageRunning(p => new Set(p).add(o.id));
    addLog(L(`${o.name}: checking the coverage of the generated code…`, `${o.name}: verificando la cobertura del código generado…`), 'generating');
    try {
      // In-scope requirements of the case (spec checklist), so the check is against what the customer asked.
      let reqs = [];
      try {
        const { data } = await supabase.from('case_specifications').select('notes').eq('case_id', caseData.id)
          .order('created_at', { ascending: false }).limit(1).maybeSingle();
        const notes = data?.notes ? (typeof data.notes === 'string' ? JSON.parse(data.notes) : data.notes) : {};
        reqs = (Array.isArray(notes?.requirements) ? notes.requirements : []).filter(r => !r.outOfScope).slice(0, 60);
      } catch { /* no checklist */ }
      const _justify = pol.change_justification !== 'off' && o.reviewSource != null && String(o.reviewSource).trim() !== '';
      const _cons = consumersOf(o, objectsRef.current.map(liveObj));
      const _facts = o.reviewSource != null ? verifiedFactsFor(o, settings, caseData.id) : [];
      const others = objectsRef.current.map(liveObj).filter(x => x.id !== o.id && x.status !== 'skipped')
        .map(x => `- ${x.name} (${BP_TYPES[x.type]?.label ?? x.type})`).join('\n');
      const prompt = `Check whether the GENERATED ABAP CODE of one object covers what was requested for it, BEFORE it is written to SAP. Be strict and concrete; do not rewrite the code.

OBJECT: ${o.name} (${BP_TYPES[o.type]?.label ?? o.type})
WHAT THIS OBJECT MUST DO (blueprint description, from the approved spec and the compiled context):
${o.description ?? ''}
${o.reviewNotesAll ? `\nREVIEWER NOTES (decisions taken in the review — they prevail over the description and the requirements where they differ: a point the notes decided differently is "covered" when the code follows the notes):\n${o.reviewNotesAll}\n` : ''}
OTHER OBJECTS OF THE SOLUTION (requirements that belong to them are "other_object", not gaps of this code):
${others || '(none)'}
${reqs.length ? `\nCASE REQUIREMENTS (in scope):\n${reqs.map(r => `${r.id}: ${String(r.text ?? '').replace(/\s+/g, ' ').slice(0, 400)}`).join('\n')}\n` : ''}
${o.interfaceContext ? `\nINTERFACE AND TYPE DEFINITIONS READ FROM SAP (authoritative: a component, type or table key that appears here exists — do not report it as a compile risk):\n${o.interfaceContext}\n` : ''}
${_justify ? `\nCURRENT VERSION IN SAP (the code is a revision of it):\n${String(o.reviewSource).slice(0, 30000)}\n` : ''}${_cons.length ? `\nOBJECTS THAT USE ${o.name} (what they call must be in the PUBLIC SECTION):\n${_cons.map(x => `- ${x.name}: ${String(x.description ?? '').replace(/\s+/g, ' ').slice(0, 400)}`).join('\n')}\n` : ''}${_facts.length ? `\nVERIFIED FACTS (true in the system; logic that they confirm must not change unless the description asks):\n${_facts.join('\n')}\n` : ''}
GENERATED CODE:
${String(o.generatedCode).slice(0, 30000)}

List each point this object is responsible for — the points of its description and reviewer notes, and the case requirements that apply to it — with its status:
covered (the code does it; cite the method or statement), partial (say what is missing), missing, other_object (another object of the solution does it; name it), pending_decision (depends on an open customer decision).
Points that are NOT done by code — documentation, approvals or minutes (actas), Code Inspector, tests, customizing, transport or cleanup of other objects — are "other_object" (name who does it), never partial or missing for this code. A requirement whose wording was replaced by the reviewer notes or by facts verified in SAP (e.g. field names seen in the debugger) is judged against the notes / facts. Exceptions or dumps are only a risk when the called method can actually raise them.
Also list RISKS in the code: compile risks (names or fields that may not exist — but remember ABAP call syntax: a method's EXPORTING parameter is received in the call with IMPORTING, its IMPORTING parameter is passed with EXPORTING; that is correct, not an error), behaviour different from the description, data truncation, performance (reads inside loops without cache).
Answer ONLY with this JSON (texts in the language of the description):
{"verdict":"ok"|"gaps","summary":"one or two sentences","items":[{"ref":"REQ-xx or D1, D2… for description points or N1… for notes","point":"what is required","status":"covered"|"partial"|"missing"|"other_object"|"pending_decision","evidence":"where / what is missing"}],"risks":["…"]}
verdict = ok only when no item is partial or missing.${_justify ? `
ALSO compare the generated code with the CURRENT VERSION IN SAP and add to the JSON:
"changes":[{"where":"method / section","what":"what changed","why":"D1 / N1 / REQ-xx it implements, or \\"none\\"","basis":"spec"|"note"|"none"}] — one entry per block that really changed (never list a block without changes); basis "none" when no point of the description or notes asks for it.
"deviations":["logic changed without being asked: e.g. a SELECT that now reads another view or other fields, a condition or derivation order that changed, a verified fact contradicted"],
"leftovers":["what the change left behind or forgot: interfaces no longer used (e.g. IF_BADI_INTERFACE when the object is no longer a BAdI implementation), a header / description that no longer matches, dead methods or variables, a method another object calls that is not PUBLIC"]
Header comments, the change marks of the modification rules, formatting and removing (or commenting out) debugging statements (BREAK, BREAK-POINT) are not deviations; code COMMENTED OUT following the modification rules (old lines kept as comments with their mark) is not a leftover — report it only when it is still active.` : ''}`;
      const resp = await callClaude({
        feature: 'sap_implementation', model: pol.implementation_model || genModel,
        system: 'You are a senior SAP ABAP reviewer. You check generated code against its requirements before it is written to SAP. Answer only with JSON.',
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        max_tokens: implNum(pol, 'coverage_max_tokens', 1000),
      });
      const text = typeof resp === 'string' ? resp : (resp?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n');
      const m = text.match(/\{[\s\S]*"items"[\s\S]*\}/);
      let out = null;
      try { out = m ? JSON.parse(m[0]) : null; } catch { out = null; }
      if (!out) throw new Error(L('the answer could not be read', 'no se pudo leer la respuesta'));
      const ST = ['covered', 'partial', 'missing', 'other_object', 'pending_decision'];
      const items = (Array.isArray(out.items) ? out.items : []).slice(0, 40).map(x => ({
        ref: String(x.ref ?? '').slice(0, 20), point: String(x.point ?? '').slice(0, 300),
        status: ST.includes(x.status) ? x.status : 'partial', evidence: String(x.evidence ?? '').slice(0, 400) }));
      const gaps = items.filter(x => x.status === 'partial' || x.status === 'missing').length;
      const strs = (v, n, len) => (Array.isArray(v) ? v : []).slice(0, n).map(r => String(r).slice(0, len)).filter(Boolean);
      const changes = _justify ? (Array.isArray(out.changes) ? out.changes : []).filter(x => !/^(sin cambios|no changes?|unchanged)\b/i.test(String(x.what ?? '').trim()) && !/\bBREAK(-POINT)?\b/i.test(String(x.what ?? ''))).slice(0, 30).map(x => ({
        where: String(x.where ?? '').slice(0, 120), what: String(x.what ?? '').slice(0, 300), why: String(x.why ?? '').slice(0, 200),
        basis: ['spec', 'note', 'none'].includes(x.basis) ? x.basis : 'none' })) : [];
      const deviations = _justify ? strs(out.deviations, 12, 400).filter(d => !/\bBREAK(-POINT)?\b/i.test(d)) : [];
      const leftovers = _justify ? strs(out.leftovers, 12, 400) : [];
      const coverage = { at: new Date().toISOString(), codeHash: codeHash(o.generatedCode), verdict: gaps ? 'gaps' : 'ok',
        summary: String(out.summary ?? '').slice(0, 500), items, risks: (Array.isArray(out.risks) ? out.risks : []).slice(0, 10).map(r => String(r).slice(0, 300)),
        justified: _justify, changes, deviations, leftovers };
      updateObj(o.id, { coverage });
      const _unjust = changes.filter(c => c.basis === 'none').length;
      if (deviations.length || _unjust || leftovers.length) addLog(L(`${o.name}: ⚠ changes against SAP — ${deviations.length} deviation(s), ${_unjust} change(s) without a basis, ${leftovers.length} leftover(s).`, `${o.name}: ⚠ cambios frente a SAP — ${deviations.length} desviación(es), ${_unjust} cambio(s) sin respaldo, ${leftovers.length} pendiente(s) por limpiar.`), 'warn');
      addLog(gaps
        ? L(`${o.name}: ⚠ coverage — ${gaps} point(s) partial or missing. Review them before writing.`, `${o.name}: ⚠ cobertura — ${gaps} punto(s) parciales o faltantes. Revísalos antes de escribir.`)
        : L(`${o.name}: ✓ coverage — every point of the object is covered.`, `${o.name}: ✓ cobertura — todos los puntos del objeto están cubiertos.`), gaps ? 'warn' : 'done');
      return coverage;
    } catch (e) {
      const coverage = { at: new Date().toISOString(), codeHash: codeHash(o.generatedCode), verdict: 'error', summary: String(e?.message ?? e).slice(0, 300), items: [], risks: [] };
      updateObj(o.id, { coverage });
      addLog(L(`${o.name}: coverage check failed — ${coverage.summary}`, `${o.name}: la verificación de cobertura falló — ${coverage.summary}`), 'warn');
      return coverage;
    } finally {
      setCoverageRunning(p => { const n = new Set(p); n.delete(o.id); return n; });
    }
  }
  // Result of the ABAP language version step of a write (Clean Core exception → Standard ABAP).
  // Cleanup objects (obsolete: a previous solution to remove before the transport): one read-only check in SAP
  // for all of them — does each one still exist (TADIR) and in which request of the case is it (E071).
  const [cleanupRunning, setCleanupRunning] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  // "Remove in SAP" of a cleanup object (Settings → Implementation → Remove cleanup objects in SAP).
  // confirmed: a queued job (the admin confirmed it when queuing it) — no prompt. Returns true when removed.
  async function deleteFromSap(o, { confirmed = false } = {}) {
    if (!sapConfig?.host || !autoImplEnabled) return false;
    if (isProtectedSapEnv(sapConfig)) { if (!confirmed) alert(L('This is a QA / production system: the platform never removes objects there.', 'Es un sistema de QA / producción: la plataforma nunca elimina objetos ahí.')); return false; }
    if (!confirmed) {
    const typed = window.prompt(L(`Removing ${o.name} in SAP (${sapConfig.name ?? sapConfig.host}) cannot be undone. A copy of its source is kept in the blueprint. Type the object name to confirm:`, `Eliminar ${o.name} en SAP (${sapConfig.name ?? sapConfig.host}) no tiene vuelta atrás. Se guarda una copia de su código en el blueprint. Escribe el nombre del objeto para confirmar:`), '');
    if (typed == null) return;
    if (typed.trim().toUpperCase() !== String(o.name).toUpperCase()) { alert(L('The name does not match — nothing was removed.', 'El nombre no coincide — no se eliminó nada.')); return false; }
    }
    setDeletingId(o.id);
    let removed = false;
    addLog(L(`${o.name}: removing it in SAP (checks: customer object, case package, not used by other objects)…`, `${o.name}: eliminando en SAP (comprobaciones: objeto de cliente, paquete del caso, no usado por otros objetos)…`), 'applying');
    try {
      const _isAdt = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(sapConfig?.mcp_type);
      const _base = _isAdt ? String(await sapVerifyMcpUrl() || '').replace(/\/mcp\/?$/, '').replace(/\/$/, '') : '';
      const _cfg = _base ? { ...sapConfig, proxyUrl: `${_base}/sap-proxy` } : sapConfig;
      const r = await sapWriteSourceDetail(_cfg, o.type, o.name, '', transportReq || undefined, packageReq || undefined, undefined,
        { ...SAP_ADT_WRITE_POLICY_DEFAULTS, ...(ssCtx.settings['sap_adt_write_policy'] ?? {}) }, { ...SAP_ADT_CAPABILITIES_DEFAULTS, ...(ssCtx.settings['sap_adt_capabilities'] ?? {}) },
        ssCtx.settings['sap_adt_object_map'] ?? {}, { ...implWriteOpts(ssCtx.settings), caseId: caseData.id, deleteObject: true, allowBopf: implPolicy(settings).cleanup_delete_bopf === 'on' });
      if (r?.ok) {
        if (r.alreadyGone) addLog(L(`${o.name}: ✓ it was no longer in SAP.`, `${o.name}: ✓ ya no estaba en SAP.`), 'done');
        else {
          if (r.experimental) addLog(L(`${o.name}: BOPF object removed with the experimental generic ADT removal — check its determinations and classes in the removal check.`, `${o.name}: objeto BOPF eliminado con el borrado genérico experimental de ADT — revisa sus determinaciones y clases en la verificación de eliminación.`), 'warn');
          addLog(L(`${o.name}: ✓ removed in SAP (${r.type ?? ''}${r.transport ? `, request ${r.transport}` : ''}).`, `${o.name}: ✓ eliminado en SAP (${r.type ?? ''}${r.transport ? `, orden ${r.transport}` : ''}).`), 'done');
          logLockedTransport(o, r);
          if (r.transport) recordCaseTransport(caseData.id, r.transport, o.name, o.type);
        }
        updateObj(o.id, { removedInSap: { at: new Date().toISOString(), by: auth?.profile?.full_name ?? null, transport: r.transport ?? null, type: r.type ?? null, alreadyGone: !!r.alreadyGone, backup: r.backup ?? null } });
        removed = true;
        if (!confirmed) await verifyCleanup();
      } else {
        addLog(L(`${o.name}: ✗ not removed — ${r?.error ?? 'unknown error'}`, `${o.name}: ✗ no se eliminó — ${r?.error ?? 'error desconocido'}`), 'error');
      }
    } catch (e) {
      addLog(L(`${o.name}: ✗ not removed — ${e?.message ?? e}`, `${o.name}: ✗ no se eliminó — ${e?.message ?? e}`), 'error');
    } finally { setDeletingId(null); }
    return removed;
  }
  async function verifyCleanup() {
    const objs = objectsRef.current.map(liveObj).filter(x => x.obsolete);
    if (!objs.length) return;
    setCleanupRunning(true);
    addLog(L(`Checking in SAP whether the ${objs.length} cleanup object(s) were removed…`, `Verificando en SAP si se eliminaron los ${objs.length} objeto(s) de limpieza…`), 'generating');
    try {
      const url = String(await sapVerifyMcpUrl() || '').replace(/\/mcp\/?$/, '').replace(/\/$/, '');
      const isAdt = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(sapConfig?.mcp_type);
      const cfg = { ...sapConfig, ...(isAdt ? { adt_mcp_url: url } : {}), proxyUrl: sapConfig.proxyUrl || sapConfig._vpnProxyUrl || '' };
      const mcp = url ? await buildSapMcpConfig(cfg, url) : undefined;
      if (!mcp?.length) throw new Error(L('No SAP MCP connection is available for this environment.', 'No hay conexión SAP MCP para este ambiente.'));
      let trs = [];
      try { const { data } = await supabase.from('case_transport_requests').select('request_number').eq('case_id', caseData.id); trs = (data ?? []).map(r => r.request_number); } catch { /* none */ }
      const prompt = `Check in the live SAP system, with READ-ONLY tools only (runQuery / tableContents / searchObject; at most 10 tool calls; never change anything), whether these objects of a previous solution were REMOVED before the transport.
OBJECTS (name | blueprint type):
${objs.map(x => `${x.name} | ${x.type}`).join('\n')}
${trs.length ? `TRANSPORT REQUESTS OF THE CASE: ${trs.join(', ')} (and their tasks: E070-STRKORR)` : ''}
For each object decide whether it still EXISTS as a working object — "yes", "no" or "unknown":
- TADIR (PGMID R3TR, any OBJECT type: CLAS, ENHO, BOBX, …): read also DELFLAG. A row with DELFLAG = 'X' is an object DELETED and waiting for its transport: that is "no".
- Confirm with the definition of its type: classes SEOCLASS (CLSNAME), enhancement implementations ENHHEADER (ENHNAME, VERSION 'A'), BOPF business objects / enhancements /BOBF/OBM_BO (NAME) — not there = "no".
- A deletion recorded in a request is normal (E071 keeps an entry for the deletion).
And is it in one of the case's requests or their tasks (E071, OBJ_NAME) — the request number or empty. Prefer ONE query per table for all names.
Answer ONLY with JSON: {"summary":"one sentence","items":[{"name":"","type":"","exists":"yes"|"no"|"unknown","transport":"","evidence":""}]}`;
      const resp = await callClaude({ feature: 'sap_implementation', model: implPolicy(settings).implementation_model || genModel,
        system: 'You are an SAP consultant who checks, with read-only tools, whether obsolete development objects were removed. Answer only with JSON.',
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }], max_tokens: 4000, mcp_servers: mcp });
      const text = typeof resp === 'string' ? resp : (resp?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n');
      const m = text.match(/\{[\s\S]*"items"[\s\S]*\}/);
      let out = null; try { out = m ? JSON.parse(m[0]) : null; } catch { out = null; }
      if (!out) throw new Error(L('the answer could not be read', 'no se pudo leer la respuesta'));
      const at = new Date().toISOString();
      const items = (Array.isArray(out.items) ? out.items : []).map(x => ({ name: String(x.name ?? '').toUpperCase(), type: String(x.type ?? ''), exists: ['yes', 'no', 'unknown'].includes(x.exists) ? x.exists : 'unknown', transport: String(x.transport ?? '').trim(), evidence: String(x.evidence ?? '').slice(0, 300) }));
      let left = 0;
      for (const o of objs) {
        const it = items.find(x => x.name === String(o.name).toUpperCase());
        const result = !it || it.exists === 'unknown' ? 'unknown' : it.exists === 'no' ? 'deleted' : 'still_exists';
        if (result !== 'deleted') left++;
        updateObj(o.id, { cleanupVerify: { at, result, transports: it?.transport ? [it.transport] : [], summary: String(out.summary ?? '').slice(0, 400), items: it ? [it] : [] } });
      }
      addLog(left ? L(`⚠ ${left} of ${objs.length} cleanup object(s) still in SAP (or not read) — remove them before releasing the request.`, `⚠ ${left} de ${objs.length} objeto(s) de limpieza siguen en SAP (o no se pudieron leer) — elimínalos antes de liberar la orden.`)
        : L(`✓ the ${objs.length} cleanup object(s) are no longer in SAP.`, `✓ los ${objs.length} objeto(s) de limpieza ya no están en SAP.`), left ? 'warn' : 'done');
    } catch (e) {
      addLog(L(`The cleanup check failed — ${e?.message ?? e}`, `La verificación de limpieza falló — ${e?.message ?? e}`), 'warn');
    } finally { setCleanupRunning(false); }
  }

  // Verification by reading the source back from SAP (objects the read-only search cannot find by name).
  const _normSrc = t => String(t ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{2,}/g, '\n').trim().toLowerCase();
  async function verifyBySourceReadBack(obj, cfg, code) {
    try {
      const r = await sapFetchSourceDetail(cfg, ...objSrcRead(obj));
      const ok = r.source != null && _normSrc(r.source) === _normSrc(code);
      addLog(ok ? L(`${obj.name}: ✓ verified — the source read back from SAP is the one written.`, `${obj.name}: ✓ verificado — el código leído de SAP es el que se escribió.`)
        : L(`${obj.name}: ⚠ the source read back from SAP differs from the one written${r.error ? ` (${r.error})` : ''}.`, `${obj.name}: ⚠ el código leído de SAP no coincide con el escrito${r.error ? ` (${r.error})` : ''}.`), ok ? 'done' : 'warn');
      return ok;
    } catch { return false; }
  }
  async function verifyWrittenObject(o) {
    const _isAdt = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(sapConfig?.mcp_type);
    const _base = _isAdt ? String(await sapVerifyMcpUrl() || '').replace(/\/mcp\/?$/, '').replace(/\/$/, '') : '';
    const _cfg = _base ? { ...sapConfig, proxyUrl: `${_base}/sap-proxy` } : sapConfig;
    const ok = await verifyBySourceReadBack(o, _cfg, isEnhancementSource(o) ? enhancementBlocksOnly(o.generatedCode).code : o.generatedCode);
    if (ok) updateObj(o.id, { status: 'done', sapSteps: { ...(o.sapSteps ?? {}), verified: true }, error: null });
  }
  // SAP writes an object into the request that already locks it (e.g. created by hand): note it, not an error.
  function logLockedTransport(obj, result) {
    if (result?.transportSource === 'locked' && result?.requestedTransport && result.transport !== result.requestedTransport)
      addLog(L(`${obj.name}: ⚠ already locked in request ${result.transport} (its own task in SAP) — written there instead of ${result.requestedTransport}. Not an error; it travels with that request.`, `${obj.name}: ⚠ ya estaba bloqueado en la orden ${result.transport} (su propia tarea en SAP) — se escribió ahí en lugar de ${result.requestedTransport}. No es un error; viaja con esa orden.`), 'warn');
  }
  function logLanguageVersion(obj, result) {
    const lv = result?.languageVersion;
    if (!lv) return;
    if (lv.set) addLog(L(`${obj.name}: ABAP language version changed to Standard ABAP (was ${lv.from}) — Clean Core exception.`, `${obj.name}: versión de lenguaje cambiada a ABAP estándar (era ${lv.from}) — excepción de Clean Core.`), 'done');
    else if (/^already/i.test(lv.reason ?? '')) addLog(L(`${obj.name}: already Standard ABAP.`, `${obj.name}: ya es ABAP estándar.`), 'info');
    else addLog(L(`${obj.name}: ⚠ the ABAP language version could not be changed to Standard ABAP (${lv.error || lv.reason}). Change it in Eclipse: Properties → General → ABAP Language Version.`, `${obj.name}: ⚠ no se pudo cambiar la versión de lenguaje a ABAP estándar (${lv.error || lv.reason}). Cámbiala en Eclipse: Properties → General → ABAP Language Version.`), 'warn');
  }
  // Write after the coverage gate (Settings → SAP MCP ADT Policy → Implementation → Writing without full coverage).
  // Before writing: the checks that are missing for the current code (e.g. code changed by hand) run first,
  // so the object never stays with "pending" checks after it is written.
  async function writeReviewed(oIn) {
    let o = liveObj(objectsRef.current.find(x => x.id === oIn.id) ?? oIn);
    // Retry of a write that SAP already activated (e.g. left "unverified"): if the source in SAP is the one
    // to write, do not write it again — mark it activated and verified.
    if (['unverified', 'error', 'inactive'].includes(o.status) && o.sapSteps?.activated === true && o.appliedAt && o.generatedCode) {
      addLog(L(`${o.name}: checking whether SAP already has this code before writing it again…`, `${o.name}: comprobando si SAP ya tiene este código antes de escribirlo otra vez…`), 'applying');
      const _isAdt = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(sapConfig?.mcp_type);
      const _base = _isAdt ? String(await sapVerifyMcpUrl() || '').replace(/\/mcp\/?$/, '').replace(/\/$/, '') : '';
      const _cfg = _base ? { ...sapConfig, proxyUrl: `${_base}/sap-proxy` } : sapConfig;
      const _code = isEnhancementSource(o) ? enhancementBlocksOnly(o.generatedCode).code : o.generatedCode;
      if (await verifyBySourceReadBack(o, _cfg, _code)) {
        updateObj(o.id, { status: 'done', sapSteps: { ...(o.sapSteps ?? {}), verified: true }, error: null });
        addLog(L(`${o.name}: ✓ already active in SAP with this code — not written again.`, `${o.name}: ✓ ya está activo en SAP con este código — no se vuelve a escribir.`), 'done');
        return;
      }
    }
    const pol0 = implPolicy(settings);
    const _h = codeHash(o.generatedCode);
    if (pol0.coverage_check !== 'off' && !(o.coverage && o.coverage.codeHash === _h)) {
      const c = await runCoverageCheck(o); if (c) o = { ...o, coverage: c };
    }
    if (pol0.ref_check !== 'off' && !(o.refCheck && o.refCheck.codeHash === _h)) {
      const r = await runRefCheck(o); if (r) o = { ...o, refCheck: r };
    }
    const pol = implPolicy(settings);
    const gate = ['confirm', 'block', 'off'].includes(pol.coverage_gate) ? pol.coverage_gate : 'confirm';
    const cov = o.coverage && o.coverage.codeHash === codeHash(o.generatedCode) ? o.coverage : null;
    if (gate !== 'off' && (!cov || (cov.verdict !== 'ok' && !cov.accepted))) {
      const why = !cov ? L('the code has no coverage check', 'el código no tiene verificación de cobertura')
        : cov.verdict === 'error' ? L('the coverage check failed', 'la verificación de cobertura falló')
        : L(`${cov.items.filter(x => x.status === 'partial' || x.status === 'missing').length} point(s) are partial or missing`, `${cov.items.filter(x => x.status === 'partial' || x.status === 'missing').length} punto(s) están parciales o faltan`);
      if (gate === 'block') { alert(L(`Not written: ${why}. Check the coverage or regenerate with notes.`, `No se escribe: ${why}. Verifica la cobertura o regenera con notas.`)); return; }
      if (!window.confirm(L(`${why}. Write to SAP anyway?`, `${why}. ¿Escribir en SAP de todas formas?`))) return;
    }
    // Changes to an existing object that the spec did not ask for (Preserve the verified logic).
    const lp = ['block', 'warn', 'off'].includes(pol.preserve_logic) ? pol.preserve_logic : 'warn';
    if (lp !== 'off' && cov?.justified) {
      const dev = cov.deviations.length, unj = cov.changes.filter(c => c.basis === 'none').length;
      if (dev || unj) {
        const why = L(`${dev} deviation(s) from the verified logic and ${unj} change(s) the spec does not ask for`, `${dev} desviación(es) de la lógica verificada y ${unj} cambio(s) que la spec no pide`);
        if (lp === 'block') { alert(L(`Not written: ${why}. Regenerate with notes so only the spec's changes are made.`, `No se escribe: ${why}. Regenera con notas para que solo se hagan los cambios de la spec.`)); return; }
        if (!window.confirm(L(`${why}. Write to SAP anyway?`, `${why}. ¿Escribir en SAP de todas formas?`))) return;
      }
    }
    // Standard tables read where a released CDS view exists (platform directive, also in Clean Core exceptions).
    const cg = ['block', 'warn', 'off'].includes(pol.prefer_released_cds) ? pol.prefer_released_cds : 'block';
    if (cg !== 'off') {
      const rc0 = o.refCheck && o.refCheck.codeHash === codeHash(o.generatedCode) ? o.refCheck : null;
      const tbl = rc0 ? rc0.items.filter(x => x.cdsAlternative) : [];
      if (tbl.length) {
        const why = L(`standard table read where a released CDS view exists: ${tbl.map(x => `${x.name} → ${x.cdsAlternative}`).join('; ')}`, `lectura de tabla estándar donde existe una vista CDS liberada: ${tbl.map(x => `${x.name} → ${x.cdsAlternative}`).join('; ')}`);
        if (cg === 'block') { alert(L(`Not written: ${why}. Regenerate with notes to use the CDS view.`, `No se escribe: ${why}. Regenera con notas para usar la vista CDS.`)); return; }
        if (!window.confirm(L(`${why}. Write to SAP anyway?`, `${why}. ¿Escribir en SAP de todas formas?`))) return;
      }
    }
    // References that do not exist in SAP (Verify in SAP before writing).
    const rg = ['block', 'warn', 'off'].includes(pol.ref_check_gate) ? pol.ref_check_gate : 'block';
    if (pol.ref_check !== 'off' && rg !== 'off') {
      const rc = o.refCheck && o.refCheck.codeHash === codeHash(o.generatedCode) ? o.refCheck : null;
      const bad = rc ? rc.items.filter(x => x.exists === 'no') : [];
      if (!rc || rc.verdict === 'error' || bad.length) {
        const why = !rc ? L('the references of the code were not checked in SAP', 'las referencias del código no se verificaron en SAP')
          : rc.verdict === 'error' ? L('the check of the references in SAP failed', 'la verificación de referencias en SAP falló')
          : L(`not found in SAP: ${bad.map(x => x.name).join(', ')}`, `no existen en SAP: ${bad.map(x => x.name).join(', ')}`);
        if (rg === 'block' && rc && rc.verdict !== 'error') { alert(L(`Not written: ${why}. Regenerate with notes.`, `No se escribe: ${why}. Regenera con notas.`)); return; }
        if (!window.confirm(L(`${why}. Write to SAP anyway?`, `${why}. ¿Escribir en SAP de todas formas?`))) return;
      }
    }
    handleApplyOne(o);
  }

  // ── Subclass of a standard class with generic parameters: find in SAP the real row type and its components ──
  async function investigateParentContext(objIn, parent, parentDef, question = '', envOverride = null) {
    const o = liveObj(objectsRef.current.find(x => x.id === objIn.id) ?? objIn);
    const pol = implPolicy(settings);
    // The investigation may read another environment than the implementation one (e.g. the client with data).
    const env = envOverride ? enrichEnv(envOverride) : sapConfig;
    const envLabel = `${env?.name ?? ''}${env?.client ? ` · ${L('client', 'mandante')} ${env.client}` : ''}`;
    addLog(L(`${o.name}: investigating in SAP (${envLabel}) the real data of ${parent} (generic parameters)…`, `${o.name}: investigando en SAP (${envLabel}) los datos reales de ${parent} (parámetros genéricos)…`), 'generating');
    const save = sapContext => { updateObj(o.id, { sapContext: { ...sapContext, env: envLabel } }); return sapContext; };
    try {
      if (!env?.host) throw new Error(L('No SAP environment is selected.', 'No hay ambiente SAP seleccionado.'));
      const isAdt = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(env?.mcp_type);
      let url = '';
      if (!isAdt) url = (await resolveVmUrl(env?.mcp_server_url?.trim() || settings['sap_mcp_server_url'] || '')) || env?.mcp_server_url?.trim() || settings['sap_mcp_server_url'] || '';
      else {
        url = env?.adt_mcp_url?.trim() || '';
        try { const { data } = await supabase.from('system_settings').select('value').eq('key', 'adt_bridge_tunnel_url').maybeSingle(); if (data?.value) url = String(data.value).trim(); } catch { /* best-effort */ }
      }
      url = String(url || '').replace(/\/mcp\/?$/, '').replace(/\/$/, '');
      const cfg = { ...env, ...(isAdt ? { adt_mcp_url: url } : {}), proxyUrl: env.proxyUrl || env._vpnProxyUrl || '' };
      const mcp = url ? await buildSapMcpConfig(cfg, url) : undefined;
      if (!mcp?.length) throw new Error(L('No SAP MCP connection is available for this environment.', 'No hay conexión SAP MCP para este ambiente.'));
      const prompt = `INVESTIGATE in the live SAP system ${envLabel} (repository objects are client-independent; table data is per client), with READ-ONLY tools only (getObjectSource / objectStructure / searchObject / ddicElement / runQuery / tableContents; at most 25 tool calls; never create, change, lock or activate anything), the REAL data a subclass of ${parent} receives, so its code can be written with the exact names.

SUBCLASS TO BUILD: ${o.name}
WHAT IT MUST DO:
${o.description ?? ''}
${o.reviewNotesAll ? `\nREVIEWER NOTES:\n${o.reviewNotesAll}\n` : ''}
DEFINITION OF ${parent} (its methods have generic parameters such as ANY TABLE):
${String(parentDef).slice(0, 20000)}

${o.sapContext && !o.sapContext.error ? `PREVIOUS INVESTIGATION (keep what it verified; complete what it could not find):\n${o.sapContext.summary}\n${(o.sapContext.components ?? []).map(c => `- ${c.name}: ${c.meaning}`).join('\n')}\n` : ''}${question.trim() ? `\nCONSULTANT QUESTION — answer it FIRST, with evidence:\n${question.trim()}\n` : ''}
Find, reading the IMPLEMENTATION of ${parent} (the methods the subclass redefines and the methods that call them, e.g. ADAPT_DATA), and the structures / table types they use:
1. For each generic parameter the subclass needs (e.g. CT_DATA of _MODIFY_FU_DATA): the real line type at runtime for this case (which DDIC structure / table type is passed, and how the parent itself reads it: ASSIGN COMPONENT names, CAST, field-symbols).
2. In that line type, the exact component names for: the custom fields the subclass fills (e.g. ZZ1_*), the key / number of the freight unit, the stage (sequence) and the destination location of the stage — whatever the description needs — and their types.
3. Whether one line is one freight unit or one stage, and how to get the stages / final destination of a freight unit from the data available there.
4. The exact parameters of the other methods the subclass redefines (e.g. _SET_FU_DESCRIPTION: the line type of its table and its components).
Never invent a name: list only what the tools returned, with the source line or structure that shows it. If something could not be found, say so in the summary.

Answer ONLY with JSON:
{"summary":"3-6 sentences: what the parameters really contain and how the subclass must read and fill them","line_type":"","components":[{"name":"","meaning":"","evidence":""}],"facts":["other verified fact with its evidence"]}`;
      const resp = await callClaude({
        feature: 'sap_implementation', model: pol.implementation_model || genModel,
        system: 'You are a senior SAP ABAP developer who reads standard code in a live system with read-only tools to find the exact data structures a subclass receives. Answer only with JSON.',
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        max_tokens: implNum(pol, 'parent_investigation_max_tokens', 1000), mcp_servers: mcp,
      });
      const text = typeof resp === 'string' ? resp : (resp?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n');
      const m = text.match(/\{[\s\S]*"summary"[\s\S]*\}/);
      let out = null;
      try { out = m ? JSON.parse(m[0]) : null; } catch { out = null; }
      if (!out) throw new Error(L('the answer could not be read', 'no se pudo leer la respuesta'));
      const ctx = save({ at: new Date().toISOString(), parent, question: question.trim() || null, summary: String(out.summary ?? '').slice(0, 1500), lineType: String(out.line_type ?? '').slice(0, 200),
        components: (Array.isArray(out.components) ? out.components : []).slice(0, 40).map(c => ({ name: String(c.name ?? '').slice(0, 80), meaning: String(c.meaning ?? '').slice(0, 300), evidence: String(c.evidence ?? '').slice(0, 300) })).filter(c => c.name),
        facts: (Array.isArray(out.facts) ? out.facts : []).slice(0, 15).map(f => String(f).slice(0, 400)) });
      addLog(L(`${o.name}: ✓ real data of ${parent} read from SAP — ${ctx.components.length} component(s)${ctx.lineType ? ` of ${ctx.lineType}` : ''}.`, `${o.name}: ✓ datos reales de ${parent} leídos de SAP — ${ctx.components.length} componente(s)${ctx.lineType ? ` de ${ctx.lineType}` : ''}.`), 'done');
      return ctx;
    } catch (e) {
      addLog(L(`${o.name}: ⚠ the investigation of ${parent} failed — ${e?.message ?? e}. The generation goes on without it.`, `${o.name}: ⚠ la investigación de ${parent} falló — ${e?.message ?? e}. La generación sigue sin ella.`), 'warn');
      return save({ at: new Date().toISOString(), parent, error: String(e?.message ?? e).slice(0, 300) });
    }
  }

  // ── Verify in SAP before writing: every table / CDS view / class / interface / field the code uses ──
  const [refRunning, setRefRunning] = useState(() => new Set());
  async function runRefCheck(objIn) {
    const o = liveObj(objectsRef.current.find(x => x.id === objIn.id) ?? objIn);
    if (!o?.generatedCode) return null;
    const pol = implPolicy(settings);
    const refs = codeReferences(o.generatedCode);
    const own = new Set(objectsRef.current.map(liveObj).map(x => String(x.name ?? '').toUpperCase()));
    setRefRunning(p => new Set(p).add(o.id));
    addLog(L(`${o.name}: checking in SAP the ${refs.length} object(s) and field(s) the code uses…`, `${o.name}: verificando en SAP los ${refs.length} objeto(s) y campo(s) que usa el código…`), 'generating');
    const save = refCheck => { updateObj(o.id, { refCheck }); return refCheck; };
    try {
      if (!sapConfig?.host) throw new Error(L('No SAP environment is selected.', 'No hay ambiente SAP seleccionado.'));
      const url = String(await sapVerifyMcpUrl() || '').replace(/\/mcp\/?$/, '').replace(/\/$/, '');
      const isAdt = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(sapConfig?.mcp_type);
      const cfg = { ...sapConfig, ...(isAdt ? { adt_mcp_url: url } : {}), proxyUrl: sapConfig.proxyUrl || sapConfig._vpnProxyUrl || '' };
      const mcp = url ? await buildSapMcpConfig(cfg, url) : undefined;
      if (!mcp?.length) throw new Error(L('No SAP MCP connection is available for this environment.', 'No hay conexión SAP MCP para este ambiente.'));
      const prompt = `Check in the live SAP system, with READ-ONLY tools only (searchObject / objectStructure / getObjectSource / ddicElement / runQuery / tableContents; at most 20 tool calls; never create, change, lock or activate anything), that every repository object and field the ABAP code below uses EXISTS, so it is not written with a name that does not compile.

OBJECT: ${o.name} (${BP_TYPES[o.type]?.label ?? o.type})
REFERENCES FOUND IN THE CODE (check each one; add any other table, CDS view, class, interface, structure or field the code uses that is missing from the list):
${refs.map(r => `- ${r.name} (${r.kind})`).join('\n') || '(none found — read the code)'}
OBJECTS OF THIS SOLUTION (they may not exist yet: report them as exists "planned", not "no"):
${[...own].join(', ')}

For each reference:
- exists: "yes" (the tool returned it), "no" (searched and not found), "planned" (an object of this solution), "unknown" (could not be read).
- For a field (VIEW-FIELD or a field in a SELECT list / WHERE / JOIN ON of a CDS view or table): read the view / table definition and check the field name exists there (CDS element names, not the underlying table columns).
- released: for SAP objects (not Z*/Y*/customer namespace), "yes" | "no" | "unknown" from ARS_W_API_STATE or the C1 contract of the CDS view; "n/a" for customer objects.
- evidence: the query or tool result that showed it (short).
Also check the SELECT statements: every field read from a view exists in THAT view, and "WITH PRIVILEGED ACCESS" is only on CDS views.
For every SELECT on a STANDARD SAP database table (not a CDS view, not a customer Z/Y table), look for a RELEASED CDS view (ARS_W_API_STATE, C1) that provides the same fields and set "cds_alternative" on that item to its name and the matching fields (e.g. "I_TransportationOrderStop_2: TransportationOrderUUID, TranspOrdStopSequencePosition, TranspOrdStopLocation"); "none" when no released view has them.
Never invent a result: when a lookup failed, say "unknown".

ABAP CODE:
${String(o.generatedCode).slice(0, 30000)}

Answer ONLY with JSON:
{"summary":"one or two sentences","items":[{"name":"","kind":"table|cds|class|interface|type|field","exists":"yes"|"no"|"planned"|"unknown","released":"yes"|"no"|"unknown"|"n/a","evidence":"","cds_alternative":"only for standard tables read with SELECT"}]}`;
      const resp = await callClaude({
        feature: 'sap_implementation', model: pol.implementation_model || genModel,
        system: 'You are an SAP ABAP reviewer who checks, in a live system with read-only tools, that the objects and fields a piece of code uses exist. Answer only with JSON.',
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        max_tokens: implNum(pol, 'ref_check_max_tokens', 1000), mcp_servers: mcp,
      });
      const text = typeof resp === 'string' ? resp : (resp?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n');
      const m = text.match(/\{[\s\S]*"items"[\s\S]*\}/);
      let out = null;
      try { out = m ? JSON.parse(m[0]) : null; } catch { out = null; }
      if (!out) throw new Error(L('the answer could not be read', 'no se pudo leer la respuesta'));
      const EX = ['yes', 'no', 'planned', 'unknown'], RL = ['yes', 'no', 'unknown', 'n/a'];
      const items = (Array.isArray(out.items) ? out.items : []).slice(0, 60).map(x => ({
        name: String(x.name ?? '').slice(0, 120), kind: String(x.kind ?? '').slice(0, 20),
        exists: EX.includes(x.exists) ? x.exists : 'unknown',
        released: RL.includes(x.released) ? x.released : 'unknown', evidence: String(x.evidence ?? '').slice(0, 300),
        cdsAlternative: x.cds_alternative && !/^none$/i.test(String(x.cds_alternative).trim()) ? String(x.cds_alternative).slice(0, 200) : null })).filter(x => x.name)
        .map(x => (x.exists === 'no' && own.has(x.name.toUpperCase()) ? { ...x, exists: 'planned' } : x));
      const bad = items.filter(x => x.exists === 'no');
      const notRel = items.filter(x => x.released === 'no');
      const rc = save({ at: new Date().toISOString(), codeHash: codeHash(o.generatedCode), verdict: bad.length ? 'missing' : notRel.length || items.some(x => x.exists === 'unknown') ? 'warn' : 'ok',
        summary: String(out.summary ?? '').slice(0, 500), items });
      addLog(bad.length
        ? L(`${o.name}: ✗ not found in SAP: ${bad.map(x => x.name).join(', ')} — regenerate with notes before writing.`, `${o.name}: ✗ no existen en SAP: ${bad.map(x => x.name).join(', ')} — regenera con notas antes de escribir.`)
        : L(`${o.name}: ✓ the ${items.length} reference(s) of the code exist in SAP${notRel.length ? ` (${notRel.length} not released)` : ''}.`, `${o.name}: ✓ las ${items.length} referencia(s) del código existen en SAP${notRel.length ? ` (${notRel.length} no liberadas)` : ''}.`), bad.length ? 'error' : notRel.length ? 'warn' : 'done');
      return rc;
    } catch (e) {
      const rc = save({ at: new Date().toISOString(), codeHash: codeHash(o.generatedCode), verdict: 'error', summary: String(e?.message ?? e).slice(0, 300), items: [] });
      addLog(L(`${o.name}: the check of the references in SAP failed — ${rc.summary}`, `${o.name}: la verificación de referencias en SAP falló — ${rc.summary}`), 'warn');
      return rc;
    } finally {
      setRefRunning(p => { const n = new Set(p); n.delete(o.id); return n; });
    }
  }

  // Contents of the checklist steps (unfolded with the step).
  function stepVerifyDetail(o) {
    if (!o.sapVerify) return null;
    return (
                    <div className={`mt-2 rounded-lg border px-2.5 py-2 text-xs ${o.sapVerify.result === 'ok' ? 'border-green-200 bg-green-50 text-green-800 dark:bg-green-900/20 dark:border-green-800 dark:text-green-300' : o.sapVerify.result === 'unverifiable' ? 'border-amber-200 bg-amber-50 text-amber-800 dark:bg-amber-900/20 dark:border-amber-800 dark:text-amber-300' : 'border-red-200 bg-red-50 text-red-800 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300'}`}>
                      <p className="font-semibold flex items-center gap-1">
                        {o.sapVerify.result === 'ok' ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
                        {L('SAP verification', 'Verificación en SAP')}: {(uiLang === 'es' ? { ok: 'correcto', missing: 'no encontrado', mismatch: 'encontrado con diferencias', unverifiable: 'no se pudo leer' } : { ok: 'in place', missing: 'not found', mismatch: 'found with differences', unverifiable: 'could not be read' })[o.sapVerify.result] ?? o.sapVerify.result}
                        <span className="font-normal opacity-70">· {new Date(o.sapVerify.at).toLocaleString()}{o.sapVerify.env ? ` · ${o.sapVerify.env}` : ''}</span>
                      </p>
                      {o.sapVerify.summary && <p className="mt-0.5">{o.sapVerify.summary}</p>}
                      {(o.sapVerify.checks ?? []).length > 0 && (
                        <ul className="mt-1 space-y-0.5">
                          {o.sapVerify.checks.map((c, i) => (
                            <li key={i} className="flex gap-1.5">
                              <span className={`mt-0.5 flex-shrink-0 ${c.ok === true ? 'text-green-600' : c.ok === false ? 'text-red-600' : 'text-gray-400'}`}>{c.ok === true ? <Check size={11} /> : c.ok === false ? <X size={11} /> : <span className="inline-block w-[11px] text-center">-</span>}</span>
                              <span><span className="font-medium">{c.check}</span>{c.evidence ? <span className="opacity-80"> — <span className="font-mono">{c.evidence}</span></span> : null}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
    );
  }
  // "Rebuild from a previous version": pick a version from the object's SAP history (or paste one) as the base;
  // the next generation rebuilds the object from it with the rules for changing existing code.
  const [revState, setRevState] = useState({});   // objectId → { loading, error, versions, pasting, paste }
  async function loadRevisions(o) {
    setRevState(p => ({ ...p, [o.id]: { ...(p[o.id] ?? {}), loading: true, error: null } }));
    const r = await sapFetchRevisions(sapConfig, o.type, o.name);
    setRevState(p => ({ ...p, [o.id]: { ...(p[o.id] ?? {}), loading: false, error: r.error ?? null, versions: r.versions ?? [] } }));
  }
  async function useRevisionAsBase(o, v) {
    setRevState(p => ({ ...p, [o.id]: { ...(p[o.id] ?? {}), loading: true, error: null } }));
    const r = await sapFetchRevisionSource(sapConfig, v.uri);
    if (r.error || !r.source?.trim()) { setRevState(p => ({ ...p, [o.id]: { ...(p[o.id] ?? {}), loading: false, error: r.error ?? L('Empty version', 'Versión vacía') } })); return; }
    setRevState(p => ({ ...p, [o.id]: { ...(p[o.id] ?? {}), loading: false } }));
    updateObj(o.id, { rebuildBase: { source: r.source, label: `SAP ${v.version || ''} ${v.title || ''} ${v.author || ''} ${v.date ? new Date(v.date).toLocaleString() : ''}`.replace(/\s+/g, ' ').trim(), at: new Date().toISOString(), by: auth?.profile?.full_name ?? null } });
  }
  function rebuildNow(o) {
    const patch = { status: 'planned', generatedCode: null, error: null, reviewSource: null, reviewNote: null, reviewNotesAll: null, reviewRounds: 0, reviewPrevProposal: null };
    updateObj(o.id, patch);
    confirmAndRun([{ ...o, ...patch }]);
  }
  function rebuildPanel(o) {
    if (!sapObjectUrl(o.type, o.name) || !(o.aiCapable ?? BP_TYPES[o.type]?.ai ?? true)) return null;
    const key = `${o.id}:rebuild`;
    const open = openSteps.has(key);
    const rs = revState[o.id] ?? {};
    const base = o.rebuildBase;
    return (
      <div className="mt-1.5 rounded-lg border border-gray-200 dark:border-white/10">
        <button type="button" onClick={() => toggleStep(key)} className="w-full text-left px-2 py-1 text-xs font-semibold text-gray-600 dark:text-white/60 flex items-center gap-1">
          <RotateCcw size={11} /> {L('Rebuild from a previous version', 'Reconstruir desde una versión anterior')}
          {base && <span className="font-normal text-violet-600 dark:text-violet-300">· {L('base chosen', 'base elegida')}</span>}
        </button>
        {open && (
          <div className="px-2 pb-2 space-y-1.5 text-[11px]">
            <p className="text-gray-500 dark:text-white/45">{L('Choose the version that existed before (e.g. the previous consultant\'s) as the base: the next generation keeps its code, comments out what must be replaced and marks what it adds, following the rules for changing existing code. Nothing is written until you review it.', 'Elige como base la versión que existía antes (p. ej. la del consultor anterior): la próxima generación conserva su código, comenta lo que deba reemplazar y marca lo que agregue, según las reglas de cambios al código existente. No se escribe nada hasta que lo revises.')}</p>
            {base && (
              <div className="rounded bg-violet-50 dark:bg-violet-900/20 p-1.5 text-violet-800 dark:text-violet-200">
                <p><span className="font-semibold">{L('Base', 'Base')}:</span> {base.label} · {String(base.source).split('\n').length} {L('lines', 'líneas')}</p>
                <div className="flex flex-wrap gap-2 mt-1">
                  {canDevelop && <button type="button" onClick={() => rebuildNow(o)} disabled={!autoImplEnabled || running} className="px-2 py-1 rounded-lg bg-violet-600 text-white font-semibold disabled:opacity-50">{L('Rebuild from this base', 'Reconstruir desde esta base')}</button>}
                  <button type="button" onClick={() => navigator.clipboard?.writeText(base.source)} className="underline">{L('Copy', 'Copiar')}</button>
                  <button type="button" onClick={() => updateObj(o.id, { rebuildBase: null })} className="underline">{L('Remove base', 'Quitar base')}</button>
                </div>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => loadRevisions(o)} disabled={rs.loading || !sapConfig?.host} className="px-2 py-1 rounded-lg border border-gray-200 dark:border-white/15 text-gray-600 dark:text-white/70 disabled:opacity-50 flex items-center gap-1">
                {rs.loading ? <Loader2 size={11} className="animate-spin" /> : <History size={11} />}{L('Version history in SAP', 'Historial de versiones en SAP')}</button>
              <button type="button" onClick={() => setRevState(p => ({ ...p, [o.id]: { ...rs, pasting: !rs.pasting } }))} className="px-2 py-1 rounded-lg border border-gray-200 dark:border-white/15 text-gray-600 dark:text-white/70">{L('Paste a version', 'Pegar una versión')}</button>
            </div>
            {rs.error && <p className="text-red-600">{rs.error}</p>}
            {rs.versions && (rs.versions.length ? (
              <div className="space-y-0.5">
                {rs.versions.map((v, i) => (
                  <div key={v.uri + i} className="flex flex-wrap items-center gap-x-2 text-gray-600 dark:text-white/60">
                    <span className="font-mono">{v.version || '—'}</span>
                    <span>{v.title}</span>
                    {v.author && <span>· {v.author}</span>}
                    {v.date && <span>· {new Date(v.date).toLocaleString()}</span>}
                    <button type="button" onClick={() => useRevisionAsBase(o, v)} disabled={rs.loading} className="text-blue-600 dark:text-blue-400 hover:underline">{L('Use as base', 'Usar como base')}</button>
                  </div>
                ))}
              </div>
            ) : <p className="text-gray-500">{L('SAP has no stored versions of this object (versions are usually kept when a transport task is released). Paste the version instead if you have it (e.g. from ADT or a backup).', 'SAP no tiene versiones guardadas de este objeto (normalmente se guardan al liberar una tarea de la orden). Pega la versión si la tienes (p. ej. desde ADT o un respaldo).')}</p>)}
            {rs.pasting && (
              <div>
                <textarea rows={6} value={rs.paste ?? ''} onChange={e => setRevState(p => ({ ...p, [o.id]: { ...rs, paste: e.target.value } }))} className="w-full font-mono text-[10px] rounded border border-gray-200 dark:border-white/15 bg-white dark:bg-gray-800 p-1.5" placeholder={L('Paste the complete source of the version to rebuild from', 'Pega el código completo de la versión desde la que reconstruir')} />
                <button type="button" disabled={!(rs.paste ?? '').trim()} onClick={() => { updateObj(o.id, { rebuildBase: { source: rs.paste, label: L('pasted version', 'versión pegada'), at: new Date().toISOString(), by: auth?.profile?.full_name ?? null } }); setRevState(p => ({ ...p, [o.id]: { ...rs, pasting: false, paste: '' } })); }}
                  className="mt-1 px-2 py-1 rounded-lg bg-blue-600 text-white font-semibold disabled:opacity-40">{L('Use as base', 'Usar como base')}</button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // Previous versions in SAP kept before the platform overwrote the object (keep_prev_versions).
  function prevVersionsPanel(o) {
    const list = o.sapPrevVersions ?? [];
    if (!list.length) return null;
    const key = `${o.id}:prevver`;
    const open = openSteps.has(key);
    return (
      <div className="mt-1.5 rounded-lg border border-gray-200 dark:border-white/10">
        <button type="button" onClick={() => toggleStep(key)} className="w-full text-left px-2 py-1 text-xs font-semibold text-gray-600 dark:text-white/60 flex items-center gap-1">
          <History size={11} /> {L(`Previous versions in SAP (${list.length})`, `Versiones anteriores en SAP (${list.length})`)}
        </button>
        {open && (
          <div className="px-2 pb-2 space-y-1.5">
            {list.map((v, i) => {
              const dk = `${o.id}:prevdiff:${i}`;
              const showDiff = openSteps.has(dk);
              const diff = showDiff ? lineDiff(v.source, o.generatedCode) : null;
              return (
                <div key={v.hash + i} className="text-[11px]">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-gray-600 dark:text-white/60">
                    <span className="font-mono">{new Date(v.at).toLocaleString()}</span>
                    {v.by && <span>· {L('before the write by', 'antes de la escritura de')} {v.by}</span>}
                    {v.env && <span>· {v.env}</span>}
                    <span>· {v.chars} {L('characters', 'caracteres')}{v.truncated ? ` (${L('cut', 'recortada')})` : ''}</span>
                    <button type="button" onClick={() => toggleStep(dk)} className="text-blue-600 dark:text-blue-400 hover:underline">{showDiff ? L('Hide differences', 'Ocultar diferencias') : L('Differences with the code written', 'Diferencias con el código escrito')}</button>
                    <button type="button" onClick={() => navigator.clipboard?.writeText(v.source)} className="text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-0.5"><Copy size={10} />{L('Copy', 'Copiar')}</button>
                  </div>
                  {showDiff && (diff ? (
                    <pre className="mt-1 max-h-80 overflow-auto rounded bg-gray-50 dark:bg-black/30 p-1.5 font-mono text-[10px] leading-4">
                      {diff.map((d, k) => (
                        <div key={k} className={d.t === '+' ? 'bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-300' : d.t === '-' ? 'bg-red-100 dark:bg-red-900/30 text-red-800 dark:text-red-300' : 'text-gray-500'}>{d.t} {d.l}</div>
                      ))}
                    </pre>
                  ) : <p className="text-gray-400 mt-1">{L('Too large to compare here: copy it and compare it in ADT.', 'Demasiado grande para comparar aquí: cópiala y compárala en ADT.')}</p>)}
                </div>
              );
            })}
            <p className="text-[10px] text-gray-400">{L('Red: lines of the previous version that are not in the code written; green: new lines.', 'Rojo: líneas de la versión anterior que no están en el código escrito; verde: líneas nuevas.')}</p>
          </div>
        )}
      </div>
    );
  }

  function stepWriteDetail(o) {
    if (!o.appliedAt) return null;
    return (
                    <div className="mt-1 space-y-0.5">
                      <p className={`text-xs ${o.status === 'done' ? 'text-green-600' : 'text-amber-600'}`}>{L('Applied', 'Aplicado')}: {new Date(o.appliedAt).toLocaleString()}</p>
                      {o.sapSteps && (
                        <p className="text-xs font-mono flex flex-wrap gap-x-2">
                          {[
                            [o.sapSteps.created ? L('Created', 'Creado') : o.sapSteps.existed ? L('Already in SAP', 'Ya en SAP') : L('Updated', 'Actualizado'),
                             o.sapSteps.created ?? (o.sapSteps.existed ? true : o.sapSteps.updated)],
                            [L('Unlocked', 'Desbloqueado'), o.sapSteps.unlocked],
                            [L('Activated', 'Activado'), o.sapSteps.activated],
                            [L('Verified', 'Verificado'), o.sapSteps.verified],
                          ].filter(([, v]) => v !== null && v !== undefined).map(([label, v]) => (
                            <span key={label} className={v ? 'text-green-600' : 'text-red-500'}>{label} {v ? '✓' : '✗'}</span>
                          ))}
                        </p>
                      )}
                      {SAP_OUTCOME_HINT[o.status] && (
                        <p className="text-xs text-amber-600"><Ico i={_LAlertTriangle} />{SAP_OUTCOME_HINT[o.status]}</p>
                      )}
                      {o.status === 'inactive' && o.appliedActivateError && (
                        <p className="text-xs text-red-600 dark:text-red-400 font-mono break-words">SAP: {o.appliedActivateError}</p>
                      )}
                      {o.appliedPackage && (
                        <p className="text-xs text-gray-500 dark:text-gray-400 font-mono">{L('Package', 'Paquete')}: {o.appliedPackage}</p>
                      )}
                      {o.appliedTransport && (
                        <p className="text-xs text-gray-500 dark:text-gray-400 font-mono">{L('Transport', 'Orden')}: {o.appliedTransport}</p>
                      )}
                      {o.appliedCreated === false && (
                        <p className="text-xs text-amber-600"><Ico i={_LAlertTriangle} />{L('Object already existed in SAP (not re-created)', 'El objeto ya existía en SAP (no se volvió a crear)')}</p>
                      )}
                      {o.appliedNote && (
                        <p className="text-xs text-blue-600 dark:text-blue-400">{o.appliedNote}</p>
                      )}
                      {o.appliedActivateError && (
                        <p className="text-xs text-amber-600">{L('Activation warning', 'Aviso de activación')}: {o.appliedActivateError}</p>
                      )}
                      {prevVersionsPanel(o)}
                      {rebuildPanel(o)}
                    </div>
                  );
  }

  // ── Implementation checklist of an object (review card) ──
  function implChecklist(o, { standalone = false } = {}) {
    if (!o) return null;
    const mvp = manualVerifyPolicy(settings);
    const isManual = o.aiCapable === false || !(o.aiCapable ?? BP_TYPES[o.type]?.ai ?? true);
    const chk = existingCheckRef.current;
    const match = (chk?.matches ?? []).find(x => x.blueprintId === o.id);
    const deps = (o.dependsOn ?? []).map(id => liveObj(objects.find(x => x.id === id))).filter(Boolean);
    const depsPending = deps.filter(d => !manualVerifyPasses(d, mvp) && !(d.status === 'done' || d.status === 'skipped'));
    const depsVerifying = deps.some(d => verifyingIds.has(d.id));
    const cov = o.coverage && o.coverage.codeHash === codeHash(o.generatedCode) ? o.coverage : null;
    const covStale = o.coverage && !cov;
    const covFlags = cov?.justified ? cov.deviations.length + cov.changes.filter(c => c.basis === 'none').length + cov.leftovers.length : 0;
    const covGaps = cov ? cov.items.filter(x => x.status === 'partial' || x.status === 'missing').length : 0;
    const covPol = implPolicy(settings).coverage_check;
    const refPol = implPolicy(settings).ref_check;
    const rc = o.refCheck && o.refCheck.codeHash === codeHash(o.generatedCode) ? o.refCheck : null;
    const rcStale = o.refCheck && !rc;
    // state: done | warn | run | todo | error
    let steps = [
      { k: 'existing', label: L('Existing objects in SAP', 'Verificación de objetos existentes en SAP'),
        state: detecting ? 'run' : match && (match.state === 'pending' || match.state === 'duplicate') ? 'warn' : chk?.at ? 'done' : 'todo',
        note: match ? `${match.sapName} · ${match.state}` : o.existingInSap ? L('exists in SAP — revised from its current version', 'existe en SAP — se revisa su versión actual') : chk?.at ? L('not in SAP — new object', 'no está en SAP — objeto nuevo') : L('not detected yet', 'aún no detectado') },
      { k: 'desc', label: L('Requirement description', 'Descripción del requerimiento'),
        state: String(o.description ?? '').trim().length > 30 ? 'done' : 'warn',
        note: (o.sapContext && !o.sapContext.error ? L('read from SAP · ', 'leído de SAP · ') : '') + (o.reviewRounds ? L(`spec + ${o.reviewRounds} round(s) of review notes`, `spec + ${o.reviewRounds} ronda(s) de notas de revisión`) : L('from the approved spec and the compiled context', 'de la spec aprobada y el contexto compilado')) },
      { k: 'pkgtr', label: L('Package and transport request', 'Determinación de paquete y orden de transporte'),
        state: packageReq && transportReq ? 'done' : 'warn',
        note: `${packageReq || L('no package', 'sin paquete')} · ${transportReq || L('a new request will be created', 'se creará una orden nueva')}` },
      { k: 'deps', label: L('Predecessors', 'Chequeo de predecesores'),
        state: depsVerifying ? 'run' : !deps.length ? 'done' : depsPending.length ? 'warn' : 'done',
        note: !deps.length ? L('none', 'ninguno') : depsPending.length ? L(`not in place: ${depsPending.map(d => d.name).join(', ')}`, `no listos: ${depsPending.map(d => d.name).join(', ')}`) : deps.map(d => d.name).join(', ') },
      ...(isManual ? [
      { k: 'verify', label: L('Verification in SAP', 'Verificación en SAP'),
        state: verifyingIds.has(o.id) ? 'run' : o.status === 'skipped' ? 'done' : o.sapVerify?.result === 'ok' ? 'done' : o.sapVerify ? (o.sapVerify.result === 'unverifiable' ? 'warn' : 'error') : o.status === 'done' ? 'warn' : 'todo',
        note: verifyingIds.has(o.id) ? L('reading SAP…', 'leyendo SAP…')
          : o.sapVerify ? `${(uiLang === 'es' ? { ok: 'correcto', missing: 'no encontrado', mismatch: 'encontrado con diferencias', unverifiable: 'no se pudo leer' } : { ok: 'in place', missing: 'not found', mismatch: 'found with differences', unverifiable: 'could not be read' })[o.sapVerify.result] ?? o.sapVerify.result}${o.sapVerify.at ? ` · ${new Date(o.sapVerify.at).toLocaleString()}` : ''}`
          : o.status === 'done' ? L('marked done by hand, not verified in SAP', 'marcado como hecho a mano, sin verificar en SAP') : L('created by hand in SAP, then verified', 'se crea a mano en SAP y luego se verifica') },
      ] : [
      { k: 'gen', label: L('Code generation', 'Generación del código'),
        state: o.status === 'generating' ? 'run' : o.generatedCode ? 'done' : 'todo',
        note: o.generatedCode ? `${String(o.generatedCode).split('\n').length} ${L('lines', 'líneas')}${o.reviewSource != null ? L(' · revision of the version in SAP', ' · revisión de la versión en SAP') : ''}` : o.reviewNotesAll ? L('notes saved for the generation — unfold to see them', 'notas guardadas para la generación — despliega para verlas') : canDevelop ? L('unfold to add notes before generating', 'despliega para agregar notas antes de generar') : '' },
      { k: 'cov', label: L('Coverage check', 'Verificación de cobertura'),
        state: coverageRunning.has(o.id) ? 'run' : !cov ? 'todo' : cov.verdict === 'error' ? 'error' : (cov.verdict === 'ok' && !covFlags) || cov.accepted ? 'done' : 'warn',
        note: coverageRunning.has(o.id) ? L('the AI is comparing the code with the requirements…', 'la IA está comparando el código con los requerimientos…')
          : cov?.accepted ? L(`gaps accepted by ${cov.accepted.by}: ${cov.accepted.note}`, `brechas aceptadas por ${cov.accepted.by}: ${cov.accepted.note}`)
          : cov && covFlags && cov.verdict === 'ok' ? L(`${cov.items.length} point(s) covered · ${cov.deviations.length} deviation(s), ${cov.changes.filter(c => c.basis === 'none').length} change(s) without a basis, ${cov.leftovers.length} leftover(s)`, `${cov.items.length} punto(s) cubiertos · ${cov.deviations.length} desviación(es), ${cov.changes.filter(c => c.basis === 'none').length} cambio(s) sin respaldo, ${cov.leftovers.length} pendiente(s) por limpiar`)
          : cov ? (cov.verdict === 'ok' ? L(`${cov.items.length} point(s) covered`, `${cov.items.length} punto(s) cubiertos`) : cov.verdict === 'error' ? cov.summary : L(`${covGaps} point(s) partial or missing`, `${covGaps} punto(s) parciales o faltantes`))
          : covStale ? L('out of date — the code changed', 'desactualizada — el código cambió') : covPol === 'off' ? L('off in the settings', 'desactivada en la configuración') : L('not run yet', 'aún no ejecutada') },
      ...(refPol !== 'off' ? [{ k: 'ref', label: L('References verified in SAP', 'Referencias verificadas en SAP'),
        state: refRunning.has(o.id) ? 'run' : !rc ? 'todo' : rc.verdict === 'ok' ? 'done' : rc.verdict === 'missing' || rc.verdict === 'error' ? 'error' : 'warn',
        note: refRunning.has(o.id) ? L('reading SAP…', 'leyendo SAP…')
          : rc ? (rc.verdict === 'error' ? rc.summary : rc.verdict === 'missing'
            ? L(`not found: ${rc.items.filter(x => x.exists === 'no').map(x => x.name).join(', ')}`, `no existen: ${rc.items.filter(x => x.exists === 'no').map(x => x.name).join(', ')}`)
            : L(`${rc.items.length} reference(s) checked${rc.items.some(x => x.released === 'no') ? ` · ${rc.items.filter(x => x.released === 'no').length} not released` : ''}`, `${rc.items.length} referencia(s) verificadas${rc.items.some(x => x.released === 'no') ? ` · ${rc.items.filter(x => x.released === 'no').length} no liberadas` : ''}`))
          : rcStale ? L('out of date — the code changed', 'desactualizada — el código cambió') : L('not run yet', 'aún no ejecutada') }] : []),
      { k: 'write', label: L('Writing in SAP', 'Escritura en SAP'),
        state: o.status === 'applying' ? 'run' : o.status === 'done' ? 'done' : o.status === 'error' ? 'error' : 'todo',
        note: [o.status === 'done' ? (o.appliedTransport || '') : o.status === 'review' ? L('waiting for your approval', 'esperando tu aprobación') : o.status === 'inactive' && o.appliedActivateError ? `SAP: ${o.appliedActivateError}` : '',
          objLanguageVersion(o, implPolicy(settings)) === 'standard' ? L('Standard ABAP (Clean Core exception)', 'ABAP estándar (excepción de Clean Core)') : ''].filter(Boolean).join(' · ') },
      ]),
    ];
    // Object of a previous solution to remove before the transport: its only step is to verify that it is gone.
    const cv = o.cleanupVerify;
    if (o.obsolete) steps = [
      { k: 'cleanup', label: L('Removed from SAP (cleanup before the transport)', 'Eliminado de SAP (limpieza antes del transporte)'),
        state: cleanupRunning ? 'run' : !cv ? 'todo' : cv.result === 'deleted' ? 'done' : cv.result === 'unknown' ? 'warn' : 'error',
        note: cleanupRunning ? L('reading SAP…', 'leyendo SAP…') : cv ? `${(uiLang === 'es' ? { deleted: 'ya no existe en SAP', still_exists: 'todavía existe en SAP', unknown: 'no se pudo leer' } : { deleted: 'no longer in SAP', still_exists: 'still in SAP', unknown: 'could not be read' })[cv.result] ?? cv.result}${cv.transports?.length ? ` · ${L('in request', 'en la orden')} ${cv.transports.join(', ')}` : ''} · ${new Date(cv.at).toLocaleString()}` : L('not verified yet — remove it in SAP (ADT / SE80) or take it out of the request, then verify', 'aún no verificado — elimínalo en SAP (ADT / SE80) o sácalo de la orden y luego verifica') },
    ];
    // Contents shown when a step is unfolded.
    const box = 'mt-2 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900 px-3 py-2 text-xs text-gray-700 dark:text-white/70';
    // Notes before the first generation (the review notes exist only once there is code): saved as round 1.
    const bodiesGen = ob => {
      if (ob.generatedCode || isManual || !canDevelop) return null;
      const draft = preNoteDraft[ob.id] ?? '';
      const save = run => {
        const note = draft.trim();
        if (!note) { if (run && ob.reviewNotesAll) confirmAndRun([{ ...ob, status: 'planned', error: null }]); return; }
        const round = (ob.reviewRounds ?? 0) + 1;
        const patch = { reviewNote: note, reviewNotesAll: [String(ob.reviewNotesAll ?? '').trim(), `Round ${round}:\n${note}`].filter(Boolean).join('\n\n'), reviewRounds: round };
        updateObj(ob.id, patch);
        setPreNoteDraft(p => ({ ...p, [ob.id]: '' }));
        if (run) confirmAndRun([{ ...ob, ...patch }]);
      };
      return (
        <div className="mt-2 rounded-lg border border-violet-200 dark:border-violet-800 bg-white dark:bg-gray-900 px-3 py-2 space-y-1.5">
          <p className="text-xs font-semibold text-violet-700 dark:text-violet-300">{L('Notes for the generation', 'Notas para la generación')}</p>
          {ob.reviewNotesAll && <pre className="text-[11px] whitespace-pre-wrap text-gray-600 dark:text-white/60 max-h-40 overflow-auto">{ob.reviewNotesAll}</pre>}
          <textarea value={draft} onChange={e => setPreNoteDraft(p => ({ ...p, [ob.id]: e.target.value }))} rows={4}
            placeholder={L('What the generation must do or respect (they apply from the first generation and stay for the next rounds)', 'Qué debe hacer o respetar la generación (aplican desde la primera generación y se mantienen en las rondas siguientes)')}
            className="w-full text-xs rounded-lg border border-gray-200 dark:border-white/15 bg-white dark:bg-gray-800 px-2 py-1.5 text-gray-800 dark:text-white/80" />
          <div className="flex gap-2 flex-wrap">
            <button type="button" onClick={() => save(true)} disabled={(!draft.trim() && !ob.reviewNotesAll) || running}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-50">{draft.trim() ? L('Save and generate', 'Guardar y generar') : L('Generate with these notes', 'Generar con estas notas')}</button>
            <button type="button" onClick={() => save(false)} disabled={!draft.trim()}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-200 dark:border-white/15 text-gray-600 dark:text-white/60 disabled:opacity-50">{L('Save notes', 'Guardar notas')}</button>
          </div>
        </div>
      );
    };
    const bodies = {
      existing: implPolicy(settings).existing_detect !== 'off' ? existingPanel({ inStep: true }) : null,
      desc: o.description ? <div className={`${box} whitespace-pre-line text-sm`}>{o.description}
        {o.sapContext && !o.sapContext.error && (
          <div className="mt-2 pt-2 border-t border-gray-200 dark:border-white/10 whitespace-normal">
            <p className="text-xs font-semibold text-violet-700 dark:text-violet-300">{L(`Read from SAP (${o.sapContext.parent}${o.sapContext.env ? ` · ${o.sapContext.env}` : ''})`, `Leído de SAP (${o.sapContext.parent}${o.sapContext.env ? ` · ${o.sapContext.env}` : ''})`)} · {new Date(o.sapContext.at).toLocaleString()}</p>
            <p className="text-xs mt-0.5">{o.sapContext.summary}</p>
            {o.sapContext.components?.length > 0 && <ul className="mt-1 text-xs space-y-0.5">{o.sapContext.components.map((c, n) => <li key={n}><span className="font-mono">{c.name}</span> — {c.meaning}</li>)}</ul>}
            {(o.sapContext.facts ?? []).length > 0 && <ul className="mt-1 text-xs list-disc pl-4 text-gray-500 dark:text-white/50">{o.sapContext.facts.map((f, n) => <li key={n}>{f}</li>)}</ul>}
          </div>)}
        {o.parentClass && canDevelop && (
          <div className="mt-2 pt-2 border-t border-gray-200 dark:border-white/10 whitespace-normal space-y-1.5">
            {(() => { const ie = investEnvFor(o) ?? sapConfig; const fromCtx = !!contextEnvId && ie?.id === contextEnvId; return (
              <p className="text-xs text-gray-600 dark:text-white/60">{L('Environment of the investigation', 'Ambiente de la investigación')}: <span className="font-medium">{ie?.name ?? '—'}{ie?.client ? ` · ${L('client', 'mandante')} ${ie.client}` : ''}</span>{fromCtx ? L(' (compiled context)', ' (contexto compilado)') : ''}</p>); })()}
            <textarea value={ctxQuestion[o.id] ?? ''} onChange={e => setCtxQuestion(p => ({ ...p, [o.id]: e.target.value }))} rows={2}
              placeholder={L(`What to find in SAP about ${o.parentClass} (optional)`, `Qué buscar en SAP sobre ${o.parentClass} (opcional)`)}
              className="w-full text-xs rounded-lg border border-gray-200 dark:border-white/15 bg-white dark:bg-gray-800 px-2 py-1.5" />
            <button type="button" disabled={ctxRunning.has(o.id) || running}
              onClick={async () => {
                setCtxRunning(p => new Set(p).add(o.id));
                try {
                  const _pr = await sapFetchSourceDetail(sapConfig, 'class_def', o.parentClass);
                  const _def = _pr.source ? _pr.source.split(/^\s*CLASS\s+\S+\s+IMPLEMENTATION\b/im)[0] : (o.interfaceContext ?? '');
                  const _envSel = investEnvFor(o);
                  await investigateParentContext(o, o.parentClass, _def, ctxQuestion[o.id] ?? '', _envSel);
                  setCtxQuestion(p => ({ ...p, [o.id]: '' }));
                } finally { setCtxRunning(p => { const n = new Set(p); n.delete(o.id); return n; }); }
              }}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-50 inline-flex items-center gap-1">
              {ctxRunning.has(o.id) && <Loader2 size={12} className="animate-spin" />}{L('Investigate in SAP again', 'Investigar en SAP de nuevo')}
            </button>
          </div>)}
      </div> : null,
      pkgtr: (
        <div className={box}>
          <p>{L('Package', 'Paquete')}: <span className="font-mono">{packageReq || '—'}</span></p>
          <p>{L('Transport request', 'Orden de transporte')}: <span className="font-mono">{transportReq || L('a new one will be created', 'se creará una nueva')}</span></p>
          <p>{L('Request description', 'Descripción de la orden')}: {caseTransportDescription(caseData, settings)}</p>
        </div>),
      deps: deps.length ? (
        <ul className={`${box} space-y-0.5`}>
          {deps.map(d => <li key={d.id}><span className="font-mono">{d.name}</span> · {(uiLang === 'es' ? { planned: 'planificado', manual: 'manual', done: 'listo', skipped: 'excluido', review: 'en revisión', error: 'error', inactive: 'inactivo', blocked: 'bloqueado' } : {})[d.status] ?? d.status}{d.sapVerify ? ` · ${L('SAP', 'SAP')}: ${d.sapVerify.result}` : ''}</li>)}
        </ul>) : null,
      verify: stepVerifyDetail(o) ?? (o.error ? <p className={`${box} text-red-600 dark:text-red-400`}>{o.error}</p> : null),
      gen: (o.status === 'review' || o.incomplete || o.status === 'inactive') && o.generatedCode ? <div className="mt-2">{reviewPanel(o)}</div>
        : o.generatedCode ? <pre className="mt-2 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-black/40 text-green-700 dark:text-green-300 text-xs p-3 overflow-auto max-h-[32rem] leading-relaxed">{o.generatedCode}</pre> : bodiesGen(o),
      cov: null,   // rendered below (detail of the check)
      cleanup: o.cleanupVerify || o.removedInSap ? <div className={box}>{o.removedInSap && <p className="mb-1 text-green-700 dark:text-green-400">{L('Removed by the platform', 'Eliminado por la plataforma')} · {new Date(o.removedInSap.at).toLocaleString()}{o.removedInSap.by ? ` · ${o.removedInSap.by}` : ''}{o.removedInSap.transport ? ` · ${o.removedInSap.transport}` : ''}{o.removedInSap.backup ? ` · ${L('copy of its source kept', 'copia de su código guardada')} (${o.removedInSap.backup.length} ${L('chars', 'caracteres')})` : ''}</p>}<p>{o.cleanupVerify?.summary}</p>{(o.cleanupVerify?.items ?? []).map((x, n) => <p key={n} className="mt-0.5"><span className="font-mono">{x.name}</span> ({x.type}) — {x.exists === 'no' ? L('not in SAP', 'no está en SAP') : x.exists === 'yes' ? L('still in SAP', 'todavía en SAP') : L('not read', 'sin leer')}{x.transport ? ` · ${x.transport}` : ''}{x.evidence ? <span className="text-gray-500 dark:text-white/45"> — {x.evidence}</span> : null}</p>)}</div> : null,
      write: (stepWriteDetail(o) || (o.error && !isManual)) ? (
        <div className="mt-2 space-y-1.5">
          {o.error && !isManual && <p className="text-xs text-red-600 dark:text-red-400 flex items-start gap-1"><AlertTriangle size={11} className="mt-0.5 shrink-0" />{o.error}</p>}
          {stepWriteDetail(o)}
        </div>) : null,
    };
    // A step under review (code generation) starts unfolded; clicking toggles it either way.
    const isStepOpen = k => openSteps.has(`${o.id}:${k}`) !== (k === 'gen' && (o.status === 'review' || !!o.incomplete || o.status === 'inactive'));
    const icon = st => st === 'run' ? <Loader2 size={14} className="animate-spin text-blue-600 dark:text-blue-400" />
      : st === 'done' ? <CheckCircle2 size={14} className="text-green-500" />
      : st === 'warn' ? <AlertTriangle size={14} className="text-amber-600 dark:text-amber-400" />
      : st === 'error' ? <XCircle size={14} className="text-red-600 dark:text-red-400" />
      : <span className="inline-block w-3.5 h-3.5 rounded-full border-2 border-gray-200 dark:border-gray-600" />;
    const pillCls = 'text-[10px] font-semibold px-1.5 py-0.5 rounded-full leading-none';
    const pill = st => st === 'run' ? <span className={`${pillCls} bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-300`}>{L('Running…', 'Ejecutando…')}</span>
      : st === 'done' ? <span className={`${pillCls} bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300`}>{L('Done', 'Listo')}</span>
      : st === 'warn' ? <span className={`${pillCls} bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-300`}>{L('Warning', 'Aviso')}</span>
      : st === 'error' ? <span className={`${pillCls} bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-300`}>{L('Error', 'Error')}</span>
      : <span className={`${pillCls} bg-gray-50 dark:bg-gray-700 text-gray-400 dark:text-gray-500`}>{L('Pending', 'Pendiente')}</span>;
    const bg = st => st === 'done' ? 'border-green-100 dark:border-green-900/40 bg-green-50/40 dark:bg-green-900/10'
      : st === 'error' ? 'border-red-100 dark:border-red-900/40 bg-red-50/30 dark:bg-red-900/10'
      : st === 'warn' ? 'border-amber-100 dark:border-amber-900/40 bg-amber-50/20 dark:bg-amber-900/10'
      : st === 'run' ? 'border-blue-100 dark:border-blue-800/40 bg-blue-50/20 dark:bg-blue-900/10'
      : 'border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800/20';
    const ST_LABEL = uiLang === 'es'
      ? { covered: 'cubierto', partial: 'parcial', missing: 'falta', other_object: 'otro objeto', pending_decision: 'decisión pendiente' }
      : { covered: 'covered', partial: 'partial', missing: 'missing', other_object: 'other object', pending_decision: 'pending decision' };
    const ST_CLS = { covered: 'text-green-700 dark:text-green-400', partial: 'text-amber-600', missing: 'text-red-600 dark:text-red-400', other_object: 'text-gray-500', pending_decision: 'text-violet-600 dark:text-violet-300' };
    const allDone = steps.every(x => x.state === 'done');
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide flex-1">{L('Implementation checklist', 'Checklist de implementación')}{standalone ? '' : ` · ${o.name}`}</span>
          {allDone && <span className="text-[10px] font-medium text-green-600 dark:text-green-400 flex items-center gap-1"><CheckCircle2 size={10} />{L('Implemented', 'Implementado')}</span>}
        </div>
        <div className="space-y-1">
          {steps.map((st, i) => (
            <div key={st.k} className={`rounded-lg border transition-colors ${bg(st.state)}`}>
              <div className={`flex items-start gap-2.5 px-3 py-2 ${(bodies[st.k] || (st.k === 'cov' && cov) || (st.k === 'ref' && rc && rc.items.length)) ? 'cursor-pointer' : ''}`}
                onClick={e => { if (e.target.closest('button,summary,a,textarea,input')) return; if (bodies[st.k] || (st.k === 'cov' && cov) || (st.k === 'ref' && rc && rc.items.length)) toggleStep(`${o.id}:${st.k}`); }}>
                <div className="shrink-0 mt-0.5">{icon(st.state)}</div>
                <span className="shrink-0 mt-0.5 w-4 h-4 rounded-full bg-gray-100 dark:bg-gray-700 text-[9px] font-bold text-gray-500 dark:text-gray-400 flex items-center justify-center leading-none">{i + 1}</span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">{st.label}</span>
                    {pill(st.state)}
                    {st.k === 'verify' && canDevelop && mvp.on && !verifyingIds.has(o.id) && o.status !== 'skipped' && !running && (
                      <button type="button" onClick={() => verifyManualInSap(o)} className="text-[11px] text-blue-700 dark:text-blue-300 underline">
                        {o.sapVerify ? L('Verify again', 'Verificar de nuevo') : L('Verify in SAP', 'Verificar en SAP')}
                      </button>
                    )}
                    {st.k === 'cleanup' && canDevelop && autoImplEnabled && implPolicy(settings).cleanup_delete === 'on' && o.cleanupVerify?.result !== 'deleted'
                      && /^(Z|Y)/i.test(String(o.name)) && !isProtectedSapEnv(sapConfig) && !cleanupRunning && (
                      <button type="button" onClick={() => deleteFromSap(o)} disabled={!!deletingId || running}
                        className="text-[11px] text-red-700 dark:text-red-300 underline disabled:opacity-50">
                        {deletingId === o.id ? L('Removing…', 'Eliminando…') : L('Remove in SAP', 'Eliminar en SAP')}
                      </button>
                    )}
                    {st.k === 'cleanup' && canDevelop && !cleanupRunning && (
                      <button type="button" onClick={() => verifyCleanup()} className="text-[11px] text-blue-700 dark:text-blue-300 underline">
                        {L('Verify removal in SAP (all cleanup objects)', 'Verificar eliminación en SAP (todos los de limpieza)')}
                      </button>
                    )}
                    {st.k === 'write' && canDevelop && o.status === 'unverified' && o.generatedCode && objAdt(o) && !running && (
                      <button type="button" onClick={() => verifyWrittenObject(o)} className="text-[11px] text-green-700 dark:text-green-300 underline">
                        {L('Verify by reading SAP', 'Verificar leyendo SAP')}
                      </button>
                    )}
                    {st.k === 'write' && canDevelop && autoImplEnabled && o.generatedCode && !o.incomplete && !isManual && !running
                      && ['error', 'inactive', 'unverified', 'generated', 'review'].includes(o.status) && (
                      <button type="button" onClick={() => writeReviewed(o)} disabled={coverageRunning.has(o.id) || refRunning.has(o.id)}
                        className="text-[11px] text-amber-700 dark:text-amber-300 underline disabled:opacity-50">
                        {o.status === 'review' || o.status === 'generated' ? L('Write to SAP', 'Escribir en SAP') : L('Retry writing to SAP', 'Reintentar escritura en SAP')}
                      </button>
                    )}
                    {st.k === 'ref' && canDevelop && o.generatedCode && !refRunning.has(o.id) && (
                      <button type="button" onClick={() => runRefCheck(o)} className="text-[11px] text-violet-700 dark:text-violet-300 underline">
                        {rc || rcStale ? L('Check again', 'Verificar de nuevo') : L('Check in SAP', 'Verificar en SAP')}
                      </button>
                    )}
                    {st.k === 'cov' && canDevelop && covPol !== 'off' && o.generatedCode && !coverageRunning.has(o.id) && (
                      <button type="button" onClick={() => runCoverageCheck(o)} className="text-[11px] text-violet-700 dark:text-violet-300 underline">
                        {cov || covStale ? L('Check again', 'Verificar de nuevo') : L('Check coverage', 'Verificar cobertura')}
                      </button>
                    )}
                  </div>
                  {st.note && <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 leading-snug break-words">{st.note}</p>}
                  {isStepOpen(st.k) && st.k !== 'cov' && st.k !== 'ref' && bodies[st.k]}
                  {isStepOpen(st.k) && st.k === 'ref' && rc && rc.items.length > 0 && (
                    <div className={box}>
                      {rc.summary && <p className="text-gray-600 dark:text-white/60">{rc.summary}</p>}
                      <ul className="mt-1 space-y-0.5">
                        {rc.items.map((x, n) => (
                          <li key={n} className="flex gap-2">
                            <span className={`w-20 flex-shrink-0 font-medium ${x.exists === 'yes' ? 'text-green-700 dark:text-green-400' : x.exists === 'no' ? 'text-red-600 dark:text-red-400' : x.exists === 'planned' ? 'text-blue-600 dark:text-blue-300' : 'text-amber-600'}`}>
                              {(uiLang === 'es' ? { yes: 'existe', no: 'no existe', planned: 'planificado', unknown: 'sin leer' } : { yes: 'exists', no: 'not found', planned: 'planned', unknown: 'not read' })[x.exists]}
                            </span>
                            <span className="flex-1 text-gray-700 dark:text-white/70"><span className="font-mono">{x.name}</span> <span className="text-gray-400">({x.kind})</span>
                              {x.released === 'no' ? <span className="text-amber-600"> · {L('not released', 'no liberado')}</span> : x.released === 'yes' ? <span className="text-green-700 dark:text-green-400"> · {L('released', 'liberado')}</span> : null}
                              {x.evidence ? <span className="text-gray-500 dark:text-white/45"> — {x.evidence}</span> : null}
                              {x.cdsAlternative ? <span className="block text-amber-600">{L('Standard table read: use the released CDS view', 'Lectura de tabla estándar: usar la vista CDS liberada')} {x.cdsAlternative}</span> : null}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {isStepOpen(st.k) && st.k === 'cov' && cov && (cov.items.length > 0 || cov.risks.length > 0) && (
                    <div className={box}>
                      <p className="text-gray-600 dark:text-white/60">{cov.summary || L('Coverage detail', 'Detalle de la cobertura')}</p>
                      <ul className="mt-1 space-y-0.5">
                        {cov.items.map((x, n) => (
                          <li key={n} className="flex gap-2">
                            <span className="font-mono text-[10px] text-gray-400 w-14 flex-shrink-0">{x.ref}</span>
                            <span className={`w-24 flex-shrink-0 font-medium ${ST_CLS[x.status] ?? ''}`}>{ST_LABEL[x.status] ?? x.status}</span>
                            <span className="flex-1 text-gray-700 dark:text-white/70">{x.point}{x.evidence ? <span className="text-gray-500 dark:text-white/45"> — {x.evidence}</span> : null}</span>
                          </li>
                        ))}
                      </ul>
                      {cov.justified && cov.changes.length > 0 && (
                        <div className="mt-1.5">
                          <p className="font-semibold text-gray-700 dark:text-white/80">{L('Changes against SAP and why', 'Cambios frente a SAP y su justificación')}</p>
                          <ul className="mt-0.5 space-y-0.5">
                            {cov.changes.map((c, n) => (
                              <li key={n} className="flex gap-2">
                                <span className={`w-24 flex-shrink-0 font-medium ${c.basis === 'none' ? 'text-red-600 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}>{c.basis === 'none' ? L('no basis', 'sin respaldo') : c.basis === 'note' ? L('review note', 'nota de revisión') : 'spec'}</span>
                                <span className="flex-1 text-gray-700 dark:text-white/70">{c.where ? <span className="font-mono">{c.where}: </span> : null}{c.what}{c.why && c.why !== 'none' ? <span className="text-gray-500 dark:text-white/45"> — {c.why}</span> : null}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {cov.justified && cov.deviations.length > 0 && (
                        <div className="mt-1.5">
                          <p className="font-semibold text-red-600 dark:text-red-400">{L('Deviations from the verified logic', 'Desviaciones de la lógica verificada')}</p>
                          <ul className="list-disc pl-5 text-gray-700 dark:text-white/70">{cov.deviations.map((r, n) => <li key={n}>{r}</li>)}</ul>
                        </div>
                      )}
                      {cov.justified && cov.leftovers.length > 0 && (
                        <div className="mt-1.5">
                          <p className="font-semibold text-amber-700 dark:text-amber-300">{L('Leftovers to clean up', 'Pendientes por limpiar')}</p>
                          <ul className="list-disc pl-5 text-gray-700 dark:text-white/70">{cov.leftovers.map((r, n) => <li key={n}>{r}</li>)}</ul>
                        </div>
                      )}
                      {(cov.verdict !== 'ok' || covFlags > 0) && canDevelop && (
                        <div className="mt-2 pt-2 border-t border-gray-200 dark:border-white/10">
                          {cov.accepted
                            ? <p className="text-green-700 dark:text-green-400">{L('Gaps accepted', 'Brechas aceptadas')} · {cov.accepted.by} · {new Date(cov.accepted.at).toLocaleString()}{cov.accepted.note ? ` — ${cov.accepted.note}` : ''}</p>
                            : !canAcceptGaps ? <p className="text-[11px] text-gray-500 dark:text-white/45">{implPolicy(settings).coverage_accept === 'off' ? L('Accepting coverage gaps is off in the settings: fix the code or regenerate it.', 'Aceptar brechas de cobertura está desactivado en la configuración: corrige o regenera el código.') : L('Only admins, managers, area leaders and project managers can accept coverage gaps.', 'Solo administradores, gerentes, líderes de área y jefes de proyecto pueden aceptar brechas de cobertura.')}</p>
                            : <button type="button" onClick={() => {
                                const note = window.prompt(L('Why are these points accepted? (recorded in the object)', '¿Por qué se aceptan estos puntos? (queda registrado en el objeto)'), '');
                                if (note == null || !note.trim()) return;
                                updateObj(o.id, { coverage: { ...cov, accepted: { by: auth?.profile?.full_name ?? auth?.user?.email ?? '', at: new Date().toISOString(), note: note.trim().slice(0, 500) } } });
                                addLog(L(`${o.name}: coverage gaps accepted — ${note.trim()}`, `${o.name}: brechas de cobertura aceptadas — ${note.trim()}`), 'done');
                              }} className="text-[11px] text-green-700 dark:text-green-300 underline">{L('Accept the gaps with a reason', 'Aceptar las brechas con justificación')}</button>}
                        </div>
                      )}
                      {cov.risks.length > 0 && (
                        <div className="mt-1.5">
                          <p className="font-semibold text-amber-700 dark:text-amber-300">{L('Risks', 'Riesgos')}</p>
                          <ul className="list-disc pl-5 text-gray-700 dark:text-white/70">{cov.risks.map((r, n) => <li key={n}>{r}</li>)}</ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
                {(bodies[st.k] || (st.k === 'cov' && cov) || (st.k === 'ref' && rc && rc.items.length)) && (
                  <ChevronDown size={14} className={`shrink-0 mt-0.5 text-gray-400 transition-transform ${isStepOpen(st.k) ? '' : '-rotate-90'}`} />
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // ── Review before writing ──
  const [reviewNoteDraft, setReviewNoteDraft] = useState('');
  const [preNoteDraft, setPreNoteDraft] = useState({});
  const [ctxQuestion, setCtxQuestion] = useState({});   // question for a new SAP investigation of an object's parent class
  const [ctxRunning, setCtxRunning] = useState(() => new Set());
  const [ctxEnv, setCtxEnv] = useState({});
  // Default environment of the SAP investigation: the one of the compiled context (Spec tab), else the implementation one.
  const investEnvFor = o => environments.find(e => e.id === (ctxEnv[o.id] || o.investEnvId || contextEnvId)) ?? null;   // environment of the SAP investigation, by object id (may differ from the implementation one)   // notes for the FIRST generation of an object, by object id
  const [descOpenId, setDescOpenId] = useState(null);
  const [codeOpenId, setCodeOpenId] = useState(null);    // object whose generated code card is unfolded
  const [openSteps, setOpenSteps] = useState(() => new Set());
  // Foldable card around the creation guides / tools of an object (folded by default).
  const [toolsOpen, setToolsOpen] = useState(() => new Set());
  function toolsCard(titleEn, titleEs, content) {
    if (!content || !selectedObj) return null;
    // A finished object (done / excluded) has nothing left to create: no generation buttons. A guide
    // generated earlier is still shown, read-only.
    if (['done', 'skipped'].includes(selectedObj.status)) {
      const sp = configOps?.manualSpecs?.[selectedObj.id] ?? {};
      const saved = [[L('Creation guide', 'Guía de creación'), sp.spec], [L('ADT code', 'Código ADT'), sp.adtCode], [L('Configuration script', 'Script de configuración'), sp.configScript], ['BCset', sp.bcsetInfo]].filter(([, t]) => t);
      if (!saved.length) return null;
      content = (
        <div className="space-y-2">
          <p className="text-xs text-gray-500 dark:text-white/45">{L('The object is done: this is the guide used, for reference only.', 'El objeto está listo: esta es la guía que se usó, solo como referencia.')}</p>
          {saved.map(([t, txt]) => (
            <div key={t}>
              <p className="text-[11px] font-semibold text-gray-600 dark:text-white/60">{t}</p>
              <pre className="text-xs text-gray-800 dark:text-white/80 font-mono leading-relaxed whitespace-pre-wrap bg-gray-100 dark:bg-black/30 border border-gray-200 dark:border-white/10 rounded-lg p-3 max-h-[28rem] overflow-y-auto">{txt}</pre>
            </div>
          ))}
        </div>
      );
    }
    const key = selectedObj.id, open = toolsOpen.has(key);
    return (
      <div className="mt-3 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900 overflow-hidden">
        <button type="button" onClick={() => setToolsOpen(p => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; })}
          className="w-full px-3 py-2 flex items-center gap-1.5 text-left text-xs font-semibold text-gray-700 dark:text-white/75 hover:bg-gray-50 dark:hover:bg-white/5">
          <ChevronDown size={13} className={`transition-transform ${open ? '' : '-rotate-90'}`} />
          <FileText size={12} /> {L(titleEn, titleEs)}
        </button>
        {open && <div className="px-3 pb-3 [&>div]:mt-0 [&>div]:pt-0 [&>div]:border-t-0">{content}</div>}
      </div>
    );
  }   // unfolded checklist steps: "<objectId>:<step>"
  const toggleStep = key => setOpenSteps(p => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; });   // object whose full description is unfolded
  const [reviewShowAll, setReviewShowAll] = useState(false);
  const [reviewFolded, setReviewFolded] = useState(false);   // diff of the review card folded (the actions stay visible)
  function reviewPanel(o) {
    const isNew = o.reviewSource == null;
    const diff = isNew ? null : lineDiff(o.reviewSource, o.generatedCode);
    const added = diff ? diff.filter(d => d.t === '+').length : 0;
    const _mpol = implPolicy(settings);
    const modReview = isNew ? { problems: [] } : modificationCheck(o.reviewSource, o.generatedCode, _mpol, modificationVals(_mpol, { caseData, transport: o.transport || transportReq || '', user: auth?.profile?.full_name ?? '' }));
    const removed = diff ? diff.filter(d => d.t === '-').length : 0;
    // Unchanged runs longer than 6 lines are folded (3 lines of context on each side).
    const rows = [];
    if (diff) {
      for (let k = 0; k < diff.length;) {
        if (diff[k].t !== ' ') { rows.push(diff[k]); k++; continue; }
        let e = k; while (e < diff.length && diff[e].t === ' ') e++;
        const run = diff.slice(k, e);
        if (reviewShowAll || run.length <= 6) rows.push(...run);
        else { rows.push(...run.slice(0, k === 0 ? 0 : 3)); rows.push({ t: '…', l: L(`${run.length - (k === 0 ? 0 : 3) - (e === diff.length ? 0 : 3)} unchanged lines`, `${run.length - (k === 0 ? 0 : 3) - (e === diff.length ? 0 : 3)} líneas sin cambios`) }); rows.push(...run.slice(e === diff.length ? run.length : run.length - 3)); }
        k = e;
      }
    }
    const regenerate = () => {
      const note = reviewNoteDraft.trim() || (o.incomplete ? L('Output the COMPLETE source (the previous one was cut).', 'Entrega el código COMPLETO (el anterior se cortó).') : '');
      if (!note) return;
      // Every round keeps all the notes of this review and starts from the last proposal, so a fix asked
      // in an earlier round is not lost.
      const round = (o.reviewRounds ?? 0) + 1;
      const notes = [String(o.reviewNotesAll ?? '').trim(), `Round ${round}:\n${note}`].filter(Boolean).join('\n\n');
      const patch = { status: 'planned', generatedCode: null, incomplete: false, error: null, reviewNote: note, reviewNotesAll: notes, reviewRounds: round, reviewPrevProposal: o.generatedCode };
      updateObj(o.id, patch);
      setReviewNoteDraft('');
      confirmAndRun([{ ...o, ...patch }]);
    };
    return (
      <div className="mt-3 rounded-xl border border-violet-300 dark:border-violet-700 bg-white dark:bg-gray-900 overflow-hidden">
        <div className="px-3 py-2 bg-violet-50 dark:bg-violet-900/30 border-b border-violet-200 dark:border-violet-800 flex items-center justify-between gap-2 flex-wrap">
          <button type="button" onClick={() => setReviewFolded(v => !v)} className="text-xs font-semibold text-violet-800 dark:text-violet-200 flex items-center gap-1.5 text-left">
            <ChevronDown size={13} className={`transition-transform ${reviewFolded ? '-rotate-90' : ''}`} />
            <Eye size={12} /> {L('Review before writing — nothing has been written to SAP yet', 'Revisar antes de escribir — todavía no se escribió nada en SAP')}
            {diff && <span className="font-normal">· <span className="text-green-700 dark:text-green-400">+{added}</span> <span className="text-red-600 dark:text-red-400">-{removed}</span> {L('lines vs. the version in SAP', 'líneas frente a la versión en SAP')}</span>}
            {isNew && <span className="font-normal">· {L('new object (not in SAP yet)', 'objeto nuevo (aún no está en SAP)')}</span>}
          </button>
          {diff && !reviewFolded && <button type="button" onClick={() => setReviewShowAll(v => !v)} className="text-[11px] text-violet-700 dark:text-violet-300 underline">{reviewShowAll ? L('Fold unchanged lines', 'Plegar líneas sin cambios') : L('Show the whole source', 'Ver el código completo')}</button>}
        </div>
        {modReview.problems.length > 0 && (
          <div className={`px-3 py-1.5 text-[11px] border-b ${implPolicy(settings).modification_check === 'block' ? 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800' : 'bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'}`}>
            <p className="font-semibold">{L('Changes to existing code', 'Cambios al código existente')}: {modificationProblemText(modReview.problems, uiLang === 'es')}.</p>
            {modReview.lost?.length > 0 && <p className="font-mono mt-0.5 opacity-80 truncate">{modReview.lost.slice(0, 5).join(' · ')}</p>}
            <p className="mt-0.5">{implPolicy(settings).modification_check === 'block' ? L('It will not be written: regenerate it with a note (e.g. "keep the replaced code commented out").', 'No se va a escribir: regenera con una nota (p. ej. "deja comentado el código reemplazado").') : L('Warning only (Settings → SAP MCP ADT Policy → Changes to existing code).', 'Solo advertencia (Configuración → Política MCP ADT → Cambios al código existente).')}</p>
          </div>
        )}
        <div className={`max-h-[32rem] overflow-auto text-[11px] font-mono leading-relaxed ${reviewFolded ? 'hidden' : ''}`}>
          {diff ? rows.map((r, i) => (
            <div key={i} className={`px-3 whitespace-pre ${r.t === '+' ? 'bg-green-50 text-green-900 dark:bg-green-900/25 dark:text-green-200' : r.t === '-' ? 'bg-red-50 text-red-900 dark:bg-red-900/25 dark:text-red-200' : r.t === '…' ? 'text-gray-400 italic bg-gray-50 dark:bg-white/5' : 'text-gray-700 dark:text-white/70'}`}>
              <span className="select-none inline-block w-4 opacity-60">{r.t === '…' ? '' : r.t}</span>{r.l}
            </div>
          )) : (
            <pre className="px-3 py-2 whitespace-pre text-gray-800 dark:text-white/80">{o.generatedCode}{!isNew && L('\n\n(The sources are too large to compare here: the full proposal is shown.)', '\n\n(El código es demasiado grande para compararlo aquí: se muestra la propuesta completa.)')}</pre>
          )}
        </div>
        {canDevelop && (
          <div className="px-3 py-2 border-t border-violet-200 dark:border-violet-800 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              {o.incomplete
                ? <span className="text-xs text-red-600 dark:text-red-400">{L('Incomplete code — regenerate it (with notes if needed); it cannot be written.', 'Código incompleto — regenéralo (con notas si hace falta); no se puede escribir.')}</span>
                : <button type="button" onClick={() => writeReviewed(o)} disabled={!autoImplEnabled || coverageRunning.has(o.id) || refRunning.has(o.id)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-600 text-white disabled:opacity-50">{L('Write to SAP', 'Escribir en SAP')}</button>}
              <button type="button" onClick={() => updateObj(o.id, { status: 'planned', generatedCode: null, reviewSource: null, reviewNote: null, reviewNotesAll: null, reviewRounds: 0, reviewPrevProposal: null, error: null })}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-200 dark:border-white/15 text-gray-600 dark:text-white/60 hover:bg-gray-50 dark:hover:bg-white/5">{L('Discard', 'Descartar')}</button>
              <span className="text-[11px] text-gray-500 dark:text-white/40">{L("Write to SAP asks for confirmation and uses the case's package and transport.", 'Escribir en SAP pide confirmación y usa el paquete y la orden de transporte del caso.')}</span>
            </div>
            {o.reviewNotesAll && (
              <details className="text-[11px] text-gray-600 dark:text-white/50">
                <summary className="cursor-pointer">{L(`Notes so far (${o.reviewRounds ?? 1} round${(o.reviewRounds ?? 1) > 1 ? 's' : ''}) — all of them are applied again on the next round`, `Notas hasta ahora (${o.reviewRounds ?? 1} ronda${(o.reviewRounds ?? 1) > 1 ? 's' : ''}) — se vuelven a aplicar todas en la próxima ronda`)}</summary>
                <pre className="mt-1 whitespace-pre-wrap font-sans">{o.reviewNotesAll}</pre>
              </details>
            )}
            <div className="flex items-start gap-2">
              <textarea value={reviewNoteDraft} onChange={e => setReviewNoteDraft(e.target.value)} rows={2}
                placeholder={L('What should change? e.g. keep the existing cache method; do not remove the commented code yet', '¿Qué debe cambiar? p. ej. mantener el método de caché existente; no borrar aún el código comentado')}
                className="flex-1 text-xs border border-gray-200 dark:border-white/15 rounded-lg px-2 py-1.5 bg-white dark:bg-gray-800 dark:text-white" />
              <button type="button" onClick={regenerate} disabled={(!reviewNoteDraft.trim() && !o.incomplete) || running}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-50 whitespace-nowrap">{L('Regenerate with notes', 'Regenerar con notas')}</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ── Existing objects in SAP (safety net, pipeline Setup) ──
  // Objects of this case that already exist in SAP under another name (e.g. built by a previous
  // consultant) are matched to the blueprint objects; an accepted match renames the blueprint object.
  const [existingCheck, setExistingCheck] = useState(saved.existingCheck ?? null);
  const existingCheckRef = useRef(existingCheck);
  existingCheckRef.current = existingCheck;
  const [detecting, setDetecting] = useState(false);
  const [existingFolded, setExistingFolded] = useState(null);   // null = folded when everything is confirmed
  const bpSig = objs => (objs ?? []).map(o => `${o.id}:${String(o.name ?? '').toUpperCase()}:${o.status === 'skipped' ? 'x' : ''}`).sort().join('|');
  function saveExistingCheck(chk) {
    existingCheckRef.current = chk;
    setExistingCheck(chk);
    bpWrite(() => bpPut({ ...bpEntry(), objects: objectsRef.current, stopOnError, existingCheck: chk })).catch(e => console.warn('[blueprint] save existing check failed', e?.message));
  }
  function pendingMatches(chk) {
    const objs = objectsRef.current.map(liveObj);
    return (chk?.matches ?? []).filter(m => {
      if (m.state !== 'pending' && m.state !== 'duplicate') return false;
      const o = objs.find(x => x.id === m.blueprintId);
      // Manual tasks (customizing / key-user field steps, aiCapable false) are never written by the pipeline:
      // a match only informs, it does not stop the run.
      if (o && o.type === 'config' && o.aiCapable === false) return false;
      return o && o.status !== 'skipped' && String(o.name).toUpperCase() !== String(m.sapName).toUpperCase();
    });
  }
  async function detectExistingObjects({ mcpUrl } = {}) {
    const pol = implPolicy(settings);
    const mv = manualVerifyPolicy(settings);
    setDetecting(true);
    try {
      if (!sapConfig?.host) throw new Error('No SAP environment is selected for the implementation.');
      const url = String(mcpUrl || await sapVerifyMcpUrl() || '').replace(/\/mcp\/?$/, '').replace(/\/$/, '');
      const isAdt = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(sapConfig?.mcp_type);
      const cfg = { ...sapConfig, ...(isAdt ? { adt_mcp_url: url } : {}), proxyUrl: sapConfig.proxyUrl || sapConfig._vpnProxyUrl || '' };
      const mcp = url ? await buildSapMcpConfig(cfg, url) : undefined;
      if (!mcp?.length) throw new Error('No SAP MCP connection is available for this environment.');
      const objs = objectsRef.current.map(liveObj).filter(o => o.status !== 'skipped');
      const caseRefTxt = String(caseData.case_ref || (String(caseData.title ?? '').match(/^\s*([A-Z][A-Z0-9]{0,9}-\d{1,6})\b/) ?? [])[1] || '').trim();
      const prompt = `Find in the live SAP system the objects ALREADY BUILT for this case (for example by a previous consultant) and match them to the planned blueprint objects, so nothing is built twice. Use READ-ONLY tools only (runQuery / tableContents / searchObject / objectStructure / getObjectSource). At most 8 tool calls in total — the whole answer must be ready within 4 minutes: prefer one query that returns many rows over many small ones. Never create, change, lock or release anything.

Case reference: ${caseRefTxt || '(none — use the title keywords)'}
Case title: ${caseData.title ?? ''}
Package of the case: ${packageReq || '(not set)'}
Transport request of the case: ${transportReq || '(not set)'}

How to search:
1. Transport requests whose text names the case: SELECT TRKORR, AS4TEXT FROM E07T WHERE AS4TEXT LIKE '%<case reference>%' (any language)${transportReq ? `, plus ${transportReq}` : ''}; owner and status from E070 (AS4USER, TRSTATUS, STRKORR); their objects and their tasks' objects from E071.
2. Objects of the package: TADIR WHERE DEVCLASS = '<package>'.
3. Classes / CDS views whose short text names the case: SEOCLASSTX, DDDDLSRCT.
For a BAdI / enhancement implementation (ENHO) read which BAdI it implements and its implementing class; for a class, its methods or the start of its source — enough to know its role.

PLANNED BLUEPRINT OBJECTS (id | name | type | description):
${objs.map(o => `${o.id} | ${o.name} | ${o.type} | ${String(o.description ?? '').replace(/\s+/g, ' ').slice(0, 300)}`).join('\n')}

Match a blueprint object to a SAP object only when the SAP object plays the same role (same kind of object and purpose, e.g. the derivation class, the BAdI implementation of the same BAdI, its implementing class). One SAP object per blueprint object at most. When a blueprint object already has the exact SAP name and it exists, include it as a match with the same name. Never invent an object: list only what the tools returned.

Answer ONLY with this JSON (texts in the language of the descriptions):
{"found":[{"name":"","type":"","package":"","transport":"","owner":"","description":"","what":"what it does, one sentence"}],
 "matches":[{"blueprintId":"","sapName":"","confidence":"high"|"medium"|"low","reason":"one sentence"}],
 "summary":"one or two sentences"}`;
      const resp = await callClaude({
        feature: 'sap_implementation', model: mv.model || genModel,
        system: 'You are an SAP technical consultant who finds the existing development of a case in a live system with read-only tools and matches it to a plan. Answer only with JSON.',
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        max_tokens: implNum(pol, 'existing_detect_max_tokens', 1000), mcp_servers: mcp,
      });
      const text = typeof resp === 'string' ? resp : (resp?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n');
      const m = text.match(/\{[\s\S]*"matches"[\s\S]*\}/);
      let out = null;
      try { out = m ? JSON.parse(m[0]) : null; } catch { out = null; }
      if (!out) throw new Error(`The detection answer could not be read: ${text.slice(0, 160)}`);
      const prev = existingCheckRef.current?.matches ?? [];
      const ids = new Set(objs.map(o => o.id));
      const matches = (Array.isArray(out.matches) ? out.matches : []).filter(x => ids.has(x?.blueprintId) && String(x?.sapName ?? '').trim()).map(x => {
        const o = objs.find(y => y.id === x.blueprintId);
        const sapName = String(x.sapName).trim().toUpperCase();
        const same = String(o.name).toUpperCase() === sapName;
        // A decision taken before for the same pair is kept.
        const old = prev.find(p => p.blueprintId === x.blueprintId && String(p.sapName).toUpperCase() === sapName);
        return { blueprintId: x.blueprintId, blueprintName: o.name, sapName, confidence: ['high', 'medium', 'low'].includes(x.confidence) ? x.confidence : 'medium', reason: String(x.reason ?? '').slice(0, 300),
          state: same ? 'aligned' : (old?.state === 'dismissed' ? 'dismissed' : 'pending') };
      });
      // One SAP object claimed by two blueprint objects (e.g. the plan has a derivation class and a BAdI
      // implementing class, and in SAP one class does both): the second one is a duplicate to merge.
      matches.forEach(x => {
        if (x.state !== 'pending') return;
        const owner = matches.find(y => y !== x && y.sapName === x.sapName && (y.state === 'aligned' || y.state === 'applied'));
        if (owner) { x.state = 'duplicate'; x.mergeInto = owner.blueprintId; x.mergeIntoName = owner.blueprintName; }
      });
      const chk = { at: new Date().toISOString(), error: null, errorAt: null, env: sapConfig?.name ?? null, by: auth?.profile?.full_name ?? null, sig: bpSig(objectsRef.current.map(liveObj)),
        summary: String(out.summary ?? '').slice(0, 500), matches,
        found: (Array.isArray(out.found) ? out.found : []).slice(0, 40).map(f => ({ name: String(f.name ?? '').toUpperCase(), type: String(f.type ?? ''), package: String(f.package ?? ''), transport: String(f.transport ?? ''), owner: String(f.owner ?? ''), description: String(f.description ?? '').slice(0, 200), what: String(f.what ?? '').slice(0, 300) })) };
      // Objects that are already aligned are known to exist: the run revises them.
      matches.filter(x => x.state === 'aligned').forEach(x => { const o = objs.find(y => y.id === x.blueprintId); if (o && !o.existingInSap) updateObj(o.id, { existingInSap: true }); });
      saveExistingCheck(chk);
      return chk;
    } catch (e) {
      const chk = { ...(existingCheckRef.current ?? {}), error: (e?.message ?? String(e)).slice(0, 300), errorAt: new Date().toISOString() };
      saveExistingCheck(chk);
      return chk;
    } finally {
      setDetecting(false);
    }
  }
  function applyExistingMatch(m) {
    const o = objectsRef.current.map(liveObj).find(x => x.id === m.blueprintId);
    if (!o) return;
    const tag = '[Existe en SAP] ';
    updateObj(o.id, { name: m.sapName, previousName: o.name, existingInSap: true,
      description: String(o.description ?? '').startsWith('[Existe en SAP') ? o.description : tag + (o.description ?? '') });
    renameReferences(o.name, m.sapName, [o.id]);
    const chk = existingCheckRef.current;
    const next = { ...chk, matches: (chk?.matches ?? []).map(x => x === m || (x.blueprintId === m.blueprintId && x.sapName === m.sapName) ? { ...x, state: 'applied' } : x) };
    next.sig = bpSig(objectsRef.current.map(liveObj));
    saveExistingCheck(next);
  }
  // A blueprint object renamed or merged: the other objects' descriptions that name it now name the SAP
  // object, so their generation and their SAP verification compare against the right name.
  function renameReferences(oldName, newName, skipIds = []) {
    if (!oldName || !newName || oldName.toUpperCase() === newName.toUpperCase()) return;
    const re = new RegExp(`\\b${oldName.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&')}\\b`, 'gi');
    objectsRef.current.map(liveObj).forEach(x => {
      if (skipIds.includes(x.id) || !re.test(String(x.description ?? ''))) return;
      re.lastIndex = 0;
      updateObj(x.id, { description: String(x.description).replace(re, newName) });
    });
  }

  // Merge a duplicate into the blueprint object that already maps to the same SAP object: its requirements
  // go into that object's description, it is excluded, and the objects that depended on it depend on that one.
  function mergeExistingMatch(m) {
    const objs = objectsRef.current.map(liveObj);
    const dup = objs.find(x => x.id === m.blueprintId), into = objs.find(x => x.id === m.mergeInto);
    if (!dup || !into) return;
    updateObj(into.id, { description: `${into.description ?? ''}\n[Incluye el rol de ${dup.name}, que en SAP es esta misma clase] ${dup.description ?? ''}` });
    updateObj(dup.id, { status: 'skipped', mergedInto: into.id, appliedNote: `Merged into ${into.name}: the same object in SAP.`, error: null });
    renameReferences(dup.name, into.name, [dup.id]);
    objs.filter(o => (o.dependsOn ?? []).includes(dup.id)).forEach(o => updateObj(o.id, {
      dependsOn: [...new Set((o.dependsOn ?? []).map(d => d === dup.id ? into.id : d))].filter(d => d !== o.id) }));
    const chk = existingCheckRef.current;
    const next = { ...chk, matches: (chk?.matches ?? []).map(x => (x.blueprintId === m.blueprintId && x.sapName === m.sapName) ? { ...x, state: 'merged' } : x) };
    next.sig = bpSig(objectsRef.current.map(liveObj));
    saveExistingCheck(next);
  }
  function dismissExistingMatch(m) {
    const chk = existingCheckRef.current;
    saveExistingCheck({ ...chk, matches: (chk?.matches ?? []).map(x => (x.blueprintId === m.blueprintId && x.sapName === m.sapName) ? { ...x, state: 'dismissed' } : x) });
  }
  function existingPanel({ inStep = false } = {}) {
    const chk = existingCheck;
    const folded = inStep ? false : (existingFolded ?? !!(chk?.at && !pendingMatches(chk).length));
    const pend = pendingMatches(chk);
    const matchedSap = new Set((chk?.matches ?? []).map(x => x.sapName));
    const others = (chk?.found ?? []).filter(f => !matchedSap.has(f.name));
    const conf = { high: 'text-green-700 dark:text-green-300', medium: 'text-amber-700 dark:text-amber-300', low: 'text-gray-500 dark:text-white/40' };
    return (
      <div className={inStep ? 'mt-2 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900 px-3 py-2 space-y-2' : 'rounded-xl border border-gray-200 dark:border-white/10 p-3 space-y-2'}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <button type="button" onClick={() => !inStep && setExistingFolded(!folded)} className="text-sm font-semibold text-gray-800 dark:text-white/85 flex items-center gap-1.5 text-left">
              <ChevronDown size={14} className={`transition-transform ${folded ? '-rotate-90' : ''}`} />
              {L('Existing objects in SAP', 'Objetos existentes en SAP')}
              {chk?.at && <span className="text-xs font-normal text-gray-500 dark:text-white/45">· {(chk.matches ?? []).length} {L('matched', 'emparejados')}{pendingMatches(chk).length ? ` · ${pendingMatches(chk).length} ${L('to confirm', 'por confirmar')}` : ''}</span>}
            </button>
            <p className="text-xs text-gray-500 dark:text-white/45">{L('Objects of this case already in SAP (case transports, package, texts) matched to the blueprint. Accepting renames the blueprint object to its SAP name: the run then revises it instead of creating a duplicate.', 'Objetos de este caso que ya están en SAP (órdenes del caso, paquete, textos), emparejados con el blueprint. Al aceptar, el objeto del blueprint toma su nombre de SAP: la corrida lo revisa en lugar de crear un duplicado.')}</p>
          </div>
          <button type="button" onClick={() => detectExistingObjects()} disabled={detecting || running || !canDevelop}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5">
            {detecting ? <><Loader2 size={12} className="animate-spin" /> {L('Reading SAP…', 'Leyendo SAP…')}</> : <><Eye size={12} /> {chk?.at ? L('Detect again', 'Detectar de nuevo') : L('Detect existing objects', 'Detectar objetos existentes')}</>}
          </button>
        </div>
        {chk?.error && (!chk.at || chk.errorAt > chk.at) && <p className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1"><AlertTriangle size={11} /> {L('Detection failed', 'La detección falló')}: {chk.error}</p>}
        {!folded && (<>
        {chk?.at && (
          <p className="text-[11px] text-gray-400 dark:text-white/35">{L('Last detection', 'Última detección')} {new Date(chk.at).toLocaleString()}{chk.env ? ` · ${chk.env}` : ''}{chk.by ? ` · ${chk.by}` : ''}{chk.sig && chk.sig !== bpSig(objects) ? L(' · the blueprint changed since — detect again', ' · el blueprint cambió desde entonces — detecta de nuevo') : ''}</p>
        )}
        {chk?.summary && <p className="text-xs text-gray-700 dark:text-white/70">{chk.summary}</p>}
        {(chk?.matches ?? []).length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-gray-500 dark:text-white/40"><th className="py-1 pr-2">{L('Blueprint object', 'Objeto del blueprint')}</th><th className="py-1 pr-2">{L('In SAP', 'En SAP')}</th><th className="py-1 pr-2">{L('Why', 'Motivo')}</th><th className="py-1"></th></tr></thead>
              <tbody>
                {chk.matches.map((m, i) => {
                  const cur = objects.find(o => o.id === m.blueprintId);
                  return (
                    <tr key={i} className="border-t border-gray-100 dark:border-white/10 align-top">
                      <td className="py-1.5 pr-2 font-mono">{m.state === 'applied' ? (cur?.previousName ?? m.blueprintName) : (cur?.name ?? m.blueprintName)}</td>
                      <td className="py-1.5 pr-2 font-mono">{m.sapName} <span className={`font-sans ${conf[m.confidence] ?? ''}`}>({L(m.confidence, { high: 'alta', medium: 'media', low: 'baja' }[m.confidence] ?? m.confidence)})</span></td>
                      <td className="py-1.5 pr-2 text-gray-600 dark:text-white/60">{m.reason}</td>
                      <td className="py-1.5 whitespace-nowrap text-right">
                        {m.state === 'duplicate' && canDevelop ? (
                          <span className="inline-flex gap-1">
                            <button type="button" onClick={() => mergeExistingMatch(m)} title={L(`In SAP one object plays both roles: move this object's requirements into ${m.mergeIntoName} and exclude it`, `En SAP un mismo objeto cumple ambos roles: pasar los requisitos de este objeto a ${m.mergeIntoName} y excluirlo`)} className="px-2 py-0.5 rounded-md bg-green-50 text-green-700 border border-green-200 hover:bg-green-100 dark:bg-green-900/20 dark:text-green-300 dark:border-green-800">{L('Merge into', 'Fusionar en')} {m.mergeIntoName}</button>
                            <button type="button" onClick={() => dismissExistingMatch(m)} className="px-2 py-0.5 rounded-md bg-gray-50 text-gray-600 border border-gray-200 hover:bg-gray-100 dark:bg-white/5 dark:text-white/60 dark:border-white/10">{L('Not the same', 'No es el mismo')}</button>
                          </span>
                        ) : m.state === 'pending' && canDevelop ? (
                          <span className="inline-flex gap-1">
                            <button type="button" onClick={() => applyExistingMatch(m)} className="px-2 py-0.5 rounded-md bg-green-50 text-green-700 border border-green-200 hover:bg-green-100 dark:bg-green-900/20 dark:text-green-300 dark:border-green-800">{L('Use SAP object', 'Usar objeto de SAP')}</button>
                            <button type="button" onClick={() => dismissExistingMatch(m)} className="px-2 py-0.5 rounded-md bg-gray-50 text-gray-600 border border-gray-200 hover:bg-gray-100 dark:bg-white/5 dark:text-white/60 dark:border-white/10">{L('Not the same', 'No es el mismo')}</button>
                          </span>
                        ) : (
                          <span className={`inline-flex items-center gap-1 ${m.state === 'dismissed' ? 'text-gray-400' : 'text-green-600 dark:text-green-400'}`}>
                            {m.state === 'dismissed' ? <><X size={11} /> {L('Kept as new', 'Se mantiene como nuevo')}</> : <><Check size={11} /> {m.state === 'aligned' ? L('Same name', 'Mismo nombre') : m.state === 'merged' ? `${L('Merged into', 'Fusionado en')} ${m.mergeIntoName ?? L('the same SAP object', 'el mismo objeto de SAP')}` : L('Renamed', 'Renombrado')}</>}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {others.length > 0 && (
          <div>
            <p className="text-xs font-semibold text-gray-600 dark:text-white/60 mt-1">{L('Also in SAP for this case (not in the blueprint)', 'También en SAP para este caso (no están en el blueprint)')}</p>
            <ul className="text-xs text-gray-600 dark:text-white/60 space-y-0.5 mt-0.5">
              {others.map((f, i) => <li key={i}><span className="font-mono">{f.name}</span>{f.type ? ` · ${f.type}` : ''}{f.transport ? ` · ${f.transport}` : ''}{f.owner ? ` (${f.owner})` : ''}{f.what ? ` — ${f.what}` : ''}</li>)}
            </ul>
            <p className="text-[11px] text-gray-400 dark:text-white/35 mt-0.5">{L('The run does not touch them. Add one to the blueprint (Edit / Add object) if the solution must change it.', 'La corrida no los toca. Agrega uno al blueprint (Editar / Agregar objeto) si la solución debe cambiarlo.')}</p>
          </div>
        )}
        {chk?.at && !(chk.matches ?? []).length && !others.length && <p className="text-xs text-gray-500">{L('Nothing of this case was found in SAP: every blueprint object will be created.', 'No se encontró nada de este caso en SAP: se crearán todos los objetos del blueprint.')}</p>}
        </>)}
        {pend.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1"><AlertTriangle size={11} /> {L(`${pend.length} match(es) to confirm before running.`, `${pend.length} emparejamiento(s) por confirmar antes de correr.`)}</p>}
      </div>
    );
  }

  // ── Manual objects: verify in SAP with read-only tools ──
  // (Settings → SAP MCP ADT Policy → Implementation → Manual objects — verification in SAP)
  const [verifyingIds, setVerifyingIds] = useState(() => new Set());
  async function sapVerifyMcpUrl() {
    const isAdt = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(sapConfig?.mcp_type);
    if (!isAdt) return (await resolveVmUrl(sapConfig?.mcp_server_url?.trim() || ssCtx.settings['sap_mcp_server_url'] || '')) || sapConfig?.mcp_server_url?.trim() || ssCtx.settings['sap_mcp_server_url'] || '';
    let url = sapConfig?.adt_mcp_url?.trim() || '';
    try {
      const { data } = await supabase.from('system_settings').select('value').eq('key', 'adt_bridge_tunnel_url').maybeSingle();
      if (data?.value) url = String(data.value).trim();
    } catch { /* best-effort */ }
    return url;
  }
  async function verifyManualInSap(obj, { mcpUrl } = {}) {
    const mv = manualVerifyPolicy(settings);
    const finish = (r) => {
      const sapVerify = { ...r, at: new Date().toISOString(), env: sapConfig?.name ?? null, by: auth?.profile?.full_name ?? null };
      const passes = r.result === 'ok' || (r.result === 'unverifiable' && mv.unverifiable === 'continue');
      if (r.result === 'ok') {
        updateObj(obj.id, { status: 'done', manualDone: true, sapVerify, appliedAt: sapVerify.at, appliedNote: `Verified in SAP${sapVerify.env ? ` (${sapVerify.env})` : ''}: ${r.summary}`, error: null });
        addLog(`${obj.name}: ✓ verified in SAP — ${r.summary}`, 'done');
      } else if (r.result === 'unverifiable') {
        updateObj(obj.id, { sapVerify, error: mv.unverifiable === 'fail' ? `Could not be verified in SAP: ${r.summary}` : null });
        addLog(`${obj.name}: ⚠ could not be verified in SAP — ${r.summary}${passes ? ' (continuing, per the verification settings)' : ''}`, 'warn');
      } else {
        updateObj(obj.id, { status: obj.status === 'done' ? 'manual' : (obj.status ?? 'planned'), manualDone: false, sapVerify, error: `Not in place in SAP (${r.result}): ${r.summary}` });
        addLog(`${obj.name}: ✗ not in place in SAP (${r.result}) — ${r.summary}`, 'error');
      }
      return { ...sapVerify, passes };
    };
    if (!sapConfig?.host) return finish({ result: 'unverifiable', summary: 'No SAP environment is selected for the implementation.', checks: [] });
    setVerifyingIds(p => new Set(p).add(obj.id));
    addLog(`${obj.name}: checking in SAP (read-only)…`, 'info');
    try {
      const url = String(mcpUrl || await sapVerifyMcpUrl() || '').replace(/\/mcp\/?$/, '').replace(/\/$/, '');
      const isAdt = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(sapConfig?.mcp_type);
      const cfg = { ...sapConfig, ...(isAdt ? { adt_mcp_url: url } : {}), proxyUrl: sapConfig.proxyUrl || sapConfig._vpnProxyUrl || '' };
      const mcp = url ? await buildSapMcpConfig(cfg, url) : undefined;
      if (!mcp?.length) return finish({ result: 'unverifiable', summary: 'No SAP MCP connection is available for this environment.', checks: [] });
      const full = objectsRef.current.find(o => o.id === obj.id) ?? obj;
      const guide = String(configOps?.manualSpecs?.[obj.id]?.spec ?? '').slice(0, 4000);
      const prompt = `Verify, with READ-ONLY SAP tools, that a manually created SAP object is in place in this system. Never create, change or delete anything.

OBJECT
Name: ${full.name}
Blueprint type: ${BP_TYPES[full.type]?.label ?? full.type}
Description: ${full.description ?? ''}
Expected package: ${packageReq || '(none set in the pipeline)'}
${guide ? `Creation instructions given to the consultant:\n${guide}\n` : ''}${isBcObject(full) ? `Names the consultant was given for the ADT Business Configuration wizard (check that these objects exist; a different name is a mismatch only when no equivalent object exists):\n${bcWizardText(bcWizardValues(full, objectsRef.current, { packageName: full.package || packageReq, transport: full.transport || transportReq }))}\n` : ''}
HOW TO CHECK (use only the available tools, e.g. searchObject, objectStructure, ddicElement, runQuery, tableContents; at most 10 calls):
- Custom fields (ZZ1_* / YY1_*): runQuery SELECT TABNAME, FIELDNAME, ROLLNAME, DATATYPE, LENG FROM DD03L WHERE FIELDNAME = '<field>' (the field may sit in an extension include or append of the table named in the description); compare table/node, type and length with the description. Package: TADIR (PGMID, OBJECT, OBJ_NAME, DEVCLASS) for the field's data element (ROLLNAME) and for the include / append that holds it.
- Repository objects (classes, BAdI / enhancement implementations, data elements, function groups…): searchObject by name, then TADIR for DEVCLASS. For a BAdI implementation also confirm the BAdI it implements and its implementing class when the tools show them.
- Packages: TDEVC WHERE DEVCLASS = '<package>'. Field meanings: PARENTCL = super package, DLVUNIT = software component, PDEVCLASS = transport layer (NOT the parent package), KORRFLAG = X when recorded in transports. The software component and transport layer are correct when they match the super package's (read its TDEVC row too). For the transport, read E071 (OBJECT DEVC) and the request's text in E07T (any language: filter only by TRKORR, the text is often in S or the logon language) so the summary names the request and its description.
- Customizing (layouts, settings): read the table that stores it when you know it; if the tools cannot read it, answer "unverifiable" — never guess.
- When an expected package is given, the object (or the DDIC objects generated for it) must be in it; $TMP or another package is a mismatch. A name in the blueprint that only describes the object (e.g. TRANSPORT_PKG_<package>) refers to the real SAP object it names.
- Labels such as V01 / C01 in the description are names of the customer's transport procedure, not request numbers: a real request number (e.g. DS4K900123) is not a mismatch. Values the description or the instructions leave "to confirm" are informative (ok null), never a mismatch.
- The creation instructions may contain mistakes: when they contradict the SAP meaning of a field, the SAP meaning prevails.
- Judge ONLY this object. Other objects it depends on (custom fields, packages, classes…) are verified separately: report what you see about them as informative checks (ok null), never as the reason for "mismatch" or "missing" of this object.
- If this object itself cannot be read with the tools (e.g. a UI layout or personalization), the result is "unverifiable", even when its prerequisites look fine.

Answer ONLY with this JSON, no other text (texts in the language of the description):
{"result":"ok"|"missing"|"mismatch"|"unverifiable","summary":"one sentence","checks":[{"check":"what was checked","ok":true|false|null,"evidence":"what SAP returned"}]}
ok = every check passed; missing = not found; mismatch = found but table / type / length / package differ; unverifiable = the tools cannot read it.`;
      const resp = await callClaude({
        feature: 'sap_implementation', model: mv.model || genModel,
        system: 'You are an SAP technical consultant who verifies objects in a live SAP system with read-only tools. Answer only with JSON.',
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        max_tokens: mv.maxTokens, mcp_servers: mcp,
      });
      const text = typeof resp === 'string' ? resp : (resp?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n');
      const m = text.match(/\{[\s\S]*"result"[\s\S]*\}/);
      let out = null;
      try { out = m ? JSON.parse(m[0]) : null; } catch { out = null; }
      if (!out || !['ok', 'missing', 'mismatch', 'unverifiable'].includes(out.result)) {
        return finish({ result: 'unverifiable', summary: `The verification answer could not be read: ${text.slice(0, 160)}`, checks: [] });
      }
      return finish({ result: out.result, summary: String(out.summary ?? '').slice(0, 400), checks: (Array.isArray(out.checks) ? out.checks : []).slice(0, 12).map(c => ({ check: String(c.check ?? '').slice(0, 200), ok: c.ok === true ? true : c.ok === false ? false : null, evidence: String(c.evidence ?? '').slice(0, 400) })) });
    } catch (e) {
      return finish({ result: 'unverifiable', summary: `SAP could not be read: ${(e?.message ?? String(e)).slice(0, 160)}`, checks: [] });
    } finally {
      setVerifyingIds(p => { const n = new Set(p); n.delete(obj.id); return n; });
    }
  }

  async function handleRun(subset) {
    if (running) { stopRef.current = true; return; }
    if (!canDevelop) { addLog('✗ Your role is not allowed to run the SAP implementation (Settings → Roles & Perms).', 'error'); return; }
    stopRef.current = false;
    // One transport for the whole run: the case's transport, or the first one the
    // bridge returns (found via transportInfo or created), reused for every later object.
    let runTransport = transportReq || '';
    // Only adopt a transport the bridge created for us; one it found via transportInfo
    // (object already locked in it) may belong to other work and is used for that object only.
    const adoptTransport = (tr, source) => {
      if (!runTransport && tr && (!source || source === 'created')) {
        runTransport = tr;
        onTransportCreated?.(tr);
        addLog(`Transport ${tr} will be used for the remaining objects of this case.`, 'info');
      }
    };
    setRunning(true);
    setRunLog([]);
    runLogRef.current = [];
    runPromptsRef.current = {};
    liveRef.current = {};   // only this run's updates; everything else comes from objectsRef
    const runStartedAt = new Date().toISOString();
    const sorted = topoSort(subset);
    const standards = resolveAbapStandards(settings, caseData.client_id, caseData.project_id, caseData.id);
    const writePolicy = { ...SAP_ADT_WRITE_POLICY_DEFAULTS, ...(settings['sap_adt_write_policy'] ?? {}) };
    const sapCaps    = { ...SAP_ADT_CAPABILITIES_DEFAULTS, ...(settings['sap_adt_capabilities'] ?? {}) };
    // Settings → SAP MCP ADT Policy → Implementation: model and limits for source generation
    const implPol    = implPolicy(settings);
    const implModel  = implPol.implementation_model || genModel;
    const _storedPP  = settings['mcp_adt_pipeline_policy'] ?? {};
    const pipelineObjTypes = { ...MCP_ADT_PIPELINE_POLICY_DEFAULTS.object_types, ...(_storedPP.object_types ?? {}) };

    const isAdtMode = sapConfig?.mcp_type === 'abap-adt' || sapConfig?.mcp_type === 'abap-adt-readonly' || sapConfig?.mcp_type === 'abap-adt-both';
    let freshMcpUrl = isAdtMode
      ? (sapConfig?.adt_mcp_url?.trim().replace(/\/$/, '') || '')
      : (sapConfig?.mcp_server_url?.trim() || ssCtx.settings['sap_mcp_server_url'] || '');

    if (isAdtMode) {
      // Refresh ADT bridge URL from Supabase system_settings in case the Cloudflare
      // quick tunnel rotated since the user last saved their settings.
      try {
        const { data: sData } = await supabase
          .from('system_settings').select('value').eq('key', 'adt_bridge_tunnel_url').maybeSingle();
        if (sData?.value) {
          const registeredUrl = sData.value.trim().replace(/\/$/, '');
          if (registeredUrl && registeredUrl !== freshMcpUrl) {
            addLog(`ADT bridge URL updated from registry: ${registeredUrl}`, 'info');
            freshMcpUrl = registeredUrl;
          }
        }
      } catch { /* best-effort */ }
    } else {
      // Refresh tunnel URL from vm_tunnel_registry before starting pipeline
      freshMcpUrl = (await resolveVmUrl(freshMcpUrl)) || freshMcpUrl;
    }

    // ── Validations (Global → Partner → Customer → Project; see Settings → Workflow) ──
    const valPol = resolvePolicies(settings, caseValidationScope(caseData));
    const stopRun = (reason) => {
      setRunning(false);
      recordRun({ objectIds: sorted.map(o => o.id), startedAt: runStartedAt, transport: runTransport, stoppedReason: reason });
    };
    // Always enforced: never write to QA / Production SAP systems.
    if (autoImplEnabled && isProtectedSapEnv(sapConfig)) {
      addLog(`✗ ${sapConfig?.name ?? 'This SAP environment'} is a ${String(sapConfig?.envType).toUpperCase()} system — the platform only writes to development/sandbox systems.`, 'error');
      return stopRun('Protected SAP environment (QA/PRD)');
    }
    // Spec approved and case In Progress (or later, not closed).
    if (autoImplEnabled && valPol.sap_require_spec_and_stage.mode !== 'off') {
      const PRE_DEV = ['open', 'new', 'confirmed', 'returned', 'estimated', 'assigned', 'screening', 'shortlisted', 'triage', 'in_analysis'];
      const CLOSED  = ['completed', 'cancelled', 'terminated', 'closed', 'resolved', 'approved'];
      const st = String(caseData.status ?? '').toLowerCase();
      const { data: _sp } = await supabase.from('case_specifications').select('status').eq('case_id', caseData.id)
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      const why = [
        _sp?.status !== 'approved' ? 'the spec is not approved' : null,
        PRE_DEV.includes(st) ? `the case is still "${caseData.status}" (not In Progress yet)` : null,
        CLOSED.includes(st) ? `the case is closed ("${caseData.status}")` : null,
      ].filter(Boolean);
      if (why.length) {
        if (valPol.sap_require_spec_and_stage.mode === 'block') {
          addLog(`✗ Validation: cannot write to SAP because ${why.join(' and ')}. (${valPol.sap_require_spec_and_stage.source} rule)`, 'error');
          return stopRun('Spec / case stage validation');
        }
        addLog(`⚠ Validation: ${why.join(' and ')} — continuing (warning only).`, 'warn');
      }
    }
    // Package required.
    // One rule: the validation policy "SAP package required" (global / partner / customer / project).
    // The bridge's requirePackage follows it.
    const pkgMode = valPol.sap_require_package.mode;
    writePolicy.requirePackage = pkgMode === 'block';
    if (autoImplEnabled && sapConfig?.host && !packageReq && pkgMode !== 'off') {
      if (pkgMode === 'block') {
        addLog('✗ Validation: a SAP package is required — set one in the pipeline Setup before running ($TMP is not allowed).', 'error');
        return stopRun('No SAP package configured');
      }
      addLog('⚠ No SAP package configured — objects will be created in $TMP (local, not transportable). Enter a package in the settings above to assign them to a transport.', 'warn');
    }

    // ── Existing objects in SAP: never build twice what the case already has under another name ──
    {
      const ipol = implPolicy(settings);
      const mode = ipol.existing_detect === 'off' ? 'off' : (['stop', 'warn', 'off'].includes(ipol.existing_detect_before_run) ? ipol.existing_detect_before_run : 'stop');
      if (mode !== 'off' && autoImplEnabled && sapConfig?.host) {
        let chk = existingCheckRef.current;
        const ageMin = chk?.at ? (Date.now() - new Date(chk.at).getTime()) / 60000 : Infinity;
        if (!chk?.at || chk.sig !== bpSig(objectsRef.current.map(liveObj)) || ageMin > implNum(ipol, 'existing_detect_max_age_min', 0)) {
          addLog('Looking in SAP for objects of this case that already exist under another name…', 'info');
          chk = await detectExistingObjects({ mcpUrl: freshMcpUrl });
        }
        if (chk?.error && (!chk.at || chk.errorAt > chk.at)) {
          addLog(`⚠ Existing objects could not be checked in SAP: ${chk.error} — continuing.`, 'warn');
        } else {
          const pend = pendingMatches(chk);
          if (pend.length) {
            const list = pend.map(m => `${m.blueprintName} → ${m.sapName}`).join(', ');
            if (mode === 'stop') {
              addLog(`✗ These blueprint objects already exist in SAP under another name: ${list}. Confirm or dismiss them in Setup → "Existing objects in SAP", then run again — nothing was written.`, 'error');
              return stopRun('Existing SAP objects not confirmed');
            }
            addLog(`⚠ These blueprint objects may already exist in SAP under another name: ${list}. Continuing (warning only).`, 'warn');
          } else if (chk?.at) {
            addLog('✓ No unconfirmed existing objects in SAP for this blueprint.', 'done');
          }
        }
      }
    }

    // ── Manual prerequisites: verify them in SAP before writing the automatic objects ──
    const mv = manualVerifyPolicy(settings);
    const modeOf = o => o.aiCapable === false ? 'manual' : (pipelineObjTypes[o.type] ?? (o.aiCapable ? 'ai-generate' : 'manual'));
    if (mv.on && mv.beforeRun && sapConfig?.host) {
      const all = objectsRef.current.map(liveObj);
      const byId = Object.fromEntries(all.map(o => [o.id, o]));
      // A manual object that itself waits for an automatic object still to be written (e.g. the BAdI
      // implementation that needs the generated class) cannot exist yet: it is verified after the run.
      const waitsForAuto = (o, seen = new Set()) => (o.dependsOn ?? []).some(d => {
        if (seen.has(d)) return false; seen.add(d);
        const x = byId[d];
        if (!x || x.status === 'skipped') return false;
        return (modeOf(x) !== 'manual' && x.status !== 'done') || waitsForAuto(x, seen);
      });
      const autoToRun = sorted.filter(o => modeOf(o) !== 'manual' && !['done', 'skipped'].includes(o.status));
      const toVerify = all.filter(o => modeOf(o) === 'manual' && o.status !== 'skipped' && o.sapVerify?.result !== 'ok' && !waitsForAuto(o));
      if (autoToRun.length && toVerify.length) {
        addLog(`Verifying in SAP ${toVerify.length} manual object(s) the automatic ones need: ${toVerify.map(o => o.name).join(', ')}.`, 'info');
        const failed = [];
        for (const m of toVerify) {
          if (stopRef.current) break;
          const r = await verifyManualInSap(m, { mcpUrl: freshMcpUrl });
          if (!r.passes) failed.push(m);
        }
        if (stopRef.current) { addLog('Stopped by user.', 'skipped'); return stopRun('Stopped by user'); }
        if (failed.length) {
          const names = failed.map(o => o.name).join(', ');
          if (mv.onFail === 'stop') {
            addLog(`✗ Manual objects not in place in SAP: ${names}. Create them (see each object's instructions), then run again — nothing was written.`, 'error');
            return stopRun('Manual objects not verified in SAP');
          }
          addLog(mv.onFail === 'dependents'
            ? `⚠ Manual objects not in place in SAP: ${names}. The automatic objects that depend on them will be blocked; the rest continue.`
            : `⚠ Manual objects not in place in SAP: ${names}. Continuing (warning only).`, 'warn');
        } else {
          addLog('✓ Manual prerequisites in place in SAP — continuing with the automatic implementation.', 'done');
        }
      }
    }

    for (const obj of sorted) {
      if (stopRef.current) { addLog('Stopped by user.', 'skipped'); break; }
      if (obj.status === 'done') { addLog(`${obj.name}: already done, skipping.`, 'skipped'); continue; }
      // Excluded from the implementation in the blueprint (e.g. a standard object that is only read,
      // or an alternative not approved): never written to SAP.
      if (obj.status === 'skipped') { addLog(`${obj.name}: excluded from the implementation, skipping.`, 'skipped'); continue; }
      if (obj.status === 'review') { addLog(L(`${obj.name}: still waiting for your review — open it and press "Write to SAP" or "Discard".`, `${obj.name}: sigue esperando tu revisión — ábrelo y pulsa "Escribir en SAP" o "Descartar".`), 'manual'); continue; }

      // Check deps
      const depsDone = (obj.dependsOn ?? []).every(depId => {
        const dep = liveObj(objectsRef.current.find(o => o.id === depId) ?? objects.find(o => o.id === depId));
        if (!dep) return false;
        // With manual-object verification on, a manual dependency counts only once it is verified in SAP
        // (or marked done); otherwise the old rule: a manual object never blocks.
        if (mv.on && modeOf(dep) === 'manual') return manualVerifyPasses(dep, mv);
        return dep.status === 'done' || dep.status === 'manual' || dep.status === 'skipped';
      });
      if (!depsDone) {
        const pendingManual = mv.on ? (obj.dependsOn ?? []).map(depId => liveObj(objectsRef.current.find(o => o.id === depId)))
          .filter(d => d && modeOf(d) === 'manual' && !manualVerifyPasses(d, mv)).map(d => d.name) : [];
        updateObj(obj.id, { status: 'blocked', ...(pendingManual.length ? { error: `Waiting for manual object(s) not verified in SAP: ${pendingManual.join(', ')}.` } : {}) });
        addLog(pendingManual.length
          ? `${obj.name}: blocked — manual object(s) not verified in SAP: ${pendingManual.join(', ')} (use "Verify in SAP").`
          : `${obj.name}: blocked (dependencies not done).`, 'blocked');
        continue;
      }

      // An object marked manual in the blueprint (AI-capable off) stays manual whatever its type's policy.
      const objMode = obj.aiCapable === false ? 'manual' : (pipelineObjTypes[obj.type] ?? (obj.aiCapable ? 'ai-generate' : 'manual'));
      if (objMode === 'manual') {
        updateObj(obj.id, { status: 'manual' });
        addLog(`${obj.name}: manual (${obj.aiCapable === false ? 'marked manual in the blueprint' : `policy: ${obj.type} → manual`}).`, 'manual');
        continue;
      }
      // Per-object validations: SAP naming rules and object approval.
      if (autoImplEnabled) {
        const nm = valPol.sap_naming_check.mode !== 'off' ? sapNamingProblems(obj.type, obj.name) : [];
        if (nm.length) {
          const msg = `SAP naming: ${nm.join('; ')}`;
          if (valPol.sap_naming_check.mode === 'block') {
            updateObj(obj.id, { status: 'error', error: `${msg}. Rename the object (Edit) and run again.` });
            addLog(`${obj.name}: ✗ ${msg}`, 'error');
            if (stopOnError) { addLog('Stopped on error.', 'error'); break; }
            continue;
          }
          addLog(`${obj.name}: ⚠ ${msg}`, 'warn');
        }
        if (valPol.sap_require_object_approval.mode !== 'off' && obj.approval_status !== 'approved') {
          if (valPol.sap_require_object_approval.mode === 'block') {
            updateObj(obj.id, { status: 'blocked', error: 'Not approved yet — submit it for review and get it approved before writing to SAP.' });
            addLog(`${obj.name}: ✗ not approved (object review required before writing).`, 'blocked');
            continue;
          }
          addLog(`${obj.name}: ⚠ not approved yet (object review) — continuing.`, 'warn');
        }
      }
      if (objMode === 'adt-create-only') {
        if (autoImplEnabled && sapConfig?.host) {
          try {
            // Domains / data elements: get their definition (type, length, domain, labels)
            // so the bridge can set it and SAP can activate them.
            let _ddicProps = null;
            const _ddicPrompt = buildDdicPropsPrompt(obj.type, obj, caseData, objectsRef.current.map(liveObj),
              (runFeedbackRef.current ?? (settings['sap_impl_feedback'] ?? {})[caseId] ?? '').trim(), sapLogonLanguage(sapConfig));
            if (_ddicPrompt) {
              try {
                const _reuse = ['inactive', 'unverified', 'error'].includes(obj.status) && obj.generatedCode ? obj.generatedCode : null;
                if (_reuse) {
                  _ddicProps = parseDdicProps(_reuse);
                  addLog(`${obj.name}: re-applying the previous definition.`, 'generating');
                  runPromptsRef.current = { ...runPromptsRef.current, [obj.id]: { reused: true, at: new Date().toISOString() } };
                } else {
                  updateObj(obj.id, { status: 'generating', error: null });
                  addLog(`${obj.name}: generating ${obj.type === 'domain' ? 'domain definition' : obj.type === 'message_class' ? 'message texts' : 'data element definition'}...`, 'generating');
                  notePrompt(obj, { kind: 'definition', model: implModel,
                    system: 'You are an expert SAP ABAP Dictionary developer. Output only JSON.', prompt: _ddicPrompt });
                  const _resp = await callClaude({ feature: 'sap_implementation',  model: implModel,
                    system: 'You are an expert SAP ABAP Dictionary developer. Output only JSON.',
                    messages: [{ role: 'user', content: [{ type: 'text', text: _ddicPrompt }] }], max_tokens: implNum(implPol, 'ddic_definition_max_tokens', 256) });
                  _ddicProps = parseDdicProps(typeof _resp === 'string' ? _resp : (_resp.content?.[0]?.text ?? ''));
                }
                updateObj(obj.id, { generatedCode: JSON.stringify(_ddicProps, null, 2) });
                const _d = _ddicProps;
                addLog(`${obj.name}: definition — ${obj.type === 'message_class' ? `${_d.messages?.length ?? 0} message(s)` : obj.type === 'domain'
                  ? `${_d.datatype} ${_d.length}${_d.decimals ? ',' + _d.decimals : ''}${_d.fixValues?.length ? `, ${_d.fixValues.length} fixed values` : ''}`
                  : `${_d.domain ? 'domain ' + _d.domain : `${_d.dataType} ${_d.length}`}, label "${_d.labels?.medium ?? ''}"`}.`, 'generated');
              } catch (e) {
                addLog(`${obj.name}: could not generate the definition (${e.message?.slice(0, 120)}) — creating the skeleton only.`, 'warn');
                _ddicProps = null;
              }
            }
            updateObj(obj.id, { status: 'applying', stage: 'creating', applyingAt: new Date().toISOString(), error: null });
            addLog(`${obj.name}: creating ADT ${_ddicProps ? 'object with its definition' : 'skeleton'} (policy: adt-create-only)...`, 'applying');
            const _applyVia   = freshMcpUrl ? `${freshMcpUrl}/sap-proxy` : null;
            const _applyCfg   = _applyVia ? { ...sapConfig, proxyUrl: _applyVia } : sapConfig;
            const _r = await sapWriteSourceDetail(_applyCfg, obj.type, obj.name, null,
              obj.transport || runTransport || undefined,
              obj.package || packageReq || undefined,
              obj.description || undefined, writePolicy, sapCaps, ssCtx.settings['sap_adt_object_map'] ?? {},
              { ...implWriteOpts(ssCtx.settings, (n, why) => addLog(`${obj.name}: write failed (${why}) — retry ${n}…`, 'warn')), caseId: caseData.id, transportDescription: caseTransportDescription(caseData, ssCtx.settings),
                ...(_ddicProps ? { ddicProperties: _ddicProps, overwriteDdic: !!(obj.regenerate || obj.previousCode) } : {}) });
            if (obj.regenerate) updateObj(obj.id, { regenerate: false });
            if (_r.ddic?.error) addLog(`${obj.name}: could not set the definition in SAP — ${_r.ddic.error}`, 'warn');
            else if (_r.ddic?.reason === 'already defined in SAP') addLog(`${obj.name}: already defined in SAP — kept as is.`, 'info');
            else if (_r.ddic?.set) addLog(`${obj.name}: ${_r.ddic.added ? `${_r.ddic.added} message text(s) written in SAP` : 'definition set in SAP'}${_r.ddic.language ? ` (${_r.ddic.language})` : ''} ✓`, 'done');
            for (const [_tl, _tr] of Object.entries(_r.ddic?.translations ?? {}))
              addLog(`${obj.name}: ${_tr?.set ? `${_tr.added ? `${_tr.added} message text(s)` : 'texts'} written in ${_tl} ✓` : `⚠ texts in ${_tl} not written — ${_tr?.error || _tr?.reason || 'unknown'}`}`, _tr?.set ? 'done' : 'warn');
            if (_r.ok) {
              const _ut = _r.transport || obj.transport || runTransport || null;
              if (!obj.transport) adoptTransport(_r.transport, _r.transportSource);
              const _up = _r.package   || obj.package   || packageReq   || null;
              const _verifyOk = _r.verify?.ok === true;
              const _verifySkipped = _r.verify?.skipped === true;
              const _seTx = obj.type === 'message_class' ? 'SE91' : 'SE11';
              const _note = `${_verifyOk ? '✓ Confirmed in SAP.' : _verifySkipped ? '' : `⚠ Not confirmed in SAP${_r.verify?.status ? ` (HTTP ${_r.verify.status})` : ''} — check ${_seTx}.`}${_r.activateError ? ' Activation warning: ' + _r.activateError : ''}`.trim() || null;
              const _out = sapApplyOutcome(_r, obj.type);
              // A message class without its texts is not finished: "unverified" until they are in SAP (Retry writes them).
              if (obj.type === 'message_class' && _ddicProps?.messages?.length && !_r.ddic?.set && _r.ddic?.reason !== 'already defined in SAP') {
                _out.status = 'unverified';
                addLog(`${obj.name}: ⚠ the message texts are not in SAP${_r.ddic?.error ? ` — ${_r.ddic.error}` : _r.ddic?.reason ? ` (${_r.ddic.reason})` : ' (this bridge version does not write them yet)'}. Retry, or add them in SE91.`, 'warn');
              }
              updateObj(obj.id, { status: _out.status, stage: null, sapSteps: _out.steps, ...(_out.status === 'done' ? { reviewSource: null, reviewNote: null, reviewNotesAll: null, reviewRounds: 0, reviewPrevProposal: null, draftBase: null } : {}), appliedAt: new Date().toISOString(), appliedCreated: true, appliedTransport: _ut, appliedPackage: _up, appliedNote: _note, appliedActivateError: _r.activateError || null });
              recordCaseTransport(caseId, _ut, obj.name, obj.type);
              addLog(`${obj.name}: ${_out.status === 'done' ? '✓' : '⚠'} ${_r.ddic?.set ? 'created with its definition' : 'ADT skeleton created'} (pkg: ${_up || '$TMP'}${_ut ? `, tr: ${_ut}` : ''}${_verifyOk ? ', confirmed ✓' : _verifySkipped ? '' : ' — not confirmed in SAP'}).${_r.ddic?.set || obj.type === 'message_class' ? '' : ' Set properties in SE11/SE91.'}`, _out.status === 'done' ? 'done' : 'warn');
              if (_out.status !== 'done') addLog(`${obj.name}: status ${_out.status} — ${SAP_OUTCOME_HINT[_out.status]}${_r?.activateError ? ` SAP: ${_r.activateError}` : ''}`, 'warn');
              if (_r.activateError) addLog(`${obj.name}: activation warning: ${_r.activateError}`, 'warn');
              if (!_verifyOk && !_verifySkipped) addLog(`${obj.name}: ⚠ SAP verify failed — ${_r.verify?.reason || 'object not found via read-only check'}`, 'warn');
            } else {
              throw new Error(_r.error || `HTTP ${_r.status}`);
            }
          } catch (_e) {
            updateObj(obj.id, { status: 'error', error: _e.message });
            addLog(`${obj.name}: ERROR creating ADT skeleton — ${_e.message}`, 'error');
            if (stopOnError) { addLog('Stopped on error.', 'error'); break; }
          }
        } else {
          updateObj(obj.id, { status: 'manual' });
          addLog(`${obj.name}: adt-create-only — create in SE11/SE91 when ready.`, 'manual');
        }
        continue;
      }

      try {
        // Re-running an object that was written but not activated/confirmed:
        // re-apply the same code instead of generating new code.
        const _reuseCode = (obj.status === 'inactive' || obj.status === 'unverified') && obj.generatedCode ? obj.generatedCode : null;
        let code;
        if (_reuseCode) {
          code = _reuseCode;
          addLog(`${obj.name}: re-applying previously generated code (last result: ${obj.status}).`, 'generating');
          runPromptsRef.current = { ...runPromptsRef.current, [obj.id]: { reused: true, at: new Date().toISOString() } };
        } else {
        updateObj(obj.id, { status: 'generating', error: null });
        addLog(`${obj.name}: generating ABAP...`, 'generating');
        const standardsBlock = buildAbapStandardsPrompt(standards, obj.type, obj.name, null, caseData, runTransport, false);
        const ddicPrompt = buildDdicSourcePrompt(obj.type, obj, caseData, objectsRef.current.map(liveObj));
        const basePrompt = ddicPrompt ?? `You are an SAP ABAP developer. Create ${obj.type} ${obj.name}.
Description: ${obj.description}
Case: ${caseData.title}
SAP Module: ${caseData.area_sap ?? 'general'}

${standardsBlock}

Output ONLY the ABAP source code, no explanations.`;
        // Feedback written in the pipeline's Results step ("What do you want to change or add
        // to the next run?"), plus the previous version when the object is being regenerated.
        const runFeedback = (runFeedbackRef.current ?? (settings['sap_impl_feedback'] ?? {})[caseId] ?? '').trim();
        // The object may already exist in SAP (e.g. developed by a previous consultant in the case's
        // transport): revise its current version instead of overwriting it with a new one.
        let existingBlock = '';
        let existingSource = null;   // current version in SAP, shown in the review before writing
        // A regenerated object that was already written to SAP is revised from its version IN SAP (the truth, which
        // the change rules and the check before writing compare with), not from the platform's last proposal.
        const _reviseFromSap = !obj.previousCode || !!obj.appliedAt || !!obj.existingInSap;
        if (implPol.revise_existing !== 'off' && !ddicPrompt && _reviseFromSap && sapConfig?.host) {
          const _via = freshMcpUrl ? `${freshMcpUrl}/sap-proxy` : null;
          // "Rebuild from a previous version": the chosen version (SAP history or pasted) is the base, not the current one.
          const _base = obj.rebuildBase?.source ? String(obj.rebuildBase.source) : null;
          const _rd = _base ? { source: _base } : await sapFetchSourceDetail(_via ? { ...sapConfig, proxyUrl: _via } : sapConfig, ...objSrcRead(obj));
          const _cur = _rd.source ?? null;
          // Never overwrite an object whose current version could not be read: it may exist (e.g. a
          // previous consultant's class) and a version written from scratch would replace it.
          if (_rd.error) {
            updateObj(obj.id, { status: 'error', error: `Its current version in SAP could not be read (${_rd.error}), so it was not written — it may already exist and would be overwritten. Check the SAP connection and run again.` });
            addLog(`${obj.name}: ✗ could not read its current version in SAP (${_rd.error}) — not written, to avoid overwriting an existing object.`, 'error');
            if (stopOnError) { addLog('Stopped on error.', 'error'); break; }
            continue;
          }
          if (_cur && _cur.trim()) {
            const _max = implNum(implPol, 'existing_object_chars', 1000);
            if (_cur.length > _max) {
              updateObj(obj.id, { status: 'error', existingInSap: true, error: `Already in SAP with ${_cur.length} characters, more than the ${_max} that can be revised automatically (Settings → SAP MCP ADT Policy → Implementation). Change it by hand or raise the limit.` });
              addLog(`${obj.name}: ✗ already in SAP and too large to revise automatically (${_cur.length} > ${_max} characters) — not rewritten.`, 'error');
              if (stopOnError) { addLog('Stopped on error.', 'error'); break; }
              continue;
            }
            updateObj(obj.id, { existingInSap: true });
            existingSource = _cur;
            // The interfaces the class implements (e.g. a BAdI interface): read their definitions so the
            // model uses the real component names of their structures instead of guessing them.
            let interfaceBlock = '';
            if (obj.type === 'class') {
              const _ifs = [...new Set([..._cur.matchAll(/^\s*INTERFACES\s+([\/\w]+)\s*\./gim)].map(m => m[1].toLowerCase()))]
                .filter(n => n !== 'if_badi_interface' && n !== 'if_oo_adt_classrun').slice(0, 3);
              for (const ifn of _ifs) {
                const _ifr = await sapFetchSourceDetail(_via ? { ...sapConfig, proxyUrl: _via } : sapConfig, 'interface_def', ifn);
                if (_ifr.source) interfaceBlock += `\n\nDEFINITION OF INTERFACE ${ifn.toUpperCase()} (read from SAP — use exactly these type and component names; never invent a component):\n${_ifr.source.slice(0, 15000)}`;
                // Types defined in another interface ("TYPES x TYPE /ns/if_types=>ty_t_x"): read that interface
                // too — it is where the structure components are — and the DDIC structures it points to.
                if (_ifr.source) {
                  const _typeIfs = [...new Set([..._ifr.source.matchAll(/([\/\w]+)=>/g)].map(m => m[1].toLowerCase()))]
                    .filter(n => n !== ifn && /(^|\/)if_/.test(n) && !/^if_abap_|^if_badi_interface$/.test(n)).slice(0, 2);
                  for (const tif of _typeIfs) {
                    const _tr = await sapFetchSourceDetail(_via ? { ...sapConfig, proxyUrl: _via } : sapConfig, 'interface_def', tif);
                    if (_tr.source) {
                      interfaceBlock += `\n\nDEFINITION OF TYPE INTERFACE ${tif.toUpperCase()} (the types above are defined here — use exactly these component names):\n${_tr.source.slice(0, 20000)}`;
                      _ifr.source += '\n' + _tr.source;   // its DDIC structures are read below
                      addLog(`${obj.name}: read type interface ${tif.toUpperCase()} from SAP.`, 'generating');
                    } else addLog(`${obj.name}: could not read type interface ${tif.toUpperCase()} (${_tr.error ?? 'not found'}).`, 'warn');
                  }
                }
                // Its table / structure types usually point to DDIC structures, where the field names are.
                if (_ifr.source) {
                  const _structs = [...new Set([..._ifr.source.matchAll(/TYPE\s+(?:(?:STANDARD|SORTED|HASHED)\s+)?(?:TABLE\s+OF\s+)?([\/\w]+)/gi)].map(m => m[1].toLowerCase())
                    .filter(n => /^\//.test(n) || /^[zy]/.test(n)).filter(n => !/^\/?(?:[\w]+\/)?if_/.test(n)))].slice(0, 6);
                  for (const st of _structs) {
                    const _sr = await sapFetchSourceDetail(_via ? { ...sapConfig, proxyUrl: _via } : sapConfig, 'structure_def', st);
                    if (_sr.source) interfaceBlock += `\n\nDDIC STRUCTURE ${st.toUpperCase()} (used by the interface — its components are the field names):\n${_sr.source.slice(0, 8000)}`;
                    if (_sr.source) addLog(`${obj.name}: read DDIC structure ${st.toUpperCase()} from SAP.`, 'generating');
                  }
                }
                else addLog(`${obj.name}: could not read interface ${ifn.toUpperCase()} (${_ifr.error ?? 'not found'}) — the model will not see its exact field names.`, 'warn');
              }
              if (interfaceBlock) addLog(`${obj.name}: read ${_ifs.length} interface definition(s) from SAP for exact field names.`, 'generating');
              // CDS views the class reads (I_* / C_* / Z*/Y* views named in its source, the description or the
              // last proposal): read their definition so the model uses their real field names.
              const _cdsText = `${_cur}\n${obj.description ?? ''}\n${obj.reviewPrevProposal ?? ''}`;
              // Case-insensitive (sources write i_address_2); released I_/C_/R_ views first, then Z/Y views.
              const _cds = [...new Set([..._cdsText.matchAll(/\b((?:I|C|R)_[A-Za-z][A-Za-z0-9_]{2,}|[ZY](?:I|C|R)_[A-Za-z0-9_]{3,})\b/gi)].map(m => m[1].toUpperCase()))]
                .sort((x, y) => (/^I_/.test(y) ? 1 : 0) - (/^I_/.test(x) ? 1 : 0)).slice(0, 6);
              for (const v of _cds) {
                const _vr = await sapFetchSourceDetail(_via ? { ...sapConfig, proxyUrl: _via } : sapConfig, 'ddls_def', v);
                if (_vr.source) {
                  interfaceBlock += `\n\nCDS VIEW ${v} (read from SAP — use exactly these field names, e.g. in SELECT and in TYPE ${v.toLowerCase()}-<field>):\n${_vr.source.slice(0, 8000)}`;
                  addLog(`${obj.name}: read CDS view ${v} from SAP.`, 'generating');
                }
              }
            }
            addLog(`${obj.name}: already in SAP — revising its current version (${_cur.length} characters) instead of writing a new one.`, 'generating');
            existingBlock = _base
              ? `\n\nBASE VERSION OF ${obj.name} TO REBUILD FROM (${obj.rebuildBase.label ?? 'chosen version'}) — this is the version that existed before the platform changed the object; the version now in SAP was written without the rules for changing existing code. Rebuild the object FROM THIS BASE so it meets the description: keep this base code; following the rules below, comment out what must be replaced and add what is missing between the BEGIN / END marks. Output the complete source.\n${_cur}`
              : `\n\nCURRENT VERSION IN SAP OF ${obj.name} — this object already exists (developed earlier for this case). Revise it so it meets the description: keep its structure, names, signatures and everything that already complies; change only what is missing or wrong; do not remove methods other objects may use. Output the complete revised source.\n${_cur}`;
            if (_base) addLog(`${obj.name}: rebuilding from the base version ${obj.rebuildBase.label ?? ''} (${_cur.length} characters), not from the current one in SAP.`, 'generating');
            existingBlock += modificationRulesText(implPol, modificationVals(implPol, { caseData, transport: obj.transport || runTransport || transportReq || '', user: auth?.profile?.full_name ?? '' }));
            if (isEnhancementSource(obj)) existingBlock += `\nENHANCEMENT IMPLEMENTATION SOURCE: it may only contain the ENHANCEMENT n . … ENDENHANCEMENT. block(s) read above — keep their opening and closing lines exactly as they are; put the object header and every comment INSIDE the block; nothing before the first ENHANCEMENT or after the last ENDENHANCEMENT (SAP rejects it: "Source code outside of enhancements cannot be saved"). The code runs INSIDE a standard method: every TYPES, DATA, FIELD-SYMBOLS and inline DATA( ) it declares must have a unique prefix with the case reference (e.g. lt_tm015_…, <ls_tm015_row>, lo_tm015_…) so it never collides with the method's own declarations ("<LV_KEY> was already declared").`;
            if (obj.type === 'class') existingBlock += `\nCLASS IMPLEMENTATION: SAP cannot store comments outside METHOD … ENDMETHOD in the implementation part. Put every comment and change mark INSIDE a method (never between methods, before the first one or after the last one). A method that is removed: comment out its declaration in the DEFINITION and put its old implementation, commented out, inside the method that replaces it (or delete it — its old version stays in the SAP version history).`;
            existingBlock += interfaceBlock;
            if (interfaceBlock) updateObj(obj.id, { interfaceContext: interfaceBlock.slice(0, 30000) });
          } else if (obj.type === 'enhancement_code' || obj.adtPath) {
            // The code of an enhancement goes into an implementation created by hand: never create it here.
            updateObj(obj.id, { status: 'error', error: L(`The enhancement implementation ${objAdt(obj)?.name ?? obj.name} was not found in SAP — create it first (manual object of the blueprint), then generate its code.`, `La implementación de mejora ${objAdt(obj)?.name ?? obj.name} no está en SAP — créala primero (objeto manual del blueprint) y luego genera su código.`) });
            addLog(L(`${obj.name}: ✗ the enhancement implementation is not in SAP yet — nothing generated.`, `${obj.name}: ✗ la implementación de mejora aún no está en SAP — no se generó nada.`), 'error');
            if (stopOnError) { addLog('Stopped on error.', 'error'); break; }
            continue;
          } else if (obj.existingInSap) {
            addLog(`${obj.name}: ⚠ the spec marks it as an existing object to modify, but it was not found in SAP — it will be created new. Check the name.`, 'warn');
          }
        }
        // A class that inherits from a standard class (e.g. a view exit subclass): read the parent's DEFINITION so
        // the redefinitions keep its section (PUBLIC / PROTECTED) and its exact parameter names.
        let parentBlock = '';
        if (obj.type === 'class' && !ddicPrompt && sapConfig?.host) {
          const _parentTxt = `${obj.description ?? ''}\n${obj.generatedCode ?? ''}\n${existingSource ?? ''}`;
          const _inh = (_parentTxt.match(/INHERITING\s+FROM\s+([\/\w]+)/i) ?? [])[1];
          const _own = new Set(objectsRef.current.map(x => String(x.name ?? '').toUpperCase()));
          const _cand = _inh ?? [..._parentTxt.matchAll(/(\/[A-Z0-9_]+\/CL_[A-Z0-9_]+|\bCL_[A-Z0-9_]{4,})/gi)].map(m => m[1]).find(n => !_own.has(n.toUpperCase()));
          if (_cand && !_own.has(_cand.toUpperCase())) {
            const _viaP = freshMcpUrl ? `${freshMcpUrl}/sap-proxy` : null;
            const _pr = await sapFetchSourceDetail(_viaP ? { ...sapConfig, proxyUrl: _viaP } : sapConfig, 'class_def', _cand);
            if (_pr.source) {
              const _def = _pr.source.split(/^\s*CLASS\s+\S+\s+IMPLEMENTATION\b/im)[0];
              parentBlock = `\n\nDEFINITION OF THE PARENT CLASS ${_cand.toUpperCase()} (read from SAP). Rules for a subclass: redefine ONLY methods declared here that are not FINAL and not PRIVATE; declare each redefinition in the SAME section as in the parent (a PROTECTED method is redefined under PROTECTED SECTION, a PUBLIC one under PUBLIC SECTION) with "METHODS name REDEFINITION."; use EXACTLY the parent's parameter names and types in the implementation and in the super-> call; never guess a parameter name:\n${_def.slice(0, 40000)}`;
              addLog(L(`${obj.name}: read the definition of the parent class ${_cand.toUpperCase()} from SAP.`, `${obj.name}: se leyó de SAP la definición de la clase padre ${_cand.toUpperCase()}.`), 'generating');
              updateObj(obj.id, { interfaceContext: `${obj.interfaceContext ?? ''}${parentBlock}`.slice(0, 45000), parentClass: _cand.toUpperCase() });
              // Generic parameters (ANY TABLE …) say nothing about the fields: investigate the real row type in SAP.
              if (implPol.parent_investigation !== 'off' && /TYPE\s+(?:ANY\s+TABLE|ANY|INDEX\s+TABLE|STANDARD\s+TABLE)\b|TYPE\s+DATA\b/i.test(_def)) {
                const _ctx = obj.sapContext && obj.sapContext.parent === _cand.toUpperCase() && !obj.sapContext.error ? obj.sapContext : await investigateParentContext(obj, _cand.toUpperCase(), _def, '', investEnvFor(obj));
                if (_ctx && !_ctx.error) parentBlock += `\n\nFACTS READ FROM SAP FOR THIS SUBCLASS (investigation ${String(_ctx.at).slice(0, 16).replace('T', ' ')} — use exactly these names; with a generic parameter access the components with ASSIGN COMPONENT '<NAME>' OF STRUCTURE and check sy-subrc; NEVER access a component that is not listed here — if a needed component is missing, read the data another way that IS listed (e.g. by the key) and say so in a comment):\n${_ctx.summary}\n${(_ctx.components ?? []).map(c => `- ${c.name}: ${c.meaning}${c.evidence ? ` [${c.evidence}]` : ''}`).join('\n')}${(_ctx.facts ?? []).length ? `\n${_ctx.facts.map(f => `- ${f}`).join('\n')}` : ''}`;
              }
            } else addLog(L(`${obj.name}: ⚠ could not read the parent class ${_cand.toUpperCase()} (${_pr.error ?? 'not found'}) — its signatures are not known.`, `${obj.name}: ⚠ no se pudo leer la clase padre ${_cand.toUpperCase()} (${_pr.error ?? 'no encontrada'}) — no se conocen sus firmas.`), 'warn');
          }
        }
        const reviewNotes = String(obj.reviewNotesAll ?? obj.reviewNote ?? '').trim();
        const prevProposal = String(obj.reviewPrevProposal ?? '').trim();
        if (reviewNotes) addLog(`${obj.name}: applying your review notes${obj.reviewRounds > 1 ? ` (all ${obj.reviewRounds} rounds)` : ''}.`, 'generating');
        // ABAP Cloud / Clean Core: only released objects may be used — a typing on an SAP data element that is
        // not released fails activation ("The use of Data Element … is not permitted").
        const _stdAbap = objLanguageVersion({ ...obj, parentClass: obj.parentClass || (parentBlock ? (parentBlock.match(/PARENT CLASS ([\/\w]+)/) ?? [])[1] : '') }, implPol) === 'standard';
        const cdsRule = implPol.prefer_released_cds !== 'off' && !ddicPrompt
          ? `\n\nDATA ACCESS (platform directive): read SAP data through RELEASED CDS views (I_* views with release contract C1) whenever one exists — never a SELECT on a standard SAP database table (/SCMTMS/D_*, VBAK, ADRC…) or a BOPF / internal API when a released CDS view gives the same data. This applies ALSO inside an approved Clean Core exception: the exception covers only what needs it (e.g. the enhanced standard method or a non-released parent class); everything else stays as Clean Core as possible. Use WITH PRIVILEGED ACCESS on the CDS view only when the user's authorizations must not filter display data. Use a table only when no CDS view provides the field, and say so in a comment.`
          : '';
        const abapCloudRule = _stdAbap
          ? `\n\nABAP LANGUAGE VERSION: this object is a Clean Core exception and is created as STANDARD ABAP (it inherits from a standard class that is not released), so it may use that class and the non-released types of its signatures. Keep everything else on released objects where one exists.`
          : /abap cloud|clean core|released|liberad/i.test(`${obj.description ?? ''}\n${existingBlock}`)
          ? `\n\nABAP CLOUD (language version "ABAP for Cloud Development"): use only RELEASED objects. Never type a variable, field or parameter with an SAP data element, domain, structure or table that is not released (e.g. /SCMTMS/SEQ_NUM, /SCMTMS/LOCATION_ID, /SCMTMS/VDM_TOR_DB_KEY are NOT allowed). Type them with the components of the released interfaces and CDS views instead (e.g. TYPE /scmtms/if_tor_badi_ext_types=>ty_s_transp_order_stage-transpordstagesequence, TYPE i_address_2-country), or with whole released structures (… TYPE /scmtms/if_tor_badi_ext_types=>ty_s_transp_order_stage), or with built-in types (string, i, abap_bool).`
          : '';
        // Who uses this object (their calls must keep compiling) and, for an object that already exists, the
        // logic that was verified in the system and must not change beyond the spec's "Cambios".
        const _consumers = !ddicPrompt && implPol.consumers_context !== 'off' ? consumersBlock(obj, objectsRef.current.map(liveObj)) : '';
        if (_consumers) addLog(L(`${obj.name}: used by ${consumersOf(obj, objectsRef.current.map(liveObj)).map(x => x.name).join(', ')} — their calls stay public.`, `${obj.name}: lo usan ${consumersOf(obj, objectsRef.current.map(liveObj)).map(x => x.name).join(', ')} — sus llamadas quedan públicas.`), 'generating');
        const _facts = existingSource != null ? verifiedFactsFor(obj, settings, caseId) : [];
        const _preserve = existingSource != null && !ddicPrompt && implPol.preserve_logic !== 'off' ? preserveLogicBlock(obj, _facts) : '';
        if (_preserve && _facts.length) addLog(L(`${obj.name}: ${_facts.length} verified fact(s) from the technical tests — their logic is kept.`, `${obj.name}: ${_facts.length} hecho(s) verificados en las pruebas técnicas — se conserva su lógica.`), 'generating');
        const prompt = basePrompt + existingBlock + parentBlock + _consumers + _preserve + abapCloudRule + cdsRule + stagePromptExtras(settings, 'implement')
          + (prevProposal ? `\n\nYOUR PREVIOUS PROPOSAL (start from it: keep everything the notes do not ask to change — every earlier fix must stay):\n${prevProposal}` : '')
          + (reviewNotes ? `\n\nREVIEWER NOTES — apply ALL of them (earlier rounds still apply; the LAST round prevails where they differ). They PREVAIL over your previous proposal and over the rule to preserve the verified logic: when a note asks to change a statement, change it even if the previous proposal or the current version in SAP does it differently, and update the comments that describe it:\n${reviewNotes}` : '')
          + (runFeedback ? `\n\nFEEDBACK FROM PREVIOUS RUNS — apply it to this object where relevant:\n${runFeedback}` : '')
          + (obj.previousCode && !existingBlock ? `\n\nPREVIOUS VERSION OF ${obj.name} (revise it per the feedback; keep what still applies):\n${String(obj.previousCode).slice(0, implNum(implPol, 'previous_code_chars', 0))}` : '');
        if (runFeedback) addLog(`${obj.name}: applying run feedback${obj.previousCode ? ' to the previous version' : ''}.`, 'generating');
        // In ADT mode, Cloudflare quick tunnels block SSE from Anthropic's servers,
        // so MCP for generation never works. Skip it — generation goes directly.
        // The write step uses the bridge's own MCP subprocess pool (not SSE).
        // Settings → SAP MCP Policy → Pipeline → Implement → "Use MCP" turns it off.
        const genMcpServers = (isAdtMode || !pipelineStage(settings, 'implement').use_mcp) ? undefined : await buildSapMcpConfig(sapConfig, freshMcpUrl);
        const callArgs = {
          model: implModel,
          system: ddicPrompt
            ? 'You are an expert SAP ABAP Dictionary developer. Output only the DDL source, no markdown.'
            : 'You are an expert SAP ABAP developer. Output only clean ABAP source code.',
          messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
          max_tokens: implNum(implPol, 'code_max_tokens', 256),
          mcp_servers: genMcpServers,
        };
        notePrompt(obj, { kind: ddicPrompt ? 'ddl' : 'abap', model: implModel, system: callArgs.system, prompt });
        let resp;
        let _stop = null;
        callArgs.onStop = r => { _stop = r; };
        try {
          resp = await callClaude(callArgs);
          // Cut by max_tokens: the source is incomplete and would not compile. Try once more with twice the tokens.
          if (_stop === 'max_tokens') {
            const _more = retryTokens(implPol, callArgs.max_tokens);   // Settings → Implementation → retry tokens
            addLog(L(`${obj.name}: the code was cut at ${callArgs.max_tokens} tokens — generating again with ${_more}.`, `${obj.name}: el código se cortó en ${callArgs.max_tokens} tokens — se genera de nuevo con ${_more}.`), 'warn');
            callArgs.max_tokens = _more; _stop = null;
            resp = await callClaude(callArgs);
          }
        } catch (mcpErr) {
          // For non-ADT mode: retry with fresh URL on MCP errors
          const isMcpError = !isAdtMode && /mcp|communicat|connection|tunnel/i.test(mcpErr.message ?? '');
          if (isMcpError) {
            // Never continue without SAP: reconnect (fresh tunnel address) and run the call again; stop after 3 tries.
            let _lastErr = mcpErr;
            resp = null;
            for (let _try = 1; _try <= 3 && resp == null; _try++) {
              await new Promise(r => setTimeout(r, [3000, 8000, 15000][_try - 1]));
              try { freshMcpUrl = (await resolveVmUrl(freshMcpUrl)) || freshMcpUrl; } catch { /* keep the address */ }
              addLog(L(`${obj.name}: SAP connection lost — reconnecting (attempt ${_try} of 3)…`, `${obj.name}: se perdió la conexión con SAP — reconectando (intento ${_try} de 3)…`), 'warn');
              try {
                const _mcp = await buildSapMcpConfig(sapConfig, freshMcpUrl);
                resp = await callClaude({ feature: 'sap_implementation', ...callArgs, mcp_servers: _mcp });
              } catch (e2) {
                _lastErr = e2;
                if (!/mcp|communicat|connection|tunnel/i.test(e2?.message ?? '')) throw e2;
              }
            }
            if (resp == null) throw new Error(L(`SAP did not come back after 3 reconnection attempts (${_lastErr?.message ?? ''}) — stopped without generating ${obj.name} without SAP.`, `SAP no volvió tras 3 intentos de reconexión (${_lastErr?.message ?? ''}) — se detuvo sin generar ${obj.name} sin SAP.`));
          } else {
            throw mcpErr;
          }
        }
        code = stripCodeFences(typeof resp === 'string' ? resp : (resp.content?.[0]?.text ?? ''));
        // Incomplete source (still cut, or a class / program without its end): never shown for review or written.
        const _cut = _stop === 'max_tokens' || /^```/.test(code)
          || (!ddicPrompt && /^\s*CLASS\s+\S+\s+DEFINITION/im.test(code) && !/ENDCLASS\s*\.\s*$/i.test(code.replace(/("[^\n]*|^\*[^\n]*)$/gm, '').trim()));
        if (_cut) {
          updateObj(obj.id, { status: 'error', incomplete: true, reviewSource: existingSource, generatedCode: code, error: L(`The generated code is incomplete (cut at ${callArgs.max_tokens} tokens) — not shown for writing. Raise "Code max tokens" (Settings → SAP MCP ADT Policy → Implementation) and generate again.`, `El código generado está incompleto (cortado en ${callArgs.max_tokens} tokens) — no se presenta para escribir. Sube "Code max tokens" (Configuración → SAP MCP ADT Policy → Implementación) y genera de nuevo.`) });
          addLog(L(`${obj.name}: ✗ the generated code is incomplete (cut) — not written.`, `${obj.name}: ✗ el código generado está incompleto (cortado) — no se escribe.`), 'error');
          if (stopOnError) { addLog('Stopped on error.', 'error'); break; }
          continue;
        }
        if (obj.type === 'class') { const _cc = classCommentsInside(code); if (_cc.moved) code = _cc.code; }
        if (isEnhancementSource(obj)) code = enhancementBlocksOnly(code).code;
        updateObj(obj.id, { status: 'generated', generatedCode: code, incomplete: false });
        addLog(`${obj.name}: code generated.`, 'generated');
        // Review before writing (Settings → SAP MCP ADT Policy → Implementation): stop here and show
        // the changes against the version in SAP; the consultant writes it with "Write to SAP".
        const _rbw = ['existing', 'all', 'off'].includes(implPol.review_before_write) ? implPol.review_before_write : 'existing';
        if (autoImplEnabled && sapConfig?.host && (_rbw === 'all' || (_rbw === 'existing' && (existingSource != null || !!parentBlock)))) {
          updateObj(obj.id, { status: 'review', reviewSource: existingSource, reviewNote: null, reviewAt: new Date().toISOString(), error: null });
          if (implPol.coverage_check === 'auto' || implPol.coverage_check == null) {
            await runCoverageCheck({ ...liveObj(obj), generatedCode: code });
          }
          if ((implPol.ref_check === 'auto' || implPol.ref_check == null) && !ddicPrompt) {
            await runRefCheck({ ...liveObj(obj), generatedCode: code });
          }
          addLog(L(`${obj.name}: ⏸ waiting for your review — open the object to see the changes against SAP and press "Write to SAP" (nothing was written).`, `${obj.name}: ⏸ esperando tu revisión — abre el objeto para ver los cambios frente a SAP y pulsa "Escribir en SAP" (no se escribió nada).`), 'manual');
          continue;
        }
        }

        if (autoImplEnabled && sapConfig?.host) {
          updateObj(obj.id, { status: 'applying', stage: sapIsCreateOnly(obj.type) ? 'creating' : 'updating', applyingAt: new Date().toISOString(), error: null });
          // In ADT mode: route through ADT bridge (same chain as infrastructure check).
          // In custom mode: route through custom server proxy (freshMcpUrl).
          const isAdtApply = sapConfig.mcp_type === 'abap-adt' || sapConfig.mcp_type === 'abap-adt-readonly' || sapConfig.mcp_type === 'abap-adt-both';
          let applyVia = null;
          if (isAdtApply) {
            // Use freshMcpUrl (already refreshed from Supabase at run start)
            if (freshMcpUrl) applyVia = `${freshMcpUrl}/sap-proxy`;
          } else if (freshMcpUrl) {
            applyVia = `${freshMcpUrl}/sap-proxy`;
          }
          const applyCfg = applyVia ? { ...sapConfig, proxyUrl: applyVia } : sapConfig;
          const mcpTypeLabel = sapConfig.mcp_type === 'abap-adt' ? 'mcp-abap-abap-adt-api (127 tools R+W)'
            : sapConfig.mcp_type === 'abap-adt-readonly' ? 'mcp-abap-adt (16 tools R/O)'
            : sapConfig.mcp_type === 'abap-adt-both' ? 'mcp-abap-abap-adt-api (127 tools R+W) ← write server from abap-adt-both'
            : 'custom MCP';
          addLog(`${obj.name}: applying via ${applyVia ? `ADT bridge [${mcpTypeLabel}] | tunnel: ${freshMcpUrl} → ${sapConfig.host}` : `browser → ${sapConfig.host}`}`, 'applying');
          const _writeSrc = (src) => sapWriteSourceDetail(applyCfg, obj.type, obj.name, src, obj.transport || runTransport || undefined, obj.package || packageReq || undefined, obj.description || undefined, writePolicy, sapCaps, ssCtx.settings['sap_adt_object_map'] ?? {}, { ...implWriteOpts(ssCtx.settings, (n, why) => addLog(`${obj.name}: write failed (${why}) — retry ${n}…`, 'warn')), caseId: caseData.id, transportDescription: caseTransportDescription(caseData, ssCtx.settings), abapLanguageVersion: objLanguageVersion(obj, implPolicy(ssCtx.settings)) === 'standard' ? 'standard' : undefined, adtPath: objAdt(obj)?.path, adtObjtype: objAdt(obj)?.objtype, adtName: objAdt(obj)?.name });
          if (!(await keepSapPrevVersion(obj, applyCfg, code))) { if (stopOnError) { addLog('Stopped on error.', 'error'); break; } continue; }
          let result = await _writeSrc(code);
          // Settings → SAP MCP ADT Policy → Implementation → "Auto-fix syntax errors": ask the
          // implementation model to fix the code with SAP's error text and write it again.
          const _fixMax = Math.min(5, Math.floor(implNum(implPol, 'auto_fix_syntax_attempts', 0)));
          for (let _fix = 1; _fix <= _fixMax && sapSyntaxErrorText(result) && !stopRef.current; _fix++) {
            const _errText = sapSyntaxErrorText(result);
            addLog(`${obj.name}: syntax error — asking ${implModel} to fix it (attempt ${_fix}/${_fixMax})…`, 'generating');
            try {
              const _fixResp = await callClaude({ feature: 'sap_implementation', model: implModel,
                system: 'You are an expert SAP ABAP developer. Fix the source so it passes the SAP syntax check. Output only the complete corrected source, no markdown, no explanations.',
                messages: [{ role: 'user', content: [{ type: 'text', text: `SAP rejected ${obj.type} ${obj.name} with this syntax error:\n${_errText}\n\nSource:\n${code}\n\nReturn the complete corrected source.` }] }],
                max_tokens: implNum(implPol, 'code_max_tokens', 256) });
              const _fixed = stripCodeFences(typeof _fixResp === 'string' ? _fixResp : (_fixResp.content?.[0]?.text ?? ''));
              if (!_fixed.trim()) { addLog(`${obj.name}: fix attempt ${_fix} returned no code — stopping auto-fix.`, 'warn'); break; }
              code = _fixed;
              updateObj(obj.id, { generatedCode: code });
              result = await _writeSrc(code);
              addLog(sapSyntaxErrorText(result) ? `${obj.name}: fix attempt ${_fix} still has syntax errors.` : `${obj.name}: fix attempt ${_fix} written to SAP.`, sapSyntaxErrorText(result) ? 'warn' : 'info');
            } catch (_fe) {
              addLog(`${obj.name}: fix attempt ${_fix} failed — ${_fe.message?.slice(0, 120)}`, 'warn');
              break;
            }
          }
          if (result.ok) {
            const usedTransport = result.transport || obj.transport || runTransport || null;
            if (!obj.transport) adoptTransport(result.transport, result.transportSource);
            const usedPackage   = result.package   || obj.package   || packageReq   || null;
            logLanguageVersion(obj, result); logLockedTransport(obj, result);
            let _out = sapApplyOutcome(result, obj.type);
            // Enhancement code and other objects with an explicit ADT path: the bridge's read-only check cannot find
            // them by name. Activated + the source read back from SAP equals what was written = verified.
            if (_out.status === 'unverified' && result.steps?.activated !== false && objAdt(obj)) {
              const _rb = await verifyBySourceReadBack(obj, applyCfg, isEnhancementSource(obj) ? enhancementBlocksOnly(code).code : code);
              if (_rb) _out = { ..._out, status: 'done', steps: { ..._out.steps, verified: true } };
            }
            updateObj(obj.id, { status: _out.status, stage: null, sapSteps: _out.steps, ...(_out.status === 'done' ? { reviewSource: null, reviewNote: null, reviewNotesAll: null, reviewRounds: 0, reviewPrevProposal: null, draftBase: null } : {}), rebuildBase: null, appliedAt: new Date().toISOString(), appliedTransport: usedTransport, appliedPackage: usedPackage, appliedNote: result.note || null, appliedCreated: result.created ?? true, appliedActivateError: result.activateError || null });
            recordCaseTransport(caseId, usedTransport, obj.name, obj.type);
            if (_out.status !== 'done') addLog(`${obj.name}: status ${_out.status} — ${SAP_OUTCOME_HINT[_out.status]}${result?.activateError ? ` SAP: ${result.activateError}` : ''}`, 'warn');
            if (result.createOnly) {
              addLog(`${obj.name}: ✓ skeleton created in SAP (pkg: ${usedPackage || '$TMP'}${usedTransport ? `, tr: ${usedTransport}` : ''}).`, 'done');
              addLog(`${obj.name}: ⚠ Set data type, length and labels in SE11/SE91 — object has no properties yet.`, 'warn');
              if (result.activateError) addLog(`${obj.name}: activation warning: ${result.activateError}`, 'warn');
            } else {
              addLog(`${obj.name}: ✓ applied (HTTP ${result.status}${usedTransport ? `, tr: ${usedTransport}` : ''}${usedPackage ? `, pkg: ${usedPackage}` : ''}).`, 'done');
            }
            // Show R/O verification result
            if (result.verify?.ok) {
              addLog(`${obj.name}: R/O verify [${result.verify.tool}] → ${result.verify.excerpt || 'object found in SAP ✓'}`, 'info');
            } else if (result.verify && !result.verify.skipped) {
              addLog(`${obj.name}: R/O verify failed — ${result.verify.error || result.verify.reason}`, 'warn');
            }
          } else {
            const sapBody = result.body ? ` — ${result.body.slice(0, 120)}` : '';
            const detail = result.error ? `${result.error}${sapBody}` : (result.status ? `HTTP ${result.status}${sapBody}` : 'write failed');
            throw new Error(
              result.phase === 'csrf' ? `CSRF fetch failed — ${result.error}`
              : result.status === 401 ? `HTTP 401 — wrong credentials`
              : result.status === 403 ? `HTTP 403 — insufficient ADT authorizations`
              : result.status === 404 ? `HTTP 404 — ${obj.name} not found in SAP`
              : detail
            );
          }
        } else {
          updateObj(obj.id, { status: 'generated' });
        }
      } catch (e) {
        updateObj(obj.id, { status: 'error', error: e.message });
        addLog(`${obj.name}: ERROR — ${e.message}`, 'error');
        if (stopOnError) { addLog('Stopped on error.', 'error'); break; }
      }
      // Brief pause between objects so the Cloudflare tunnel can close the
      // previous MCP connection before the next one opens (avoids "Connection closed")
      if (freshMcpUrl && sorted.indexOf(obj) < sorted.length - 1) {
        await new Promise(r => setTimeout(r, 2000));
      }
    }
    setRunning(false);
    // Let the last status updates land before snapshotting the run.
    setTimeout(() => recordRun({ objectIds: sorted.map(o => o.id), startedAt: runStartedAt, transport: runTransport,
      stoppedReason: stopRef.current ? 'Stopped by user' : null }), 300);
  }

  function confirmAndRun(subset) {
    // Only objects the run writes need the confirmation; a run of manual objects only verifies them in SAP (read-only).
    const writable = subset.filter(o => o.status !== 'skipped' && (o.aiCapable ?? BP_TYPES[o.type]?.ai ?? true));
    if (autoImplEnabled && sapConfig?.host && writable.length) {
      setWriteConfirm({ objects: writable, onConfirm: () => handleRun(subset) });
      return;
    }
    handleRun(subset);
  }

  function handleRunAll() { confirmAndRun(objects); }
  function handleRunSelected() { confirmAndRun(objects.filter(o => checkedIds.has(o.id))); }

  // The pipeline wizard's Run step asks the canvas to run (same confirmation and run path).
  // runSignal.reset: regenerate those objects (even if done) using the feedback; the
  // previous code is kept so the AI can revise it instead of starting over.
  const runFeedbackRef = useRef(null);
  useEffect(() => {
    if (!runSignal?.nonce || running) return;
    let subset = runSignal.ids ? objects.filter(o => runSignal.ids.includes(o.id)) : objects;
    if (runSignal.reset) {
      subset = subset.map(o => ({ ...o, status: 'planned', error: null, generatedCode: null,
        previousCode: o.generatedCode || o.previousCode || null, regenerate: true }));
      const byId = Object.fromEntries(subset.map(o => [o.id, o]));
      setObjects(prev => {
        const next = prev.map(o => byId[o.id] ?? o);
        saveBlueprint(next);
        return next;
      });
    }
    if (runSignal.feedback !== undefined) runFeedbackRef.current = runSignal.feedback;
    if (subset.length) confirmAndRun(subset);
  }, [runSignal?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Queued SAP implementation (analysis_jobs kind 'sap_impl'): opened by the runner with
  // ?case=<id>&autorun=<job>&autorun_kind=sap_impl. Runs the job's blueprint objects (options.objects) with the
  // same run as "Run selected" — same validations, /api/adt-write checks and transport handling. Queuing the job
  // (admins only) is the write confirmation, so the confirmation dialog is not shown. Reports the outcome.
  const implAutorunRef = useRef(false);
  // The run uses the state of the latest render (settings, package, transport), not of the render that started it.
  const implLatestRef = useRef({});
  implLatestRef.current = { handleRun, deleteFromSap, sapConfig, autoImplEnabled, canDevelop, packageReq, transportReq };
  useEffect(() => {
    const ar = pendingAutorun(caseId, 'sap_impl');
    if (!ar || implAutorunRef.current || running) return;
    if (ssCtx.loading || !objects.length || !sapConfig?.host) return;   // settings, blueprint and SAP environment still loading
    implAutorunRef.current = true;
    markAutorunStarted();
    (async () => {
      await new Promise(r => setTimeout(r, 6000));   // let the tab apply the loaded settings (package, transport)
      const { handleRun, deleteFromSap, sapConfig, autoImplEnabled, canDevelop, packageReq, transportReq } = implLatestRef.current;
      await reportAutorun(ar.job, 'running', 'start');
      const fail = async (step, error, detail = null) => {
        await reportAutorun(ar.job, 'failed', step, error, detail);
        finishAutorun('failed');
      };
      try {
        const { data: jobRow } = await supabase.from('analysis_jobs').select('options').eq('id', ar.job).maybeSingle();
        const ids = (jobRow?.options?.objects ?? []).map(String);
        const subset = objectsRef.current.filter(o => ids.includes(o.id));
        // options.remove: cleanup objects of the blueprint to remove in SAP, in this order (dependents first),
        // with the same server validation as "Remove in SAP" (only objects marked as cleanup of the case).
        const removeIds = (jobRow?.options?.remove ?? []).map(String);
        const toRemove = removeIds.map(id => objectsRef.current.find(o => o.id === id)).filter(Boolean);
        const env = { name: sapConfig?.name ?? null, host: sapConfig?.host ?? null, client: sapConfig?.client ?? null,
          envType: sapConfig?.envType ?? null, autoImplEnabled: !!autoImplEnabled, package: packageReq || null, transport: transportReq || null };
        if (!subset.length && !toRemove.length) return fail('objects', 'None of the job objects is in the blueprint of the case.', { env, ids, removeIds });
        if (toRemove.length !== removeIds.length) return fail('objects', 'Some objects to remove are not in the blueprint of the case.', { env, removeIds });
        // options.expect { host?, client? }: the SAP system the job was queued for; any other → nothing is written.
        const exp = jobRow?.options?.expect ?? {};
        if ((exp.client && String(exp.client) !== String(env.client ?? '')) || (exp.host && !String(env.host ?? '').toLowerCase().includes(String(exp.host).toLowerCase())))
          return fail('env', `The SAP environment of the case (${env.name ?? '?'} · ${env.host ?? '?'} · client ${env.client ?? '?'}) is not the one of the job (${exp.host ?? '*'} · client ${exp.client ?? '*'}).`, { env, expect: exp });
        // The case's package must be the one the tab uses (an empty package would write to $TMP).
        const casePkg = String(settings['sap_impl_package']?.[caseId] ?? '').trim();
        if (casePkg && casePkg !== String(packageReq ?? '').trim())
          return fail('package', `The package of the run (${packageReq || '—'}) is not the package of the case (${casePkg}).`, { env });
        if (!autoImplEnabled) return fail('env', 'Automatic implementation is off for the SAP environment of the case.', { env });
        if (!canDevelop) return fail('permission', 'The automation user may not run the SAP implementation.', { env });
        if (toRemove.length) {
          await reportAutorun(ar.job, 'running', 'remove', null, { env, remove: toRemove.map(o => o.name) });
          const removed = [];
          for (const o of toRemove) {
            if (!(await deleteFromSap(o, { confirmed: true }))) {
              const detail = { env, removed, log: runLogRef.current.slice(-60).map(e => `${e.ts} [${e.status ?? ''}] ${String(e.msg).slice(0, 400)}`) };
              return fail('remove', `${o.name}: not removed in SAP${removed.length ? ` (removed before it: ${removed.join(', ')})` : ''}.`, detail);
            }
            removed.push(o.name);
          }
          if (!subset.length) {
            await new Promise(r => setTimeout(r, 2500));
            await reportAutorun(ar.job, 'done', 'remove', null, { env, removed, log: runLogRef.current.slice(-60).map(e => `${e.ts} [${e.status ?? ''}] ${String(e.msg).slice(0, 400)}`) });
            finishAutorun('done');
            return;
          }
        }
        await reportAutorun(ar.job, 'running', 'run', null, { env, objects: subset.map(o => o.name) });
        await handleRun(subset);
        await new Promise(r => setTimeout(r, 2500));   // last status updates and the run record
        const byId = Object.fromEntries(objectsRef.current.map(o => [o.id, o]));
        const outcomes = subset.map(o => {
          const cur = byId[o.id] ?? o;
          return { id: o.id, name: cur.name, type: cur.type, status: cur.status, error: cur.error ?? null,
            transport: cur.appliedTransport ?? null, appliedAt: cur.appliedAt ?? null };
        });
        const { data: trRow } = await supabase.from('system_settings').select('value').eq('key', 'sap_impl_transport').maybeSingle();
        const detail = { env, outcomes, transport: trRow?.value?.[caseId] ?? outcomes.find(o => o.transport)?.transport ?? null,
          log: runLogRef.current.slice(-60).map(e => `${e.ts} [${e.status ?? ''}] ${String(e.msg).slice(0, 400)}`) };
        const ok = outcomes.every(o => o.status === 'done');
        if (ok) { await reportAutorun(ar.job, 'done', 'run', null, detail); finishAutorun('done'); }
        else await fail('run', outcomes.filter(o => o.status !== 'done').map(o => `${o.name}: ${o.status}${o.error ? ` — ${o.error}` : ''}`).join(' · ').slice(0, 1500), detail);
      } catch (e) { await fail('run', e?.message ?? String(e)); }
    })();
  }, [objects.length, sapConfig?.host, running, ssCtx.loading]); // eslint-disable-line react-hooks/exhaustive-deps

  function toggleCheck(id, e) {
    e.stopPropagation();
    setCheckedIds(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function toggleCheckAll() {
    setCheckedIds(prev => prev.size === objects.length ? new Set() : new Set(objects.map(o => o.id)));
  }

  async function handleApplyOne(obj, { confirmed = false } = {}) {
    if (!sapConfig?.host || !autoImplEnabled) return;
    if (isProtectedSapEnv(sapConfig)) { addLog(`✗ ${sapConfig?.name ?? 'This environment'} is a QA/Production system — the platform does not write to it.`, 'error'); return; }
    {
      const _vp = resolvePolicies(settings, caseValidationScope(caseData));
      const _nm = _vp.sap_naming_check.mode === 'block' ? sapNamingProblems(obj.type, obj.name) : [];
      if (_nm.length) { updateObj(obj.id, { status: 'error', error: `SAP naming: ${_nm.join('; ')}` }); addLog(`${obj.name}: ✗ SAP naming: ${_nm.join('; ')}`, 'error'); return; }
    }
    if (!canDevelop) { addLog('✗ Your role is not allowed to run the SAP implementation (Settings → Roles & Perms).', 'error'); return; }
    let code = obj.generatedCode;
    if (!code) return;
    if (isEnhancementSource(obj)) {
      const _eb = enhancementBlocksOnly(code);
      if (_eb.changed) { code = _eb.code; addLog(L(`${obj.name}: lines outside ENHANCEMENT … ENDENHANCEMENT moved inside the block (SAP only stores code inside it).`, `${obj.name}: líneas fuera de ENHANCEMENT … ENDENHANCEMENT movidas dentro del bloque (SAP solo guarda código dentro).`), 'applying'); }
    }
    if (obj.type === 'class') {
      const _cc = classCommentsInside(code);
      if (_cc.moved) { code = _cc.code; addLog(L(`${obj.name}: ${_cc.moved} comment line(s) outside the methods moved inside them (SAP does not store comments between methods).`, `${obj.name}: ${_cc.moved} línea(s) de comentario fuera de los métodos se movieron dentro de ellos (SAP no guarda comentarios entre métodos).`), 'applying'); }
    }
    if (!confirmed) {
      setWriteConfirm({ objects: [obj], onConfirm: () => handleApplyOne(obj, { confirmed: true }) });
      return;
    }
    updateObj(obj.id, { status: 'applying', stage: sapIsCreateOnly(obj.type) ? 'creating' : 'updating', applyingAt: new Date().toISOString(), error: null });
    try {
    // In ADT mode: always route through ADT bridge (same chain as infrastructure check)
    // In custom mode: use vm_tunnel_registry (custom server proxy)
    const isAdtMcpMode = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(sapConfig?.mcp_type);
    let applyVia = null;
    let adtBase = '';   // bridge address, also shown in the log below
    if (isAdtMcpMode) {
      // Priority: project-level override → per-environment URL → global system_settings fallback.
      const _projId = caseData.project_id ?? null;
      // Priority: project env-level override → legacy project ADT URL → per-environment URL
      const _projOverrides = _projId ? ((settings['sap_project_env_overrides'] ?? {})[_projId] ?? {}) : {};
      const _activeEnvId   = _projId ? ((settings['sap_project_env'] ?? {})[_projId] ?? '') : '';
      const _envOverrideUrl = _activeEnvId ? (_projOverrides[_activeEnvId]?.adt_mcp_url ?? '') : '';
      const _legacyProjUrl  = _projId ? ((settings['sap_project_adt_url'] ?? {})[_projId] ?? '') : '';
      adtBase = (_envOverrideUrl || _legacyProjUrl || sapConfig.adt_mcp_url || '').trim().replace(/\/$/, '');
      if (!adtBase) {
        try {
          const { data: sData } = await supabase
            .from('system_settings').select('value').eq('key', 'adt_bridge_tunnel_url').maybeSingle();
          if (sData?.value) adtBase = sData.value.trim().replace(/\/$/, '');
        } catch { /* best-effort */ }
      }
      if (adtBase) applyVia = `${adtBase}/sap-proxy`;
    } else {
      let applyMcpUrl = ssCtx.settings['sap_mcp_server_url'] || '';
      try {
        const { data: regRow } = await supabase
          .from('vm_tunnel_registry').select('tunnel_url')
          .order('updated_at', { ascending: false }).limit(1).maybeSingle();
        if (regRow?.tunnel_url) applyMcpUrl = regRow.tunnel_url.replace(/\/$/, '');
      } catch { /* best-effort */ }
      if (applyMcpUrl) applyVia = `${applyMcpUrl}/sap-proxy`;
    }
    const applyCfg = applyVia ? { ...sapConfig, proxyUrl: applyVia } : sapConfig;
    const mcpTypeLabelManual = isAdtMcpMode
      ? (sapConfig.mcp_type === 'abap-adt' ? 'mcp-abap-abap-adt-api (127 tools R+W)'
        : sapConfig.mcp_type === 'abap-adt-readonly' ? 'mcp-abap-adt (16 tools R/O)'
        : sapConfig.mcp_type === 'abap-adt-both' ? 'mcp-abap-abap-adt-api (127 tools R+W) ← write server from abap-adt-both'
        : 'ADT')
      : 'custom MCP';
    addLog(`${obj.name}: applying via ${applyVia ? `ADT bridge [${mcpTypeLabelManual}] | tunnel: ${adtBase} → ${sapConfig.host}` : `browser → ${sapConfig.host}`}`, 'applying');
    const applyPolicy = { ...SAP_ADT_WRITE_POLICY_DEFAULTS, ...(ssCtx.settings['sap_adt_write_policy'] ?? {}),
      requirePackage: resolvePolicies(ssCtx.settings, caseValidationScope(caseData)).sap_require_package.mode === 'block' };
    const applyCaps   = { ...SAP_ADT_CAPABILITIES_DEFAULTS, ...(ssCtx.settings['sap_adt_capabilities'] ?? {}) };
    if (!(await keepSapPrevVersion(obj, applyCfg, code))) return;
    const result = await sapWriteSourceDetail(applyCfg, obj.type, obj.name, code, obj.transport || transportReq || undefined, obj.package || packageReq || undefined, obj.description || undefined, applyPolicy, applyCaps, ssCtx.settings['sap_adt_object_map'] ?? {}, { ...implWriteOpts(ssCtx.settings, (n, why) => addLog(`${obj.name}: write failed (${why}) — retry ${n}…`, 'warn')), caseId: caseData.id, transportDescription: caseTransportDescription(caseData, ssCtx.settings), abapLanguageVersion: objLanguageVersion(obj, implPolicy(ssCtx.settings)) === 'standard' ? 'standard' : undefined, adtPath: objAdt(obj)?.path, adtObjtype: objAdt(obj)?.objtype, adtName: objAdt(obj)?.name });
    if (result.ok) {
      const usedTransport = result.transport || obj.transport || transportReq || null;
      if (!obj.transport && !transportReq && result.transport && (!result.transportSource || result.transportSource === 'created')) onTransportCreated?.(result.transport);
      const usedPackage   = result.package   || obj.package   || packageReq   || null;
      let _out = sapApplyOutcome(result, obj.type);
      // Enhancement code and other objects with an explicit ADT path: the bridge's read-only check cannot find
      // them by name. Activated + the source read back from SAP equals what was written = verified.
      if (_out.status === 'unverified' && result.steps?.activated !== false && objAdt(obj)) {
        const _rb = await verifyBySourceReadBack(obj, applyCfg, isEnhancementSource(obj) ? enhancementBlocksOnly(code).code : code);
        if (_rb) _out = { ..._out, status: 'done', steps: { ..._out.steps, verified: true } };
      }
      logLanguageVersion(obj, result); logLockedTransport(obj, result);
      updateObj(obj.id, { status: _out.status, stage: null, sapSteps: _out.steps, ...(_out.status === 'done' ? { reviewSource: null, reviewNote: null, reviewNotesAll: null, reviewRounds: 0, reviewPrevProposal: null, draftBase: null } : {}), rebuildBase: null, appliedAt: new Date().toISOString(), error: null, appliedTransport: usedTransport, appliedPackage: usedPackage, appliedNote: result.note || null, appliedCreated: result.created ?? true, appliedActivateError: result.activateError || null });
      recordCaseTransport(caseId, usedTransport, obj.name, obj.type);
      if (_out.status !== 'done') addLog(`${obj.name}: status ${_out.status} — ${SAP_OUTCOME_HINT[_out.status]}${result?.activateError ? ` SAP: ${result.activateError}` : ''}`, 'warn');
      if (result.createOnly) {
        addLog(`${obj.name}: ✓ skeleton created in SAP (pkg: ${usedPackage || '$TMP'}${usedTransport ? `, tr: ${usedTransport}` : ''}).`, 'done');
        addLog(`${obj.name}: ⚠ Set data type, length and labels in SE11/SE91 — object has no properties yet.`, 'warn');
        if (result.activateError) addLog(`${obj.name}: activation warning: ${result.activateError}`, 'warn');
      } else {
        addLog(`${obj.name}: ✓ applied successfully (HTTP ${result.status}${usedTransport ? `, tr: ${usedTransport}` : ''}${usedPackage ? `, pkg: ${usedPackage}` : ''}).`, 'done');
      }
      // R/O verification
      if (result.verify?.ok) {
        addLog(`${obj.name}: R/O verify [${result.verify.tool}] → ${result.verify.excerpt || 'object found in SAP ✓'}`, 'info');
      } else if (result.verify && !result.verify.skipped) {
        addLog(`${obj.name}: R/O verify failed — ${result.verify.error || result.verify.reason}`, 'warn');
      }
    } else {
      const detail = result.status ? `HTTP ${result.status}` : result.error;
      const hint = result.status === 401 ? 'HTTP 401 — wrong username or password'
        : result.status === 403 ? (result.error || 'HTTP 403 — missing ADT authorization or CSRF token rejected')
        : result.status === 404 ? `HTTP 404 — object ${obj.name} not found in SAP (create it first)`
        : result.error || detail;
      updateObj(obj.id, { status: 'generated', error: detail });
      addLog(`${obj.name}: ✗ ${hint}`, 'error');
    }
    } catch (e) {
      // Anything unexpected (before or after the request): never leave the object stuck in "applying".
      const msg = (e?.message ?? String(e)).slice(0, 200);
      updateObj(obj.id, { status: obj.reviewSource != null ? 'review' : 'generated', stage: null, applyingAt: null,
        error: L(`The write was interrupted: ${msg}. Check in ADT whether the object changed before writing again.`, `La escritura se interrumpió: ${msg}. Revisa en ADT si el objeto cambió antes de volver a escribir.`) });
      addLog(`${obj.name}: ✗ ${L('write interrupted', 'escritura interrumpida')} — ${msg}`, 'error');
    }
  }

  function handleAddObject(form) {
    const newObj = {
      id: crypto.randomUUID(),
      ...form,
      status: 'planned',
      error: null,
      generatedCode: null,
      appliedAt: null,
    };
    const next = [...objects, newObj];
    setObjects(next);
    saveBlueprint(next);
    setShowModal(false);
  }

  function handleEditObject(form) {
    const next = objects.map(o => o.id === editTarget.id ? { ...o, ...form } : o);
    setObjects(next);
    saveBlueprint(next);
    setEditTarget(null);
    setShowModal(false);
  }

  function handleDelete(id) {
    const next = objects.filter(o => o.id !== id);
    setObjects(next);
    saveBlueprint(next);
    if (selectedId === id) setSelectedId(null);
  }

  const selectedObj = objects.find(o => o.id === selectedId);

  // Compute highlighted chain for hovered node (upstream + downstream)
  const hoveredChain = (() => {
    if (!hoveredId) return null;
    const upstream = new Set();
    const downstream = new Set();
    function findUp(id) { objects.find(o => o.id === id)?.dependsOn?.forEach(d => { upstream.add(d); findUp(d); }); }
    function findDown(id) { objects.filter(o => (o.dependsOn ?? []).includes(id)).forEach(o => { downstream.add(o.id); findDown(o.id); }); }
    findUp(hoveredId); findDown(hoveredId);
    return { upstream, downstream };
  })();

  // Transport view grouping
  const transportGroups = {};
  if (transportView) {
    for (const obj of objects) {
      const key = obj.transport || transportReq || '(unassigned)';
      if (!transportGroups[key]) transportGroups[key] = [];
      transportGroups[key].push(obj);
    }
  }

  const statusDotColor = {
    planned: 'bg-gray-300', generating: 'bg-blue-400 animate-pulse', generated: 'bg-teal-400',
    applying: 'bg-amber-400 animate-pulse', done: 'bg-green-500', error: 'bg-red-500',
    blocked: 'bg-gray-200', manual: 'bg-orange-300', skipped: 'bg-yellow-300', removed: 'bg-green-500', to_remove: 'bg-red-400',
  };

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
      {/* "Existing objects in SAP" is shown in the pipeline Setup (its slot), but lives here with the blueprint state */}
      {/* Run step: the checklist of each unfolded object row (its slot), from this canvas' live state */}
      {Object.entries(checklistSlots ?? {}).map(([id, el]) => {
        if (!el) return null;
        const ob = objects.find(x => x.id === id);
        return ob ? createPortal(implChecklist(liveObj(ob), { standalone: true }), el, `cl-${id}`) : null;
      })}
      <SapWriteConfirmDialog request={writeConfirm} sapConfig={sapConfig}
        packageName={packageReq} transport={transportReq} onClose={() => setWriteConfirm(null)} />
      {/* Canvas header */}
      <div className="flex items-center justify-between p-4 border-b border-gray-100 flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <LayoutGrid size={15} className="text-violet-600" />
          <span className="font-bold text-gray-900 text-sm">Implementation Blueprint</span>
          <span className="text-xs text-gray-400 hidden sm:inline">({objects.length} objects)</span>
          {isReadOnly && <span className="text-[10px] bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded-md font-medium">Read-only</span>}
          {isFunctional && <span className="text-[10px] bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded-md font-medium">Reviewer</span>}
          <button onClick={() => setCollapsed(p => !p)}
            className="text-xs text-gray-400 hover:text-gray-600 ml-1 px-1.5 py-0.5 border border-gray-200 rounded-lg">
            {collapsed ? 'Expand' : 'Collapse'}
          </button>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {canDevelop && (
            <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer">
              <input type="checkbox" checked={stopOnError} onChange={e => { setStopOnError(e.target.checked); saveBlueprint(objects, e.target.checked); }} />
              Stop on error
            </label>
          )}
          <button onClick={() => setTransportView(p => !p)}
            className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors ${transportView ? 'bg-indigo-50 border-indigo-300 text-indigo-700' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
            Transport view
          </button>
          {/* Template buttons */}
          <button onClick={() => { loadBpTemplates(); setShowTemplates(true); }}
            className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-gray-200 text-gray-600 rounded-lg hover:bg-gray-50 transition-colors">
            <FolderOpen size={11} />Templates
          </button>
          {canDevelop && objects.length > 0 && (
            <button onClick={() => setShowSaveTemplate(true)}
              className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-gray-200 text-gray-600 rounded-lg hover:bg-gray-50 transition-colors">
              <Save size={11} />Save Template
            </button>
          )}
          {canDevelop && (
            <>
              <button onClick={handleAiSuggest}
                className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-violet-50 text-violet-700 border border-violet-200 rounded-lg hover:bg-violet-100 transition-colors">
                <Sparkles size={11} />{objects.length > 0 ? 'AI Regenerate' : 'AI Suggest'}
              </button>
              <button onClick={() => { setEditTarget(null); setShowModal(true); }}
                className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors">
                <Plus size={11} />Add Object
              </button>
              {objects.length > 0 && (
                <button onClick={toggleCheckAll}
                  className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold border border-gray-200 text-gray-600 rounded-lg hover:bg-gray-50 transition-colors">
                  {checkedIds.size === objects.length ? 'Deselect All' : 'Select All'}
                </button>
              )}
              {checkedIds.size > 0 && !running && (
                <button onClick={handleRunSelected}
                  className="flex items-center gap-1 px-3 py-1 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors">
                  <Play size={11} />Run Selected ({checkedIds.size})
                </button>
              )}
              <button onClick={() => { if (running) { stopRef.current = true; } else { handleRunAll(); } }}
                className={`flex items-center gap-1 px-3 py-1 text-xs font-semibold rounded-lg transition-colors ${running ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100' : 'bg-green-600 hover:bg-green-700 text-white'}`}>
                {running ? <><X size={11} />Stop</> : <><Play size={11} />Run All</>}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Reviewer row */}
      {canDevelop && (
        <div className="px-4 py-2 border-b border-gray-200 dark:border-white/10 flex items-center gap-3 flex-wrap text-xs">
          <Mail size={12} className="text-indigo-600 dark:text-indigo-400 flex-shrink-0" />
          <span className="font-medium text-gray-400 flex-shrink-0">Reviewer:</span>

          {/* Inherited from parent case */}
          {parentConsultant ? (
            <span className="flex items-center gap-1.5 px-2 py-0.5 bg-indigo-500/15 border border-indigo-500/30 rounded-lg text-indigo-700 dark:text-indigo-300 font-medium">
              {parentConsultant.full_name} · {parentConsultant.email}
              <span className="text-[10px] text-indigo-400/60 font-normal ml-0.5">(inherited)</span>
            </span>
          ) : reviewerEmail ? (
            <span className={`flex items-center gap-1.5 px-2 py-0.5 rounded-lg font-medium ${
              reviewerUserId
                ? 'bg-green-500/15 border border-green-500/30 text-green-700 dark:text-green-300'
                : 'bg-blue-500/15 border border-blue-500/30 text-blue-700 dark:text-blue-300'
            }`}>
              {reviewerUserId && reviewerAvatar ? (
                <img src={reviewerAvatar} alt="" className="w-4 h-4 rounded-full object-cover flex-shrink-0" />
              ) : reviewerUserId ? (
                <span className="w-4 h-4 rounded-full bg-green-500/40 flex items-center justify-center text-[9px] font-bold text-green-800 dark:text-green-200 flex-shrink-0">
                  {(reviewerName || reviewerEmail).charAt(0).toUpperCase()}
                </span>
              ) : null}
              {reviewerUserId && reviewerName ? reviewerName : reviewerEmail}
              <span className="text-[10px] font-normal opacity-60 ml-0.5">
                {reviewerUserId ? '· in-app' : '· external link'}
              </span>
            </span>
          ) : reviewerInput !== undefined ? (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1.5">
                <input
                  value={reviewerInput}
                  onChange={e => handleReviewerInputChange(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && saveReviewer()}
                  placeholder="reviewer@email.com"
                  className="text-xs border border-gray-300 dark:border-white/20 bg-gray-50 dark:bg-white/5 text-gray-800 dark:text-white/80 placeholder-gray-400 dark:placeholder-white/25 rounded-lg px-2 py-0.5 w-48 focus:outline-none focus:border-indigo-400/60"
                />
                <button
                  onClick={saveReviewer}
                  disabled={reviewerSaving || !reviewerInput.trim() || reviewerLookup === 'searching'}
                  className="px-2 py-0.5 text-xs font-medium bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 rounded-lg hover:bg-indigo-500/30 disabled:opacity-40 transition-colors">
                  {reviewerSaving ? '…' : 'Save'}
                </button>
              </div>
              {/* Lookup feedback */}
              {reviewerLookup === 'searching' && (
                <span className="text-[10px] text-gray-500 dark:text-white/30 flex items-center gap-1">
                  <Loader2 size={9} className="animate-spin" />Checking…
                </span>
              )}
              {reviewerLookup?.found && reviewerLookup.isFunctional && (
                <span className="text-[10px] text-green-600 dark:text-green-400 flex items-center gap-1">
                  <Check size={9} />{reviewerLookup.user.full_name} · on platform — will see this in-app
                </span>
              )}
              {reviewerLookup?.found && !reviewerLookup.isFunctional && (
                <span className="text-[10px] text-amber-600 dark:text-amber-400 flex items-center gap-1">
                  ⚠ {reviewerLookup.user.full_name} is on the platform but has role <strong>{reviewerLookup.user.role}</strong> — not a functional reviewer. They'll receive an external link instead.
                </span>
              )}
              {reviewerLookup?.found === false && (
                <span className="text-[10px] text-blue-400/60 flex items-center gap-1">
                  Not on platform — you'll share an external review link with them
                </span>
              )}
            </div>
          ) : null}

          {/* Change reviewer */}
          {reviewerEmail && !parentConsultant && (
            <button
              onClick={() => { setReviewerEmail(''); setReviewerInput(''); }}
              className="text-gray-500 dark:text-white/30 hover:text-gray-700 dark:hover:text-white/60 transition-colors text-[10px] underline">
              change
            </button>
          )}

          {/* Generate / copy link */}
          {(reviewerEmail || parentConsultant) && objects.some(o => o.approval_status === 'pending_review') && (
            <button
              onClick={generateApprovalLink}
              disabled={genLinkLoading}
              className={`ml-auto flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors ${
                approvalLinkCopied
                  ? 'bg-green-500/20 border-green-500/30 text-green-700 dark:text-green-300'
                  : 'bg-indigo-500/20 border-indigo-500/30 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/30'
              }`}>
              {approvalLinkCopied ? <><Check size={11} />Copied!</> : <><Link2 size={11} />{genLinkLoading ? 'Generating…' : 'Copy Review Link'}</>}
            </button>
          )}

          {/* Sync reviews back from reviewer decisions */}
          {objects.some(o => o.approval_status === 'pending_review') && (
            <button
              onClick={syncReviews}
              disabled={syncingReviews}
              className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-gray-300 dark:border-white/15 text-gray-500 dark:text-white/40 rounded-lg hover:bg-gray-50 dark:hover:bg-white/5 hover:text-gray-700 dark:hover:text-white/60 transition-colors disabled:opacity-40">
              <RefreshCw size={11} className={syncingReviews ? 'animate-spin' : ''} />
              {syncedCount !== null ? `Synced ${syncedCount}` : 'Sync Reviews'}
            </button>
          )}
        </div>
      )}

      {!collapsed && (
        <>
          {/* Canvas body */}
          {!transportView ? (
            <div className="relative overflow-x-auto" ref={containerRef} style={{ minHeight: 300 }}>
              {/* Phase swim lanes */}
              <div className="flex gap-0 min-w-max">
                {BP_PHASES.map(phase => {
                  const phaseObjs = objects
                    .filter(o => o.phase === phase.id)
                    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
                  if (phaseObjs.length === 0) return null;
                  return (
                    <div key={phase.id} className="flex flex-col border-r border-gray-100 dark:border-gray-700 last:border-0" style={{ minWidth: 220 }}>
                      {/* Lane header */}
                      <div className={`px-3 py-2 sticky top-0 z-20 ${phase.headerCls}`}>
                        <p className={`text-xs font-bold ${phase.textCls}`}>{phase.label}</p>
                        <p className={`text-[10px] opacity-70 ${phase.textCls}`}>{phase.desc}</p>
                      </div>
                      {/* Cards */}
                      <div className={`p-2 space-y-2 ${phase.bodyCls}`}>
                        {phaseObjs.map(obj => {
                          const typeMeta = BP_TYPES[obj.type] ?? { short: obj.type.slice(0, 4).toUpperCase(), ai: false };
                          const isSelected = selectedId === obj.id;
                          return (
                            <div
                              key={obj.id}
                              onClick={() => setSelectedId(isSelected ? null : obj.id)}
                              onMouseEnter={() => setHoveredId(obj.id)}
                              onMouseLeave={() => setHoveredId(null)}
                              style={{ transition: 'opacity .15s, box-shadow .15s, transform .1s' }}
                              className={`w-52 rounded-xl border-2 p-2.5 cursor-pointer select-none ${BP_STATUS_STYLE[bpShownStatus(obj)] ?? BP_STATUS_STYLE.planned} ${isSelected ? 'ring-2 ring-blue-400 ring-offset-1' : ''} ${checkedIds.has(obj.id) ? 'outline outline-2 outline-blue-500 outline-offset-1' : ''} ${
                                hoveredChain
                                  ? obj.id === hoveredId
                                    ? 'shadow-lg scale-[1.02] ring-2 ring-blue-400 ring-offset-1'
                                    : (hoveredChain.upstream.has(obj.id) || hoveredChain.downstream.has(obj.id))
                                      ? 'shadow-md ring-1 ring-indigo-300'
                                      : 'opacity-35'
                                  : 'hover:shadow-md'
                              }`}>
                              <div className="flex items-start gap-1.5">
                                {canDevelop && (
                                  <input type="checkbox" checked={checkedIds.has(obj.id)}
                                    onClick={e => toggleCheck(obj.id, e)}
                                    onChange={() => {}}
                                    className="mt-1 flex-shrink-0 cursor-pointer accent-blue-600" />
                                )}
                                <span className={`w-2 h-2 rounded-full mt-1.5 flex-shrink-0 ${statusDotColor[bpShownStatus(obj)] ?? 'bg-gray-300'}`} />
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-1 flex-wrap">
                                    <span className="text-xs font-mono font-bold truncate">{obj.name}</span>
                                    {obj.order != null && <span className="text-[9px] text-gray-400">#{obj.order}</span>}
                                  </div>
                                  <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                                    <span className="text-[9px] px-1 py-0 rounded font-semibold bg-white/60 border border-current">
                                      {typeMeta.short}
                                    </span>
                                    {obj.aiCapable ? <Sparkles size={9} /> : <Settings size={9} />}
                                    <span className={`text-[9px] capitalize font-medium`}>{obj.obsolete ? (bpShownStatus(obj) === 'removed' ? L('Removed', 'Eliminado') : L('To remove', 'Por eliminar')) : obj.status}</span>
                                  </div>
                                  {/* Approval status badge */}
                                  {obj.approval_status && obj.approval_status !== 'draft' && (
                                    <div className={`mt-1 inline-flex items-center gap-0.5 text-[9px] font-semibold px-1 py-0 rounded ${
                                      obj.approval_status === 'approved' ? 'bg-green-100 text-green-700' :
                                      obj.approval_status === 'pending_review' ? 'bg-amber-100 text-amber-700' :
                                      obj.approval_status === 'rejected' ? 'bg-red-100 text-red-700' : ''
                                    }`}>
                                      {obj.approval_status === 'approved' && <Check size={7} />}
                                      {obj.approval_status === 'pending_review' && <Clock size={7} />}
                                      {obj.approval_status === 'rejected' && <X size={7} />}
                                      {obj.approval_status === 'approved' ? 'Approved' : obj.approval_status === 'pending_review' ? 'In Review' : 'Rejected'}
                                    </div>
                                  )}
                                  {obj.description && (
                                    <p className="text-[10px] text-gray-500 mt-1 line-clamp-2 leading-snug">{obj.description}</p>
                                  )}
                                  {obj.error && (
                                    // Only a short status on the card; the full message is in the object's detail (click).
                                    <p className="text-[10px] text-red-600 mt-1 flex items-center gap-1" title={obj.error}>
                                      <AlertTriangle size={9} />
                                      {obj.sapVerify && obj.sapVerify.result !== 'ok'
                                        ? L('Not in place in SAP — see details', 'No está listo en SAP — ver detalle')
                                        : L('Error — see details', 'Error — ver detalle')}
                                    </p>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* Transport view */
            <div className="p-4 space-y-3">
              {Object.entries(transportGroups).length === 0 && (
                <p className="text-sm text-gray-400 text-center py-6">No objects yet.</p>
              )}
              {Object.entries(transportGroups).map(([tr, objs]) => (
                <details key={tr} open className="border border-gray-200 rounded-xl overflow-hidden">
                  <summary className="px-4 py-2.5 bg-gray-50 font-mono text-sm font-semibold text-gray-700 cursor-pointer select-none flex items-center justify-between">
                    <span>{tr}</span>
                    <span className="text-xs font-normal text-gray-400">{objs.length} object{objs.length !== 1 ? 's' : ''}</span>
                  </summary>
                  <div className="p-3 flex flex-wrap gap-2">
                    {objs.map(obj => (
                      <div key={obj.id}
                        onClick={() => setSelectedId(selectedId === obj.id ? null : obj.id)}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border-2 text-xs font-mono cursor-pointer transition-all ${BP_STATUS_STYLE[bpShownStatus(obj)] ?? BP_STATUS_STYLE.planned} ${selectedId === obj.id ? 'ring-2 ring-blue-400' : ''} ${checkedIds.has(obj.id) ? 'outline outline-2 outline-blue-500 outline-offset-1' : ''}`}>
                        <input type="checkbox" checked={checkedIds.has(obj.id)}
                          onClick={e => toggleCheck(obj.id, e)} onChange={() => {}}
                          className="cursor-pointer accent-blue-600 flex-shrink-0" />
                        {obj.name} <span className="opacity-50">{BP_TYPES[obj.type]?.short ?? ''}</span>
                      </div>
                    ))}
                  </div>
                </details>
              ))}
            </div>
          )}

          {/* Object detail panel */}
          {selectedObj && (
            <div className="border-t border-gray-100 p-4 bg-gray-50">
              {/* Actions on their own row, details below at full width */}
              <div className="flex flex-col gap-3 mb-3">
                <div className="min-w-0">
                  <p className="font-mono font-bold text-gray-900">{selectedObj.name}</p>
                  <p className="flex items-center gap-1 text-xs text-gray-500 mt-0.5">{BP_TYPES[selectedObj.type]?.label ?? selectedObj.type} · {selectedObj.phase} · {selectedObj.aiCapable ? <><Sparkles size={10} /> AI-capable</> : <><Settings size={10} /> Manual</>}</p>
                  <div className="mt-3">{implChecklist(liveObj(selectedObj), { standalone: true })}</div>
                  {isBcObject(selectedObj) && <BcWizardCard obj={selectedObj} objects={objects} packageName={selectedObj.package || packageReq} transport={selectedObj.transport || transportReq} L={L} />}
                  {selectedObj.status === 'applying' && selectedObj.stage && (
                    <p className="text-xs text-amber-600 mt-1">Applying — {selectedObj.stage === 'creating' ? 'creating in SAP' : 'updating in SAP'}…</p>
                  )}
                </div>
                <div className="order-first flex items-center justify-end gap-2 flex-wrap">
                  <button onClick={() => { setEditTarget(selectedObj); setShowModal(true); }}
                    className="px-2.5 py-1 text-xs font-medium border border-gray-200 rounded-lg hover:bg-white transition-colors">{L('Edit', 'Editar')}</button>
                  {(selectedObj.status === 'error' || ((selectedObj.status === 'inactive' || selectedObj.status === 'unverified') && !selectedObj.generatedCode)) && (
                    <button onClick={() => updateObj(selectedObj.id, { status: 'planned', error: null })}
                      className="px-2.5 py-1 text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200 rounded-lg hover:bg-amber-100 transition-colors">{L('Retry', 'Reintentar')}</button>
                  )}
                  {canDevelop && manualVerifyPolicy(settings).on && selectedObj.status !== 'skipped' && !running && (selectedObj.status === 'manual' || !(selectedObj.aiCapable ?? BP_TYPES[selectedObj.type]?.ai ?? true)) && (
                    <button onClick={() => verifyManualInSap(selectedObj)} disabled={verifyingIds.has(selectedObj.id)}
                      title={L('Read SAP with read-only tools and confirm this manual object exists with the expected type, length and package', 'Lee SAP con herramientas de solo lectura y confirma que este objeto manual existe con el tipo, la longitud y el paquete esperados')}
                      className="px-2.5 py-1 text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors disabled:opacity-60 flex items-center gap-1">
                      {verifyingIds.has(selectedObj.id) ? <><Loader2 size={11} className="animate-spin" /> {L('Verifying in SAP…', 'Verificando en SAP…')}</> : (selectedObj.sapVerify ? L('Verify in SAP again', 'Verificar en SAP de nuevo') : L('Verify in SAP', 'Verificar en SAP'))}
                    </button>
                  )}
                  {canDevelop && !['done', 'applying', 'generating'].includes(selectedObj.status) && (selectedObj.status === 'manual' || !(selectedObj.aiCapable ?? BP_TYPES[selectedObj.type]?.ai ?? true)) && (
                    <button onClick={() => updateObj(selectedObj.id, { status: 'done', manualDone: true, appliedAt: new Date().toISOString(), appliedNote: `Marked done manually by ${auth?.profile?.full_name ?? 'a user'}.`, error: null })}
                      title={L('This object is configured manually in SAP — mark it done once it is in place', 'Este objeto se configura a mano en SAP — márcalo como hecho cuando esté listo')}
                      className="px-2.5 py-1 text-xs font-medium bg-green-50 text-green-700 border border-green-200 rounded-lg hover:bg-green-100 transition-colors">{L('Mark done (manual)', 'Marcar como hecho (manual)')}</button>
                  )}
                  {canDevelop && !['done', 'applying', 'generating', 'skipped'].includes(selectedObj.status) && (
                    <button onClick={() => updateObj(selectedObj.id, { status: 'skipped', error: null })}
                      title={L('Never write this object to SAP (a standard object that is only read, or an alternative not approved)', 'No escribir nunca este objeto en SAP (un objeto estándar que solo se lee, o una alternativa no aprobada)')}
                      className="px-2.5 py-1 text-xs font-medium bg-yellow-50 text-yellow-700 border border-yellow-200 rounded-lg hover:bg-yellow-100 transition-colors">{L('Exclude', 'Excluir')}</button>
                  )}
                  {canDevelop && selectedObj.status === 'skipped' && !selectedObj.obsolete && (
                    <button onClick={() => updateObj(selectedObj.id, { status: 'planned', error: null })}
                      className="px-2.5 py-1 text-xs font-medium bg-gray-50 text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-100 transition-colors">{L('Include again', 'Volver a incluir')}</button>
                  )}
                  {selectedObj.status === 'done' && canDevelop && (
                    <button onClick={() => updateObj(selectedObj.id, { status: 'planned', appliedAt: null, error: null, appliedTransport: null, appliedPackage: null, appliedActivateError: null, appliedNote: null, manualDone: false, sapVerify: null })}
                      className="px-2.5 py-1 text-xs font-medium bg-gray-50 text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-100 transition-colors">{L('Reset', 'Reiniciar')}</button>
                  )}
                  {autoImplEnabled && selectedObj.generatedCode && !selectedObj.obsolete && !['done', 'applying', 'review', 'skipped'].includes(selectedObj.status) && (
                    <button onClick={() => writeReviewed(selectedObj)}
                      className="px-2.5 py-1 text-xs font-semibold bg-amber-500 hover:bg-amber-600 text-white rounded-lg transition-colors">
                      {L('Apply to SAP', 'Aplicar en SAP')}
                    </button>
                  )}
                  {selectedObj.status === 'applying' && (() => {
                    const limitS = implNum(implPolicy(settings), 'write_timeout_s', 1) + 60;
                    const since = selectedObj.applyingAt ? (Date.now() - new Date(selectedObj.applyingAt).getTime()) / 1000 : Infinity;
                    const stuck = !running && since > limitS;
                    return stuck ? (
                      <button type="button"
                        onClick={() => {
                          if (!window.confirm(L('The write did not answer in time (the page may have lost the answer). The object goes back to review WITHOUT writing again. Check in ADT (revision history) whether SAP changed before writing again. Continue?', 'La escritura no respondió a tiempo (la pantalla pudo perder la respuesta). El objeto vuelve a revisión SIN escribir de nuevo. Revisa en ADT (historial de versiones) si SAP cambió antes de volver a escribir. ¿Continuar?'))) return;
                          updateObj(selectedObj.id, { status: selectedObj.reviewSource != null ? 'review' : 'generated', stage: null, applyingAt: null,
                            error: L('The write did not answer in time — check in ADT whether the class changed before writing again.', 'La escritura no respondió a tiempo — revisa en ADT si la clase cambió antes de volver a escribir.') });
                        }}
                        className="px-2.5 py-1 text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200 rounded-lg hover:bg-amber-100">
                        {L('Write not answering — release', 'La escritura no responde — liberar')}
                      </button>
                    ) : <span className="px-2.5 py-1 text-xs text-amber-700 font-medium flex items-center gap-1"><Loader2 size={11} className="animate-spin" />{L('Applying…', 'Aplicando…')}</span>;
                  })()}
                  {canDevelop && (
                    <button onClick={() => handleDelete(selectedObj.id)}
                      className="px-2.5 py-1 text-xs font-medium bg-red-50 text-red-600 border border-red-200 rounded-lg hover:bg-red-100 transition-colors" title={L('Removes the object from the blueprint only — nothing is deleted in SAP', 'Quita el objeto solo del blueprint — no se borra nada en SAP')}>{L('Remove from blueprint', 'Quitar del blueprint')}</button>
                  )}
                </div>
              </div>

              {/* Approval gate row */}
              <div className="mt-3 pt-3 border-t border-gray-100 flex items-center gap-2 flex-wrap">
                <span className="text-xs text-gray-500 font-medium">{L('Review:', 'Revisión:')}</span>
                {(!selectedObj.approval_status || selectedObj.approval_status === 'draft') && canDevelop && !selectedObj.obsolete && selectedObj.status !== 'skipped' && (
                  <button onClick={() => submitForReview(selectedObj.id)}
                    className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200 rounded-lg hover:bg-amber-100 transition-colors">
                    <Clock size={11} />{L('Submit for Review', 'Enviar a revisión')}
                  </button>
                )}
                {selectedObj.approval_status === 'pending_review' && isFunctional && (
                  <>
                    <button onClick={() => approveObj(selectedObj.id)}
                      className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-green-50 text-green-700 border border-green-200 rounded-lg hover:bg-green-100 transition-colors">
                      <ThumbsUp size={11} />{L('Approve', 'Aprobar')}
                    </button>
                    <button onClick={() => { const r = prompt(L('Rejection reason (optional):', 'Motivo del rechazo (opcional):')) ?? ''; rejectObj(selectedObj.id, r); }}
                      className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-red-50 text-red-700 border border-red-200 rounded-lg hover:bg-red-100 transition-colors">
                      <ThumbsDown size={11} />{L('Reject', 'Rechazar')}
                    </button>
                  </>
                )}
                {selectedObj.approval_status === 'approved' && (
                  <span className="flex items-center gap-1 text-xs text-green-600 font-medium"><Check size={12} />{L('Approved', 'Aprobado')}</span>
                )}
                {selectedObj.approval_status === 'rejected' && (
                  <span className="flex items-center gap-1 text-xs text-red-600 font-medium"><X size={12} />{L('Rejected', 'Rechazado')}{selectedObj.rejected_reason ? `: ${selectedObj.rejected_reason}` : ''}</span>
                )}
                {(!selectedObj.approval_status || selectedObj.approval_status === 'draft') && !canDevelop && (
                  <span className="text-xs text-gray-400">{L('Not submitted yet', 'Aún no enviado')}</span>
                )}
                {selectedObj.approval_status === 'pending_review' && !isFunctional && (
                  <span className="flex items-center gap-1 text-xs text-amber-600 font-medium"><Clock size={11} />{L('Waiting for review', 'Esperando revisión')}</span>
                )}
              </div>

              {/* Non-config object tools — Creation Guide + ADT Code (manual only) or pending note (AI-capable) */}
              {selectedObj.type !== 'config' && configOps && toolsCard('Creation guide and ADT code', 'Guía de creación y código ADT', (() => {
                const { manualSpecs, setManualSpecs, onGenerateCreationGuide, onGenerateAdtCode } = configOps;
                const specState = manualSpecs[selectedObj.id] ?? {};
                const canAdt = ADT_CODE_TYPES.has(selectedObj.type);
                const isAiCapable = selectedObj.aiCapable ?? BP_TYPES[selectedObj.type]?.ai ?? true;
                const abapTab = specState._abapTab ?? 'guide';
                const setTab = (v) => setManualSpecs(p => ({ ...p, [selectedObj.id]: { ...(p[selectedObj.id] ?? {}), _abapTab: v } }));

                if (isAiCapable && !selectedObj.generatedCode) {
                  return (
                    <div className="mt-3 pt-3 border-t border-gray-200 dark:border-white/10">
                      <div className="flex items-start gap-2 p-2.5 rounded-lg bg-blue-500/10 border border-blue-500/20 text-xs text-blue-700 dark:text-blue-300">
                        <Sparkles size={12} className="flex-shrink-0 mt-0.5" />
                        <span>Code will be <strong>auto-generated</strong> when the implementation pipeline runs. Once generated it will appear here. Resolve any dependency objects first.</span>
                      </div>
                    </div>
                  );
                }

                if (isAiCapable) return null;

                return (
                  <div className="mt-3 pt-3 border-t border-gray-200 dark:border-white/10">
                    <div className="flex gap-0 border-b border-gray-200 dark:border-white/10 mb-3">
                      {[
                        ['guide', 'Creation Guide'],
                        ...(canAdt ? [['adt', 'ADT Code']] : []),
                      ].map(([k, lbl]) => (
                        <button key={k} onClick={() => setTab(k)}
                          className={`px-3 py-1.5 text-xs font-semibold border-b-2 -mb-px transition-colors
                            ${abapTab === k ? 'border-amber-400 text-amber-700 dark:text-amber-300' : 'border-transparent text-gray-500 dark:text-white/30 hover:text-gray-700 dark:hover:text-white/60'}`}>
                          {lbl}
                        </button>
                      ))}
                    </div>

                    {abapTab === 'guide' && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-gray-500 dark:text-white/40">Step-by-step SAP creation instructions</span>
                          <button onClick={() => onGenerateCreationGuide(selectedObj)} disabled={specState.generating}
                            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/30 disabled:opacity-50 transition-colors">
                            <Sparkles size={11} />{specState.generating ? 'Generating…' : specState.spec ? 'Regenerate' : 'Generate Steps'}
                          </button>
                        </div>
                        {specState.error && <p className="text-xs text-red-600 dark:text-red-400">Error: {specState.error}</p>}
                        {specState.spec
                          ? <pre className="text-xs text-gray-800 dark:text-white/80 font-mono leading-relaxed whitespace-pre-wrap bg-gray-100 dark:bg-black/30 border border-gray-200 dark:border-white/10 rounded-lg p-3 max-h-[28rem] overflow-y-auto">{specState.spec}</pre>
                          : !specState.generating && <p className="text-xs text-gray-500 dark:text-white/30">Click "Generate Steps" for AI-written creation instructions.</p>}
                      </div>
                    )}

                    {abapTab === 'adt' && canAdt && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-gray-500 dark:text-white/40">Paste into Eclipse ADT to create this object</span>
                          <div className="flex gap-2">
                            {specState.adtCode && (
                              <button onClick={() => navigator.clipboard?.writeText(specState.adtCode)}
                                className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold rounded-lg bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-white/50 border border-gray-300 dark:border-white/15 hover:bg-gray-200 dark:hover:bg-white/15">
                                <Copy size={9}/>Copy
                              </button>
                            )}
                            <button onClick={() => onGenerateAdtCode(selectedObj)} disabled={specState.generatingAdt}
                              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg bg-blue-500/20 text-blue-700 dark:text-blue-300 border border-blue-500/30 hover:bg-blue-500/30 disabled:opacity-50 transition-colors">
                              <Sparkles size={11} />{specState.generatingAdt ? 'Generating…' : specState.adtCode ? 'Regenerate' : 'Generate Code'}
                            </button>
                          </div>
                        </div>
                        {specState.adtError && <p className="text-xs text-red-600 dark:text-red-400">Error: {specState.adtError}</p>}
                        {specState.adtCode
                          ? <pre className="text-xs text-green-800 dark:text-green-200 font-mono leading-relaxed whitespace-pre-wrap bg-gray-100 dark:bg-black/30 border border-green-500/20 rounded-lg p-3 max-h-72 overflow-y-auto">{specState.adtCode}</pre>
                          : !specState.generatingAdt && <p className="text-xs text-gray-500 dark:text-white/30">Click "Generate Code" for ADT-ready source to paste in Eclipse.</p>}
                      </div>
                    )}
                  </div>
                );
              })())}


              {/* Config object tools — SPRO Guide, BCset, Auto Config */}
              {selectedObj.type === 'config' && configOps && toolsCard('Creation guide and tools', 'Guía de creación y herramientas', (() => {
                const { manualSpecs, setManualSpecs, saveSpecs, bcsetSysType, setBcsetSysType,
                        onGenerateSpro, onGenerateBcset, onGenerateConfigScript,
                        onApplyConfigScript, onRunConfigScript } = configOps;
                const specState = manualSpecs[selectedObj.id] ?? {};
                const toolRule = configToolRule(selectedObj, settings);
                const cfgTab = toolRule ? 'spro' : (specState._cfgTab ?? 'spro');
                const setTab = (v) => setManualSpecs(p => ({ ...p, [selectedObj.id]: { ...(p[selectedObj.id] ?? {}), _cfgTab: v } }));
                return (
                  <div className="mt-3 pt-3 border-t border-gray-100">
                    {/* Tab row */}
                    <div className="flex gap-0 border-b border-gray-200 dark:border-white/10 mb-3">
                      {(toolRule ? [['spro', toolRule.tab]] : [
                        ['spro',       'SPRO Guide'],
                        ['bcset',      'BCset'],
                        ...(sapConfig?.host ? [['autoconfig', 'Auto Config']] : []),
                      ]).map(([k, lbl]) => (
                        <button key={k} onClick={() => setTab(k)}
                          className={`px-3 py-1.5 text-xs font-semibold border-b-2 -mb-px transition-colors
                            ${cfgTab === k ? 'border-amber-400 text-amber-700 dark:text-amber-300' : 'border-transparent text-gray-500 dark:text-white/30 hover:text-gray-700 dark:hover:text-white/60'}`}>
                          {lbl}
                        </button>
                      ))}
                    </div>

                    {/* SPRO Guide */}
                    {cfgTab === 'spro' && (
                      <div className="space-y-2">
                        <div className="p-2 rounded-lg bg-blue-500/10 border border-blue-500/20 text-xs text-blue-700 dark:text-blue-300">
                          {toolRule ? toolRule.note : 'Customizing done manually in DEV via SPRO/IMG. SAP creates the transport automatically.'}
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-gray-500 dark:text-white/40">{toolRule ? (toolRule.kind === 'package' ? 'ADT / SE21 · transport · checks' : 'Custom Fields app · transport · checks') : 'IMG path · direct t-code · field values'}</span>
                          <button onClick={() => onGenerateSpro(selectedObj)} disabled={specState.generating}
                            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/30 disabled:opacity-50 transition-colors">
                            <Sparkles size={11} />{specState.generating ? 'Generating…' : specState.spec ? 'Regenerate' : toolRule ? toolRule.button : 'Generate SPRO Path'}
                          </button>
                        </div>
                        {specState.error && <p className="text-xs text-red-600 dark:text-red-400">Error: {specState.error}</p>}
                        {specState.spec
                          ? <pre className="text-xs text-gray-800 dark:text-white/80 font-mono leading-relaxed whitespace-pre-wrap bg-gray-100 dark:bg-black/30 border border-gray-200 dark:border-white/10 rounded-lg p-3 max-h-[28rem] overflow-y-auto">{specState.spec}</pre>
                          : !specState.generating && <p className="text-xs text-gray-500 dark:text-white/30">{toolRule ? `Click "${toolRule.button}" for the steps, the transport and the checks.` : 'Click "Generate SPRO Path" for the exact IMG route, direct t-code, and field values.'}</p>}
                      </div>
                    )}

                    {/* BCset */}
                    {cfgTab === 'bcset' && (
                      <div className="space-y-2">
                        <div className="flex gap-1 mb-1">
                          {[['ecc','ECC 6.0'],['s4_onprem','S/4HANA On-Prem'],['s4_cloud','S/4HANA Cloud']].map(([val,lbl]) => (
                            <button key={val} onClick={() => setBcsetSysType(val)}
                              className={`flex-1 py-1 text-[10px] font-bold rounded-lg border transition-all
                                ${bcsetSysType === val ? 'border-violet-400 bg-violet-500/20 text-violet-700 dark:text-violet-300' : 'border-gray-300 dark:border-white/15 text-gray-500 dark:text-white/30 hover:border-gray-400 dark:hover:border-white/30 hover:text-gray-700 dark:hover:text-white/60'}`}>
                              {lbl}
                            </button>
                          ))}
                        </div>
                        <p className="text-[10px] text-violet-700 dark:text-violet-300 bg-violet-500/10 border border-violet-500/20 rounded-lg px-2.5 py-1.5">
                          {bcsetSysType === 's4_cloud'
                            ? 'S/4HANA Cloud uses Central Business Configuration (CBC) — BCsets don\'t exist.'
                            : 'BCsets activate via SCPR20 and write directly to customizing tables.'}
                        </p>
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-gray-500 dark:text-white/40">{bcsetSysType === 's4_cloud' ? 'Scope item · CBC path' : 'BCset name · SCPR20 steps'}</span>
                          <div className="flex gap-2">
                            {specState.bcsetInfo && <button onClick={() => navigator.clipboard?.writeText(specState.bcsetInfo)} className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold rounded-lg bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-white/50 border border-gray-300 dark:border-white/15 hover:bg-gray-200 dark:hover:bg-white/15"><Copy size={9}/>Copy</button>}
                            <button onClick={() => onGenerateBcset(selectedObj)} disabled={specState.generatingBcset}
                              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg bg-violet-500/20 text-violet-700 dark:text-violet-300 border border-violet-500/30 hover:bg-violet-500/30 disabled:opacity-50 transition-colors">
                              <Sparkles size={11} />{specState.generatingBcset ? 'Generating…' : specState.bcsetInfo ? 'Regenerate' : bcsetSysType === 's4_cloud' ? 'Find Scope Item' : 'Find BCset'}
                            </button>
                          </div>
                        </div>
                        {specState.bcsetError && <p className="text-xs text-red-600 dark:text-red-400">Error: {specState.bcsetError}</p>}
                        {specState.bcsetInfo
                          ? <pre className="text-xs text-violet-800 dark:text-violet-200 font-mono leading-relaxed whitespace-pre-wrap bg-gray-100 dark:bg-black/30 border border-violet-500/20 rounded-lg p-3 max-h-72 overflow-y-auto">{specState.bcsetInfo}</pre>
                          : !specState.generatingBcset && <p className="text-xs text-gray-500 dark:text-white/30">{bcsetSysType === 's4_cloud' ? 'Find CBC scope item and activation path.' : 'Find BCset name and SCPR20 steps.'}</p>}
                      </div>
                    )}

                    {/* Auto Config */}
                    {cfgTab === 'autoconfig' && sapConfig?.host && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5 mb-2">
                          {[{n:1,label:'Generate',done:!!specState.configScript},{n:2,label:'Write to SAP',done:!!specState.appliedScript},{n:3,label:'Execute',done:!!specState.scriptExecuted}].map((s,i,arr) => (
                            <div key={s.n} className="flex items-center gap-1">
                              <span className={`w-5 h-5 rounded-full text-[9px] font-bold flex items-center justify-center ${s.done ? 'bg-green-500 text-white' : 'bg-gray-100 dark:bg-white/10 text-white/30'}`}>{s.done ? '✓' : s.n}</span>
                              <span className={`text-[10px] ${s.done ? 'text-green-600 dark:text-green-400' : 'text-gray-500 dark:text-white/30'}`}>{s.label}</span>
                              {i < arr.length-1 && <span className="text-gray-400 dark:text-white/20 text-[10px]">→</span>}
                            </div>
                          ))}
                          {bcsetSysType === 's4_cloud' && <span className="ml-auto text-[9px] text-violet-700 dark:text-violet-300 bg-violet-500/20 px-2 py-0.5 rounded-full border border-violet-500/30">Cloud</span>}
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-gray-500 dark:text-white/40">{bcsetSysType === 's4_cloud' ? 'OData API or CBC guide' : 'ABAP report for customizing automation'}</span>
                          <div className="flex gap-2">
                            {specState.configScript && <button onClick={() => navigator.clipboard?.writeText(specState.configScript)} className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold rounded-lg bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-white/50 border border-gray-300 dark:border-white/15 hover:bg-gray-200 dark:hover:bg-white/15"><Copy size={9}/>Copy</button>}
                            <button onClick={() => onGenerateConfigScript(selectedObj)} disabled={specState.generatingScript}
                              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg bg-green-500/20 text-green-700 dark:text-green-300 border border-green-500/30 hover:bg-green-500/30 disabled:opacity-50 transition-colors">
                              <Sparkles size={11} />{specState.generatingScript ? 'Generating…' : specState.configScript ? 'Regenerate' : bcsetSysType === 's4_cloud' ? 'Generate Cloud Guide' : 'Generate ABAP Script'}
                            </button>
                          </div>
                        </div>
                        {specState.scriptError && <p className="text-xs text-red-600 dark:text-red-400">Error: {specState.scriptError}</p>}
                        {specState.configScript && (
                          <pre className="text-xs text-green-800 dark:text-green-200 font-mono leading-relaxed whitespace-pre-wrap bg-gray-100 dark:bg-black/30 border border-green-500/20 rounded-lg p-3 max-h-56 overflow-y-auto">{specState.configScript}</pre>
                        )}
                        {specState.configScript && bcsetSysType !== 's4_cloud' && (
                          <div className="flex items-center gap-2 pt-1">
                            <button onClick={() => onApplyConfigScript(selectedObj)} disabled={specState.applyingScript || specState.appliedScript}
                              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-500/20 text-blue-700 dark:text-blue-300 border border-blue-500/30 hover:bg-blue-500/30 disabled:opacity-40 transition-colors">
                              {specState.applyingScript ? <Loader2 size={11} className="animate-spin" /> : <Upload size={11} />}
                              {specState.applyingScript ? 'Writing…' : specState.appliedScript ? '✓ Written to SAP' : 'Write to SAP'}
                            </button>
                            {specState.appliedScript && (
                              <button onClick={() => onRunConfigScript(selectedObj)} disabled={specState.runningScript || specState.scriptExecuted}
                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-green-500/20 text-green-700 dark:text-green-300 border border-green-500/30 hover:bg-green-500/30 disabled:opacity-40 transition-colors">
                                <Play size={11} />{specState.runningScript ? 'Running…' : specState.scriptExecuted ? '✓ Executed' : 'Run on SAP'}
                              </button>
                            )}
                          </div>
                        )}
                        {(specState.scriptLog?.length > 0 || specState.applyingScript) && (
                          <div className="bg-gray-100 dark:bg-black/30 rounded-lg p-2.5 space-y-0.5">
                            {specState.applyingScript && !specState.scriptLog?.length && (
                              <p className="text-[10px] font-mono text-gray-600 dark:text-white/50 flex items-center gap-1.5"><Loader2 size={9} className="animate-spin" />Connecting to SAP…</p>
                            )}
                            {specState.scriptLog?.map((line, i) => (
                              <p key={i} className={`text-[10px] font-mono ${line.startsWith('✓') ? 'text-green-600 dark:text-green-400' : line.startsWith('⚠') ? 'text-amber-600 dark:text-amber-400' : line.startsWith('→') ? 'text-blue-700 dark:text-blue-300' : 'text-gray-600 dark:text-white/50'}`}>{line}</p>
                            ))}
                          </div>
                        )}
                        {specState.scriptApplyError && (
                          <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-2.5">
                            <p className="text-[10px] font-mono text-red-600 dark:text-red-400">✗ {specState.scriptApplyError}</p>
                          </div>
                        )}
                        {specState.runError && <p className="text-[10px] text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2.5 py-1.5">ADT run unavailable — open SE38 → {specState.appliedProgramName} → F8</p>}
                        {specState.scriptExecuted && <p className="text-xs text-green-700 dark:text-green-300 bg-green-500/10 border border-green-500/20 rounded-lg px-2.5 py-1.5">✓ Customizing applied. Check transport in SE01.</p>}
                        {!specState.configScript && !specState.generatingScript && <p className="text-xs text-gray-500 dark:text-white/30">Generate an ABAP script, then write and run it directly on SAP.</p>}
                      </div>
                    )}
                  </div>
                );
              })())}
            </div>
          )}

          {/* Run log */}
          {runLog.length > 0 && (
            <div className="border-t border-gray-100 dark:border-white/10 p-3 max-h-64 overflow-y-auto bg-gray-50 dark:bg-gray-900"
              ref={el => { if (el) el.scrollTop = el.scrollHeight; }}>
              <p className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{L('Run log', 'Log de la corrida')}</p>
              <div className="space-y-0.5">
                {runLog.map((entry, i) => (
                  <div key={i} className="flex items-start gap-2 text-[10px]">
                    <span className="text-gray-400 dark:text-white/35 flex-shrink-0 font-mono">{entry.ts}</span>
                    <span className={`break-words min-w-0 ${entry.status === 'error' ? 'text-red-600 dark:text-red-400' : entry.status === 'done' ? 'text-green-700 dark:text-green-400' : entry.status === 'warn' ? 'text-amber-700 dark:text-amber-300' : entry.status === 'blocked' ? 'text-gray-500' : 'text-gray-700 dark:text-white/70'}`}>
                      {entry.msg}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Blueprint templates modal */}
      {showTemplates && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between p-4 border-b border-gray-100">
              <h3 className="font-bold text-gray-900 flex items-center gap-2"><FolderOpen size={15} className="text-blue-600" />Blueprint Templates</h3>
              <button onClick={() => setShowTemplates(false)} className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
            </div>
            <div className="overflow-y-auto flex-1 p-3 space-y-2">
              {bpTemplates.length === 0 && (
                <p className="text-sm text-gray-400 text-center py-8">No templates saved yet.<br/>Save the current blueprint as a template to reuse it.</p>
              )}
              {bpTemplates.map(tpl => (
                <div key={tpl.id} className="flex items-center justify-between gap-3 p-3 border border-gray-100 rounded-xl hover:bg-gray-50">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-800 truncate">{tpl.name}</p>
                    {tpl.description && <p className="text-xs text-gray-400">{tpl.description}</p>}
                  </div>
                  {canDevelop && (
                    <button onClick={() => applyTemplate(tpl)}
                      className="px-3 py-1 text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200 rounded-lg hover:bg-blue-100 flex-shrink-0">
                      Apply
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Save as template modal */}
      {showSaveTemplate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-gray-900 flex items-center gap-2"><Save size={14} />Save as Template</h3>
              <button onClick={() => { setShowSaveTemplate(false); setTemplateName(''); }} className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Template name</label>
              <input
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
                placeholder="e.g. S/4 Credit Management"
                value={templateName}
                onChange={e => setTemplateName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && saveAsTemplate()}
              />
              <p className="text-xs text-gray-400 mt-1">{objects.length} objects will be saved (status and code are reset)</p>
            </div>
            <div className="flex gap-2 justify-end">
              <button onClick={() => { setShowSaveTemplate(false); setTemplateName(''); }}
                className="px-3 py-1.5 text-sm border border-gray-200 text-gray-600 rounded-xl hover:bg-gray-50">Cancel</button>
              <button onClick={saveAsTemplate} disabled={!templateName.trim() || savingTemplate}
                className="px-3 py-1.5 text-sm font-semibold bg-blue-600 text-white rounded-xl hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1">
                {savingTemplate ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AI Suggest from Spec modal */}
      {showSpecPickerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-gray-900 dark:text-white flex items-center gap-2">
                <Sparkles size={15} className="text-violet-600" />AI Suggest from Spec
              </h3>
              <button onClick={() => setShowSpecPickerModal(false)} disabled={bpSpecGenerating}
                className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400">Select which specification to use as context. The AI will extract all SAP objects required based on that document.</p>
            <div className="space-y-2">
              {[
                { key: 'approved', label: 'Approved spec', desc: 'The spec signed off / sent to the customer (falls back to C, A, B, D)' },
                { key: 'a', label: 'Spec A — ABAP Custom Development', desc: 'Technical objects, programs, classes, BAdIs' },
                { key: 'b', label: 'Spec B — Standard SAP', desc: 'Standard config and SPRO approach' },
                { key: 'c', label: 'Spec C — Customer Proposal', desc: 'Customer-facing functional proposal' },
                { key: 'd', label: 'Spec D — Client Specification', desc: 'Customer summary' },
              ].map(({ key, label, desc }) => (
                <label key={key}
                  className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${bpSpecChoice === key ? 'border-violet-400 bg-violet-50 dark:bg-violet-900/20' : 'border-gray-200 dark:border-white/10 hover:bg-gray-50 dark:hover:bg-white/5'}`}>
                  <input type="radio" name="bpSpecChoice" value={key} checked={bpSpecChoice === key}
                    onChange={() => setBpSpecChoice(key)} className="mt-0.5 accent-violet-600" />
                  <div>
                    <p className="text-sm font-semibold text-gray-800 dark:text-white">{label}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">{desc}</p>
                  </div>
                </label>
              ))}
            </div>
            <p className="text-xs text-gray-400 dark:text-gray-500 flex items-center gap-1">
              <Sparkles size={10} />Prototype (if generated) is always included as additional context.
            </p>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setShowSpecPickerModal(false)} disabled={bpSpecGenerating}
                className="px-3 py-1.5 text-sm border border-gray-200 text-gray-600 dark:text-gray-300 rounded-xl hover:bg-gray-50 dark:hover:bg-white/5 disabled:opacity-50">Cancel</button>
              <button onClick={handleAiSuggestFromSpec} disabled={bpSpecGenerating}
                className="px-4 py-1.5 text-sm font-semibold bg-violet-600 text-white rounded-xl hover:bg-violet-700 disabled:opacity-50 flex items-center gap-1.5">
                {bpSpecGenerating ? <><Loader2 size={12} className="animate-spin" />Generating…</> : <><Sparkles size={12} />Generate Blueprint</>}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add/Edit modal */}
      {showModal && (
        <AddEditBlueprintObjectModal
          existing={editTarget}
          allObjects={objects}
          onSave={editTarget ? handleEditObject : handleAddObject}
          onClose={() => { setShowModal(false); setEditTarget(null); }}
        />
      )}
    </div>
  );
}

// ============================================================
// SAP IMPLEMENTATION TAB
// ============================================================
const SAP_OBJECT_TYPES = [
  { value: 'program',         labelKey: 'sap.obj_type_program' },
  { value: 'class',           labelKey: 'sap.obj_type_class' },
  { value: 'function_module', labelKey: 'sap.obj_type_fm' },
  { value: 'table',           labelKey: 'sap.obj_type_table' },
  { value: 'enhancement',     labelKey: 'sap.obj_type_enhancement' },
  { value: 'badi',            labelKey: 'sap.obj_type_badi' },
  { value: 'config',          labelKey: 'sap.obj_type_config' },
  { value: 'other',           labelKey: 'sap.obj_type_other' },
];

const CONN_TYPE_LABELS = {
  postgresql: 'PostgreSQL', mysql: 'MySQL', mssql: 'MSSQL', oracle: 'Oracle',
  mongodb: 'MongoDB', sap_gui: 'SAP GUI', sap_hana: 'SAP HANA',
  sap_rfc: 'SAP RFC', sap_odata: 'SAP OData', vpn: 'VPN', other: 'Other',
};

// Object type ordering for implementation sequence
const TYPE_PRIORITY    = { config:0, table:1, enhancement:2, badi:3, class:4, function_module:5, program:6, other:7 };
const MANUAL_TYPES     = new Set(['table','enhancement','badi','config']);
const OBJ_TRANSACTION  = { table:'SE11', enhancement:'SE18', badi:'SE18', config:'SPRO', class:'SE24', function_module:'SE37', program:'SE38', other:'SE80' };
// config (SPRO) has no ADT-pasteable code — pure IMG customizing
const ADT_CODE_TYPES   = new Set(['table','structure','enhancement','badi']);

// Pipeline step panel and section label for SapImplementationTab (module level so they
// keep the same identity across renders).
// ── Technical tests (last pipeline step) ─────────────────────────────────────────────────────────
// Read-only checks, run by the AI with the SAP tools in the environment chosen (e.g. the test client):
// the case objects are in place and active, and the minimum is there to start the tests without a
// transport to QA. Every run is kept (system_settings.sap_tech_tests[caseId].runs) with its steps.
const TECH_TEST_KEY = 'sap_tech_tests';
// Cards of the technical tests step (tests, investigation, functional test plan, report): same look; folded they
// show only their status line (last run / date / one key figure).
const TT_BTN_P = 'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40';
const TT_BTN_S = 'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-300 dark:border-white/15 text-gray-700 dark:text-white/75 hover:bg-gray-50 dark:hover:bg-white/5 disabled:opacity-40';
function TtCard({ icon: Icon, tone, title, status, open, onToggle, children }) {
  return (
    <div className="rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/[0.02] p-4">
      <button type="button" onClick={onToggle} className="w-full flex items-center gap-3 text-left">
        <span className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${tone}`}><Icon size={16} /></span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-gray-800 dark:text-white/90">{title}</span>
          {!open && status && <span className="block text-xs text-gray-500 dark:text-white/45 truncate">{status}</span>}
        </span>
        {open ? <ChevronDown size={16} className="text-gray-400 flex-shrink-0" /> : <ChevronRight size={16} className="text-gray-400 flex-shrink-0" />}
      </button>
      {open && <div className="mt-4 space-y-3">{children}</div>}
    </div>
  );
}

function TechTestsPanel({ caseData, auth, environments, enrichEnv, defaultEnvId, settings, ssCtx, genModel, packageReq, transportReq }) {
  const { lang } = useT();
  const es = lang === 'es';
  const L = (en, sp) => (es ? sp : en);
  const pol = implPolicy(settings);
  const caseId = caseData.id;
  const stored = settings[TECH_TEST_KEY]?.[caseId] ?? {};
  const [envId, setEnvId] = useState(stored.envId ?? defaultEnvId ?? environments[0]?.id ?? '');
  const [notes, setNotes] = useState(stored.notes ?? '');
  const [runs, setRuns] = useState(stored.runs ?? []);
  // Runtime confirmations recorded by the consultant (the process was run and the result seen on screen):
  // facts the read-only tests cannot produce. They count as runtime evidence of every later run.
  const [rtConfs, setRtConfs] = useState(stored.runtimeConfirmations ?? []);
  const [rtDraft, setRtDraft] = useState('');
  async function addRuntimeConfirmation() {
    const note = rtDraft.trim();
    if (!note) return;
    const c = { id: `rt_${Date.now()}`, at: new Date().toISOString(), by: auth?.profile?.full_name ?? null, env: env?.name ?? null, client: env?.client ?? null, note: note.slice(0, 1500) };
    const next = [c, ...rtConfs].slice(0, Math.max(1, implNum(pol, 'runtime_confirmations_keep', 1)));
    setRtConfs(next); setRtDraft('');
    await save(runs, { runtimeConfirmations: next });
  }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(() => new Set());   // runs folded when the step opens (a new run opens itself)
  const [openStep, setOpenStep] = useState(() => new Set());
  const [histOpen, setHistOpen] = useState(false);   // run history folded by default
  const [ttOpen, setTtOpen] = useState(false);      // card 'Technical tests' — every card starts folded (status line only)
  useEffect(() => { setRuns(settings[TECH_TEST_KEY]?.[caseId]?.runs ?? []); }, [settings[TECH_TEST_KEY]?.[caseId]?.runs?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const env = environments.find(e => e.id === envId) ?? null;
  const objects = (settings.sap_blueprint?.[caseId]?.objects ?? []).filter(o => o.status !== 'skipped' && !o.mergedInto);
  const toggle = (setter, k) => setter(p => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const canRun = usePermissions(auth).can('run_sap_implementation');

  async function save(nextRuns, extra = {}) {
    const value = { ...(settings[TECH_TEST_KEY]?.[caseId] ?? {}), envId, notes, runs: nextRuns, ...extra };
    try { await ssCtx.setSettingEntry(TECH_TEST_KEY, caseId, value); } catch (e) { setErr(L(`The run could not be saved: ${e.message}`, `No se pudo guardar la corrida: ${e.message}`)); }
  }

  async function bridgeUrl(e) {
    const isAdt = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(e?.mcp_type);
    if (!isAdt) return (await resolveVmUrl(e?.mcp_server_url?.trim() || settings['sap_mcp_server_url'] || '')) || e?.mcp_server_url?.trim() || settings['sap_mcp_server_url'] || '';
    let url = e?.adt_mcp_url?.trim() || '';
    try {
      const { data } = await supabase.from('system_settings').select('value').eq('key', 'adt_bridge_tunnel_url').maybeSingle();
      if (data?.value) url = String(data.value).trim();
    } catch { /* best-effort */ }
    return url;
  }

  // Read-only AI call with the SAP tools of the chosen environment (used by the report's investigation of alternatives).
  async function aiWithSap(prompt, { maxTokens = 8000, system } = {}) {
    if (!env?.host) throw new Error(L('Choose an SAP environment.', 'Elige un ambiente SAP.'));
    const e = enrichEnv(env);
    const url = String(await bridgeUrl(e) || '').replace(/\/mcp\/?$/, '').replace(/\/$/, '');
    const isAdt = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(e?.mcp_type);
    const cfg = { ...e, ...(isAdt ? { adt_mcp_url: url } : {}), proxyUrl: e.proxyUrl || e._vpnProxyUrl || '' };
    const mcp = url ? await buildSapMcpConfig(cfg, url) : undefined;
    if (!mcp?.length) throw new Error(L('No SAP MCP connection is available for this environment.', 'No hay conexión MCP de SAP para este ambiente.'));
    const resp = await callClaude({ feature: 'sap_implementation', model: pol.tech_test_model || genModel,
      system: system ?? 'You are an SAP technical consultant who investigates a live system with read-only tools. You never change anything. Answer only with JSON.',
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }], max_tokens: maxTokens, mcp_servers: mcp });
    return typeof resp === 'string' ? resp : (resp?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n');
  }
  function moduleHintsFor(objs) {
    const caseText = [caseData.title, caseData.description, caseData.area_sap, ...objs.map(o => `${o.name} ${o.description ?? ''}`)].join(' ').toLowerCase();
    const hs = (Array.isArray(pol.tech_test_module_hints) ? pol.tech_test_module_hints : [])
      .filter(h => String(h?.hint ?? '').trim() && String(h?.match ?? '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean).some(t => caseText.includes(t)));
    return hs.length ? `\nHINTS FOR THE MODULE OF THIS CASE:\n${hs.map(h => `[${h.name || 'module'}] ${String(h.hint).trim()}`).join('\n')}\n` : '';
  }

  async function run() {
    setBusy(true); setErr(null);
    const started = new Date().toISOString();
    try {
      if (!env?.host) throw new Error(L('Choose an SAP environment.', 'Elige un ambiente SAP.'));
      const e = enrichEnv(env);
      const url = String(await bridgeUrl(e) || '').replace(/\/mcp\/?$/, '').replace(/\/$/, '');
      const isAdt = ['abap-adt', 'abap-adt-readonly', 'abap-adt-both'].includes(e?.mcp_type);
      const cfg = { ...e, ...(isAdt ? { adt_mcp_url: url } : {}), proxyUrl: e.proxyUrl || e._vpnProxyUrl || '' };
      const mcp = url ? await buildSapMcpConfig(cfg, url) : undefined;
      if (!mcp?.length) throw new Error(L('No SAP MCP connection is available for this environment.', 'No hay conexión MCP de SAP para este ambiente.'));
      const caseRef = String(caseData.case_ref || (String(caseData.title ?? '').match(/^\s*([A-Z][A-Z0-9]{0,9}-\d{1,6})\b/) ?? [])[1] || '').trim();
      const maxCalls = Math.floor(implNum(pol, 'tech_test_max_tool_calls', 1));
      // Module hints (Settings → SAP MCP ADT Policy → Technical tests): added when one of their match terms
      // appears in the case (title, description, SAP area, objects).
      const caseText = [caseData.title, caseData.description, caseData.area_sap, ...objects.map(o => `${o.name} ${o.description ?? ''}`)].join(' ').toLowerCase();
      const hints = (Array.isArray(pol.tech_test_module_hints) ? pol.tech_test_module_hints : [])
        .filter(h => String(h?.hint ?? '').trim() && String(h?.match ?? '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean).some(t => caseText.includes(t)));
      const hintsText = hints.length ? `\nHINTS FOR THE MODULE OF THIS CASE (from the platform settings):\n${hints.map(h => `[${h.name || 'module'}] ${String(h.hint).trim()}`).join('\n')}\n` : '';
      // Objects whose source the SAP tools cannot open (e.g. the code of an implicit enhancement, ENHO/XHH):
      // the platform reads it by its explicit ADT path and gives it to the test, which checks it as read.
      let srcBlock = '';
      for (const o of objects.filter(x => objAdt(x)).slice(0, implNum(pol, 'tech_test_source_objects', 0))) {
        try {
          const r = await sapFetchSourceDetail(cfg, ...objSrcRead(o));
          srcBlock += r.source != null
            ? `\n--- ${o.name} (${o.type}, read by the platform from ${objAdt(o).path}) ---\n${String(r.source).slice(0, implNum(pol, 'tech_test_source_chars', 1000))}\n`
            : `\n--- ${o.name}: the platform could not read it (${r.notFound ? 'not found' : r.error ?? 'no source'}) ---\n`;
        } catch (er) { srcBlock += `\n--- ${o.name}: the platform could not read it (${er?.message ?? 'error'}) ---\n`; }
      }
      if (srcBlock) srcBlock = `\nSOURCE CODE READ FROM SAP BY THE PLATFORM (the current version in the system; the SAP tools cannot open these objects — check them from this text, do not try to read them again):${srcBlock}`;
      const fullPrompt = `Run the TECHNICAL TESTS of an SAP development case in the live system, client ${e.client ?? ''} (${e.name ?? ''}). Goal: confirm that the case's objects are in place and correct, and that everything needed to START the functional tests is there in this client WITHOUT a transport to QA (same system, other client: repository objects are client-independent; customizing and data are per client).
Use READ-ONLY tools only (runQuery / tableContents / searchObject / objectStructure / getObjectSource / syntaxCheck / inactiveObjects / ddicElement). Never create, change, lock, activate or release anything. At most ${maxCalls} tool calls in total: prefer one query that returns many rows.

Case: ${caseRef ? caseRef + ' — ' : ''}${caseData.title ?? ''}
Package: ${packageReq || '(not set)'} · Transport request: ${transportReq || '(not set)'}
${caseData.description ? `Case description: ${String(caseData.description).slice(0, 1500)}\n` : ''}
OBJECTS OF THE SOLUTION (name | type | status in the platform | description):
${objects.map(o => `${o.name} | ${o.type} | ${o.status ?? 'planned'} | ${String(o.description ?? '').replace(/\s+/g, ' ').slice(0, 400)}`).join('\n')}
${rtConfs.length ? `\nRUNTIME CONFIRMATIONS RECORDED BY THE CONSULTANT (FACTS: the process was run in the system and the result was seen on screen — they prove that the standard executes the solution; do not mark the call as unverified, and do not re-check what they prove):\n${rtConfs.map(c => `- ${String(c.at).slice(0, 16).replace('T', ' ')}${c.by ? ` ${c.by}` : ''}${c.client ? ` (client ${c.client})` : ''}: ${c.note}`).join('\n')}\n` : ''}${notes.trim() ? `\nTEST DATA AND INSTRUCTIONS FROM THE CONSULTANT (priority: keep at least half of the tool calls for these checks; read each record's inputs with as few SELECTs as possible, one table per call, and reproduce the logic):\n${notes.trim()}\n` : ''}${pol.tech_test_instructions ? `\nPLATFORM INSTRUCTIONS:\n${pol.tech_test_instructions}\n` : ''}${hintsText}${srcBlock}
Plan the checks as numbered steps and run them, for example:
1. Each repository object exists, is active (no inactive version) and has no syntax errors.
2. Enhancements / BAdI implementations: active, implement the expected BAdI, call the expected class; no other active implementation of the same BAdI of this case that could interfere (e.g. test implementations).
2b. MANDATORY when the solution uses an enhancement point (BAdI, enhancement, exit): IS IT CALLED by the standard? An active, correct implementation proves nothing if the standard never calls the BAdI. Find the call sites: where-used of the BAdI definition and of its interface (e.g. runQuery on WBCROSSGT / CROSS for the interface name, or usageReferences), including adapter / factory classes the standard may call it through; read the source of each call site and check that the call (GET BADI / CALL BADI / the adapter's method call) is NOT commented out (lines starting with * or ") and is reached for the document type / category of the case (not only for another document type of the same object). When the where-used lists return nothing, the standard often calls the BAdI through an ADAPTER / FACTORY layer (a class that registers or returns BAdI adapters and later calls their modify / check method), so search further before concluding: (i) searchObject for classes of the same module and namespace whose name contains BADI, ADAPTER or FACTORY (e.g. <namespace>CL_*BADI*, <namespace>CL_*ADAPTER*), (ii) where-used of those classes and of their factory methods (e.g. get_*_adapter*), (iii) read the source of the callers (including local classes, include ...CCIMP) and look for the registration / call of the adapter; report the class, method and lines, and whether they are commented out. Result: pass = active call found for this document type; fail = every call found is commented out or excluded for this document type; warn = no static call found (it could be dynamic) or it could not be read. Commented-out registration or calls of the adapter count as fail, with the class, method and lines in the evidence.
3. Key-user custom fields: exist in the DDIC of the node they extend, with the expected type and length.
4. Customizing and layouts the solution needs exist in THIS client.
5. Test data in THIS client: records the tests need (e.g. documents named by the consultant) exist and have the inputs the logic reads; when possible, reproduce the logic read-only (same SELECTs) and state the value the test should show.
6. Anything else the case needs before testing (authorizations are not checked).
For each step state the result: pass (checked and correct), fail (checked and wrong or missing), warn (works but with a risk) or skipped (could not be checked with the tools, say why).
Limits of the read tools — do not report them as failures of the solution: (a) the query tool reads CDS views WITHOUT privileged access, so a view with access control (e.g. @AccessControl.authorizationCheck #MANDATORY / #PRIVILEGED_ONLY) can return no rows to the tool while the code, which reads it WITH PRIVILEGED ACCESS, gets them: read the underlying database tables of the view to check the data and mark the step warn, not fail, when only the view is empty. (b) Fields filled by an enhancement (BAdI) stay empty in the database until the document is processed (saved / processed) after the enhancement was activated. Compare the document's last change (e.g. CHANGED_ON / timestamp) with the last activation of the implementing class (e.g. REPOSRC UDAT / UTIME of its class pool): when the document was NOT changed since then, empty values are expected (warn, say it must be saved again); when it WAS changed after the activation and the field the logic should fill is still empty while the inputs give a value, that is a FAIL: the enhancement did not run.

RUNTIME EVIDENCE: these tests only read; they never run the process. Reproducing the logic with SELECTs shows the logic is right, NOT that the standard executes it. Report separately whether the enhancement is executed: "runtime":{"called":"yes"|"no"|"unknown","evidence":"..."} — yes only with an active call site for this document type (2b) or a document saved after the activation whose fields were filled by the logic; no when the call is commented out / excluded or a document saved after the activation was not filled; unknown otherwise. The verdict can be "ready" only when called = yes; with unknown it is at most "ready_with_warnings"; with no it is "not_ready".

Answer ONLY with this JSON (texts in Spanish):
{"verdict":"ready"|"ready_with_warnings"|"not_ready","summary":"two sentences","runtime":{"called":"yes"|"no"|"unknown","evidence":"how it was established"},
 "steps":[{"n":1,"title":"","objective":"what it checks","how":"tools / queries used","result":"pass"|"fail"|"warn"|"skipped","evidence":"what SAP returned (values, counts)","detail":"what to do when it is not pass"}],
 "expected":[{"case":"test record or scenario","expected":"value the test should show"}]}`;
      // Two calls (each one must finish within the AI server's time limit): A = objects and the call of the
      // enhancement point, B = customizing, test data, logic and runtime evidence. Their answers are merged.
      const split = pol.tech_test_split !== 'off';
      const half = split ? Math.max(3, Math.ceil(maxCalls / 2)) : maxCalls;
      const PHASES = !split ? [{ key: 'A', scope: 'THIS CALL COVERS ALL THE STEPS (objects, enhancement implementation and call, custom fields, customizing, test data, logic and runtime evidence).' }] : [
        { key: 'A', scope: 'THIS CALL COVERS ONLY steps 1, 2, 2b and 3 (objects, enhancement implementation, whether the standard calls it, custom fields). Do not check customizing, test data or the logic: another call does that.' },
        { key: 'B', scope: 'THIS CALL COVERS ONLY steps 4, 5 and 6 (customizing / layouts, test data, reproduction of the logic, runtime evidence from documents changed after the activation, other prerequisites). Do not re-check object existence, syntax, the BAdI implementation and call sites, the custom fields in the DDIC or the package: another call did that. Check that the test documents are usable (not deleted / cancelled, e.g. a deletion or cancellation indicator, life-cycle status) and report it. Number your steps from 4.' },
      ];
      const outs = [];
      let toolCalls = 0;
      for (const ph of PHASES) {
        const prompt = fullPrompt.replace(`At most ${maxCalls} tool calls in total`, `At most ${half} tool calls in total`) + `\n\nSCOPE OF THIS CALL: ${ph.scope}`;
        // An answer cut by max_tokens is incomplete JSON: ask again once with more room.
        let _stopTT = null;
        const _ttArgs = {
          feature: 'sap_implementation', model: pol.tech_test_model || genModel,
          system: 'You are an SAP technical consultant who runs read-only technical tests of a development in a live system before the functional tests. You never change anything. Answer only with JSON, concise: evidence and detail of each step in at most 2 sentences.',
          messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
          max_tokens: implNum(pol, 'tech_test_max_tokens', 1000), mcp_servers: mcp, onStop: r => { _stopTT = r; },
        };
        let resp = await callClaude(_ttArgs);
        if (_stopTT === 'max_tokens') {
          _ttArgs.max_tokens = retryTokens(pol, _ttArgs.max_tokens);
          _stopTT = null;
          resp = await callClaude(_ttArgs);
        }
        const text = typeof resp === 'string' ? resp : (resp?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n');
        if (Array.isArray(resp?.content)) toolCalls += resp.content.filter(b => b.type === 'mcp_tool_use' || b.type === 'tool_use').length;
        let o = parseJsonLoose(text, 'verdict');
        // Still unreadable (invalid or cut JSON): ask once, without tools, to return the same answer as valid JSON.
        if (!o && text.trim()) {
          try {
            const fixed = await callClaude({ feature: 'sap_implementation', model: pol.tech_test_model || genModel,
              system: 'You turn an answer into valid JSON. Keep every value as it is (Spanish texts); close what was cut; do not add findings. Answer ONLY with the JSON.',
              messages: [{ role: 'user', content: [{ type: 'text', text: `Return this technical-test answer as valid JSON with the keys verdict, summary, runtime, steps, expected:\n\n${text.slice(-60000)}` }] }],
              max_tokens: retryTokens(pol, 16000) });
            const ft = typeof fixed === 'string' ? fixed : (fixed?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n');
            o = parseJsonLoose(ft, 'verdict');
          } catch { /* reported below */ }
        }
        if (!o || !Array.isArray(o.steps)) throw new Error(L(`The answer (part ${ph.key}) could not be read: ${text.slice(0, 200)}`, `No se pudo leer la respuesta (parte ${ph.key}): ${text.slice(0, 200)}`));
        if (o._cut) o.steps.push({ n: (o.steps.at(-1)?.n ?? 0) + 1, title: L('Incomplete answer', 'Respuesta incompleta'), result: 'warn',
          evidence: L(`The AI answer of part ${ph.key} was cut: the steps after this one are missing.`, `La respuesta de la IA de la parte ${ph.key} se cortó: faltan los pasos posteriores.`), detail: L('Run the technical tests again.', 'Ejecuta de nuevo las pruebas técnicas.') });
        outs.push(o);
      }
      const rank = { no: 2, yes: 1, unknown: 0 };
      const rts = outs.map(o => o.runtime).filter(x => x && rank[x.called] != null);
      const out = {
        summary: outs.map(o => String(o.summary ?? '').trim()).filter(Boolean).join(' '),
        steps: outs.flatMap(o => Array.isArray(o.steps) ? o.steps : []).map((x, i) => ({ ...x, n: i + 1 })),
        expected: outs.flatMap(o => Array.isArray(o.expected) ? o.expected : []),
        runtime: rts.length ? rts.reduce((a, b) => (rank[b.called] > rank[a.called] ? b : a)) : null,
        verdict: outs.some(o => o.verdict === 'not_ready') ? 'not_ready' : outs.some(o => o.verdict === 'ready_with_warnings') ? 'ready_with_warnings' : outs.every(o => o.verdict === 'ready') ? 'ready' : undefined,
      };
      const R = ['pass', 'fail', 'warn', 'skipped'];
      const steps = (Array.isArray(out.steps) ? out.steps : []).slice(0, 30).map((x, i) => ({
        n: Number(x.n) || i + 1, title: String(x.title ?? '').slice(0, 200), objective: String(x.objective ?? '').slice(0, 500),
        how: String(x.how ?? '').slice(0, 800), result: R.includes(x.result) ? x.result : 'skipped',
        evidence: String(x.evidence ?? '').slice(0, 1500), detail: String(x.detail ?? '').slice(0, 800) }));
      let verdict = ['ready', 'ready_with_warnings', 'not_ready'].includes(out.verdict) ? out.verdict
        : steps.some(x => x.result === 'fail') ? 'not_ready' : steps.some(x => x.result !== 'pass') ? 'ready_with_warnings' : 'ready';
      // Read-only tests cannot run the process: "ready" needs evidence that the enhancement is executed.
      let runtime = { called: ['yes', 'no', 'unknown'].includes(out.runtime?.called) ? out.runtime.called : 'unknown', evidence: String(out.runtime?.evidence ?? '').slice(0, 800) };
      // A runtime confirmation recorded by the consultant is the evidence read-only tests cannot give.
      if (rtConfs.length) {
        const c = rtConfs[0];
        runtime = { called: 'yes', confirmed: true, evidence: L(`Confirmed at runtime (${String(c.at).slice(0, 16).replace('T', ' ')}${c.by ? `, ${c.by}` : ''}${c.client ? `, client ${c.client}` : ''}): ${c.note}`, `Confirmado en ejecución (${String(c.at).slice(0, 16).replace('T', ' ')}${c.by ? `, ${c.by}` : ''}${c.client ? `, mandante ${c.client}` : ''}): ${c.note}`).slice(0, 800) };
      }
      if (runtime.called === 'no') verdict = 'not_ready';
      else if (runtime.called === 'unknown' && verdict === 'ready') verdict = 'ready_with_warnings';
      if (steps.some(x => x.result === 'fail')) verdict = 'not_ready';
      const r = { id: `tt_${Date.now()}`, at: started, finishedAt: new Date().toISOString(), env: e.name ?? null, client: e.client ?? null,
        by: auth?.profile?.full_name ?? null, model: pol.tech_test_model || genModel, verdict, summary: String(out.summary ?? '').slice(0, 600),
        runtime, steps, expected: (Array.isArray(out.expected) ? out.expected : []).slice(0, 20).map(x => ({ case: String(x.case ?? '').slice(0, 200), expected: String(x.expected ?? '').slice(0, 300) })),
        notes: notes.trim() || null, toolCalls: toolCalls || null };
      const next = [r, ...runs].slice(0, Math.max(1, Math.floor(implNum(pol, 'tech_test_keep_runs', 1))));
      setRuns(next); setOpen(new Set([r.id]));
      await save(next);
    } catch (e2) {
      const r = { id: `tt_${Date.now()}`, at: started, finishedAt: new Date().toISOString(), env: env?.name ?? null, client: env?.client ?? null,
        by: auth?.profile?.full_name ?? null, verdict: 'error', summary: (e2?.message ?? String(e2)).slice(0, 400), steps: [], expected: [] };
      const next = [r, ...runs].slice(0, Math.max(1, Math.floor(implNum(pol, 'tech_test_keep_runs', 1))));
      setRuns(next); setErr(r.summary);
      await save(next);
    } finally {
      setBusy(false);
    }
  }

  const V = {
    ready: [L('Ready to test', 'Listo para probar'), 'text-green-700 dark:text-green-400', 'border-green-300 dark:border-green-800'],
    ready_with_warnings: [L('Ready, with warnings', 'Listo, con advertencias'), 'text-amber-700 dark:text-amber-400', 'border-amber-300 dark:border-amber-800'],
    not_ready: [L('Not ready', 'No está listo'), 'text-red-700 dark:text-red-400', 'border-red-300 dark:border-red-800'],
    error: [L('Could not run', 'No se pudo ejecutar'), 'text-red-700 dark:text-red-400', 'border-red-300 dark:border-red-800'],
  };
  const S = { pass: ['text-green-600', CheckCircle2, L('Pass', 'Correcto')], fail: ['text-red-600', XCircle, L('Fail', 'Falla')],
    warn: ['text-amber-600', AlertTriangle, L('Warning', 'Advertencia')], skipped: ['text-gray-400', Circle, L('Not checked', 'Sin verificar')] };
  const count = (r, k) => (r.steps ?? []).filter(x => x.result === k).length;
  const inp = 'w-full bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl px-3 py-2 text-sm text-gray-800 dark:text-white/80 focus:outline-none focus:ring-2 focus:ring-blue-500';

  const lastRun = runs[0] ?? null;
  return (
    <div className="space-y-4">
      {/* Card 1: the technical tests (environment, test data, run, runtime confirmations, run history) */}
      <TtCard icon={FlaskConical} tone="bg-blue-500/15 text-blue-600 dark:text-blue-400" title={L('Technical tests', 'Pruebas técnicas')} open={ttOpen} onToggle={() => setTtOpen(v => !v)}
        status={lastRun ? <><span className={`font-semibold ${(V[lastRun.verdict] ?? V.error)[1]}`}>{(V[lastRun.verdict] ?? V.error)[0]}</span> · {L('last run', 'última corrida')} {new Date(lastRun.at).toLocaleString()} · {runs.length} {L(runs.length === 1 ? 'run' : 'runs', runs.length === 1 ? 'corrida' : 'corridas')}{lastRun.env ? ` · ${lastRun.env}` : ''}</> : L('No runs yet', 'Sin corridas aún')}>
      <div className="grid grid-cols-1 sm:grid-cols-[16rem_1fr] gap-3 items-start">
        <label className="text-xs font-semibold text-gray-600 dark:text-white/50">{L('SAP environment of the tests', 'Ambiente SAP de las pruebas')}
          <select value={envId} onChange={e => { setEnvId(e.target.value); }} className={`${inp} mt-1`}>
            {environments.map(e => <option key={e.id} value={e.id}>{e.name}{e.client ? ` · ${L('client', 'mandante')} ${e.client}` : ''}</option>)}
          </select>
        </label>
        <div className="space-y-2 sm:pt-5">
          <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={run} disabled={busy || !canRun || !env}
          className={TT_BTN_P}>
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}{busy ? L('Running the tests…', 'Ejecutando las pruebas…') : L('Run technical tests', 'Ejecutar pruebas técnicas')}</button>
          </div>
          <details className="text-xs w-full">
            <summary className="cursor-pointer text-violet-700 dark:text-violet-300">{L('Runtime confirmations', 'Confirmaciones en ejecución')} ({rtConfs.length})</summary>
            <div className="mt-1.5 space-y-1.5">
              <p className="text-gray-500 dark:text-white/50">{L('Record what was run in the system and seen on screen (e.g. the cockpit showed the expected value): the tests take it as runtime evidence.', 'Registra lo que se ejecutó en el sistema y se vio en pantalla (p. ej. el Cockpit mostró el valor esperado): las pruebas lo toman como evidencia en ejecución.')}</p>
              {rtConfs.map(c => <p key={c.id} className="text-gray-700 dark:text-white/70">· {String(c.at).slice(0, 16).replace('T', ' ')}{c.by ? ` · ${c.by}` : ''}{c.client ? ` · ${L('client', 'mandante')} ${c.client}` : ''}: {c.note}</p>)}
              {canRun && (
                <div className="flex gap-2">
                  <input value={rtDraft} onChange={e => setRtDraft(e.target.value)} placeholder={L('What was run and what it showed', 'Qué se ejecutó y qué mostró')}
                    className="flex-1 text-xs rounded-lg border border-gray-200 dark:border-white/15 bg-white dark:bg-gray-800 px-2 py-1" />
                  <button type="button" onClick={addRuntimeConfirmation} disabled={!rtDraft.trim()} className={TT_BTN_S}>{L('Record', 'Registrar')}</button>
                </div>
              )}
            </div>
          </details>
        </div>
      </div>
        <label className="block text-xs font-semibold text-gray-600 dark:text-white/50">{L('Test data and instructions (optional)', 'Datos de prueba e instrucciones (opcional)')}
          <textarea rows={3} value={notes} onChange={e => setNotes(e.target.value)} onBlur={() => save(runs)} className={`${inp} mt-1`}
            placeholder={L('e.g. freight unit 4100000060 should show GT-GT09001; 4100000052 should stay empty', 'p. ej. la unidad de flete 4100000060 debe mostrar GT-GT09001; la 4100000052 debe quedar vacía')} />
        </label>
      <p className="text-[11px] text-gray-500 dark:text-white/40">{L('Read-only in SAP: nothing is changed. The AI plans and runs the checks.', 'Solo lectura en SAP: no se cambia nada. La IA planifica y ejecuta los chequeos.')}</p>
      {!canRun && <p className="text-xs text-amber-600">{L('Your role cannot run the SAP implementation.', 'Tu rol no puede ejecutar la implementación SAP.')}</p>}
      {err && <p className="text-xs text-red-600">{err}</p>}

      <div>
        <p onClick={() => setHistOpen(v => !v)} className="text-xs font-semibold text-gray-600 dark:text-white/50 uppercase tracking-wide mb-2 cursor-pointer select-none flex items-center gap-1">
          {histOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}{L('History', 'Historial')} · {runs.length} {L(runs.length === 1 ? 'run' : 'runs', runs.length === 1 ? 'corrida' : 'corridas')}
          {runs.length > 0 && ` · ${['ready', 'ready_with_warnings', 'not_ready', 'error'].map(k => [k, runs.filter(r => r.verdict === k).length]).filter(([, n]) => n).map(([k, n]) => `${V[k][0]}: ${n}`).join(' · ')}`}
        </p>
        {!runs.length && <p className="text-xs text-gray-500 dark:text-white/40">{L('No technical tests yet.', 'Aún no hay pruebas técnicas.')}</p>}
        {histOpen && <div className="space-y-2">
          {runs.map((r, ri) => {
            const isOpen = open.has(r.id);
            const [vl, vc, vb] = V[r.verdict] ?? V.error;
            return (
              <div key={r.id} className={`rounded-xl border ${vb} bg-white dark:bg-gray-900`}>
                <button type="button" onClick={() => toggle(setOpen, r.id)} className="w-full text-left px-3 py-2 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <span className="text-xs font-semibold text-gray-800 dark:text-white/85">#{runs.length - ri} · {new Date(r.at).toLocaleString()}</span>
                  <span className={`text-xs font-semibold ${vc}`}>{vl}</span>
                  <span className="text-[11px] text-gray-500 dark:text-white/45">
                    {r.env ?? ''}{r.client ? ` · ${L('client', 'mandante')} ${r.client}` : ''}{r.by ? ` · ${r.by}` : ''}
                    {r.steps?.length ? ` · ${count(r, 'pass')}/${r.steps.length} ${L('pass', 'correctos')}${count(r, 'fail') ? ` · ${count(r, 'fail')} ${L('fail', 'fallas')}` : ''}${count(r, 'warn') ? ` · ${count(r, 'warn')} ${L('warn.', 'advert.')}` : ''}${count(r, 'skipped') ? ` · ${count(r, 'skipped')} ${L('not checked', 'sin verificar')}` : ''}` : ''}
                  </span>
                </button>
                {isOpen && (
                  <div className="px-3 pb-3 space-y-2">
                    {r.summary && <p className="text-xs text-gray-700 dark:text-white/70">{r.summary}</p>}
                    {r.runtime && (
                      <p className={`text-xs font-semibold ${r.runtime.called === 'yes' ? 'text-green-700 dark:text-green-400' : r.runtime.called === 'no' ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400'}`}>
                        {L('Executed by the standard', 'Ejecución por el estándar')}: {r.runtime.called === 'yes' ? L('confirmed', 'confirmada') : r.runtime.called === 'no' ? L('NOT executed', 'NO se ejecuta') : L('not confirmed (read-only tests do not run the process)', 'no confirmada (las pruebas de solo lectura no ejecutan el proceso)')}
                        {r.runtime.evidence && <span className="font-normal text-gray-600 dark:text-white/55"> · {r.runtime.evidence}</span>}
                      </p>
                    )}
                    {r.notes && <p className="text-[11px] text-gray-500 dark:text-white/45"><span className="font-semibold">{L('Test data', 'Datos de prueba')}:</span> {r.notes}</p>}
                    {(r.steps ?? []).map(st => {
                      const k = `${r.id}:${st.n}`;
                      const so = openStep.has(k);
                      const [sc, SI, sl] = S[st.result] ?? S.skipped;
                      return (
                        <div key={k} className="rounded-lg border border-gray-200 dark:border-white/10">
                          <button type="button" onClick={() => toggle(setOpenStep, k)} className="w-full text-left px-2 py-1.5 flex items-start gap-1.5">
                            <SI size={13} className={`${sc} mt-0.5 shrink-0`} />
                            <span className="text-xs text-gray-800 dark:text-white/80 flex-1">{st.n}. {st.title}</span>
                            <span className={`text-[11px] font-semibold ${sc} shrink-0`}>{sl}</span>
                            {so ? <ChevronDown size={12} className="mt-0.5 text-gray-400" /> : <ChevronRight size={12} className="mt-0.5 text-gray-400" />}
                          </button>
                          {so && (
                            <div className="px-2 pb-2 pl-7 space-y-1 text-[11px] text-gray-600 dark:text-white/60">
                              {st.objective && <p><span className="font-semibold">{L('Checks', 'Verifica')}:</span> {st.objective}</p>}
                              {st.how && <p><span className="font-semibold">{L('How', 'Cómo')}:</span> <span className="font-mono">{st.how}</span></p>}
                              {st.evidence && <p><span className="font-semibold">{L('Evidence', 'Evidencia')}:</span> {st.evidence}</p>}
                              {st.detail && st.result !== 'pass' && <p className={sc}><span className="font-semibold">{L('To do', 'Qué hacer')}:</span> {st.detail}</p>}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {r.expected?.length > 0 && (
                      <div className="rounded-lg bg-blue-50 dark:bg-blue-900/20 p-2 text-[11px] text-blue-900 dark:text-blue-200">
                        <p className="font-semibold mb-0.5">{L('Expected results for the functional tests', 'Resultados esperados para las pruebas funcionales')}</p>
                        {r.expected.map((x, i) => <p key={i}>{x.case}: <span className="font-mono">{x.expected}</span></p>)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>}
      </div>
      </TtCard>
      <TechReportSection caseData={caseData} auth={auth} settings={settings} ssCtx={ssCtx} runs={runs} objects={objects} genModel={genModel} packageReq={packageReq} transportReq={transportReq}
        aiWithSap={aiWithSap} moduleHints={moduleHintsFor(objects)} envName={env?.name ?? ''}
        storedInvestigation={settings[TECH_TEST_KEY]?.[caseId]?.investigation ?? null}
        onInvestigation={inv => save(runs, { investigation: inv })} />
    </div>
  );
}

// ── Technical tests report (Tech tests step) ─────────────────────────────────────────────────────
// The consultant prepares (AI draft from the last run) and edits a report for the customer: summary, status of
// the development, alternatives to choose from, pending items and the detail of the last run. It is sent by link
// (/tech-report/:token) and e-mail; with alternatives the case waits on standby until the customer decides.
const CLIENT_SIDE_ROLES = ['client', 'key_user', 'final_user', 'project_manager', 'internal_consultant'];
// Sections of the report the consultant can include or leave out (case information and summary are always shown;
// with alternatives the customer always sees their titles to choose one).
// Categories of the pending items of the technical tests report (Settings: one per line "Name | #colour | words that classify it").
function reportPendingCategories(pol) {
  return String(pol?.tech_report_pending_categories ?? SAP_IMPL_POLICY_DEFAULTS.tech_report_pending_categories).split('\n').map(l => l.split('|').map(x => x.trim()))
    .filter(([n]) => n).slice(0, 20).map(([name, color, words]) => ({ name, color: /^#[0-9a-f]{3,8}$/i.test(color ?? '') ? color : '#cbd5e1', words: String(words ?? '').split(',').map(w => w.trim()).filter(Boolean).slice(0, 30) }));
}
const REPORT_SECTION_DEFAULTS = { roadmap: true, dev_status: true, alternatives_detail: true, discarded: false, pending: true, run: true };
function TechReportSection({ caseData, auth, settings, ssCtx, runs, objects, genModel, packageReq, transportReq, aiWithSap, moduleHints = '', envName = '', storedInvestigation = null, onInvestigation }) {
  const { lang } = useT();
  const es = lang === 'es';
  const L = (en, sp) => (es ? sp : en);
  const pol = implPolicy(settings);
  const caseId = caseData.id;
  const last = runs[0] ?? null;
  const [reports, setReports] = useState(null);
  const [draft, setDraft] = useState(null);         // { id?, token?, content }
  const [context, setContext] = useState('');
  const [investigation, setInvestigation] = useState(storedInvestigation);   // { at, env, summary, options: [...] } — kept in sap_tech_tests[caseId]
  const [busy, setBusy] = useState(null);           // 'ai' | 'save' | 'send'
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [people, setPeople] = useState([]);         // [{ key, name, email, role, label, checked }]
  const [extra, setExtra] = useState([]);           // manual recipients [{ name, email }]
  const [dirCustomer, setDirCustomer] = useState(null);   // the case's customer (its directory of people)
  const [open, setOpen] = useState(false);
  const inp = 'w-full bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-lg px-2.5 py-1.5 text-sm text-gray-800 dark:text-white/80 focus:outline-none focus:ring-2 focus:ring-blue-500';
  // Lifecycle of the case (its stages in order), kept in the report for the status roadmap of the customer page.
  const { templates: lcTemplates } = useLifecycleTemplates();
  const roadmapStages = () => withProposalStage(getLifecycleStages(caseData.case_lifecycle ?? null, lcTemplates), caseData.status)
    .filter(st => st.key !== 'cancelled').map(st => ({ key: st.key, label: st.label, color: st.color ?? null, is_terminal: !!st.is_terminal }));

  async function loadReports() {
    const { data } = await supabase.from('tech_test_reports').select('*').eq('case_id', caseId).order('created_at', { ascending: false }).limit(20);
    setReports(data ?? []);
  }
  async function loadPeople() {
    const { data: c } = await supabase.from('cases').select('client_id, manager_id, reviewer_name, reviewer_email, external_client_name, external_client_email, key_user_name, key_user_email').eq('id', caseId).maybeSingle();
    const [{ data: ku }, { data: ca }] = await Promise.all([
      supabase.from('case_key_users').select('user_id').eq('case_id', caseId),
      supabase.from('case_assignments').select('consultant_id, is_active').eq('case_id', caseId),
    ]);
    const ids = [...new Set([c?.client_id, c?.manager_id, ...(ku ?? []).map(x => x.user_id), ...(ca ?? []).filter(x => x.is_active !== false).map(x => x.consultant_id)].filter(Boolean))];
    const { data: us } = ids.length ? await supabase.from('users').select('id, full_name, email, role').in('id', ids) : { data: [] };
    const list = [];
    const add = (key, name, email, role, label) => {
      if (!email || list.some(x => x.email.toLowerCase() === String(email).toLowerCase())) return;
      list.push({ key, name: name ?? '', email, role, label, checked: CLIENT_SIDE_ROLES.includes(role) || role === 'reviewer' || role === 'external' });
    };
    (us ?? []).forEach(u => add(u.id, u.full_name, u.email, u.id === c?.client_id ? 'client' : u.role, u.id === c?.client_id ? L('Customer', 'Cliente') : u.id === c?.manager_id ? 'Manager' : (u.role ?? '')));
    if (c?.external_client_email) add('ext', c.external_client_name, c.external_client_email, 'external', L('Customer contact', 'Contacto del cliente'));
    if (c?.key_user_email) add('ku', c.key_user_name, c.key_user_email, 'key_user', 'Key user');
    if (c?.reviewer_email) add('rev', c.reviewer_name, c.reviewer_email, 'reviewer', L('Reviewer', 'Revisor'));
    // The customer's directory: everyone of the customer, with or without an account (unchecked unless on the case).
    const dir = await loadCustomerDirectory(null, caseId).catch(() => ({ people: [] }));
    setDirCustomer(dir.customerId ?? null);
    for (const d of dir.people ?? []) {
      const same = list.find(x => x.email.toLowerCase() === String(d.email).toLowerCase());
      if (same) { same.dir = d; continue; }
      list.push({ key: `d:${d.email}`, name: d.full_name ?? '', email: d.email, role: d.role || 'key_user', label: L('Customer', 'Cliente'), checked: false, dir: d });
    }
    setPeople(list);
  }
  useEffect(() => { loadReports(); loadPeople(); }, [caseId]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasClient = people.some(p => p.checked && (CLIENT_SIDE_ROLES.includes(p.role) || ['external', 'reviewer'].includes(p.role)));
  const recipients = [...people.filter(p => p.checked).map(p => ({ name: p.name, email: p.email, role: p.role })),
    ...extra.filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.email.trim())).map(x => ({ name: x.name.trim(), email: x.email.trim(), role: 'manual' }))];
  const needsManual = !hasClient && !extra.some(x => x.name.trim() && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.email.trim()));

  function autoPending() {
    const out = String(pol.tech_report_pending_defaults ?? '').split('\n').map(x => x.trim()).filter(Boolean);
    const pk = settings.sap_package_check?.[caseId];
    (pk?.results ?? []).filter(x => x.status === 'local' || x.status === 'unknown').forEach(x =>
      out.push(L(`${x.name}: move it to a transportable package (${x.status === 'local' ? `now in ${x.packages.join(', ')}` : 'package not determined'}).`, `${x.name}: pasarlo a un paquete transportable (${x.status === 'local' ? `hoy en ${x.packages.join(', ')}` : 'paquete sin determinar'}).`)));
    objects.filter(o => !(o.aiCapable ?? BP_TYPES[o.type]?.ai ?? true) && o.status !== 'done').forEach(o =>
      out.push(L(`${o.name}: manual object not verified in SAP yet.`, `${o.name}: objeto manual aún no verificado en SAP.`)));
    return out;
  }

  // Optional: investigate in SAP (read-only) the real options before writing the alternatives — extension points the
  // standard actually calls, their release state, standard fields / configuration, key-user logic — with evidence.
  async function investigate() {
    if (!last || !aiWithSap) return;
    setBusy('inv'); setErr(null); setMsg(null);
    try {
      const calls = Math.max(10, Math.floor(implNum(pol, 'tech_test_max_tool_calls', 1) / 2));
      const prompt = `INVESTIGATE THE ALTERNATIVES of an SAP development case in the live system (READ-ONLY tools only: runQuery / tableContents / searchObject / objectStructure / getObjectSource; never change anything; at most ${calls} tool calls).
Case: ${caseData.title ?? ''}${caseData.description ? `\nDescription: ${String(caseData.description).slice(0, 1500)}` : ''}
Objects of the current solution: ${objects.map(o => `${o.name} (${o.type}): ${String(o.description ?? '').replace(/\s+/g, ' ').slice(0, 200)}`).join('; ')}
Last technical test: verdict ${last.verdict}; runtime ${JSON.stringify(last.runtime ?? {})}; failed / warning steps: ${JSON.stringify((last.steps ?? []).filter(x => x.result !== 'pass').map(x => ({ title: x.title, evidence: String(x.evidence ?? '').slice(0, 400) })))}
${moduleHints}${context.trim() ? `\nCONSULTANT CONTEXT (claims to CHECK in the system, not to trust):\n${context.trim()}\n` : ''}
Goal: find which ways REALLY exist in THIS system to meet the requirement, and check each one with evidence:
1. Standard fields / configuration that already give the result without development (e.g. fields of the screen's structures or field catalog, customizing).
2. Released extension points (BAdIs with release contract C1 in ARS_W_API_STATE): do they exist, and does the standard call them for the document type of the case (call site active, not commented out)?
3. Key-user logic (Custom Logic business contexts): which BAdI each context uses, and whether that BAdI is called.
4. Classic extension points (classic BAdIs, BOPF determinations / enhancements, enhancement objects already in the case's package): do they exist and are they reached? They are not Clean Core level 1.
5. An SAP incident / note when the released way exists but is not called.
Verify every name before listing it: never list a BAdI, class or field that the tools did not return. EVERY object name the consultant context mentions (BAdIs, classes, fields, apps) must appear as its own option with exists = yes / no and the query that showed it (e.g. BAdI definitions: BADI_MAIN / SXS_ATTR / TADIR R3TR ENHS-SXSD; fields: DD03L including the UI structures of the screen, not only the database tables).
Search widely before concluding "not found": BAdIs of the module by name pattern (e.g. %SAVE%, %DET%, %MODIFY%), BOPF enhancements of the business object (/BOBF/ configuration tables and enhancement objects in the case's package), and the fields of the screen's structures. ${uiLayerRule(settings)} An SAP incident keeps Clean Core level 1 when SAP fixes it in the standard. Do NOT list the case's own objects (its classes, implementations, fields, package) as options: they are the current solution, not alternatives. Spend the tool calls in this order: claims of the consultant context, standard fields of the screen, released BAdIs and whether they are called, BOPF enhancements, classic BAdIs.
Answer ONLY with JSON (texts in Spanish):
{"summary":"two sentences","options":[{"name":"","kind":"standard"|"released_badi"|"key_user_logic"|"classic_badi"|"bopf"|"incident"|"other","exists":"yes"|"no"|"unknown","called":"yes"|"no"|"unknown"|"n/a","clean_core":"Nivel 1"|"Nivel 2"|"Nivel 3"|"No","fits":"yes"|"partial"|"no","evidence":"what the tools returned","notes":"limits, what it needs"}]}`;
      const text = await aiWithSap(prompt, { maxTokens: 8000 });
      const m = text.match(/\{[\s\S]*"options"[\s\S]*\}/);
      const out = m ? JSON.parse(m[0]) : null;
      if (!out) throw new Error(L(`The answer could not be read: ${text.slice(0, 160)}`, `No se pudo leer la respuesta: ${text.slice(0, 160)}`));
      const inv = { at: new Date().toISOString(), env: envName, by: auth?.profile?.full_name ?? null, context: context.trim().slice(0, 6000) || null, summary: String(out.summary ?? ''),
        options: (out.options ?? []).slice(0, 15).map(o => ({ name: String(o.name ?? ''), kind: String(o.kind ?? 'other'), exists: String(o.exists ?? 'unknown'), called: String(o.called ?? 'unknown'),
          clean_core: String(o.clean_core ?? ''), fits: String(o.fits ?? ''), evidence: String(o.evidence ?? '').slice(0, 1000), notes: String(o.notes ?? '').slice(0, 500) })) };
      setInvestigation(inv);
      try { await onInvestigation?.(inv); } catch { /* shown on screen anyway */ }
    } catch (e) { setErr(e?.message ?? String(e)); }
    setBusy(null);
  }

  // Functional test plan by scenarios (src/lib/functionalTestPlan.js): generated first, its scenarios are the report's checklist.
  const testPlan = storedTestPlan(settings, caseId);
  const [planNote, setPlanNote] = useState(null);
  const [openSecs, setOpenSecs] = useState(() => new Set());   // foldable parts of the report section   // { text, error? } — result of the last plan generation, shown in its block
  const planRef = p => p ? { title: p.title, url: p.doc?.url ?? null, count: (p.plan?.scenarios ?? []).length, at: p.at } : null;
  async function genTestPlan() {
    setBusy('plan'); setErr(null); setMsg(null); setPlanNote(null);
    try {
      const { built, stored } = await generateScenarioTestPlan({ caseData, settings, setSettingEntry: ssCtx.setSettingEntry, uiLang: es ? 'es' : 'en',
        phaseKey: 'functional_test', model: settings['analysis_model'] || genModel, callClaude, buildMarkdownHtmlDoc });
      setMsg(L(`Test plan saved in Docs: ${built.scenarios} scenarios.`, `Plan de pruebas guardado en Docs: ${built.scenarios} escenarios.`)
        + (built.uncovered.length ? L(` Requirements without a scenario: ${built.uncovered.join(', ')}.`, ` Requerimientos sin escenario: ${built.uncovered.join(', ')}.`) : '')
        + (built.cut ? L(' The AI answer was cut: scenarios may be missing.', ' La respuesta de la IA se cortó: pueden faltar escenarios.') : ''));
      setPlanNote({ text: L(`Plan saved in Docs: ${built.scenarios} scenarios${built.uncovered.length ? ` (requirements without a scenario: ${built.uncovered.join(', ')})` : ''}.`, `Plan guardado en Docs: ${built.scenarios} escenarios${built.uncovered.length ? ` (requerimientos sin escenario: ${built.uncovered.join(', ')})` : ''}.`) });
      if (draft) setC({ test_checklist: checklistFromPlan(stored), test_plan: planRef(stored) });
      if (window.confirm(L(`Create ${built.activities.length} functional test activities (one per scenario)?`, `¿Crear ${built.activities.length} actividades de prueba funcional (una por escenario)?`))) {
        await createScenarioActivities({ caseId, activities: built.activities, phase: 'functional_test', settings: { ...settings, sap_tech_tests: { ...(settings.sap_tech_tests ?? {}), [caseId]: { ...(settings.sap_tech_tests?.[caseId] ?? {}), test_plan: stored } } }, setSettingEntry: ssCtx.setSettingEntry, es: built.lang === 'es' });
      }
    } catch (e) { setPlanNote({ error: true, text: L(`The plan could not be generated: ${e?.message ?? e}`, `No se pudo generar el plan: ${e?.message ?? e}`) }); }
    setBusy(null);
  }

  async function prepare() {
    if (!last) return;
    setBusy('ai'); setErr(null); setMsg(null);
    try {
      const pend = autoPending();
      const prompt = `Write the TECHNICAL TESTS REPORT for the customer of an SAP development case, in Spanish, in clear business language (technical names only where they help).
Case: ${caseData.title ?? ''}${caseData.description ? `\nCase description: ${String(caseData.description).slice(0, 1200)}` : ''}
Package: ${packageReq || '-'} · Transport request: ${transportReq || '-'}
Objects of the solution (name | type | status): ${objects.map(o => `${o.name} | ${o.type} | ${o.status ?? 'planned'}`).join('; ')}
LAST TECHNICAL TEST RUN (${last.at}, ${last.env ?? ''}, verdict ${last.verdict}):
Runtime (is the enhancement executed by the standard): ${JSON.stringify(last.runtime ?? {})}
Summary: ${last.summary ?? ''}
Steps: ${JSON.stringify((last.steps ?? []).map(s => ({ n: s.n, title: s.title, result: s.result, evidence: String(s.evidence ?? '').slice(0, 600), detail: String(s.detail ?? '').slice(0, 300) })))}
Expected results: ${JSON.stringify(last.expected ?? [])}
Test data: ${last.notes ?? '-'}
PENDING ITEMS ALREADY KNOWN (keep them, reworded for the customer; add others the run shows): ${JSON.stringify(pend)}
${investigation ? `INVESTIGATION IN THE SYSTEM (${investigation.at}) — the alternatives must come from these verified options; give each alternative its evidence; never offer an option the investigation found does not exist or is not called, unless it is the SAP incident:\n${JSON.stringify(investigation.options)}\n` : ''}${context.trim() ? `CONSULTANT CONTEXT (conclusions, alternatives already analysed${investigation ? '; trust the investigation over this text when they disagree' : ' — use them as the source of the alternatives'}):\n${context.trim()}` : ''}
When the solution cannot go on as built (verdict not ready for a reason the team cannot fix alone), give the ALTERNATIVES for the customer to choose from, each with a short description, whether it follows Clean Core and what it involves (objects, configuration, approvals), and mark one as recommended; list the discarded ones with their reason. Do NOT estimate effort, hours, cost or time frame: the effort of the chosen alternative is estimated later, when the specification is regenerated with it and checked against the system. When it is ready, give no alternatives.
Answer ONLY with JSON:
{"headline":"one sentence","summary":"2-4 short paragraphs separated by \\n","verdict":"ready"|"ready_with_warnings"|"not_ready",
 "dev_status":[{"item":"","status":"ok"|"fail"|"partial"|"pending","comment":""}],
 "alternatives":[{"id":"a1","title":"","description":"","clean_core":"Sí"|"No"|"Parcial","evidence":"what the system showed (when investigated)","recommended":true}],
 "discarded":[{"title":"","reason":""}],
 "pending":["…"],
 "test_checklist":[{"item":"what the customer must test, in business words (screen, data, action)","expected":"the result that counts as satisfactory"}]}
"pending": start each item with its category in brackets, one of ${reportPendingCategories(pol).map(c => `[${c.name}]`).join(', ')} — e.g. "[${reportPendingCategories(pol)[0]?.name ?? 'Otros'}] …".
"test_checklist" (only when no alternatives): the points the functional consultant or the customer must test and confirm one by one, taken from the requirements of the case and the expected results of the run (${implNum(pol, 'tech_report_checklist_min', 1)}-${implNum(pol, 'tech_report_checklist_max', 1)} points, no duplicates, concrete test data when known).`;
      const resp = await callClaude({ feature: 'sap_implementation', model: pol.tech_test_model || genModel,
        system: 'You are an SAP consultant writing a clear, honest report for a customer. Never invent results that are not in the data. Answer only with JSON.',
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }], max_tokens: 6000 });
      const text = typeof resp === 'string' ? resp : (resp?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n');
      const m = text.match(/\{[\s\S]*\}/);
      const out = m ? JSON.parse(m[0]) : null;
      if (!out) throw new Error(L('The answer could not be read.', 'No se pudo leer la respuesta.'));
      setDraft({ content: {
        headline: String(out.headline ?? ''), summary: String(out.summary ?? ''), verdict: last.verdict,
        dev_status: (out.dev_status ?? []).slice(0, 20), discarded: (out.discarded ?? []).slice(0, 10),
        alternatives: (out.alternatives ?? []).slice(0, 6).map((a, i) => ({ id: String(a.id || `a${i + 1}`), title: String(a.title ?? ''), description: String(a.description ?? ''), clean_core: String(a.clean_core ?? ''), evidence: String(a.evidence ?? '').slice(0, 800), effort: '', timeline: '', recommended: !!a.recommended })),
        pending: (out.pending ?? pend).map(String).slice(0, 30),
        ...(testPlan ? { test_plan: planRef(testPlan) } : {}),
        test_checklist: testPlan ? checklistFromPlan(testPlan) : (Array.isArray(out.test_checklist) && out.test_checklist.length ? out.test_checklist
          : (last.expected ?? []).filter((x, i, a) => a.findIndex(y => y.expected === x.expected) === i).map(x => ({ item: x.case, expected: x.expected })))
          .slice(0, Math.max(1, implNum(pol, 'tech_report_checklist_max', 1))).map((x, i) => ({ id: `t${i + 1}`, item: String(x.item ?? ''), expected: String(x.expected ?? '') })),
        sections: { ...REPORT_SECTION_DEFAULTS, ...(draft?.content?.sections ?? {}) },
      } });
      setOpen(true);
    } catch (e) { setErr(e?.message ?? String(e)); }
    setBusy(null);
  }

  const setC = patch => setDraft(d => ({ ...d, content: { ...d.content, ...patch } }));
  // Sending a report with no decision moves the case to Functional Test (setting), when the verdict allows it and the lifecycle has the stage.
  // Transition gate of Functional Test with "Functional test plan by scenarios generated" (Settings → Workflow): the report
  // cannot be sent without the plan, because its scenarios are what the functional consultant runs from the report.
  const planGate = (() => {
    const g = resolveGate(settings, caseData.case_lifecycle?.preset ?? caseData.case_lifecycle?.key ?? 'standard', 'functional_test', caseValidationScope(caseData));
    return g?.enabled ? (g.conditions ?? []).find(c => c.key === 'func_test_plan_generated' && c.enabled) ?? null : null;
  })();
  const toFunctionalOk = c => pol.tech_report_to_functional !== 'off' && !(c?.alternatives ?? []).length
    && ['ready', 'ready_with_warnings'].includes(c?.verdict) && roadmapStages().some(st => st.key === 'functional_test');
  const setAlt = (i, patch) => setC({ alternatives: draft.content.alternatives.map((a, k) => k === i ? { ...a, ...patch } : (patch.recommended ? { ...a, recommended: false } : a)) });

  async function saveDraft() {
    const content = { ...draft.content, runs_count: runs.length, roadmap: roadmapStages(), investigation: investigation ?? draft.content.investigation ?? null,
      // Settings → Technical tests report: categories of the pending items and limits of the attachments, read by the report page.
      pending_categories: reportPendingCategories(pol), limits: { files: Math.max(0, implNum(pol, 'tech_report_files_max', 0)), mb: Math.min(10, Math.max(1, implNum(pol, 'tech_report_file_mb', 1))) },
      run: last ? { id: last.id, at: last.at, env: last.env, client: last.client, model: last.model, verdict: last.verdict, runtime: last.runtime ?? null, notes: last.notes ?? null, expected: last.expected ?? [], steps: last.steps ?? [] } : null };
    const platform = { name: settings['platform_name'] || 'Arena Solutions Platform' };
    const expires_at = new Date(Date.now() + Math.max(1, implNum(pol, 'tech_report_link_days', 1)) * 86400000).toISOString();
    if (draft.id) {
      const { error } = await supabase.from('tech_test_reports').update({ content, platform, expires_at }).eq('id', draft.id);
      if (error) throw error;
      return draft;
    }
    const { data, error } = await supabase.from('tech_test_reports').insert({ case_id: caseId, run_id: last?.id ?? null, content, platform, expires_at }).select('id, token').single();
    if (error) throw error;
    const d = { ...draft, id: data.id, token: data.token };
    setDraft(d);
    return d;
  }
  async function preview() {
    setBusy('save'); setErr(null);
    try { const d = await saveDraft(); window.open(`/tech-report/${d.token}`, '_blank'); loadReports(); }
    catch (e) { setErr(e?.message ?? String(e)); }
    setBusy(null);
  }
  // E-mail of the report ({{name}} and {{report_url}} are filled per recipient by the server).
  function reportEmail() {
    const alts = draft.content.alternatives ?? [];
    const title = L(`Technical tests report — ${caseData.title ?? ''}`, `Informe de pruebas técnicas — ${caseData.title ?? ''}`);
      const html = buildEmailHtml({
        title, preheader: draft.content.headline || '',
        bodyHtml: `<p>${L('Hello', 'Hola')} {{name}},</p><p>${String(draft.content.headline || '').replace(/</g, '&lt;')}</p>`
          + (alts.length ? `<p>${L('To continue we need you to choose one of the alternatives in the report. Until then the requirement is on hold.', 'Para continuar necesitamos que elija una de las alternativas del informe. Hasta su decisión, el requerimiento queda en espera.')}</p>`
            : `<p>${L('The development is ready for the functional tests. Please run them and record the results in the report: each point of the checklist, incidents, comments and attachments (notes or screenshots).', 'El desarrollo está listo para las pruebas funcionales. Por favor, ejecútelas y registre los resultados en el informe: cada punto de la lista de pruebas, incidencias, comentarios y adjuntos (notas o pantallas).')}</p>`),
        ctaText: L('Open the report', 'Ver el informe'), ctaUrl: '{{report_url}}',
        platformName: settings['platform_name'] || 'Arena Solutions Platform',
        bottomNote: L(`You receive this e-mail as a participant of the case "${caseData.title ?? ''}".`, `Recibe este correo como participante del caso "${caseData.title ?? ''}".`),
      });
    return { title, html };
  }
  // Test e-mail to the signed-in user only: the report stays a draft and the case status does not change.
  async function sendTest() {
    setBusy('test'); setErr(null); setMsg(null);
    try {
      const d = await saveDraft();
      const { title, html } = reportEmail();
      const { data, error } = await supabase.rpc('tech_report_send_test', { p_id: d.id, p_subject: title, p_html: html, p_app_url: publicAppOrigin() });
      if (error) throw error;
      setMsg(L(`Test e-mail queued to ${data.email}. It usually arrives within a minute.`, `Correo de prueba en cola para ${data.email}. Suele llegar en un minuto.`));
      loadReports();
    } catch (e) { setErr(e?.message ?? String(e)); }
    setBusy(null);
  }
  async function send() {
    if (needsManual) { setErr(L('The case has no customer: enter the name and e-mail of the person.', 'El caso no tiene cliente: indique el nombre y correo de la persona.')); return; }
    setBusy('send'); setErr(null); setMsg(null);
    try {
      const d = await saveDraft();
      const alts = draft.content.alternatives ?? [];
      const { title, html } = reportEmail();
      const standby = pol.tech_report_standby !== 'off' && alts.length > 0;
      const comment = standby ? L('Technical tests report sent to the customer. Waiting for the customer\'s decision on the alternatives to activate or continue the case.', 'Informe de pruebas técnicas enviado al cliente. En espera de la decisión del cliente sobre las alternativas para activar o continuar el caso.')
        : L('Technical tests report sent to the customer.', 'Informe de pruebas técnicas enviado al cliente.');
      if (!testPlan && planGate && !(draft.content.alternatives ?? []).length) {
        if (planGate.mode === 'block') throw new Error(L('Generate the functional test plan by scenarios first: the Functional Test gate requires it and its scenarios are the checklist of the report.', 'Genera primero el plan de pruebas funcionales por escenarios: el gate de Prueba funcional lo exige y sus escenarios son la lista del informe.'));
        if (!window.confirm(L('There is no functional test plan by scenarios (the Functional Test gate warns about it). Send anyway?', 'No hay plan de pruebas funcionales por escenarios (el gate de Prueba funcional lo advierte). ¿Enviar de todos modos?'))) { setBusy(null); return; }
      }
      const toFunctional = toFunctionalOk(draft.content) ? 'functional_test' : null;
      const { data, error } = await supabase.rpc('tech_report_send_v2', { p_id: d.id, p_recipients: recipients, p_subject: title, p_html: html, p_app_url: publicAppOrigin(), p_standby: standby,
        p_comment: toFunctional ? L('Technical tests report sent to the customer. The case moves to Functional Test; the results are recorded on the report page.', 'Informe de pruebas técnicas enviado al cliente. El caso pasa a Prueba funcional; los resultados se registran en la página del informe.') : comment,
        p_to_status: toFunctional });
      if (error) throw error;
      // People typed by hand stay in the customer's directory for the next sends.
      const typed = extra.filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.email.trim()));
      if (dirCustomer && typed.length) saveCustomerContacts(dirCustomer, typed, caseId).then(() => loadPeople()).catch(() => {});
      try { await navigator.clipboard.writeText(data.url); } catch { /* ignore */ }
      setMsg(L(`Sent: ${data.emails} e-mail(s) queued${standby ? ', case on standby' : ''}${data.moved_to ? ', case moved to Functional Test (reload to see it)' : ''}. Link copied.`, `Enviado: ${data.emails} correo(s) en cola${standby ? ', caso en espera (standby)' : ''}${data.moved_to ? ', caso en Prueba funcional (recarga para verlo)' : ''}. Enlace copiado.`));
      setDraft(null); setOpen(false);
      loadReports();
    } catch (e) { setErr(e?.message ?? String(e)); }
    setBusy(null);
  }
  async function revoke(r) {
    if (!window.confirm(L('Revoke this report link?', '¿Revocar el enlace de este informe?'))) return;
    await supabase.from('tech_test_reports').update({ status: 'revoked' }).eq('id', r.id);
    loadReports();
  }

  const ST = { draft: [L('Draft', 'Borrador'), 'text-gray-500'], sent: [L('Sent — waiting for the decision', 'Enviado — esperando decisión'), 'text-amber-600'],
    decided: [L('Decided', 'Decidido'), 'text-green-600'], revoked: [L('Revoked', 'Revocado'), 'text-gray-400'] };
  const TR = { ok: [L('Functional tests: satisfactory', 'Pruebas funcionales: satisfactorias'), 'text-green-600'], incidents: [L('Functional tests: with incidents', 'Pruebas funcionales: con incidencias'), 'text-amber-600'],
    failed: [L('Functional tests: not satisfactory', 'Pruebas funcionales: no satisfactorias'), 'text-red-600'] };
  async function openFile(path) {
    const { data, error } = await supabase.storage.from('tech-report-files').createSignedUrl(path, 600);
    if (error) { setErr(error.message); return; }
    window.open(data.signedUrl, '_blank');
  }

  // Three foldable parts (Settings-free): 1 investigation in SAP, 2 functional test plan, 3 the report itself.
  const secOpen = k => openSecs.has(k);
  const togSec = k => setOpenSecs(p => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const sectionHead = (k, title, note) => (
    <button type="button" onClick={() => togSec(k)} className="w-full flex items-center gap-2 text-left">
      {secOpen(k) ? <ChevronDown size={14} className="text-gray-500 flex-shrink-0" /> : <ChevronRight size={14} className="text-gray-500 flex-shrink-0" />}
      <span className="text-sm font-semibold text-gray-800 dark:text-white/85">{title}</span>
      {note && <span className="text-[11px] text-gray-500 dark:text-white/45 truncate">{note}</span>}
    </button>
  );
  return (
    <>
      <TtCard icon={Search} tone="bg-violet-500/15 text-violet-600 dark:text-violet-400" title={L('Investigate in SAP', 'Investigar en SAP')} open={secOpen('inv')} onToggle={() => togSec('inv')} status={investigation ? L(`Last investigation ${new Date(investigation.at).toLocaleString()} · ${investigation.options.length} options checked in ${investigation.env ?? 'SAP'}`, `Última investigación ${new Date(investigation.at).toLocaleString()} · ${investigation.options.length} opciones verificadas en ${investigation.env ?? 'SAP'}`) : L('No investigation yet (optional: real alternatives in SAP before the report)', 'Sin investigación aún (opcional: alternativas reales en SAP antes del informe)')}>
      {last && (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs text-gray-600 dark:text-white/60 flex-1">{L('Optional: investigate the real options in SAP (read-only) before writing the alternatives — extension points the standard calls, release state, standard fields, key-user logic — with evidence.', 'Opcional: investigar en SAP (solo lectura) las opciones reales antes de redactar las alternativas — puntos de extensión que el estándar llama, estado de liberación, campos estándar, lógica de key user — con evidencia.')}</p>
            <button type="button" disabled={!!busy} onClick={investigate} className={TT_BTN_P}>
              {busy === 'inv' ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}{investigation ? L('Investigate again', 'Volver a investigar') : L('Investigate alternatives in the system', 'Investigar alternativas en el sistema')}</button>
          </div>
          {investigation && (
            <div className="mt-2 space-y-1 text-[11px]">
              <p className="text-gray-700 dark:text-white/70">{investigation.summary} <span className="text-gray-400">· {investigation.env} · {new Date(investigation.at).toLocaleString()}</span></p>
              {investigation.options.map((o, i) => (
                <details key={i} className="rounded border border-gray-100 dark:border-white/10 px-2 py-1">
                  <summary className="cursor-pointer">
                    <span className="font-semibold text-gray-800 dark:text-white/80">{o.name}</span>
                    <span className="text-gray-500"> · {o.kind} · {L('exists', 'existe')}: {o.exists} · {L('called', 'se llama')}: {o.called} · Clean Core: {o.clean_core} · {L('fits', 'sirve')}: {o.fits}</span>
                  </summary>
                  <p className="text-gray-600 dark:text-white/55 mt-1"><span className="font-semibold">{L('Evidence', 'Evidencia')}:</span> {o.evidence}</p>
                  {o.notes && <p className="text-gray-600 dark:text-white/55">{o.notes}</p>}
                </details>
              ))}
              <p className="text-gray-400">{L('"Prepare report" takes the alternatives from these verified options.', '"Preparar informe" toma las alternativas de estas opciones verificadas.')}</p>
            </div>
          )}
        </div>
      )}
      {last && (
        <label className="block text-xs text-gray-600 dark:text-white/55">{L('Context for the report (conclusions, alternatives already analysed) — optional', 'Contexto para el informe (conclusiones, alternativas ya analizadas) — opcional')}
          <textarea rows={3} value={context} onChange={e => setContext(e.target.value)} className={`${inp} mt-1`} placeholder={L('e.g. paste your analysis of the alternatives', 'p. ej. pegue su análisis de alternativas')} />
        </label>
      )}
      </TtCard>

      <TtCard icon={ClipboardList} tone="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" title={L('Functional test plan', 'Plan de pruebas funcionales')} open={secOpen('plan')} onToggle={() => togSec('plan')} status={testPlan ? L(`${(testPlan.plan?.scenarios ?? []).length} scenarios · generated ${new Date(testPlan.at).toLocaleString()} · ${Object.keys(testPlan.activity_ids ?? {}).length} test activities${testPlan.results_doc ? ' · execution log updated' : ''}`, `${(testPlan.plan?.scenarios ?? []).length} escenarios · generado ${new Date(testPlan.at).toLocaleString()} · ${Object.keys(testPlan.activity_ids ?? {}).length} actividades de prueba${testPlan.results_doc ? ' · registro de ejecución actualizado' : ''}`) : L('Not generated yet — required before the report and Functional Test', 'Aún no generado — necesario antes del informe y de Prueba funcional')}>
      {last && (
        <div className={testPlan ? '' : 'rounded-xl border p-2 border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10'}>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs text-gray-700 dark:text-white/70 flex-1">
              {testPlan
                ? <>{L('Functional test plan by scenarios', 'Plan de pruebas funcionales por escenarios')}: <span className="font-semibold">{(testPlan.plan?.scenarios ?? []).length} {L('scenarios', 'escenarios')}</span> · {new Date(testPlan.at).toLocaleString()}{testPlan.doc?.url && <> · <a href={`/doc?u=${encodeURIComponent(testPlan.doc.url)}`} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">{L('open', 'abrir')}</a></>} — {L('its scenarios are the checklist the functional consultant answers in the report.', 'sus escenarios son la lista que el funcional responde en el informe.')}</>
                : L('Step 1: generate the functional test plan by scenarios before the report. Its scenarios become the report checklist, so the functional consultant runs the full plan from the report link and the results come back to the plan.', 'Paso 1: genera el plan de pruebas funcionales por escenarios antes del informe. Sus escenarios pasan a ser la lista del informe: el funcional ejecuta el plan completo desde el enlace y los resultados vuelven al plan.')}
            </p>
            <button type="button" disabled={!!busy} onClick={genTestPlan} className={TT_BTN_P}>
              {busy === 'plan' ? <Loader2 size={12} className="animate-spin" /> : <ClipboardList size={12} />}{busy === 'plan' ? L('Generating…', 'Generando…') : testPlan ? L('Generate the plan again', 'Generar el plan de nuevo') : L('Generate test plan by scenarios', 'Generar plan de pruebas por escenarios')}</button>
          </div>
          {busy === 'plan' && <p className="mt-2 text-xs text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" />{L('The AI is designing the scenarios from the spec, its requirements and the technical tests (1–3 minutes). Do not leave this screen.', 'La IA está diseñando los escenarios a partir de la spec, sus requerimientos y las pruebas técnicas (1 a 3 minutos). No salgas de esta pantalla.')}</p>}
          {planNote && busy !== 'plan' && <p className={`mt-2 text-xs ${planNote.error ? 'text-red-600' : 'text-green-700 dark:text-green-400'}`}>{planNote.text}</p>}
        </div>
      )}
      </TtCard>

      <TtCard icon={FileText} tone="bg-amber-500/15 text-amber-600 dark:text-amber-400" title={L('Technical tests report', 'Informe de pruebas técnicas')} open={secOpen('rep')} onToggle={() => togSec('rep')} status={reports?.[0] ? <>{(reports[0].status === 'sent' && !(reports[0].content?.alternatives ?? []).length ? (reports[0].test_results ? L('Sent', 'Enviado') : L('Sent — waiting for the functional results', 'Enviado — esperando resultados funcionales')) : (ST[reports[0].status] ?? ST.draft)[0])} · {new Date(reports[0].sent_at ?? reports[0].created_at).toLocaleString()}{reports[0].test_results ? <> · <span className={(TR[reports[0].test_results.result] ?? TR.incidents)[1]}>{(TR[reports[0].test_results.result] ?? TR.incidents)[0]}</span></> : ''} · {reports.length} {L(reports.length === 1 ? 'report' : 'reports', reports.length === 1 ? 'informe' : 'informes')}</> : (last ? L('No report yet', 'Sin informes aún') : L('Run the technical tests first', 'Primero ejecute las pruebas técnicas'))}>
          {!last && <p className="text-xs text-gray-500">{L('Run the technical tests first.', 'Primero ejecute las pruebas técnicas.')}</p>}
          <div className="flex justify-end">
        <button type="button" disabled={!last || !!busy} onClick={prepare} className={TT_BTN_P}>
          {busy === 'ai' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}{draft ? L('Prepare again', 'Volver a preparar') : L('Prepare report', 'Preparar informe')}</button>
          </div>
      {draft && open && (
        <div className="space-y-3 rounded-xl bg-gray-50 dark:bg-white/5 p-3">
          <div>
            <p className="text-xs font-semibold text-gray-600 dark:text-white/55 mb-1">{L('Sections of the report', 'Secciones del informe')}</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-700 dark:text-white/70">
              <label className="flex items-center gap-1 opacity-60"><input type="checkbox" checked disabled />{L('Case information (required)', 'Información del caso (obligatoria)')}</label>
              <label className="flex items-center gap-1 opacity-60"><input type="checkbox" checked disabled />{L('Summary (required)', 'Resumen (obligatorio)')}</label>
              {[['roadmap', L('Request roadmap', 'Recorrido de la solicitud')], ['dev_status', L('Status of the development', 'Estado del desarrollo')],
                ['alternatives_detail', L('Detail of the alternatives, collapsible (off = titles only)', 'Detalle de las alternativas, desplegable (sin marcar = solo títulos)')],
                ['discarded', L('Discarded options', 'Opciones descartadas')],
                ['pending', L('Pending items', 'Pendientes de la implementación')], ['run', L('Detail of the last run', 'Detalle de la última corrida')]].map(([k, l]) => (
                <label key={k} className="flex items-center gap-1">
                  <input type="checkbox" checked={({ ...REPORT_SECTION_DEFAULTS, ...(draft.content.sections ?? {}) })[k] !== false}
                    onChange={e => setC({ sections: { ...REPORT_SECTION_DEFAULTS, ...(draft.content.sections ?? {}), [k]: e.target.checked } })} />{l}
                </label>
              ))}
            </div>
          </div>
          <label className="block text-xs font-semibold text-gray-600 dark:text-white/55">{L('Headline', 'Conclusión en una frase')}
            <input value={draft.content.headline} onChange={e => setC({ headline: e.target.value })} className={`${inp} mt-1`} /></label>
          <label className="block text-xs font-semibold text-gray-600 dark:text-white/55">{L('Summary', 'Resumen')}
            <textarea rows={5} value={draft.content.summary} onChange={e => setC({ summary: e.target.value })} className={`${inp} mt-1`} /></label>
          <div>
            <p className="text-xs font-semibold text-gray-600 dark:text-white/55 mb-1">{L('Status of the development', 'Estado del desarrollo')}</p>
            {(draft.content.dev_status ?? []).map((d, i) => (
              <div key={i} className="mb-2 rounded-lg border border-gray-200 dark:border-white/10 p-2 space-y-1">
                <div className="flex gap-1 items-center">
                <input value={d.item} placeholder={L('Point of the development', 'Punto del desarrollo')} onChange={e => setC({ dev_status: draft.content.dev_status.map((x, k) => k === i ? { ...x, item: e.target.value } : x) })} className={`${inp} flex-1 min-w-0`} />
                <select value={d.status} onChange={e => setC({ dev_status: draft.content.dev_status.map((x, k) => k === i ? { ...x, status: e.target.value } : x) })} className={`${inp} !w-32 flex-shrink-0`}>
                  {[['ok', L('Correct', 'Correcto')], ['fail', L('Fail', 'Falla')], ['partial', L('Partial', 'Parcial')], ['pending', L('Pending', 'Pendiente')]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <button type="button" onClick={() => setC({ dev_status: draft.content.dev_status.filter((_, k) => k !== i) })} className="text-gray-400 hover:text-red-600 px-1 flex-shrink-0"><X size={12} /></button>
                </div>
                <input value={d.comment ?? ''} placeholder={L('Comment (what was verified or what is missing)', 'Comentario (qué se verificó o qué falta)')} onChange={e => setC({ dev_status: draft.content.dev_status.map((x, k) => k === i ? { ...x, comment: e.target.value } : x) })} className={`${inp} text-xs`} />
              </div>
            ))}
          </div>
          <div>
            <p className="text-xs font-semibold text-gray-600 dark:text-white/55 mb-1">{L('Alternatives for the customer (empty = no decision needed)', 'Alternativas para el cliente (vacío = no se necesita decisión)')}</p>
            {(draft.content.alternatives ?? []).map((a, i) => (
              <div key={a.id} className="rounded-lg border border-gray-200 dark:border-white/10 p-2 mb-1.5 space-y-1">
                <div className="flex gap-1 items-center">
                  <input value={a.title} onChange={e => setAlt(i, { title: e.target.value })} placeholder={L('Title', 'Título')} className={`${inp} flex-1`} />
                  <label className="text-[11px] text-gray-500 flex items-center gap-1 whitespace-nowrap"><input type="radio" checked={!!a.recommended} onChange={() => setAlt(i, { recommended: true })} />{L('Recommended', 'Recomendada')}</label>
                  <button type="button" onClick={() => setC({ alternatives: draft.content.alternatives.filter((_, k) => k !== i) })} className="text-gray-400 hover:text-red-600 px-1"><X size={12} /></button>
                </div>
                <textarea rows={2} value={a.description} onChange={e => setAlt(i, { description: e.target.value })} className={inp} />
                <input value={a.evidence ?? ''} onChange={e => setAlt(i, { evidence: e.target.value })} placeholder={L('Evidence in the system', 'Evidencia en el sistema')} className={inp} />
                <div className="grid grid-cols-3 gap-1">
                  <input value={a.clean_core} onChange={e => setAlt(i, { clean_core: e.target.value })} placeholder="Clean Core" className={inp} />
                  <input value={a.effort} onChange={e => setAlt(i, { effort: e.target.value })} placeholder={L('Effort (empty = estimated with the updated spec)', 'Esfuerzo (vacío = se estima con la especificación actualizada)')} className={inp} />
                  <input value={a.timeline} onChange={e => setAlt(i, { timeline: e.target.value })} placeholder={L('Time frame', 'Plazo')} className={inp} />
                </div>
              </div>
            ))}
            <button type="button" onClick={() => setC({ alternatives: [...(draft.content.alternatives ?? []), { id: `a${Date.now()}`, title: '', description: '', clean_core: '', effort: '', timeline: '', recommended: false }] })} className="text-xs font-semibold text-blue-600">+ {L('Add alternative', 'Agregar alternativa')}</button>
          </div>
          <label className="block text-xs font-semibold text-gray-600 dark:text-white/55">{L('Discarded (one per line: title — reason)', 'Descartadas (una por línea: título — motivo)')}
            <textarea rows={2} value={(draft.content.discarded ?? []).map(d => `${d.title}${d.reason ? ` — ${d.reason}` : ''}`).join('\n')}
              onChange={e => setC({ discarded: e.target.value.split('\n').filter(x => x.trim()).map(x => { const [t, ...r] = x.split(' — '); return { title: t.trim(), reason: r.join(' — ').trim() }; }) })} className={`${inp} mt-1`} /></label>
          <label className="block text-xs font-semibold text-gray-600 dark:text-white/55">{L('Pending items of the implementation (one per line; optional category first, e.g. [Transporte], [Datos de prueba], [Configuración], [Código], [Accesos y autorizaciones], [Limpieza], [Pruebas funcionales] — without it the report guesses it)', 'Pendientes de la implementación (uno por línea; categoría opcional al inicio, p. ej. [Transporte], [Datos de prueba], [Configuración], [Código], [Accesos y autorizaciones], [Limpieza], [Pruebas funcionales] — sin ella el informe la deduce)')}
            <textarea rows={5} value={(draft.content.pending ?? []).join('\n')} onChange={e => setC({ pending: e.target.value.split('\n') })} className={`${inp} mt-1`} /></label>
          {!(draft.content.alternatives ?? []).length && testPlan && !(draft.content.test_checklist ?? []).some(x => String(x.id ?? '').startsWith('ESC')) && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 p-2">
              <p className="text-xs text-amber-800 dark:text-amber-200 flex-1">{L('This draft has its own short checklist; the test plan has the full scenarios.', 'Este borrador tiene su propia lista corta; el plan de pruebas tiene los escenarios completos.')}</p>
              <button type="button" onClick={() => setC({ test_checklist: checklistFromPlan(testPlan), test_plan: planRef(testPlan) })} className={TT_BTN_S}>{L(`Use the plan's scenarios (${(testPlan.plan?.scenarios ?? []).length})`, `Usar los escenarios del plan (${(testPlan.plan?.scenarios ?? []).length})`)}</button>
            </div>
          )}
          {!(draft.content.alternatives ?? []).length && (
            <div>
              <p className="text-xs font-semibold text-gray-600 dark:text-white/55 mb-1">{L('Functional tests checklist — each point is answered satisfactory / not satisfactory on the report page', 'Lista de pruebas funcionales — cada punto se responde satisfactorio / no satisfactorio en la página del informe')}</p>
              {(draft.content.test_checklist ?? []).map((t, i) => (
                <div key={t.id ?? i} className="flex gap-1 mb-1">
                  <input value={t.item} onChange={e => setC({ test_checklist: draft.content.test_checklist.map((x, k) => k === i ? { ...x, item: e.target.value } : x) })} placeholder={L('What to test', 'Qué probar')} className={`${inp} flex-1`} />
                  <input value={t.expected ?? ''} onChange={e => setC({ test_checklist: draft.content.test_checklist.map((x, k) => k === i ? { ...x, expected: e.target.value } : x) })} placeholder={L('Expected result', 'Resultado esperado')} className={`${inp} flex-1`} />
                  <button type="button" onClick={() => setC({ test_checklist: draft.content.test_checklist.filter((_, k) => k !== i) })} className="text-gray-400 hover:text-red-600 px-1"><X size={12} /></button>
                </div>
              ))}
              <button type="button" onClick={() => setC({ test_checklist: [...(draft.content.test_checklist ?? []), { id: `t${Date.now()}`, item: '', expected: '' }] })} className="text-xs font-semibold text-blue-600">+ {L('Add test point', 'Agregar punto de prueba')}</button>
            </div>
          )}

          <div>
            <p className="text-xs font-semibold text-gray-600 dark:text-white/55 mb-1">{L('Recipients', 'Destinatarios')}</p>
            {people.map((p, i) => (
              <label key={p.key} className="flex items-center gap-2 text-xs text-gray-700 dark:text-white/70 mb-0.5">
                <input type="checkbox" checked={p.checked} onChange={e => setPeople(ps => ps.map((x, k) => k === i ? { ...x, checked: e.target.checked } : x))} />
                {p.name || p.email} <span className="text-gray-400">· {p.email} · {p.label}</span>
                {p.dir && <CustomerPersonBadges p={p.dir} L={L} />}
              </label>
            ))}
            {needsManual && <p className="text-xs text-amber-600 mt-1">{L('The case has no customer: enter the name and e-mail of the person who decides.', 'El caso no tiene cliente: indique el nombre y correo de la persona que decide.')}</p>}
            {(needsManual && !extra.length ? [{ name: '', email: '' }] : extra).map((x, i) => (
              <div key={i} className="flex gap-1 mt-1">
                <input value={x.name} onChange={e => setExtra(ex => { const n = ex.length ? [...ex] : [{ name: '', email: '' }]; n[i] = { ...n[i], name: e.target.value }; return n; })} placeholder={L('Name', 'Nombre')} className={`${inp} flex-1`} />
                <input value={x.email} onChange={e => setExtra(ex => { const n = ex.length ? [...ex] : [{ name: '', email: '' }]; n[i] = { ...n[i], email: e.target.value }; return n; })} placeholder={L('E-mail', 'Correo')} className={`${inp} flex-1`} />
              </div>
            ))}
            <button type="button" onClick={() => setExtra(ex => [...ex, { name: '', email: '' }])} className="text-xs font-semibold text-blue-600 mt-1">+ {L('Add a person', 'Agregar una persona')}</button>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!!busy} onClick={preview} className={TT_BTN_S}>
              {busy === 'save' ? <Loader2 size={12} className="animate-spin inline" /> : <Eye size={12} className="inline mr-1" />}{L('Preview (link)', 'Vista previa (enlace)')}</button>
            <button type="button" disabled={!!busy} onClick={sendTest} className={TT_BTN_S}>
              {busy === 'test' ? <Loader2 size={12} className="animate-spin" /> : <Mail size={12} />}{L('Send a test to me', 'Enviar prueba a mí')}</button>
            <button type="button" disabled={!!busy || needsManual || !recipients.length} onClick={send} className={TT_BTN_P}>
              {busy === 'send' ? <Loader2 size={12} className="animate-spin" /> : <Mail size={12} />}{L('Send to the customer', 'Enviar al cliente')}</button>
            <span className="text-[11px] text-gray-500 self-center">{(draft.content.alternatives ?? []).length && pol.tech_report_standby !== 'off' ? L('With alternatives the case goes on standby until the decision.', 'Con alternativas, el caso queda en espera (standby) hasta la decisión.')
              : toFunctionalOk(draft.content) ? L('Without alternatives the case moves to Functional Test and the customer records the results on the report page.', 'Sin alternativas, el caso pasa a Prueba funcional y el cliente registra los resultados en la página del informe.') : ''}</span>
          </div>
        </div>
      )}
      {draft && !open && <button type="button" onClick={() => setOpen(true)} className="text-xs text-blue-600">{L('Show the draft', 'Ver el borrador')}</button>}
      {err && <p className="text-xs text-red-600">{err}</p>}
      {msg && <p className="text-xs text-green-600">{msg}</p>}

      {reports?.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-gray-600 dark:text-white/55 mb-1">{L('Reports', 'Informes')}</p>
          {reports.map(r => {
            const [sl, sc] = ST[r.status] ?? ST.draft;
            return (
              <div key={r.id} className="flex flex-wrap items-center gap-x-2 text-xs py-1 border-t border-gray-100 dark:border-white/5">
                <span className="text-gray-500">{new Date(r.sent_at ?? r.created_at).toLocaleString()}</span>
                <span className={`font-semibold ${sc}`}>{r.status === 'sent' && !(r.content?.alternatives ?? []).length ? (r.test_results ? L('Sent', 'Enviado') : L('Sent — waiting for the functional test results', 'Enviado — esperando resultados de las pruebas funcionales')) : sl}</span>
                {r.test_results && <span className={`font-semibold ${(TR[r.test_results.result] ?? TR.incidents)[1]}`}>· {(TR[r.test_results.result] ?? TR.incidents)[0]} ({r.test_results.name})</span>}
                {r.decision && <span className="text-gray-700 dark:text-white/70">· {r.decision.title} ({r.decision.name})</span>}
                {r.recipients?.length > 0 && <span className="text-gray-400">· {r.recipients.length} {L('recipient(s)', 'destinatario(s)')}</span>}
                <a href={`/tech-report/${r.token}`} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">{L('Open', 'Abrir')}</a>
                <button type="button" onClick={() => navigator.clipboard?.writeText(`${window.location.origin}/tech-report/${r.token}`)} className="text-blue-600 hover:underline">{L('Copy link', 'Copiar enlace')}</button>
                {r.status === 'draft' && <button type="button" onClick={() => { setDraft({ id: r.id, token: r.token, content: r.content ?? {} }); setOpen(true); }} className="text-blue-600 hover:underline">{L('Edit', 'Editar')}</button>}
                {['draft', 'sent'].includes(r.status) && <button type="button" onClick={() => revoke(r)} className="text-gray-400 hover:text-red-600">{L('Revoke', 'Revocar')}</button>}
                {r.test_results && (
                  <details className="w-full mt-1 rounded-lg border border-gray-100 dark:border-white/10 px-2 py-1">
                    <summary className="cursor-pointer text-gray-600 dark:text-white/60">{L('Results of the functional tests', 'Resultados de las pruebas funcionales')} · {r.test_results.name} · {r.test_results.email} · {new Date(r.test_results.at).toLocaleString()}</summary>
                    <div className="mt-1 space-y-0.5 text-gray-700 dark:text-white/70">
                      {(r.test_results.items ?? []).map((it, k) => (
                        <p key={k}><span className={it.result === 'ok' ? 'text-green-600' : it.result === 'fail' ? 'text-red-600' : 'text-gray-400'}>{it.result === 'ok' ? L('Satisfactory', 'Satisfactorio') : it.result === 'fail' ? L('Not satisfactory', 'No satisfactorio') : L('Not tested', 'No probado')}</span> — {it.item}{it.comment ? <span className="text-gray-500"> · {it.comment}</span> : null}</p>
                      ))}
                      {r.test_results.incidents && <p><span className="font-semibold">{L('Incidents', 'Incidencias')}:</span> {r.test_results.incidents}</p>}
                      {r.test_results.comment && <p><span className="font-semibold">{L('Comments', 'Comentarios')}:</span> {r.test_results.comment}</p>}
                      {(r.test_results.files ?? []).length > 0 && <p><span className="font-semibold">{L('Attachments', 'Adjuntos')}:</span> {r.test_results.files.map((f, k) => <button key={k} type="button" onClick={() => openFile(f.path)} className="text-blue-600 hover:underline mr-2">{f.name}</button>)}</p>}
                    </div>
                  </details>
                )}
              </div>
            );
          })}
        </div>
      )}
      </TtCard>
    </>
  );
}

const ImplPanel = ({ icon, title, sub, children }) => (
  <div className="bg-white dark:bg-gray-900/60 rounded-2xl border border-gray-200 dark:border-white/10 shadow-sm overflow-hidden">
    <div className="px-5 py-4 border-b border-gray-100 dark:border-white/10 flex items-center gap-3">
      <div className="w-8 h-8 rounded-lg bg-blue-500/20 flex items-center justify-center text-blue-500 dark:text-blue-400 flex-shrink-0">
        {icon}
      </div>
      <div>
        <p className="font-bold text-gray-900 dark:text-white text-sm">{title}</p>
        {sub && <p className="text-xs text-gray-500 dark:text-white/40 mt-0.5">{sub}</p>}
      </div>
    </div>
    <div className="p-5 space-y-4">{children}</div>
  </div>
);

const ImplSectionLabel = ({ children }) => (
  <p className="text-[10px] font-bold text-gray-500 dark:text-white/40 uppercase tracking-widest border-b border-gray-200 dark:border-white/10 pb-2 mb-3">{children}</p>
);


function SapImplementationTab({ caseData, auth, activities, updateActivity }) {
  // Sub-components of this tab keep the same identity across renders (a component defined inside a
  // render is re-created each time, which remounts it and can swallow clicks); each render uses the
  // latest function, so they still see the current state.
  const _stableComps = useRef({});
  const stableComp = (name, fn) => {
    const r = _stableComps.current;
    if (!r[name]) { const C = props => r[name].fn(props); C.displayName = name; r[name] = { C, fn }; }
    r[name].fn = fn;
    return r[name].C;
  };
  const { t, lang: uiLang } = useT();
  const L = (en, es) => (uiLang === 'es' ? es : en);
  const implPerms = usePermissions(auth);
  const ssCtx = useSystemSettings();
  const { settings } = ssCtx;

  // ── Connections / environments ──────────────────────────
  const { projectConns, clientConns } = useProjectDbConnections(caseData.project_id, caseData.client_id);
  const allConns = [...projectConns, ...clientConns.map(c => ({ ...c, _inherited: true }))];
  const sapCaseConnMap  = settings['sap_case_conn'] ?? {};
  const selectedConnId  = sapCaseConnMap[caseData.id] ?? null;
  async function saveCaseConn(connId) {
    await ssCtx.setSetting('sap_case_conn', { ...sapCaseConnMap, [caseData.id]: connId || null });
  }
  const allSapConfigs   = settings['sap_integration'] ?? {};
  const _custKey = caseData.customer_id ?? caseData.client_id;
  const clientSapData   = _custKey
    ? (allSapConfigs[_custKey] ?? allSapConfigs[caseData.client_id] ?? allSapConfigs[`proj_${caseData.project_id}`] ?? {})
    : (allSapConfigs[`proj_${caseData.project_id}`] ?? {});
  const sapEnvironmentsFromSettings = clientSapData.environments ?? (clientSapData.host ? [clientSapData] : []);
  // Fall back to db_connections records of SAP/HANA type when no sap_integration setting exists
  const sapEnvsFromConns = sapEnvironmentsFromSettings.length === 0
    ? [...projectConns, ...clientConns]
        .filter(c => ['sap', 'hana', 'sap_hana', 'sap hana'].includes((c.db_type ?? '').toLowerCase().replace(/_/g, ' ')))
        .map(c => ({
          id:     c.id,
          label:  c.meta?.label ?? (c.db_type ?? 'SAP').toUpperCase(),
          host:   c.host,
          port:   c.port ?? 443,
          username: c.username ?? '',
          system_id: c.db_name ?? '',
          client: c.meta?.client ?? '100',
          _fromDbConn: true,
        }))
    : [];
  const sapEnvironments = sapEnvironmentsFromSettings.length > 0 ? sapEnvironmentsFromSettings : sapEnvsFromConns;
  const sapProjectEnvMap = settings['sap_project_env'] ?? {};
  const sapCaseEnvMap    = settings['sap_case_env']    ?? {};
  // The implementation has its own environment per case (sap_case_impl_env); changing it does not
  // change the one the Spec tab checks against (sap_case_env). Empty = the Spec tab's, then the project's.
  const sapCaseImplEnvMap = settings['sap_case_impl_env'] ?? {};
  // Implementation: the case's own implementation environment, then the project's environment for implementation
  // (Uses of the environments), then the Spec tab's, then the project default.
  const selectedSapEnvId = sapCaseImplEnvMap[caseData.id] ?? envForUse(sapEnvironments, 'implementation')?.id ?? sapCaseEnvMap[caseData.id] ?? sapProjectEnvMap[caseData.project_id] ?? null;
  const specEnvName = (() => { const id = sapCaseEnvMap[caseData.id] ?? sapProjectEnvMap[caseData.project_id]; return (sapEnvironments.find(e => e.id === id) ?? sapEnvironments[0])?.name ?? ''; })();
  const sapConfig = selectedSapEnvId
    ? (sapEnvironments.find(e => e.id === selectedSapEnvId) ?? sapEnvironments[0] ?? null)
    : (sapEnvironments[0] ?? null);
  const autoImplEnabled = sapConfig?.autoImplementEnabled ?? false;
  const allConnsForEnrich = [...projectConns, ...clientConns];
  function enrichWithVpn(env) {
    if (!env) return env;
    const linked = env.connectionId ? allConnsForEnrich.find(c => c.id === env.connectionId) : null;
    const vpnProxyUrl = linked?.db_type === 'vpn' ? linked.meta?.proxy_url?.trim() : null;
    return vpnProxyUrl ? { ...env, _vpnProxyUrl: vpnProxyUrl } : env;
  }
  const enrichedSapConfig = enrichWithVpn(sapConfig);
  async function saveCaseEnv(envId) {
    await ssCtx.setSettingEntry('sap_case_impl_env', caseData.id, envId || null);
  }

  // ── Object / activity state ─────────────────────────────
  const savedObjects = settings['sap_activity_objects'] ?? {};
  const [objectMap, setObjectMap] = useState(savedObjects);
  const [actState, setActState] = useState({});
  const [checkedActIds, setCheckedActIds] = useState(new Set());
  const [transportReq, setTransportReq] = useState(settings['sap_impl_transport']?.[caseData.id] ?? '');
  // No request set for the case: use the one already created for the case's package, preferably by this user
  // (case_transport_requests, recorded by the pipeline), instead of creating a new one.
  const [transportFromCase, setTransportFromCase] = useState(null);
  useEffect(() => {
    if (transportReq || !caseData?.id) return;
    let alive = true;
    (async () => {
      try {
        const { data } = await supabase.from('case_transport_requests').select('request_number, created_by, created_at')
          .eq('case_id', caseData.id).eq('request_type', 'workbench').order('created_at', { ascending: true });
        const uid = auth?.user?.id ?? null;
        const pick = (data ?? []).find(r => uid && r.created_by === uid) ?? (data ?? [])[0];
        if (alive && pick?.request_number) { setTransportReq(pick.request_number); setTransportFromCase(pick.request_number); }
      } catch { /* none recorded */ }
    })();
    return () => { alive = false; };
  }, [caseData?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [savingTransport, setSavingTransport] = useState(false);
  const [packageReq, setPackageReq] = useState(settings['sap_impl_package']?.[caseData.id] ?? '');
  const [savingPackage, setSavingPackage] = useState(false);
  const [packageFromSpec, setPackageFromSpec] = useState(null); // package filled in from the approved spec
  // Transport description of the case: { text, source: 'case' | 'spec' } saved in sap_impl_tr_desc;
  // empty = the default template (Settings → SAP MCP Policy → Implementation).
  const _ownTr = (settings['sap_impl_tr_desc'] ?? {})[caseData.id];
  const [trDesc, setTrDesc] = useState(() => (typeof _ownTr === 'string' ? _ownTr : _ownTr?.text) ?? '');
  const [trDescSource, setTrDescSource] = useState(() => (_ownTr ? (typeof _ownTr === 'string' ? 'case' : _ownTr.source ?? 'case') : null));
  const genModel = settings["ai_model"] ?? 'claude-haiku-5-5';
  // Settings → SAP MCP ADT Policy → Implementation: model and limits for ABAP / DDL generation
  const implPol = implPolicy(settings);
  const implModel = implPol.implementation_model || genModel;

  // Re-sync local state once settings finish loading (avoids stale-init on async load)
  const { loading: settingsLoading } = ssCtx;
  useEffect(() => {
    if (settingsLoading) return;
    setTransportReq(settings['sap_impl_transport']?.[caseData.id] ?? '');
    setPackageReq(settings['sap_impl_package']?.[caseData.id] ?? '');
    const saved = settings['sap_impl_setup']?.[caseData.id] ?? {};
    if (saved.implMode         !== undefined) setImplModeRaw(saved.implMode);
    if (saved.includeViewer    !== undefined) setIncludeViewerRaw(saved.includeViewer);
    if (saved.notifyOnComplete !== undefined) setNotifyRaw(saved.notifyOnComplete);
    setImplFeedback((settings['sap_impl_feedback'] ?? {})[caseData.id] ?? '');
  }, [settingsLoading, caseData.id]);

  // Debounced auto-save for transport and package (fires 700ms after user stops typing)
  const _initDone = useRef(false);
  useEffect(() => { _initDone.current = false; }, [caseData.id]);
  useEffect(() => {
    if (!_initDone.current) { _initDone.current = true; return; }
    if (settingsLoading) return;
    const t = setTimeout(() => saveTransport(transportReq), 700);
    return () => clearTimeout(t);
  }, [transportReq]);
  useEffect(() => {
    if (settingsLoading) return;
    const t = setTimeout(() => savePackage(packageReq), 700);
    return () => clearTimeout(t);
  }, [packageReq]);

  const implActivities = activities.filter(a =>
    !['completed'].includes(a.phase) &&
    (a.phase === 'development' || a.phase === 'design' || !a.phase || a.progress_pct < 100)
  );

  // ── Pipeline step state ─────────────────────────────────
  const [implStep, setImplStep] = useState(1);
  const [existingSlot, setExistingSlot] = useState(null);
  // Run step: unfolded object rows and their DOM slots, where the canvas renders each object's checklist.
  const [runOpenIds, setRunOpenIds] = useState(() => new Set());
  const [checklistSlots, setChecklistSlots] = useState({});
  const slotSetters = useRef({});
  const checklistSlotRef = id => (slotSetters.current[id] ??= (el => setChecklistSlots(p => (p[id] === el ? p : { ...p, [id]: el }))));
  const toggleRunRow = id => setRunOpenIds(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });   // Setup's DOM slot for the blueprint canvas' "Existing objects in SAP" panel
  const [stopOnError,      setStopOnError]      = useState(true);
  const _savedSetup = settings['sap_impl_setup']?.[caseData.id] ?? {};
  const [implMode,         setImplModeRaw]      = useState(_savedSetup.implMode         ?? 'all');
  const [includeViewer,    setIncludeViewerRaw] = useState(_savedSetup.includeViewer    ?? true);
  const [notifyOnComplete, setNotifyRaw]        = useState(_savedSetup.notifyOnComplete ?? false);
  const [logTab, setLogTab] = useState('platform');
  const [expandedManual, setExpandedManual] = useState(new Set());
  const [expandedAuto,   setExpandedAuto]   = useState(new Set());
  const [expandedRun,    setExpandedRun]    = useState(null);
  const [manualSpecs, setManualSpecs] = useState(settings['sap_impl_specs']?.[caseData.id] ?? {});
  const manualSpecsRef = useRef(manualSpecs);
  useEffect(() => { manualSpecsRef.current = { ...manualSpecsRef.current, ...manualSpecs }; }, [manualSpecs]);
  const [bcsetSysType, setBcsetSysType] = useState('s4_onprem'); // 'ecc' | 's4_onprem' | 's4_cloud'

  // ── Existing handlers ───────────────────────────────────
  function setActField(actId, updates) {
    setActState(p => ({ ...p, [actId]: { ...(p[actId] ?? {}), ...updates } }));
  }
  async function saveObjectMap(newMap) {
    setObjectMap(newMap);
    await ssCtx.setSetting('sap_activity_objects', newMap);
  }
  function setObjectField(actId, field, value) {
    const updated = { ...objectMap, [actId]: { ...(objectMap[actId] ?? {}), [field]: value } };
    saveObjectMap(updated);
  }
  async function saveTransport(val) {
    setSavingTransport(true);
    const cur = settings['sap_impl_transport'] ?? {};
    await ssCtx.setSetting('sap_impl_transport', { ...cur, [caseData.id]: val });
    setSavingTransport(false);
  }
  // Empty package: take the one the approved spec names (e.g. "paquete ZE26TMPA_PLANIFICACION"),
  // so the objects do not end up in $TMP by mistake. The consultant can still change it.
  useEffect(() => {
    if (settingsLoading || String(settings['sap_impl_package']?.[caseData.id] ?? '').trim()) return;
    // System setting: Settings → SAP MCP Policy → Write policy → "Package from approved spec".
    if ({ ...SAP_ADT_WRITE_POLICY_DEFAULTS, ...(settings['sap_adt_write_policy'] ?? {}) }.packageFromSpec === false) return;
    let off = false;
    (async () => {
      try {
        const { data } = await supabase.from('case_specifications').select('status, notes').eq('case_id', caseData.id).order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (off || !data || data.status !== 'approved') return;
        let n = {}; try { n = typeof data.notes === 'string' ? JSON.parse(data.notes) : (data.notes ?? {}); } catch { n = {}; }
        const key = n.approvedSpec || n.signoff?.specKey || 'c';
        const pkg = specPackage(n[`spec${key.toUpperCase()}`]) ?? specPackage(n.specA) ?? specPackage(n.specC);
        if (!pkg || off) return;
        setPackageReq(pkg); setPackageFromSpec(pkg);
        await savePackage(pkg);
      } catch { /* best effort */ }
    })();
    return () => { off = true; };
  }, [settingsLoading, caseData.id]);

  // No description of its own: take the one the approved spec requires (system setting, on by default).
  useEffect(() => {
    if (settingsLoading) return;
    const own = (settings['sap_impl_tr_desc'] ?? {})[caseData.id];
    if (own) { setTrDesc((typeof own === 'string' ? own : own.text) ?? ''); setTrDescSource(typeof own === 'string' ? 'case' : own.source ?? 'case'); return; }
    if ({ ...SAP_ADT_WRITE_POLICY_DEFAULTS, ...(settings['sap_adt_write_policy'] ?? {}) }.transportDescFromSpec === false) return;
    let off = false;
    (async () => {
      try {
        const { data } = await supabase.from('case_specifications').select('status, notes').eq('case_id', caseData.id).order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (off || !data || data.status !== 'approved') return;
        let n = {}; try { n = typeof data.notes === 'string' ? JSON.parse(data.notes) : (data.notes ?? {}); } catch { n = {}; }
        const key = n.approvedSpec || n.signoff?.specKey || 'c';
        const desc = specTransportDescription(n[`spec${key.toUpperCase()}`]) ?? specTransportDescription(n.specA);
        if (!desc || off) return;
        setTrDesc(desc); setTrDescSource('spec');
        await ssCtx.setSettingEntry('sap_impl_tr_desc', caseData.id, { text: desc, source: 'spec' });
      } catch { /* best effort */ }
    })();
    return () => { off = true; };
  }, [settingsLoading, caseData.id]);
  async function saveTrDesc(val) {
    const v = String(val ?? '').trim().slice(0, 60);
    try {
      await ssCtx.setSettingEntry('sap_impl_tr_desc', caseData.id, v ? { text: v, source: 'case' } : null);
      setTrDescSource(v ? 'case' : null); setTrDesc(v);
    } catch (e) { alert(e.message); }
  }

  async function savePackage(val) {
    setSavingPackage(true);
    // One entry, merged in the database: the automatic fill from the spec runs on load and must not
    // overwrite other cases' packages from a stale cached copy.
    try { await ssCtx.setSettingEntry('sap_impl_package', caseData.id, val); }
    finally { setSavingPackage(false); }
  }
  // Saves only this case's entry (other cases are untouched) and keeps the latest map in a ref:
  // generations run in parallel (e.g. two guides at once) and each one must merge onto the result of
  // the others, not onto the copy captured when its click started — or one guide overwrites another.
  async function saveSpecs(newSpecs) {
    manualSpecsRef.current = newSpecs;
    await ssCtx.setSettingEntry('sap_impl_specs', caseData.id, newSpecs);
  }
  async function _saveSetup(patch) {
    const cur = settings['sap_impl_setup'] ?? {};
    await ssCtx.setSetting('sap_impl_setup', { ...cur, [caseData.id]: { implMode, includeViewer, notifyOnComplete, ...patch } });
  }
  function setImplMode(v)        { setImplModeRaw(v);       _saveSetup({ implMode: v }); }
  function setIncludeViewer(v)   { setIncludeViewerRaw(v);  _saveSetup({ includeViewer: v }); }
  function setNotifyOnComplete(v){ setNotifyRaw(v);         _saveSetup({ notifyOnComplete: v }); }

  async function handleGenerateConfigScript(obj) {
    const _rule = configToolRule(obj, settings);
    if (_rule) { setManualSpecs(p => ({ ...p, [obj.id]: { ...(p[obj.id] ?? {}), scriptError: _rule.note } })); return; }
    const isCloud = bcsetSysType === 's4_cloud';
    setManualSpecs(p => ({ ...p, [obj.id]: { ...(p[obj.id] ?? {}), generatingScript: true, scriptError: null } }));
    try {
      let prompt, system;
      if (isCloud) {
        prompt = `You are an SAP S/4HANA Cloud Public Edition configuration expert.
For the following customizing requirement, determine if SAP provides a standard OData/REST API on the SAP API Business Hub.

Configuration: ${obj.name}
Description: ${obj.description ?? ''}
SAP Module: ${caseData.area_sap ?? 'general'}
Project: ${caseData.title}

Respond in this exact structure:

API AVAILABLE: [Yes / No / Partial]
API ENDPOINT: [if Yes: full OData service name + entity set + HTTP method, e.g. POST /sap/opu/odata/sap/API_PAYMENTTERMS_SRV/A_PaymentTerms]
REQUEST BODY: [if Yes: minimal JSON/XML sample showing required fields and values]
AUTHENTICATION: [OAuth2 / Basic — and which scope if OAuth2]

CBC PATH: [if No/Partial: exact path in "Configure Your Solution" or Central Business Configuration: Scope Item > Configuration Activity > field values]
FIORI APP: [Fiori app name/ID if applicable]

LIMITATIONS: [what cannot be configured via API or CBC — escalate to SAP]
NOTES: [transport/change management, release dependency, prerequisites]`;
        system = 'You are an expert SAP S/4HANA Cloud configuration specialist. Be precise and honest about API availability.';
      } else {
        prompt = `You are an SAP ABAP developer. Generate a complete, executable ABAP report to implement this customizing configuration in SAP ECC or S/4HANA On-Premise.

Configuration: ${obj.name}
Description: ${obj.description ?? ''}
SAP Module: ${caseData.area_sap ?? 'general'}
Transport Request: ${transportReq || 'will be assigned at runtime'}
Project: ${caseData.title}

Requirements:
- REPORT name must start with ZARENA_ followed by a short descriptor (max 30 chars total)
- If copying an existing entry (e.g. MT 101 → 901): read from source customizing tables and INSERT target rows
- Use standard SAP customizing tables directly (e.g. T156/T156X/T156W for movement types, T052/T052U for payment terms)
- Assign changes to transport: use CALL FUNCTION 'TR_OBJECT_INSERT' or set sy-tcode and let SAP auto-assign
- Output results with WRITE: object created, transport assigned, errors
- Handle exceptions: check if target already exists before inserting
- Comment each section

Return ONLY the ABAP code — no explanation, no markdown fences.`;
        system = 'You are an expert SAP ABAP developer specializing in customizing automation. Return only raw ABAP code.';
      }
      const resp = await callClaude({ feature: 'sap_implementation', 
        model: implModel, system,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        max_tokens: implNum(implPol, 'code_max_tokens', 256),
      });
      const configScript = typeof resp === 'string' ? resp : (resp.content?.[0]?.text ?? '');
      const newSpecs = { ...manualSpecsRef.current, [obj.id]: { ...(manualSpecsRef.current[obj.id] ?? {}), generatingScript: false, configScript, scriptType: isCloud ? 'cloud' : 'abap' } };
      setManualSpecs(newSpecs);
      saveSpecs(newSpecs);
    } catch (e) {
      setManualSpecs(p => ({ ...p, [obj.id]: { ...(p[obj.id] ?? {}), generatingScript: false, scriptError: e.message } }));
    }
  }

  async function handleApplyConfigScript(obj) {
    if (!sapConfig?.host) return;
    const specState = manualSpecs[obj.id] ?? {};
    if (!specState.configScript || specState.scriptType !== 'abap') return;
    const programName = ('ZARENA_' + obj.name.replace(/[^A-Z0-9]/gi, '').toUpperCase()).slice(0, 30);
    const addLog = (msg) => setManualSpecs(p => ({ ...p, [obj.id]: { ...(p[obj.id] ?? {}), scriptLog: [...(p[obj.id]?.scriptLog ?? []), msg] } }));
    setManualSpecs(p => ({ ...p, [obj.id]: { ...(p[obj.id] ?? {}), applyingScript: true, scriptLog: [], appliedScript: false, scriptApplyError: null } }));
    try {
      // Route through the MCP server proxy (VM has VPN access to SAP; direct browser→SAP is blocked by CORS)
      const _isAdtScript = enrichedSapConfig?.mcp_type === 'abap-adt' || enrichedSapConfig?.mcp_type === 'abap-adt-readonly' || enrichedSapConfig?.mcp_type === 'abap-adt-both';
      let mcpBase = _isAdtScript
        ? (enrichedSapConfig.adt_mcp_url?.trim().replace(/\/$/, '') || '')
        : (enrichedSapConfig.mcp_server_url?.trim() || ssCtx.settings['sap_mcp_server_url']?.trim() || '');
      mcpBase = mcpBase.replace(/\/mcp\/?$/, '').replace(/\/$/, '');
      if (mcpBase && !_isAdtScript) mcpBase = (await resolveVmUrl(mcpBase)) || mcpBase;
      if (mcpBase) addLog(`Using MCP proxy: ${mcpBase}/sap-proxy`);
      const effectiveCfg = mcpBase
        ? { ...enrichedSapConfig, proxyUrl: `${mcpBase}/sap-proxy` }
        : enrichedSapConfig;

      addLog(`Writing ${programName} to SAP…`);
      const writeResult = await sapWriteSourceDetail(effectiveCfg, 'program', programName, specState.configScript, transportReq || undefined, packageReq || undefined, undefined, { ...SAP_ADT_WRITE_POLICY_DEFAULTS, ...(ssCtx.settings['sap_adt_write_policy'] ?? {}), requirePackage: resolvePolicies(ssCtx.settings, caseValidationScope(caseData)).sap_require_package.mode === 'block' }, { ...SAP_ADT_CAPABILITIES_DEFAULTS, ...(ssCtx.settings['sap_adt_capabilities'] ?? {}) }, ssCtx.settings['sap_adt_object_map'] ?? {}, { ...implWriteOpts(ssCtx.settings), caseId: caseData.id, transportDescription: caseTransportDescription(caseData, ssCtx.settings) });
      if (writeResult.ok && !transportReq && writeResult.transport && (!writeResult.transportSource || writeResult.transportSource === 'created')) setTransportReq(writeResult.transport);
      if (!writeResult.ok) throw new Error(writeResult.error ?? writeResult.hint ?? `HTTP ${writeResult.status}`);
      addLog('✓ Program written to SAP');
      addLog('Activating…');
      try {
        const csrfToken = await sapGetCsrfToken(effectiveCfg);
        const activateBody = `<?xml version="1.0" encoding="utf-8"?><adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core"><adtcore:objectReference adtcore:uri="/sap/bc/adt/programs/programs/${programName}" adtcore:name="${programName}"/></adtcore:objectReferences>`;
        await sapApiRequest(effectiveCfg, '/sap/bc/adt/activation/activate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/vnd.sap.adt.activation.request+xml; charset=utf-8', 'X-CSRF-Token': csrfToken },
          body: activateBody,
        });
        addLog('✓ Activated');
      } catch (e) { addLog(`⚠ Activation: ${e.message}`); }
      const newSpecs = { ...manualSpecsRef.current, [obj.id]: { ...(manualSpecsRef.current[obj.id] ?? {}), applyingScript: false, appliedScript: true, appliedProgramName: programName, scriptLog: [...(manualSpecsRef.current[obj.id]?.scriptLog ?? []), '→ Click "Run on SAP" to execute'] } };
      setManualSpecs(newSpecs);
      saveSpecs(newSpecs);
    } catch (e) {
      const newSpecs = { ...manualSpecsRef.current, [obj.id]: { ...(manualSpecsRef.current[obj.id] ?? {}), applyingScript: false, scriptApplyError: e.message } };
      setManualSpecs(newSpecs);
      saveSpecs(newSpecs);
    }
  }

  async function handleRunConfigScript(obj) {
    if (!sapConfig?.host) return;
    const specState = manualSpecs[obj.id] ?? {};
    const programName = specState.appliedProgramName;
    if (!programName) return;
    setManualSpecs(p => ({ ...p, [obj.id]: { ...(p[obj.id] ?? {}), runningScript: true, runError: null } }));
    try {
      const _isAdtRun = enrichedSapConfig?.mcp_type === 'abap-adt' || enrichedSapConfig?.mcp_type === 'abap-adt-readonly' || enrichedSapConfig?.mcp_type === 'abap-adt-both';
      let mcpBase = _isAdtRun
        ? (enrichedSapConfig.adt_mcp_url?.trim().replace(/\/$/, '') || '')
        : (enrichedSapConfig.mcp_server_url?.trim() || ssCtx.settings['sap_mcp_server_url']?.trim() || '');
      mcpBase = mcpBase.replace(/\/mcp\/?$/, '').replace(/\/$/, '');
      if (mcpBase && !_isAdtRun) mcpBase = (await resolveVmUrl(mcpBase)) || mcpBase;
      const effectiveCfg = mcpBase ? { ...enrichedSapConfig, proxyUrl: `${mcpBase}/sap-proxy` } : enrichedSapConfig;
      const csrfToken = await sapGetCsrfToken(effectiveCfg);
      const runResp = await sapApiRequest(effectiveCfg, `/sap/bc/adt/programs/programs/${programName}/executions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/vnd.sap.adt.programs.runs.newrun+xml', 'X-CSRF-Token': csrfToken },
        body: `<?xml version="1.0"?><programs:newRun xmlns:programs="http://www.sap.com/adt/programs"><programs:mode>foreground</programs:mode></programs:newRun>`,
      });
      const ok = runResp.ok || runResp.status === 200 || runResp.status === 201;
      const newSpecs = { ...manualSpecsRef.current, [obj.id]: { ...(manualSpecsRef.current[obj.id] ?? {}), runningScript: false, scriptExecuted: ok, runError: ok ? null : `SAP returned HTTP ${runResp.status} — run manually in SE38` } };
      setManualSpecs(newSpecs);
      saveSpecs(newSpecs);
    } catch (e) {
      const newSpecs = { ...manualSpecsRef.current, [obj.id]: { ...(manualSpecsRef.current[obj.id] ?? {}), runningScript: false, runError: e.message } };
      setManualSpecs(newSpecs);
      saveSpecs(newSpecs);
    }
  }

  async function handleCheckSap(actId) {
    if (!sapConfig?.host) return;
    const obj = objectMap[actId];
    if (!obj?.objectName) return;
    setActField(actId, { checking: true, checkResult: null });
    try {
      const src = await sapFetchSource(enrichedSapConfig, obj.objectType ?? 'program', obj.objectName);
      setActField(actId, { checking: false, checkResult: src ? { found: true, source: src } : { found: false } });
    } catch (e) {
      setActField(actId, { checking: false, checkResult: { found: false, error: e.message } });
    }
  }
  async function handleGenerateCode(act) {
    const obj = objectMap[act.id];
    if (!obj?.objectName) return;
    setActField(act.id, { generating: true });
    try {
      const existingSource = actState[act.id]?.checkResult?.source ?? '';
      const isModification = !!existingSource;
      const standards = resolveAbapStandards(settings, caseData.client_id, caseData.project_id, caseData.id);
      const standardsBlock = buildAbapStandardsPrompt(standards, obj.objectType ?? 'program', obj.objectName, act, caseData, transportReq, isModification);
      const feedbackBlock = implFeedback?.trim() ? `\n\nFEEDBACK FROM PREVIOUS RUNS (apply to this generation):\n${implFeedback.trim()}` : '';
      const prompt = `You are an SAP ABAP developer. ${isModification ? 'MODIFY' : 'CREATE'} ${obj.objectType ?? 'ABAP program'} code for SAP object ${obj.objectName}.

Activity: ${act.title}
Description: ${act.description ?? ''}
Case: ${caseData.title}
SAP Module: ${caseData.area_sap ?? 'general'}
${isModification ? `\nExisting source to MODIFY:\n\`\`\`abap\n${existingSource.slice(0, implNum(implPol, 'existing_source_chars', 0))}\n\`\`\`` : '\nThis is a NEW object — generate complete source.'}

${standardsBlock}${feedbackBlock}

Output ONLY the ABAP source code, no explanations. Follow the coding standards above exactly.`;
      const resp = await callClaude({ feature: 'sap_implementation', 
        model: implModel,
        system: 'You are an expert SAP ABAP developer. Output only clean, compilable ABAP source code. Follow all coding standards provided in the user message without exception.',
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        max_tokens: implNum(implPol, 'activity_code_max_tokens', 256),
        mcp_servers: await buildSapMcpConfig(sapConfig, sapConfig?.mcp_server_url?.trim() || ssCtx.settings['sap_mcp_server_url']),
      });
      const code = stripCodeFences(typeof resp === 'string' ? resp : (resp.content?.[0]?.text ?? ''));
      setActField(act.id, { generating: false, generatedCode: code });
    } catch (e) {
      setActField(act.id, { generating: false });
      alert('Code generation failed: ' + e.message);
    }
  }
  async function handleApplyToSap(act) {
    if (!sapConfig?.host || !autoImplEnabled) return;
    if (!implPerms.can('run_sap_implementation')) { alert('Your role is not allowed to run the SAP implementation.'); return; }
    const obj  = objectMap[act.id];
    const code = actState[act.id]?.generatedCode;
    if (!obj?.objectName || !code) return;
    setActField(act.id, { applying: true, applyLog: [`Connecting to SAP via /api/sap-proxy → ${sapConfig.host}…`] });
    const pushLog = msg => setActField(act.id, s => ({ applyLog: [...(s.applyLog ?? []), msg] }));
    const result = await sapWriteSourceDetail(enrichedSapConfig, obj.objectType ?? 'program', obj.objectName, code, transportReq || undefined, packageReq || undefined, undefined, { ...SAP_ADT_WRITE_POLICY_DEFAULTS, ...(ssCtx.settings['sap_adt_write_policy'] ?? {}), requirePackage: resolvePolicies(ssCtx.settings, caseValidationScope(caseData)).sap_require_package.mode === 'block' }, { ...SAP_ADT_CAPABILITIES_DEFAULTS, ...(ssCtx.settings['sap_adt_capabilities'] ?? {}) }, ssCtx.settings['sap_adt_object_map'] ?? {}, { ...implWriteOpts(ssCtx.settings, (n, why) => pushLog(`Write failed (${why}) — retry ${n}…`)), caseId: caseData.id, transportDescription: caseTransportDescription(caseData, ssCtx.settings) });
    if (result.ok && !transportReq && result.transport && (!result.transportSource || result.transportSource === 'created')) setTransportReq(result.transport);
    if (result.ok) {
      pushLog(`✓ Applied successfully (HTTP ${result.status})`);
      setActField(act.id, { applying: false, applied: true });
      recordCaseTransport(caseData.id, result.transport || transportReq, obj.objectName, obj.objectType);
      await updateActivity(act.id, { progress_pct: 100 });
      const cur = settings['sap_impl_log'] ?? {};
      const caseLog = cur[caseData.id] ?? [];
      await ssCtx.setSetting('sap_impl_log', {
        ...cur,
        [caseData.id]: [...caseLog, {
          activityId: act.id, activityTitle: act.title,
          objectName: obj.objectName, objectType: obj.objectType,
          appliedAt: new Date().toISOString(), transport: transportReq,
        }],
      });
    } else {
      const detail = result.status ? `HTTP ${result.status}` : result.error;
      const hint = result.status === 401 ? 'HTTP 401 — wrong username or password'
        : result.status === 403 ? (result.error || 'HTTP 403 — missing ADT authorization or CSRF token rejected')
        : result.status === 404 ? `HTTP 404 — object ${obj.objectName} does not exist in SAP yet`
        : result.error || (result.body ? `${detail}: ${result.body}` : detail);
      pushLog(`✗ ${hint}`);
      setActField(act.id, { applying: false, applyError: hint });
    }
  }
  async function handleApplyAll() {
    for (const act of implActivities) {
      const obj  = objectMap[act.id];
      const code = actState[act.id]?.generatedCode;
      if (obj?.objectName && code && !actState[act.id]?.applied) await handleApplyToSap(act);
    }
  }
  async function handleApplySelected() {
    for (const act of implActivities) {
      if (!checkedActIds.has(act.id)) continue;
      const obj  = objectMap[act.id];
      const code = actState[act.id]?.generatedCode;
      if (obj?.objectName && code && !actState[act.id]?.applied) await handleApplyToSap(act);
    }
  }
  function toggleActCheck(actId, e) {
    e.stopPropagation();
    setCheckedActIds(prev => { const n = new Set(prev); n.has(actId) ? n.delete(actId) : n.add(actId); return n; });
  }
  function toggleActCheckAll() {
    if (checkedActIds.size === implActivities.length) setCheckedActIds(new Set());
    else setCheckedActIds(new Set(implActivities.map(a => a.id)));
  }

  async function saveImplFeedback(text) {
    const cur = settings['sap_impl_feedback'] ?? {};
    await ssCtx.setSetting('sap_impl_feedback', { ...cur, [caseData.id]: text });
  }

  function buildRunRecord() {
    const objects = sortedActivities.map(act => {
      const obj = objectMap[act.id] ?? {};
      const as  = actState[act.id] ?? {};
      const isApplied = as.applied || implLog.some(l => l.activityId === act.id);
      return {
        activityId: act.id, activityTitle: act.title,
        objectName: obj.objectName, objectType: obj.objectType,
        status: isApplied ? 'done' : as.applyError ? 'error' : MANUAL_TYPES.has(obj.objectType ?? '') ? 'manual' : 'pending',
        error: as.applyError ?? null,
        appliedAt: isApplied ? (implLog.find(l => l.activityId === act.id)?.appliedAt ?? null) : null,
      };
    });
    return {
      runId: crypto.randomUUID(),
      runNumber: implRuns.length + 1,
      startedAt: new Date().toISOString(),
      feedback: implFeedback?.trim() || null,
      objects,
    };
  }

  async function saveRunRecord(record) {
    const cur = settings['sap_impl_runs'] ?? {};
    const caseRuns = cur[caseData.id] ?? [];
    await ssCtx.setSetting('sap_impl_runs', { ...cur, [caseData.id]: [...caseRuns, record] });
  }

  async function handleRunAgain() {
    await saveImplFeedback(implFeedback);
    const record = buildRunRecord();
    await saveRunRecord(record);
    // Reset non-applied actState
    const newActState = {};
    for (const act of implActivities) {
      const isApplied = actState[act.id]?.applied || implLog.some(l => l.activityId === act.id);
      if (isApplied) {
        newActState[act.id] = actState[act.id];
      } else {
        newActState[act.id] = { ...(actState[act.id] ?? {}), applying: false, applyError: null, generatedCode: null, generating: false, expanded: false };
      }
    }
    setActState(newActState);
    // Reset blueprint objects back to planned for non-done
    if (bpObjects.length > 0) {
      const newBpObjects = bpObjects.map(o => o.status === 'done' ? o : { ...o, status: 'planned', error: null, generatedCode: null });
      const cur = settings['sap_blueprint'] ?? {};
      await ssCtx.setSettingEntry('sap_blueprint', caseData.id, { ...(cur[caseData.id] ?? {}), objects: newBpObjects });
    }
    setImplStep(4);
  }

  async function handleMarkManualDone(actId) {
    const obj  = objectMap[actId];
    const act  = implActivities.find(a => a.id === actId);
    if (!obj?.objectName) return;
    setActField(actId, { applied: true, applying: false, applyError: null });
    const cur = settings['sap_impl_log'] ?? {};
    const caseLog = cur[caseData.id] ?? [];
    await ssCtx.setSetting('sap_impl_log', {
      ...cur,
      [caseData.id]: [...caseLog, {
        activityId: actId, activityTitle: act?.title ?? '',
        objectName: obj.objectName, objectType: obj.objectType,
        appliedAt: new Date().toISOString(), transport: transportReq,
        markedManual: true,
      }],
    });
    if (act) await updateActivity(actId, { progress_pct: 100 });
  }

  function handleResetObject(actId) {
    setActField(actId, { applied: false, applying: false, applyError: null, generatedCode: null });
  }
  async function handleGenerateManualSpec(obj) {
    const typeMeta = BP_TYPES[obj.type] ?? {};
    const transaction = OBJ_TRANSACTION[obj.type] ?? 'SE80';
    const _toolRule = configToolRule(obj, settings);
    const keyUserField = _toolRule?.kind === 'keyuser_field';
    const packageObj = _toolRule?.kind === 'package';
    const isConfig = obj.type === 'config' && !_toolRule;
    setManualSpecs(p => ({ ...p, [obj.id]: { ...(p[obj.id] ?? {}), generating: true } }));
    try {
      const prompt = packageObj
        ? `You are an SAP ABAP development consultant. Give the exact steps to create (or check, if the description says it exists) the following development package. A package is a repository object: it is created in ADT (New > ABAP Package) or SE21, never with SPRO or a customizing script.

Package object in the blueprint: ${obj.name}
Description: ${obj.description ?? 'No description provided'}
Package name configured in the pipeline: ${packageReq || '(not set)'}
SAP Module: ${caseData.area_sap ?? 'general'}
Case: ${caseData.title}

The real package name is the one in the description or the pipeline (a blueprint name like TRANSPORT_PKG_<name> only refers to it). Write in the language of the description. Plain text, no markdown, this structure:

PACKAGE: [name, short description, parent / super package, package type (development), software component, application component, transport layer — take them from the description; when it does not say, the software component and transport layer normally match the super package's: say to copy them from it (TDEVC of the super package: DLVUNIT, PDEVCLASS) and mark them "to confirm". Propose a short description (max 60 characters) from the description and case title.]

STEPS IN ADT:
[Numbered: New > ABAP Package, fields, then the transport request]

ALTERNATIVE IN SE21:
[Short numbered steps]

TRANSPORT:
[Workbench transport request (the case's request if there is one; names like V01 / C01 in the description are labels of the customer's procedure, not request numbers); the package must exist and be transportable before the case objects are created in it]

VERIFICATION:
[TDEVC entry of the package: DEVCLASS (name), PARENTCL (super package), DLVUNIT (software component), PDEVCLASS (transport layer — NOT the parent package), compared with the super package's; TADIR R3TR DEVC (DEVCLASS, SRCSYSTEM); the transport request entry in E071 (PGMID R3TR, OBJECT DEVC, OBJ_NAME = package). The platform's "Verify in SAP" reads them with read-only tools]

RISKS:
[Only the ones in the description]`
        : keyUserField
        ? `You are an SAP S/4HANA key-user extensibility consultant. Give the exact steps to put the following key-user custom field in place. It is created and maintained ONLY with the key-user apps (Custom Fields, Register Extensions for Transport / Configure Software Packages), never with SPRO, SE11, ADT or an ABAP report.

Custom field: ${obj.name}
Description: ${obj.description ?? 'No description provided'}
Target package: ${packageReq || '(not set in the pipeline)'}
SAP Module: ${caseData.area_sap ?? 'general'}
Case: ${caseData.title}

Write in the language of the description. Plain text, no markdown, this structure:

APP: [Custom Fields app (F1481) and, for the transport, the key-user transport app of this release]

STEPS IN THE CUSTOM FIELDS APP:
[Numbered: business context, label, identifier, type and length, then Publish. If the description says the field already exists, only the steps to change what the description asks (e.g. assign it to the transportable package) — do not recreate it.]

UI AND BUSINESS SCENARIOS:
[Which UIs / reports / business scenarios to enable, only if the description needs them]

TRANSPORT:
[How to move the field from a local package to the transportable package and assign it to the transport request, with the key-user transport app]

VERIFICATION:
[What to check afterwards; the platform's "Verify in SAP" reads the field (DD03L), its data element and its package with read-only tools]

RISKS:
[Only the ones in the description]`
        : isConfig
        ? `You are an SAP functional consultant. Provide the exact SPRO/IMG customizing instructions for the following configuration object.

Configuration Parameter: ${obj.name}
Description: ${obj.description ?? 'No description provided'}
SAP Module: ${caseData.area_sap ?? 'general'}
Project: ${caseData.title}

Respond in this exact structure (plain text, no markdown):

DIRECT T-CODE: [if a direct transaction exists besides SPRO, e.g. OX09, OBA7, OME9 — otherwise write "SPRO only"]

IMG PATH:
[Full customizing path, e.g.:
SPRO → Enterprise Structure → Definition → Materials Management → Maintain Storage Locations]

WHAT TO CONFIGURE:
[Numbered steps: field names, values to set, key fields to fill in]

TRANSPORT:
[Whether saving this parameter creates a customizing transport request, what type (client-specific / cross-client), and how to assign it to a transport]

VERIFICATION:
[How to confirm the configuration is active and correct]

NOTES:
[Any dependencies, activation steps, or client-specific vs. cross-client considerations]`

        : `You are an SAP functional/technical consultant. Provide clear, step-by-step instructions for manually creating the following SAP object.

Object Name: ${obj.name}
Object Type: ${typeMeta.label ?? obj.type} (${typeMeta.short ?? obj.type})
SAP Transaction: ${transaction}
Description: ${obj.description ?? 'No description provided'}
Case: ${caseData.title}
SAP Module: ${caseData.area_sap ?? 'general'}

Provide:
1. Which SAP transaction to open and menu path
2. Step-by-step field values / settings to configure
3. Any technical notes (activation, transport assignment, naming conventions)
4. How to verify the object was created correctly

Be concise and use numbered steps. Format as plain text, no markdown headers.`;

      const resp = await callClaude({ feature: 'sap_implementation', 
        model: genModel,
        system: isConfig
          ? 'You are an expert SAP functional consultant. Always provide the exact IMG customizing path and direct t-code when one exists. Be precise about field names and values.'
          : 'You are an expert SAP consultant. Provide concise, actionable step-by-step creation instructions for SAP objects.',
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        max_tokens: 1800,
      });
      const spec = typeof resp === 'string' ? resp : (resp.content?.[0]?.text ?? '');
      const newSpecs = { ...manualSpecsRef.current, [obj.id]: { ...(manualSpecsRef.current[obj.id] ?? {}), generating: false, spec } };
      setManualSpecs(newSpecs);
      saveSpecs(newSpecs);
    } catch (e) {
      setManualSpecs(p => ({ ...p, [obj.id]: { ...(p[obj.id] ?? {}), generating: false, error: e.message } }));
    }
  }
  async function handleGenerateAdtCode(obj) {
    const typeMeta = BP_TYPES[obj.type] ?? {};
    setManualSpecs(p => ({ ...p, [obj.id]: { ...(p[obj.id] ?? {}), generatingAdt: true } }));
    const prompts = {
      table: buildDdicSourcePrompt('table', obj, caseData),

      structure: buildDdicSourcePrompt('structure', obj, caseData),

      enhancement: `Generate the ABAP class skeleton for a BAdI implementation of enhancement ${obj.name} in SAP ADT.
Description: ${obj.description ?? ''}
Case: ${caseData.title} · SAP Module: ${caseData.area_sap ?? 'general'}
Include: CLASS DEFINITION with PUBLIC FINAL CREATE PUBLIC, the relevant interface, and stub METHOD implementations.
Output ONLY the ABAP source (CLASS DEFINITION ... CLASS IMPLEMENTATION ... ENDCLASS). No explanation.`,

      badi: `Generate the ABAP implementation class skeleton for BAdI ${obj.name} in SAP ADT (Eclipse).
Description: ${obj.description ?? ''}
Case: ${caseData.title} · SAP Module: ${caseData.area_sap ?? 'general'}
Include: CLASS DEFINITION with the BAdI interface, constructor, and stub method implementations.
Output ONLY the ABAP source (CLASS DEFINITION ... CLASS IMPLEMENTATION ... ENDCLASS). No explanation.`,
    };
    const prompt = prompts[obj.type] ?? `Generate ABAP source code for ${typeMeta.label ?? obj.type} object ${obj.name}.\nDescription: ${obj.description ?? ''}\nOutput ONLY the ABAP source.`;
    try {
      const resp = await callClaude({ feature: 'sap_implementation', 
        model: implModel,
        system: 'You are an expert SAP ABAP developer. Output only clean, compilable ABAP or CDS DDL source code. No markdown fences, no explanations.',
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        max_tokens: implNum(implPol, 'code_max_tokens', 256),
      });
      const adtCode = typeof resp === 'string' ? resp : (resp.content?.[0]?.text ?? '');
      const newSpecs = { ...manualSpecsRef.current, [obj.id]: { ...(manualSpecsRef.current[obj.id] ?? {}), generatingAdt: false, adtCode } };
      setManualSpecs(newSpecs);
      saveSpecs(newSpecs);
    } catch (e) {
      setManualSpecs(p => ({ ...p, [obj.id]: { ...(p[obj.id] ?? {}), generatingAdt: false, adtError: e.message } }));
    }
  }

  async function handleGenerateBcsetInfo(obj) {
    const _rule = configToolRule(obj, settings);
    if (_rule) { setManualSpecs(p => ({ ...p, [obj.id]: { ...(p[obj.id] ?? {}), bcsetError: _rule.note } })); return; }
    setManualSpecs(p => ({ ...p, [obj.id]: { ...(p[obj.id] ?? {}), generatingBcset: true } }));
    const sysLabel = bcsetSysType === 'ecc' ? 'SAP ECC 6.0'
      : bcsetSysType === 's4_onprem'        ? 'SAP S/4HANA On-Premise / Private Cloud Edition'
      :                                        'SAP S/4HANA Cloud Public Edition';

    const promptEccOnprem = `You are an SAP Best Practices expert for ${sysLabel}. For the following SAP customizing parameter, identify the relevant SAP Best Practices BCset(s) and provide activation guidance.

Configuration: ${obj.name}
Description: ${obj.description ?? 'No description provided'}
SAP Module: ${caseData.area_sap ?? 'general'}
Project: ${caseData.title}
Target System: ${sysLabel}

Respond in this exact structure (plain text, no markdown):

BCSET NAME(S):
[Exact SAP Best Practices BCset name(s) for ${sysLabel}, e.g. /SMB40/J_1BTXJUR_C — or "Not covered by standard BCsets" if none exist]

SCOPE ITEM / PACKAGE:
[The Best Practices scope item and package this BCset belongs to, e.g. "J45 – Accounts Payable" in package "SAP Best Practices for SAP S/4HANA"]

CUSTOMIZING TABLES AFFECTED:
[Main customizing tables this BCset writes to, e.g. T001, TVKO, T005]

ACTIVATION STEPS:
1. Go to SAP Best Practices Explorer (rapid.sap.com) → download the scope item if not installed
2. ${bcsetSysType === 'ecc' ? 'Run transaction /SMB/BBI or SPRO → Activate SAP Best Practices' : 'Run SPRO → SAP Reference IMG → Activate SAP Best Practices, or transaction /SMB/BBI'}
3. [Continue with exact SCPR20 steps: find BCset → activation mode → client assignment → execute]

ACTIVATION MODE:
[Client-specific (client-dependent) or Cross-client (client-independent), and what that means for transport]

PREREQUISITES:
[BCsets or configuration that must exist first]

TRANSPORT GENERATED:
[Transport type created on save and how to assign it]

IF NOT INSTALLED:
[How to obtain: download from rapid.sap.com → import via /SMB/BBI → or configure manually via SPRO as fallback]`;

    const promptCloud = `You are an SAP Best Practices expert for SAP S/4HANA Cloud Public Edition. For the following configuration parameter, provide the activation path using SAP Central Business Configuration (CBC) and the Configure Your Solution app.

Configuration: ${obj.name}
Description: ${obj.description ?? 'No description provided'}
SAP Module: ${caseData.area_sap ?? 'general'}
Project: ${caseData.title}

Respond in this exact structure (plain text, no markdown):

SCOPE ITEM:
[The SAP S/4HANA Cloud Best Practices scope item ID and name, e.g. "J45 – Accounts Payable" — this replaces BCsets in Cloud]

CBC ACTIVATION PATH:
[SAP Central Business Configuration steps: which product / solution scope to select, how to activate this process area]

CONFIGURE YOUR SOLUTION (Fiori):
[Steps in the "Configure Your Solution" Fiori app — which configuration activity covers this parameter, the activity path, and what values to set]

MANAGED CONFIGURATION:
[Whether SAP manages this setting centrally (customer cannot change) or it is customer-configurable]

TRANSPORT / CHANGE MANAGEMENT:
[How changes are tracked in S/4HANA Cloud — Change Management app, transport to Production via 3-system landscape or 2-system landscape]

LIMITATIONS vs ON-PREM:
[What cannot be changed in S/4HANA Cloud that would be configurable on-premise — important for fit-gap analysis]

FALLBACK:
[If the parameter is not configurable via CBC, what extensibility option exists: key user extensibility, partner extensibility, or SAP support request]`;

    try {
      const prompt = bcsetSysType === 's4_cloud' ? promptCloud : promptEccOnprem;
      const system = bcsetSysType === 's4_cloud'
        ? 'You are an expert SAP S/4HANA Cloud consultant. Focus on CBC, Configure Your Solution, and the cloud activation model. Be precise about what is and is not customer-configurable.'
        : 'You are an expert SAP Best Practices consultant. Always provide exact BCset names. If a BCset does not exist for this configuration, say so clearly and explain the manual SPRO alternative.';

      const resp = await callClaude({ feature: 'sap_implementation', 
        model: genModel,
        system,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        max_tokens: 1800,
      });
      const bcsetInfo = typeof resp === 'string' ? resp : (resp.content?.[0]?.text ?? '');
      const newSpecs = { ...manualSpecsRef.current, [obj.id]: { ...(manualSpecsRef.current[obj.id] ?? {}), generatingBcset: false, bcsetInfo } };
      setManualSpecs(newSpecs);
      saveSpecs(newSpecs);
    } catch (e) {
      setManualSpecs(p => ({ ...p, [obj.id]: { ...(p[obj.id] ?? {}), generatingBcset: false, bcsetError: e.message } }));
    }
  }

  // ── Derived data ────────────────────────────────────────
  const implLog      = (settings['sap_impl_log'] ?? {})[caseData.id] ?? [];
  const implRuns     = (settings['sap_impl_runs'] ?? {})[caseData.id] ?? [];
  const appliedCount = implLog.length;
  const totalCount   = implActivities.length;
  const [implFeedback, setImplFeedback] = useState(() => (settings['sap_impl_feedback'] ?? {})[caseData.id] ?? '');

  // Blueprint canvas objects (primary source for Sequence step)
  const bpObjects = (settings['sap_blueprint'] ?? {})[caseData.id]?.objects ?? [];
  const bpSorted  = bpObjects.length > 0 ? topoSort(bpObjects) : [];

  // Activity-based objects (for Run step)
  const sortedActivities = [...implActivities]
    .filter(a => objectMap[a.id]?.objectName)
    .sort((a, b) => {
      const ta = TYPE_PRIORITY[objectMap[a.id]?.objectType ?? 'other'] ?? 7;
      const tb = TYPE_PRIORITY[objectMap[b.id]?.objectType ?? 'other'] ?? 7;
      return ta - tb;
    });
  const unassignedActivities = implActivities.filter(a => !objectMap[a.id]?.objectName);
  const manualCount = bpSorted.length > 0
    ? bpSorted.filter(o => !(o.aiCapable ?? BP_TYPES[o.type]?.ai ?? true)).length
    : sortedActivities.filter(a => MANUAL_TYPES.has(objectMap[a.id]?.objectType ?? '')).length;
  // Run / Results / Logs follow the blueprint objects when the case has them (the canvas
  // above writes each object's SAP outcome there); activities are the fallback.
  const useBp        = bpSorted.length > 0;
  const bpIsAi       = o => (o.aiCapable ?? BP_TYPES[o.type]?.ai ?? true);
  // Objects excluded from the implementation (skipped / cleanup of the case) do not count as "remaining".
  const bpActive     = bpSorted.filter(o => o.status !== 'skipped' && !o.obsolete);
  const bpDone       = bpActive.filter(o => o.status === 'done');
  const bpPendAuto   = bpActive.filter(o => o.status !== 'done' && (o.aiCapable ?? BP_TYPES[o.type]?.ai ?? true));
  const bpPendManual = bpActive.filter(o => !(o.aiCapable ?? BP_TYPES[o.type]?.ai ?? true) && o.sapVerify?.result !== 'ok');
  const bpWritten    = bpSorted.filter(o => ['done', 'inactive', 'unverified'].includes(o.status));
  const bpErrors     = bpSorted.filter(o => o.status === 'error');
  const bpLastAt     = bpSorted.map(o => o.appliedAt).filter(Boolean).sort().pop() ?? null;
  const bpTransports = [...new Set(bpSorted.map(o => o.appliedTransport).filter(Boolean))];
  const [bpRunSignal, setBpRunSignal] = useState(null);
  const [rerunPick, setRerunPick] = useState(null); // null = default (objects not done yet)
  const bpExcluded = o => o.status === 'skipped' || !!o.obsolete;
  const rerunIds = (rerunPick ?? bpSorted.filter(o => o.status !== 'done' && bpIsAi(o)).map(o => o.id)).filter(id => !bpExcluded(bpSorted.find(o => o.id === id) ?? {}));
  async function handleBpRunAgain() {
    if (!rerunIds.length) return;
    await saveImplFeedback(implFeedback);
    setBpRunSignal({ ids: rerunIds, reset: true, feedback: implFeedback, nonce: Date.now() });
    setRerunPick(null);
    setImplStep(4);
  }
  const BP_STATUS_LABEL = { planned: 'Planned', generating: 'Generating', generated: 'Code ready', applying: 'Applying',
    inactive: 'Not active', unverified: 'Unverified', done: 'Done', error: 'Error', blocked: 'Blocked', manual: 'Manual', skipped: 'Skipped',
    removed: L('Removed (cleanup)', 'Eliminado (limpieza)'), to_remove: L('To remove (cleanup)', 'Por eliminar (limpieza)') };
  const BP_STATUS_DARK = {
    removed: 'bg-gray-100 dark:bg-gray-800 border-gray-400/50 text-gray-600 dark:text-gray-300', to_remove: 'bg-amber-50 dark:bg-amber-900/40 border-amber-500/50 text-amber-700 dark:text-amber-300',
    done: 'bg-green-50 dark:bg-green-900/50 border-green-500/50 text-green-700 dark:text-green-300', error: 'bg-red-50 dark:bg-red-900/50 border-red-500/50 text-red-700 dark:text-red-300',
    inactive: 'bg-orange-50 dark:bg-orange-900/40 border-orange-500/50 text-orange-700 dark:text-orange-300', unverified: 'bg-purple-50 dark:bg-purple-900/40 border-purple-500/50 text-purple-700 dark:text-purple-300',
    applying: 'bg-amber-50 dark:bg-amber-900/40 border-amber-500/50 text-amber-700 dark:text-amber-300', generating: 'bg-blue-50 dark:bg-blue-900/40 border-blue-500/50 text-blue-700 dark:text-blue-300',
    generated: 'bg-teal-50 dark:bg-teal-900/40 border-teal-500/50 text-teal-700 dark:text-teal-300', manual: 'bg-amber-50 dark:bg-amber-900/50 border-amber-500/50 text-amber-700 dark:text-amber-300',
  };
  const BpObjectRow = stableComp('BpObjectRow', ({ o, showTime = false }) => {
    const st = bpShownStatus(o) ?? 'planned';
    return (
      <div className={`flex items-center gap-2 px-3 py-2 rounded-lg border ${
        st === 'done' ? 'border-green-500/30 bg-green-500/10' : st === 'error' ? 'border-red-500/30 bg-red-500/10'
        : ['inactive', 'unverified'].includes(st) ? 'border-orange-500/30 bg-orange-500/10' : 'border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5'}`}>
        <span className="font-mono text-xs font-semibold text-gray-900 dark:text-white flex-shrink-0 truncate max-w-[170px]">{o.name}</span>
        <span className="text-[10px] text-gray-500 dark:text-white/40 flex-shrink-0">{BP_TYPES[o.type]?.label ?? o.type}</span>
        <span className="text-xs text-gray-500 dark:text-white/40 truncate flex-1" title={o.error || o.appliedNote || ''}>
          {o.error ? <span className="text-red-600 dark:text-red-400">{o.error}</span>
            : o.appliedTransport ? `${o.appliedPackage ? o.appliedPackage + ' · ' : ''}${o.appliedTransport}` : ''}
        </span>
        {showTime && o.appliedAt && <span className="text-[10px] text-gray-500 dark:text-white/30 flex-shrink-0">{new Date(o.appliedAt).toLocaleString()}</span>}
        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border flex-shrink-0 ${BP_STATUS_DARK[st] ?? 'bg-gray-100 dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-400'}`}>
          {BP_STATUS_LABEL[st] ?? st}
        </span>
      </div>
    );
  });

  const autoCount = bpSorted.length > 0
    ? bpSorted.filter(o => (o.aiCapable ?? BP_TYPES[o.type]?.ai ?? true)).length
    : sortedActivities.length - manualCount;

  // ── Pipeline stepper ────────────────────────────────────
  const PIPELINE_STEPS = [
    { label: 'Setup',    icon: <Settings size={13} /> },
    { label: 'Sequence', icon: <LayoutGrid size={13} /> },
    { label: 'Review',   icon: <Eye size={13} /> },
    { label: 'Run',      icon: <Play size={13} /> },
    { label: 'Results',  icon: <CheckCircle2 size={13} /> },
    { label: 'Logs',     icon: <FileText size={13} /> },
    { label: 'Tech tests', icon: <ListChecks size={13} /> },
  ];

  const PipelineStepper = stableComp('PipelineStepper', () => (
    <div className="bg-gray-100 dark:bg-gray-900/60 rounded-2xl border border-gray-200 dark:border-white/10 shadow-sm px-4 py-3">
      <div className="flex items-start overflow-x-auto gap-0 pb-0.5">
        {PIPELINE_STEPS.map((s, i) => {
          const n = i + 1;
          const isActive = implStep === n;
          const isDone   = implStep > n;
          return (
            <button key={n} onClick={() => setImplStep(n)}
              className="flex flex-col items-center flex-1 min-w-[52px] relative">
              {i > 0 && (
                <div className={`absolute top-[15px] right-1/2 w-full h-0.5 ${isDone ? 'bg-blue-500' : 'bg-gray-300 dark:bg-white/15'}`} />
              )}
              <div className={`w-[30px] h-[30px] rounded-full border-2 flex items-center justify-center relative z-10 transition-all
                ${isActive ? 'border-blue-500 bg-blue-500/20 text-blue-500'
                : isDone   ? 'border-green-500 bg-green-500/20 text-green-500'
                           : 'border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-400 dark:text-white/30'}`}>
                {isDone ? <Check size={12} /> : s.icon}
              </div>
              <span className={`text-[9px] font-bold mt-1 uppercase tracking-wider
                ${isActive ? 'text-blue-600 dark:text-blue-400' : isDone ? 'text-green-700 dark:text-green-400' : 'text-gray-500 dark:text-white/30'}`}>
                {s.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  ));

  // ── Toggle row helper ───────────────────────────────────
  const ToggleRow = stableComp('ToggleRow', ({ label, desc, value, onChange }) => (
    <div className="flex items-center justify-between p-3 bg-gray-50 dark:bg-white/5 rounded-xl border border-gray-200 dark:border-white/10 cursor-pointer"
      onClick={() => onChange(!value)}>
      <div>
        <p className="text-sm font-medium text-gray-900 dark:text-white">{label}</p>
        {desc && <p className="text-xs text-gray-500 dark:text-white/40 mt-0.5">{desc}</p>}
      </div>
      <div className={`w-9 h-5 rounded-full relative transition-colors flex-shrink-0 ${value ? 'bg-blue-500' : 'bg-gray-300 dark:bg-white/20'}`}>
        <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow-sm transition-all ${value ? 'left-[18px]' : 'left-0.5'}`} />
      </div>
    </div>
  ));

  // ── Activity card (used in both Sequence and Run steps) ──
  const ActivityCard = stableComp('ActivityCard', ({ act, seqNum, showControls = false }) => {
    const obj = objectMap[act.id] ?? {};
    const as  = actState[act.id] ?? {};
    const isApplied  = as.applied || implLog.some(l => l.activityId === act.id);
    const isManual   = MANUAL_TYPES.has(obj.objectType ?? '');
    const transaction = OBJ_TRANSACTION[obj.objectType ?? ''] ?? 'SE80';
    const checkRes   = as.checkResult;

    return (
      <div className={`rounded-xl border transition-all ${
        isApplied  ? 'border-green-200 bg-green-50/50' :
        isManual   ? 'border-amber-200 bg-amber-50/30' :
                     'border-gray-100 bg-white'
      }`}>
        <div className="px-4 py-3 flex items-center gap-3 cursor-pointer"
          onClick={() => setActField(act.id, { expanded: !as.expanded })}>
          {/* Status dot */}
          <div className={`w-2 h-2 rounded-full flex-shrink-0 ${
            isApplied   ? 'bg-green-500' :
            as.applying ? 'bg-amber-400 animate-pulse' :
            isManual    ? 'bg-amber-400' :
                          'bg-gray-300'
          }`} />
          {/* Seq number */}
          {seqNum != null && (
            <span className="w-5 h-5 rounded flex items-center justify-center text-[10px] font-bold bg-gray-100 text-gray-500 flex-shrink-0 font-mono">
              {seqNum}
            </span>
          )}
          {/* Name + badges */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              {obj.objectName
                ? <span className="font-mono text-xs font-semibold text-gray-800">{obj.objectName}</span>
                : <span className="text-xs text-gray-400 italic">{act.title}</span>}
              {obj.objectName && (
                <span className="text-xs text-gray-500 truncate">{act.title}</span>
              )}
            </div>
            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
              {obj.objectType && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-600">
                  {t(SAP_OBJECT_TYPES.find(o => o.value === obj.objectType)?.labelKey ?? '') || obj.objectType}
                </span>
              )}
              {isManual
                ? <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">{transaction}</span>
                : obj.objectName && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-green-50 text-green-700">Auto</span>}
              {isApplied && <span className="text-[10px] font-bold text-green-600 flex items-center gap-0.5"><CheckCircle2 size={9} />Applied</span>}
            </div>
          </div>
          <ChevronRight size={13} className={`text-gray-300 flex-shrink-0 transition-transform ${as.expanded ? 'rotate-90' : ''}`} />
        </div>

        {as.expanded && (
          <div className="border-t border-gray-100 p-4 space-y-3">
            {/* Object type + name */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">{t('sap.impl_object_type')}</label>
                <select value={obj.objectType ?? 'program'}
                  onChange={e => setObjectField(act.id, 'objectType', e.target.value)}
                  className="w-full border border-gray-200 rounded-lg px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-400">
                  {SAP_OBJECT_TYPES.map(ot => <option key={ot.value} value={ot.value}>{t(ot.labelKey)}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">{t('sap.impl_object_name')}</label>
                <input value={obj.objectName ?? ''}
                  onChange={e => setObjectField(act.id, 'objectName', e.target.value.toUpperCase())}
                  placeholder="ZOBJ_NAME"
                  className="w-full border border-gray-200 rounded-lg px-2.5 py-1.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-400" />
              </div>
            </div>
            {/* Actions */}
            <div className="flex items-center gap-2 flex-wrap">
              <button onClick={() => handleCheckSap(act.id)}
                disabled={as.checking || !obj.objectName}
                className="px-3 py-1.5 text-xs font-semibold border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-50 transition-colors">
                {as.checking ? t('sap.impl_checking') : t('sap.impl_check_sap')}
              </button>
              {checkRes && (
                checkRes.found
                  ? <span className="text-xs text-blue-600 font-medium flex items-center gap-1"><CheckCircle2 size={10} />{t('sap.impl_found')}</span>
                  : <span className="text-xs text-gray-400 flex items-center gap-1"><XCircle size={10} />{t('sap.impl_not_found')}</span>
              )}
              <button onClick={() => handleGenerateCode(act)}
                disabled={as.generating || !obj.objectName}
                className="px-3 py-1.5 text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 transition-colors">
                {as.generating ? t('sap.impl_generating') : t('sap.impl_gen_code')}
              </button>
              {autoImplEnabled && as.generatedCode && (
                <button onClick={() => handleApplyToSap(act)}
                  disabled={as.applying || isApplied}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg disabled:opacity-50 transition-colors
                    ${isApplied ? 'bg-green-100 text-green-700' : 'bg-amber-500 hover:bg-amber-600 text-white'}`}>
                  {as.applying ? t('sap.impl_applying') : isApplied ? t('sap.impl_applied') : t('sap.impl_apply')}
                </button>
              )}
            </div>
            {/* Apply log */}
            {as.applyLog?.length > 0 && (
              <div className="rounded-lg bg-gray-950 p-3 space-y-1">
                {as.applyLog.map((msg, i) => (
                  <p key={i} className={`text-xs font-mono leading-snug
                    ${msg.startsWith('✓') ? 'text-green-600 dark:text-green-400' : msg.startsWith('✗') ? 'text-red-600 dark:text-red-400' : 'text-gray-400'}`}>{msg}</p>
                ))}
              </div>
            )}
            {/* Existing source */}
            {checkRes?.found && checkRes.source && (
              <div>
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2 flex items-center gap-1">
                  <Eye size={10} />{t('sap.live_existing_source')}
                </p>
                <pre className="bg-gray-900 text-green-300 text-xs rounded-lg p-3 overflow-x-auto max-h-44 leading-relaxed">
                  {checkRes.source.slice(0, 2000)}
                </pre>
              </div>
            )}
            {/* Generated code */}
            {as.generatedCode && (
              <div>
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2 flex items-center gap-1">
                  <Code2 size={10} />Generated ABAP
                </p>
                <textarea value={as.generatedCode}
                  onChange={e => setActField(act.id, { generatedCode: e.target.value })}
                  className="w-full bg-gray-900 text-green-300 text-xs rounded-lg p-3 font-mono leading-relaxed h-56 focus:outline-none focus:ring-2 focus:ring-blue-400 resize-y" />
              </div>
            )}
          </div>
        )}
      </div>
    );
  });

  // ── No config guard ─────────────────────────────────────
  if (!sapConfig?.host) {
    return (
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-10 text-center space-y-2">
        <Code2 size={36} className="text-gray-400 mx-auto" />
        <p className="text-sm font-semibold text-gray-700">{t('sap.impl_no_config')}</p>
        <p className="text-xs text-gray-400">{t('sap.impl_configure')}</p>
      </div>
    );
  }

  // ── Panel shell ─────────────────────────────────────────
  // Defined at module level: a component created inside render is a new type on every
  // keystroke, which remounts the panel and makes text inputs lose the cursor.
  const Panel = ImplPanel;

  const StepNav = stableComp('StepNav', ({ prev, next, prevLabel = '← Back', nextLabel = 'Continue →' }) => (
    <div className="flex gap-2 pt-2">
      {prev && <button onClick={() => setImplStep(prev)} className="px-4 py-2 text-xs font-semibold border border-gray-300 dark:border-white/15 rounded-lg hover:bg-gray-50 dark:hover:bg-white/5 text-gray-600 dark:text-white/60 transition-colors">{prevLabel}</button>}
      {next && <button onClick={async () => {
        await Promise.all([saveTransport(transportReq), savePackage(packageReq)]);
        setImplStep(next);
      }} className="px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors">{nextLabel}</button>}
    </div>
  ));

  const SectionLabel = ImplSectionLabel;

  // ── Render ──────────────────────────────────────────────
  return (
    <div className="space-y-4">
      {/* Blueprint canvas stays on top */}
      <SapBlueprintCanvas
        caseData={caseData} auth={auth} activities={implActivities}
        sapConfig={enrichedSapConfig} autoImplEnabled={autoImplEnabled} environments={sapEnvironments} enrichEnv={enrichWithVpn} contextEnvId={sapCaseEnvMap[caseData.id] ?? sapProjectEnvMap[caseData.project_id] ?? null}
        genModel={genModel} transportReq={transportReq} packageReq={packageReq} ssCtx={ssCtx}
        onTransportCreated={tr => { if (tr && !transportReq) setTransportReq(tr); }}
        runSignal={bpRunSignal}
        existingSlot={existingSlot}
        checklistSlots={checklistSlots}
        configOps={{
          manualSpecs, setManualSpecs, saveSpecs,
          bcsetSysType, setBcsetSysType,
          onGenerateSpro:           handleGenerateManualSpec,
          onGenerateBcset:          handleGenerateBcsetInfo,
          onGenerateConfigScript:   handleGenerateConfigScript,
          onApplyConfigScript:      handleApplyConfigScript,
          onRunConfigScript:        handleRunConfigScript,
          onGenerateCreationGuide:  handleGenerateManualSpec,
          onGenerateAdtCode:        handleGenerateAdtCode,
        }}
      />

      {/* Pipeline stepper */}
      <PipelineStepper />

      {/* ── STEP 1: Setup ─────────────────────────────── */}
      {implStep === 1 && (
        <Panel icon={<Settings size={15} />} title={L('Setup & Parameters', 'Configuración y parámetros')} sub={L('Connection, environment and execution options', 'Conexión, ambiente y opciones de ejecución')}>

          <SectionLabel>{L('SAP Connection', 'Conexión SAP')}</SectionLabel>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {sapEnvironments.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-gray-600 dark:text-white/50 mb-1">{t('sap.case_env_label')}</label>
                <div className="flex gap-2 items-center">
                  <select value={sapCaseImplEnvMap[caseData.id] ?? ''} onChange={e => saveCaseEnv(e.target.value)}
                    className="flex-1 border border-gray-200 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-400">
                    <option value="">{t('sap.impl_env_inherit').replace('{n}', specEnvName)}</option>
                    {sapEnvironments.map(env => {
                      const meta = SAP_ENV_TYPE_META[env.envType] ?? SAP_ENV_TYPE_META.dev;
                      return <option key={env.id} value={env.id}>{env.name} ({meta.label})</option>;
                    })}
                  </select>
                  {sapConfig && (
                    <span className={`text-[10px] font-bold px-2 py-1 rounded-full whitespace-nowrap ${(SAP_ENV_TYPE_META[sapConfig.envType] ?? SAP_ENV_TYPE_META.dev).color}`}>
                      {sapConfig.name}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-gray-400 dark:text-white/35 mt-1">{t('sap.impl_env_hint')}</p>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-gray-600 dark:text-white/50 mb-1">{L('SAP Package', 'Paquete SAP')}</label>
              <input value={packageReq}
                onChange={e => setPackageReq(e.target.value)}
                onBlur={() => savePackage(packageReq)}
                placeholder={L('e.g. ZDEV or $TMP', 'p. ej. ZDEV o $TMP')}
                className="w-full border border-gray-200 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-white/25 focus:outline-none focus:ring-2 focus:ring-blue-400 font-mono" />
              {packageFromSpec && packageReq === packageFromSpec && (
                <p className="text-[11px] text-gray-400 dark:text-white/35 mt-1">{t('sap.pkg_from_spec')}</p>
              )}
            </div>
          </div>

          {/* Transport request and its description on one row: a narrow request field, a wide description */}
          <div className="grid grid-cols-1 sm:grid-cols-[12rem_1fr] gap-3 mt-3">
            <div>
              <label className="block text-xs font-medium text-gray-600 dark:text-white/50 mb-1">{t('sap.transport_req')}</label>
              <input value={transportReq}
                onChange={e => setTransportReq(e.target.value)}
                onBlur={() => saveTransport(transportReq)}
                placeholder={t('sap.ph_transport_req')}
                className="w-full border border-gray-200 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-white/25 focus:outline-none focus:ring-2 focus:ring-blue-400 font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 dark:text-white/50 mb-1">{t('sap.tr_desc_label')}</label>
              <input value={trDesc} maxLength={60}
                onChange={e => setTrDesc(e.target.value)}
                onBlur={() => { const cur = (typeof (settings['sap_impl_tr_desc'] ?? {})[caseData.id] === 'string' ? (settings['sap_impl_tr_desc'] ?? {})[caseData.id] : (settings['sap_impl_tr_desc'] ?? {})[caseData.id]?.text) ?? ''; if (trDesc.trim() !== cur) saveTrDesc(trDesc); }}
                placeholder={templateTransportDescription(caseData, settings)}
                className="w-full border border-gray-200 dark:border-white/15 rounded-lg px-2.5 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-white/25 focus:outline-none focus:ring-2 focus:ring-blue-400" />
              <p className="text-[11px] text-gray-400 dark:text-white/35 mt-1">
                {trDescSource === 'spec' ? t('sap.tr_desc_from_spec') : trDescSource === 'case' ? t('sap.tr_desc_from_case') : t('sap.tr_desc_default')}
                {' '}({trDesc.length || templateTransportDescription(caseData, settings).length}/60)
              </p>
            </div>
          </div>

          <SectionLabel>{L('Notifications', 'Notificaciones')}</SectionLabel>
          <div className="space-y-2">
            <ToggleRow label="Notify Reviewer on Complete" desc="Email the case's blueprint reviewer (and notify the managers) with the result when an implementation run finishes" value={notifyOnComplete} onChange={setNotifyOnComplete} />
          </div>

          <SectionLabel>{L('ABAP Standards', 'Estándares ABAP')}</SectionLabel>
          <AbapStandardsPanel level="case" entityId={caseData.id} clientId={caseData.client_id} projectId={caseData.project_id} auth={auth} />

          <StepNav next={2} nextLabel="Save & Continue →" />
        </Panel>
      )}

      {/* ── STEP 2: Sequence Map ───────────────────────── */}
      {implStep === 2 && (() => {
        // Use blueprint canvas objects if available; fall back to activity-assigned objects
        const seqObjects = bpSorted.length > 0 ? bpSorted : sortedActivities.map(a => ({
          id: a.id,
          name: objectMap[a.id].objectName,
          type: objectMap[a.id].objectType ?? 'program',
          description: a.title,
          aiCapable: !(MANUAL_TYPES.has(objectMap[a.id].objectType ?? '')),
          dependsOn: [],
          status: actState[a.id]?.applied || implLog.some(l => l.activityId === a.id) ? 'done' : 'planned',
        }));
        const seqManual = seqObjects.filter(o => !(o.aiCapable ?? BP_TYPES[o.type]?.ai ?? true));
        const seqAuto   = seqObjects.filter(o =>  (o.aiCapable ?? BP_TYPES[o.type]?.ai ?? true));
        const nameById  = Object.fromEntries(bpSorted.map(o => [o.id, o.name]));

        return (
          <Panel icon={<LayoutGrid size={15} />} title="Object Sequence Map"
            sub={`${seqObjects.length} objects · ${seqManual.length} manual · ${seqAuto.length} auto · dependency order`}>

            {seqObjects.length === 0 ? (
              <div className="text-center py-8">
                <Code2 size={28} className="text-gray-300 mx-auto mb-2" />
                <p className="text-sm text-gray-400">No objects in blueprint yet.</p>
                <p className="text-xs text-gray-300 mt-1">Add objects in the <strong>Blueprint Canvas</strong> above, or go to <strong>Run</strong> and assign SAP object names to activities.</p>
              </div>
            ) : (
              <>
                {seqManual.length > 0 && (
                  <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-sm text-amber-700 dark:text-amber-300">
                    <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
                    <span>Objects marked <strong>Manual</strong> must be created in SAP first. Auto objects that depend on them will wait until you verify creation in the Run step.</span>
                  </div>
                )}

                {seqManual.length > 0 && (
                  <>
                    <SectionLabel>Phase 1 — Manual (create in SAP before running)</SectionLabel>
                    <div className="space-y-2">
                      {seqManual.map((obj, i) => {
                        const bpType    = BP_TYPES[obj.type] ?? {};
                        const deps      = (obj.dependsOn ?? []).map(id => nameById[id] ?? id).filter(Boolean);
                        const tx        = OBJ_TRANSACTION[obj.type] ?? 'SE80';
                        const isOpen    = expandedManual.has(obj.id);
                        const specState = manualSpecs[obj.id] ?? {};
                        const toggleOpen = () => setExpandedManual(p => { const n = new Set(p); n.has(obj.id) ? n.delete(obj.id) : n.add(obj.id); return n; });
                        return (
                          <div key={obj.id} className="rounded-xl border border-amber-500/40 bg-amber-500/10 overflow-hidden">
                            <div className="flex items-center gap-3 px-3 py-2.5 cursor-pointer" onClick={toggleOpen}>
                              <span className="w-5 h-5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center font-mono flex-shrink-0">{i + 1}</span>
                              <div className="flex-1 min-w-0">
                                <div className="font-mono text-sm font-semibold text-gray-900 dark:text-white truncate">{obj.name}</div>
                                {obj.description && <div className="text-xs text-gray-600 dark:text-white/50 truncate">{obj.description}</div>}
                                {deps.length > 0 && <div className="text-[10px] text-amber-600 dark:text-amber-400 mt-0.5">← requires: {deps.join(', ')}</div>}
                              </div>
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 flex-shrink-0">{bpType.label ?? obj.type}</span>
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-700 text-amber-300 flex-shrink-0 font-mono">{tx}</span>
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 flex-shrink-0">Manual</span>
                              {obj.status === 'done' && <CheckCircle2 size={13} className="text-green-600 dark:text-green-400 flex-shrink-0" />}
                              <span className="text-gray-500 dark:text-white/30 flex-shrink-0">{isOpen ? '▲' : '▼'}</span>
                            </div>
                            {isOpen && (() => {
                              const canAdt = ADT_CODE_TYPES.has(obj.type);
                              // Config objects: lightweight status — full detail lives in the Blueprint canvas panel
                              if (obj.type === 'config') {
                                return (
                                  <div className="border-t border-amber-500/20 px-3 py-3">
                                    <div className="flex items-center gap-1.5 flex-wrap mb-2.5">
                                      {[
                                        { label: 'SPRO Guide', ready: !!specState.spec },
                                        { label: 'BCset',      ready: !!specState.bcsetInfo },
                                        { label: 'Script',     ready: !!specState.configScript },
                                        { label: 'Executed',   ready: !!specState.scriptExecuted },
                                      ].map(({ label, ready }) => (
                                        <span key={label} className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border
                                          ${ready
                                            ? 'bg-green-500/15 border-green-500/30 text-green-600 dark:text-green-400'
                                            : 'bg-gray-50 dark:bg-white/5 border-gray-200 dark:border-white/10 text-gray-400 dark:text-white/25'}`}>
                                          {ready ? <CheckCircle2 size={9} /> : <span className="w-2 h-2 rounded-full border border-current inline-block" />}
                                          {label}
                                        </span>
                                      ))}
                                    </div>
                                    <p className="text-[10px] text-gray-500 dark:text-white/30 leading-relaxed">
                                      Click this object in the <strong className="text-gray-600 dark:text-white/50">Blueprint canvas</strong> to view and generate the SPRO Guide, BCset, and Auto Config details.
                                    </p>
                                  </div>
                                );
                              }
                              // Non-config manual objects: status badges — full detail lives in the Blueprint canvas panel
                              return (
                                <div className="border-t border-amber-500/20 px-3 py-3">
                                  <div className="flex items-center gap-1.5 flex-wrap mb-2.5">
                                    {[
                                      { label: 'Creation Guide', ready: !!specState.spec },
                                      ...(canAdt ? [{ label: 'ADT Code', ready: !!specState.adtCode }] : []),
                                    ].map(({ label, ready }) => (
                                      <span key={label} className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border
                                        ${ready
                                          ? 'bg-green-500/15 border-green-500/30 text-green-600 dark:text-green-400'
                                          : 'bg-gray-50 dark:bg-white/5 border-gray-200 dark:border-white/10 text-gray-400 dark:text-white/25'}`}>
                                        {ready ? <CheckCircle2 size={9} /> : <span className="w-2 h-2 rounded-full border border-current inline-block" />}
                                        {label}
                                      </span>
                                    ))}
                                  </div>
                                  <p className="text-[10px] text-gray-500 dark:text-white/30 leading-relaxed">
                                    Click this object in the <strong className="text-gray-600 dark:text-white/50">Blueprint canvas</strong> to generate the Creation Guide{canAdt ? ' and ADT Code' : ''}.
                                  </p>
                                </div>
                              );
                            })()}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                {seqAuto.length > 0 && (
                  <>
                    <SectionLabel>Phase {seqManual.length > 0 ? '2' : '1'} — Auto (implemented via ADT)</SectionLabel>
                    <div className="space-y-2">
                      {seqAuto.map((obj, i) => {
                        const bpType    = BP_TYPES[obj.type] ?? {};
                        const deps      = (obj.dependsOn ?? []).map(id => nameById[id] ?? id).filter(Boolean);
                        const seq       = seqManual.length + i + 1;
                        const isOpen    = expandedAuto.has(obj.id);
                        const toggleOpen = () => setExpandedAuto(p => { const n = new Set(p); n.has(obj.id) ? n.delete(obj.id) : n.add(obj.id); return n; });
                        const statusColor = obj.status === 'done'      ? 'text-green-600 dark:text-green-400'
                                          : obj.status === 'error'     ? 'text-red-600 dark:text-red-400'
                                          : obj.status === 'inactive'  ? 'text-orange-700 dark:text-orange-300'
                                          : obj.status === 'unverified'? 'text-purple-700 dark:text-purple-300'
                                          : obj.status === 'applying'  ? 'text-blue-700 dark:text-blue-300'
                                          : obj.status === 'generating'? 'text-amber-700 dark:text-amber-300'
                                          : 'text-gray-500 dark:text-white/30';
                        return (
                          <div key={obj.id} className="rounded-xl border border-blue-500/30 bg-blue-500/10 overflow-hidden">
                            <div className="flex items-center gap-3 px-3 py-2.5 cursor-pointer" onClick={toggleOpen}>
                              <span className="w-5 h-5 rounded text-[10px] font-bold bg-blue-500/20 text-blue-700 dark:text-blue-300 flex items-center justify-center font-mono flex-shrink-0">{seq}</span>
                              <div className="flex-1 min-w-0">
                                <div className="font-mono text-sm font-semibold text-gray-900 dark:text-white truncate">{obj.name}</div>
                                {obj.description && <div className="text-xs text-gray-600 dark:text-white/50 truncate">{obj.description}</div>}
                                {deps.length > 0 && <div className="text-[10px] text-blue-600 dark:text-blue-400 mt-0.5">← requires: {deps.join(', ')}</div>}
                              </div>
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 flex-shrink-0">{bpType.label ?? obj.type}</span>
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-green-500/20 text-green-700 dark:text-green-300 flex-shrink-0">Auto · {bpType.short ?? '—'}</span>
                              {obj.status === 'done'
                                ? <CheckCircle2 size={13} className="text-green-500 flex-shrink-0" />
                                : obj.status && <span className={`text-[10px] font-semibold flex-shrink-0 ${statusColor}`}>{obj.status}</span>}
                              <span className="text-gray-500 dark:text-white/30 flex-shrink-0">{isOpen ? '▲' : '▼'}</span>
                            </div>
                            {isOpen && (
                              <div className="border-t border-blue-500/20 px-3 py-3 space-y-2">
                                {obj.generatedCode ? (
                                  <>
                                    <div className="flex items-center justify-between">
                                      <span className="text-[10px] text-gray-500 dark:text-white/40">Auto-generated ABAP code</span>
                                      <button onClick={() => navigator.clipboard?.writeText(obj.generatedCode)}
                                        className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold rounded-lg bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-white/50 border border-gray-300 dark:border-white/15 hover:bg-gray-200 dark:hover:bg-white/15">
                                        <Copy size={9}/>Copy
                                      </button>
                                    </div>
                                    <pre className="text-xs text-green-700 dark:text-green-300 font-mono leading-relaxed whitespace-pre-wrap bg-gray-100 dark:bg-black/30 border border-green-500/20 rounded-lg p-3 max-h-64 overflow-y-auto">{obj.generatedCode}</pre>
                                    {obj.error && <p className="text-[10px] text-red-600 dark:text-red-400">Error: {obj.error}</p>}
                                  </>
                                ) : (
                                  <p className="text-[10px] text-gray-500 dark:text-white/30 leading-relaxed">
                                    {obj.status === 'error'
                                      ? <span className="text-red-600 dark:text-red-400">Error: {obj.error || 'Unknown error'}</span>
                                      : 'Code will be generated automatically when the implementation pipeline runs. Check dependencies are resolved first.'}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </>
            )}

            <StepNav prev={1} next={3} nextLabel="Confirm Sequence →" />
          </Panel>
        );
      })()}

      {/* ── STEP 3: Review ────────────────────────────── */}
      {implStep === 3 && (
        <Panel icon={<Eye size={15} />} title="Functional Review" sub="Send objects to reviewer for approval before going live">
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-blue-500/10 border border-blue-500/30 text-sm text-blue-700 dark:text-blue-300">
            <Link2 size={14} className="flex-shrink-0 mt-0.5" />
            <span>The review link is managed in the <strong>Blueprint</strong> tab. Select a reviewer there and generate the approval link — the reviewer sees the object list and approves or rejects each one.</span>
          </div>

          {bpSorted.length > 0 && (
            <>
              <SectionLabel>Objects that will be reviewed ({bpSorted.length})</SectionLabel>
              <div className="space-y-1.5">
                {bpSorted.map((obj, i) => {
                  const isAuto = obj.aiCapable ?? BP_TYPES[obj.type]?.ai ?? true;
                  const bpType = BP_TYPES[obj.type] ?? {};
                  return (
                    <div key={obj.id} className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5">
                      <span className="w-4 h-4 rounded text-[9px] font-bold bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-white/60 flex items-center justify-center font-mono flex-shrink-0">{i + 1}</span>
                      <span className="font-mono text-xs font-semibold text-gray-900 dark:text-white flex-1 truncate">{obj.name}</span>
                      <span className="text-[10px] text-gray-500 dark:text-white/40 truncate max-w-[100px] hidden sm:block">{bpType.label ?? obj.type}</span>
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${!isAuto ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300' : 'bg-green-500/20 text-green-700 dark:text-green-300'}`}>
                        {!isAuto ? 'Manual' : 'Auto'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          <StepNav prev={2} next={4} nextLabel="Go to Run →" />
        </Panel>
      )}

      {/* ── STEP 4: Run (blueprint objects) ───────────── */}
      {implStep === 4 && useBp && (
        <Panel icon={<Play size={15} />} title="Implementation Run"
          sub={`${bpSorted.length} objects · ${autoImplEnabled ? 'auto-implement enabled' : 'manual apply mode'}`}>
          <div>
            <div className="flex justify-between text-xs text-gray-500 dark:text-white/40 mb-1.5">
              <span>{t('sap.impl_progress_title')}</span>
              <span>{L(`${bpDone.length} of ${bpActive.length} objects done in SAP`, `${bpDone.length} de ${bpActive.length} objetos listos en SAP`)}{bpSorted.length > bpActive.length ? L(` · ${bpSorted.length - bpActive.length} excluded / cleanup`, ` · ${bpSorted.length - bpActive.length} excluidos / de limpieza`) : ''}</span>
            </div>
            <div className="w-full bg-gray-100 dark:bg-white/10 rounded-full h-2 overflow-hidden flex">
              <div className="bg-green-500 h-2 transition-all" style={{ width: `${Math.round(bpDone.length / Math.max(1, bpActive.length) * 100)}%` }} />
              <div className="bg-orange-400 h-2 transition-all" style={{ width: `${Math.round((bpWritten.length - bpDone.length) / Math.max(1, bpActive.length) * 100)}%` }} />
              <div className="bg-red-500 h-2 transition-all" style={{ width: `${Math.round(bpErrors.length / Math.max(1, bpActive.length) * 100)}%` }} />
            </div>
          </div>
          {autoImplEnabled && (
            <div className="flex gap-2 flex-wrap items-center">
              <button onClick={() => setBpRunSignal({ ids: null, nonce: Date.now() })}
                className="px-3 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition-colors">
                {bpPendAuto.length ? (bpDone.length > 0 ? L(`Apply remaining to SAP (${bpPendAuto.length})`, `Aplicar pendientes en SAP (${bpPendAuto.length})`) : t('sap.impl_apply_all'))
                  : bpPendManual.length ? L(`Verify manual objects in SAP (${bpPendManual.length})`, `Verificar en SAP los manuales pendientes (${bpPendManual.length})`)
                  : L('Check all again in SAP', 'Revisar todo de nuevo en SAP')}
              </button>
              {bpErrors.length > 0 && (
                <button onClick={() => setBpRunSignal({ ids: bpErrors.map(o => o.id), nonce: Date.now() })}
                  className="px-3 py-1.5 text-xs font-semibold border border-red-500/40 text-red-700 dark:text-red-300 hover:bg-red-500/10 rounded-lg transition-colors">
                  Retry {bpErrors.length} failed
                </button>
              )}
              <span className="text-[11px] text-gray-500 dark:text-white/30">Progress also shows on the blueprint canvas above.</span>
            </div>
          )}
          <div className="space-y-1.5">
            {bpSorted.map(o => (
              <div key={o.id}>
                <button type="button" onClick={() => toggleRunRow(o.id)} className="w-full text-left flex items-center gap-1.5"
                  title={L('Show the checklist of this object', 'Ver el checklist de este objeto')}>
                  <ChevronDown size={14} className={`flex-shrink-0 text-gray-400 transition-transform ${runOpenIds.has(o.id) ? '' : '-rotate-90'}`} />
                  <div className="flex-1 min-w-0"><BpObjectRow o={o} /></div>
                </button>
                {runOpenIds.has(o.id) && <div ref={checklistSlotRef(o.id)} className="mt-1.5 ml-5" />}
              </div>
            ))}
          </div>
          <StepNav prev={3} next={5} nextLabel="See Results →" />
        </Panel>
      )}

      {/* ── STEP 4: Run ───────────────────────────────── */}
      {implStep === 4 && !useBp && (
        <Panel icon={<Play size={15} />} title="Implementation Run"
          sub={`${totalCount} activities · ${autoImplEnabled ? 'auto-implement enabled' : 'manual apply mode'}`}>

          {/* Progress bar */}
          <div>
            <div className="flex justify-between text-xs text-gray-500 dark:text-white/40 mb-1.5">
              <span>{t('sap.impl_progress_title')}</span>
              <span>{t('sap.impl_done_count').replace('{n}', appliedCount).replace('{total}', totalCount)}</span>
            </div>
            <div className="w-full bg-gray-100 dark:bg-white/10 rounded-full h-2">
              <div className="bg-green-500 h-2 rounded-full transition-all"
                style={{ width: totalCount ? `${Math.round(appliedCount / totalCount * 100)}%` : '0%' }} />
            </div>
          </div>

          {/* Bulk actions (auto mode) */}
          {autoImplEnabled && (
            <div className="flex gap-2 flex-wrap">
              <button onClick={toggleActCheckAll}
                className="px-3 py-1.5 text-xs font-semibold border border-gray-300 dark:border-white/15 rounded-lg hover:bg-gray-50 dark:hover:bg-white/5 text-gray-600 dark:text-white/60 transition-colors">
                {checkedActIds.size === implActivities.length && implActivities.length > 0 ? t('sap.deselect_all') : t('sap.select_all')}
              </button>
              {checkedActIds.size > 0 && (
                <button onClick={handleApplySelected}
                  className="px-3 py-1.5 text-xs font-semibold bg-amber-500 hover:bg-amber-600 text-white rounded-lg transition-colors">
                  {t('sap.impl_apply_selected').replace('{n}', checkedActIds.size)}
                </button>
              )}
              <button onClick={handleApplyAll}
                className="px-3 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition-colors">
                {t('sap.impl_apply_all')}
              </button>
            </div>
          )}

          {/* Activity list */}
          {implActivities.length === 0 ? (
            <div className="text-center py-8 text-sm text-gray-500 dark:text-white/40">No implementation activities found.</div>
          ) : (
            <div className="space-y-2">
              {/* Sorted (assigned) activities first */}
              {sortedActivities.map((act, i) => (
                <ActivityCard key={act.id} act={act} seqNum={i + 1} showControls />
              ))}
              {/* Unassigned activities at bottom */}
              {unassignedActivities.map(act => (
                <ActivityCard key={act.id} act={act} seqNum={null} showControls />
              ))}
            </div>
          )}

          <StepNav prev={3} next={5} nextLabel="See Results →" />
        </Panel>
      )}

      {/* ── STEP 5: Results (blueprint objects) ───────── */}
      {implStep === 5 && useBp && (
        <Panel icon={<CheckCircle2 size={15} />} title="Results"
          sub={bpLastAt ? `Last applied ${new Date(bpLastAt).toLocaleString()}` : 'No objects applied yet'}>
          <div className="grid grid-cols-3 gap-3">
            {[
              { label: 'Total',        value: bpActive.length, color: 'text-blue-600 dark:text-blue-400' },
              { label: 'Auto Applied', value: bpDone.filter(bpIsAi).length, color: 'text-green-600 dark:text-green-400' },
              { label: 'Manual',       value: bpActive.filter(o => !bpIsAi(o)).length, color: 'text-amber-600 dark:text-amber-400' },
              { label: '% Complete',   value: `${Math.round(bpDone.length / Math.max(1, bpActive.length) * 100)}%`, color: 'text-blue-600 dark:text-blue-400' },
              { label: 'Done in SAP',  value: bpDone.length, color: 'text-green-600 dark:text-green-400' },
              { label: 'Remaining',    value: bpActive.length - bpDone.length, color: bpActive.length - bpDone.length > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-gray-500 dark:text-white/30' },
            ].map(s => (
              <div key={s.label} className="rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5 p-3 text-center">
                <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
                <p className="text-[10px] font-semibold text-gray-500 dark:text-white/40 uppercase tracking-wide mt-0.5">{s.label}</p>
              </div>
            ))}
          </div>
          {(bpWritten.length > bpDone.length || bpErrors.length > 0) && (
            <p className="text-xs text-gray-600 dark:text-white/50">
              {bpWritten.length - bpDone.length > 0 && <span className="text-orange-700 dark:text-orange-300">{bpWritten.length - bpDone.length} written but not confirmed/active. </span>}
              {bpErrors.length > 0 && <span className="text-red-700 dark:text-red-300">{bpErrors.length} failed — see Logs or retry from Run.</span>}
            </p>
          )}
          {bpTransports.length > 0 && (
            <p className="text-xs text-gray-600 dark:text-white/50">Transport{bpTransports.length > 1 ? 's' : ''}: <span className="font-mono text-gray-800 dark:text-white/80">{bpTransports.join(', ')}</span></p>
          )}
          <SectionLabel>Objects — tick the ones to regenerate in the next run</SectionLabel>
          <div className="space-y-1.5">
            {bpSorted.map(o => (
              <div key={o.id} className="flex items-center gap-2">
                <input type="checkbox" className="accent-blue-500 flex-shrink-0" disabled={!bpIsAi(o) || bpExcluded(o)}
                  title={bpExcluded(o) ? L('Excluded / cleanup object — not generated', 'Objeto excluido / de limpieza — no se genera') : bpIsAi(o) ? 'Regenerate this object in the next run' : 'Manual object — not generated'}
                  checked={rerunIds.includes(o.id)}
                  onChange={e => setRerunPick(e.target.checked ? [...rerunIds, o.id] : rerunIds.filter(id => id !== o.id))} />
                <div className="flex-1 min-w-0"><BpObjectRow o={o} showTime /></div>
              </div>
            ))}
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-white/50 uppercase tracking-wide flex items-center gap-1.5 mb-2">
              <MessageSquare size={11} /> What do you want to change or add to the next run?
            </label>
            <textarea value={implFeedback} onChange={e => setImplFeedback(e.target.value)} onBlur={() => saveImplFeedback(implFeedback)} rows={4}
              placeholder={'e.g. ZTST_PAYCODE: add field VALID_FROM (DATS). ZTST_PAYCODE_LIST: add a selection screen filter on ACTIVE…'}
              className="w-full bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl px-3 py-2.5 text-sm text-gray-800 dark:text-white/80 placeholder-gray-400 dark:placeholder-white/20 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none" />
            <p className="text-[11px] text-gray-500 dark:text-white/35 mt-1.5 flex items-start gap-1.5">
              <History size={11} className="flex-shrink-0 mt-0.5" />
              <span>Run again regenerates the ticked objects: the AI gets this feedback and each object's previous code, then the new version is written to SAP (overwriting it), activated and verified. Unticked objects are left as they are. The feedback is kept for later runs too.</span>
            </p>
          </div>
          {/* Package of each object in SAP: local packages ($TMP, TEST_YY_KEY_USER_LOCAL…) cannot be transported */}
          <PackageCheckCard env={enrichedSapConfig} caseId={caseData.id} settings={settings} ssCtx={ssCtx} />
          <div className="flex flex-wrap gap-2 pt-2">
            <button onClick={() => setImplStep(4)} className="px-4 py-2 text-xs font-semibold border border-gray-300 dark:border-white/15 rounded-lg hover:bg-gray-50 dark:hover:bg-white/5 text-gray-600 dark:text-white/60 transition-colors">← Back</button>
            <button onClick={() => setImplStep(6)} className="px-4 py-2 text-xs font-semibold border border-gray-300 dark:border-white/15 rounded-lg hover:bg-gray-50 dark:hover:bg-white/5 text-gray-600 dark:text-white/60 transition-colors">View Logs →</button>
            <button onClick={handleBpRunAgain} disabled={!rerunIds.length || !autoImplEnabled}
              title={!autoImplEnabled ? 'Auto-implement is off for this SAP environment' : ''}
              className="ml-auto flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold rounded-lg transition-colors">
              <RotateCcw size={12} /> Run again{rerunIds.length ? ` (${rerunIds.length})` : ''}
            </button>
          </div>
        </Panel>
      )}

      {/* ── STEP 5: Results ───────────────────────────── */}
      {implStep === 5 && !useBp && (
        <Panel icon={<CheckCircle2 size={15} />} title="Results"
          sub={appliedCount > 0 ? `Last applied ${new Date(implLog[implLog.length - 1]?.appliedAt).toLocaleString()}` : 'No objects applied yet'}>

          {/* Stats grid */}
          <div className="grid grid-cols-3 gap-3">
            {[
              { label: 'Total',        value: totalCount,   color: 'text-blue-600 dark:text-blue-400' },
              { label: 'Auto Applied', value: implLog.filter(l => !MANUAL_TYPES.has(l.objectType ?? '')).length, color: 'text-green-600 dark:text-green-400' },
              { label: 'Manual',       value: manualCount,  color: 'text-amber-600 dark:text-amber-400' },
              { label: '% Complete',   value: totalCount ? `${Math.round(appliedCount / totalCount * 100)}%` : '—', color: 'text-blue-600 dark:text-blue-400' },
              { label: 'Applied',      value: appliedCount, color: 'text-green-600 dark:text-green-400' },
              { label: 'Remaining',    value: Math.max(0, totalCount - appliedCount), color: totalCount - appliedCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-gray-500 dark:text-white/30' },
            ].map(s => (
              <div key={s.label} className="rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5 p-3 text-center">
                <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
                <p className="text-[10px] font-semibold text-gray-500 dark:text-white/40 uppercase tracking-wide mt-0.5">{s.label}</p>
              </div>
            ))}
          </div>

          {/* Full object list with status + manual override */}
          {sortedActivities.length > 0 && (
            <>
              <SectionLabel>Objects</SectionLabel>
              <div className="space-y-1.5">
                {sortedActivities.map(act => {
                  const obj = objectMap[act.id] ?? {};
                  const as  = actState[act.id] ?? {};
                  const isApplied = as.applied || implLog.some(l => l.activityId === act.id);
                  const isManual  = MANUAL_TYPES.has(obj.objectType ?? '');
                  const hasError  = !!as.applyError;
                  const canEdit   = implPerms.can('run_sap_implementation');
                  const statusLabel = isApplied ? 'Done' : hasError ? 'Error' : isManual ? 'Manual' : 'Pending';
                  return (
                    <div key={act.id} className={`flex items-center gap-2 px-3 py-2 rounded-lg border ${
                      isApplied ? 'border-green-500/30 bg-green-500/10'
                      : hasError ? 'border-red-500/30 bg-red-500/10'
                      : isManual ? 'border-amber-500/30 bg-amber-500/10'
                      : 'border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5'
                    }`}>
                      <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${isApplied ? 'bg-green-400' : hasError ? 'bg-red-400' : isManual ? 'bg-amber-400' : 'bg-gray-500'}`} />
                      <span className="font-mono text-xs font-semibold text-gray-900 dark:text-white flex-shrink-0 truncate max-w-[120px]">{obj.objectName || act.title}</span>
                      <span className="text-xs text-gray-500 dark:text-white/40 truncate flex-1">{act.title}</span>
                      {hasError && <span className="text-[10px] text-red-600 dark:text-red-400 truncate max-w-[100px]" title={as.applyError}>{as.applyError}</span>}
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border flex-shrink-0 ${
                        isApplied ? 'bg-green-50 dark:bg-green-900/50 border-green-500/50 text-green-700 dark:text-green-300'
                        : hasError ? 'bg-red-50 dark:bg-red-900/50 border-red-500/50 text-red-700 dark:text-red-300'
                        : isManual ? 'bg-amber-50 dark:bg-amber-900/50 border-amber-500/50 text-amber-700 dark:text-amber-300'
                        : 'bg-gray-100 dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-400'
                      }`}>{statusLabel}</span>
                      {canEdit && !isApplied && (
                        <button onClick={() => handleMarkManualDone(act.id)} title="Mark as manually completed"
                          className="text-[10px] text-green-600 dark:text-green-400 hover:text-green-300 flex-shrink-0 px-1.5 py-0.5 rounded border border-green-500/30 hover:bg-green-500/10 transition-colors">
                          ✓ Done
                        </button>
                      )}
                      {canEdit && !isApplied && (hasError || isManual) && (
                        <button onClick={() => handleResetObject(act.id)} title="Reset to pending for next run"
                          className="text-[10px] text-gray-400 hover:text-gray-200 flex-shrink-0 px-1.5 py-0.5 rounded border border-gray-600 hover:bg-gray-50 dark:hover:bg-white/5 transition-colors">
                          ↺
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* Feedback for next run */}
          <div>
            <label className="text-xs font-semibold text-gray-600 dark:text-white/50 uppercase tracking-wide flex items-center gap-1.5 mb-2">
              <MessageSquare size={11} /> What do you want to change or add to the next run?
            </label>
            <textarea
              value={implFeedback}
              onChange={e => setImplFeedback(e.target.value)}
              onBlur={() => saveImplFeedback(implFeedback)}
              rows={4}
              placeholder={'e.g. Add error handling to ZMM_GOODS_RECEIPT. For ZBAPI_INVOICE change the number range to use NUMBER_GET_NEXT instead of hard-coded…'}
              className="w-full bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl px-3 py-2.5 text-sm text-gray-800 dark:text-white/80 placeholder-gray-400 dark:placeholder-white/20 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
            />
            {implFeedback?.trim() && (
              <p className="text-[10px] text-gray-500 dark:text-white/30 mt-1 flex items-center gap-1">
                <History size={9} /> Feedback accumulates across runs — Claude sees the full history
              </p>
            )}
          </div>

          {/* Last run info */}
          {implRuns.length > 0 && (
            <p className="text-xs text-gray-500 dark:text-white/30">
              Last run: Run {implRuns[implRuns.length - 1].runNumber} · {new Date(implRuns[implRuns.length - 1].startedAt).toLocaleString()}
            </p>
          )}

          {/* Actions */}
          <div className="flex flex-wrap gap-2 pt-2">
            <button onClick={() => setImplStep(4)} className="px-4 py-2 text-xs font-semibold border border-gray-300 dark:border-white/15 rounded-lg hover:bg-gray-50 dark:hover:bg-white/5 text-gray-600 dark:text-white/60 transition-colors">← Back</button>
            <button onClick={() => setImplStep(6)} className="px-4 py-2 text-xs font-semibold border border-gray-300 dark:border-white/15 rounded-lg hover:bg-gray-50 dark:hover:bg-white/5 text-gray-600 dark:text-white/60 transition-colors">View Logs →</button>
            <button onClick={handleRunAgain}
              className="ml-auto flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg transition-colors">
              <RotateCcw size={12} /> Run Again
            </button>
          </div>
        </Panel>
      )}

      {/* ── STEP 6: Logs ──────────────────────────────── */}
      {implStep === 6 && (
        <Panel icon={<FileText size={15} />} title="Implementation Logs" sub="Platform events · Run history · AI code generation trace">
          <div className="flex gap-0 border-b border-gray-200 dark:border-white/10 -mt-2 mb-4">
            {[['platform', 'Platform Logs'], ['runs', 'Run History'], ['ai', 'AI Code Trace']].map(([key, label]) => (
              <button key={key} onClick={() => setLogTab(key)}
                className={`px-4 py-2 text-xs font-semibold border-b-2 transition-colors -mb-px
                  ${logTab === key ? 'border-blue-500 text-blue-600 dark:text-blue-400' : 'border-transparent text-gray-500 dark:text-white/30 hover:text-gray-700 dark:hover:text-white/60'}`}>
                {label}
              </button>
            ))}
          </div>

          {logTab === 'platform' && useBp && (() => {
            const events = bpSorted.filter(o => o.appliedAt || o.status === 'error')
              .sort((a, b) => String(a.appliedAt ?? '').localeCompare(String(b.appliedAt ?? '')));
            if (!events.length) return <p className="text-sm text-gray-500 dark:text-white/40 text-center py-6">No implementation events yet.</p>;
            return (
              <div className="space-y-1 font-mono text-xs max-h-80 overflow-y-auto">
                {events.map(o => {
                  const st = o.status ?? 'planned';
                  const tag = st === 'done' ? ['OK', 'text-green-600 dark:text-green-400'] : st === 'error' ? ['ERR', 'text-red-600 dark:text-red-400'] : ['WARN', 'text-orange-700 dark:text-orange-300'];
                  const steps = o.sapSteps ? Object.entries(o.sapSteps).filter(([, v]) => v === true).map(([k]) => k).join(' · ') : '';
                  return (
                    <div key={o.id} className="flex items-start gap-3 py-1.5 px-2 rounded hover:bg-gray-50 dark:hover:bg-white/5">
                      <span className="text-gray-400 dark:text-white/25 flex-shrink-0 w-20">{o.appliedAt ? new Date(o.appliedAt).toLocaleTimeString() : '—'}</span>
                      <span className={`${tag[1]} font-bold flex-shrink-0 w-10`}>{tag[0]}</span>
                      <span className="text-gray-600 dark:text-white/60 break-words">
                        <span className="text-blue-600 dark:text-blue-400">{o.name}</span>{' '}
                        {st === 'error' ? (o.error || 'failed') : (BP_STATUS_LABEL[st] ?? st).toLowerCase()}
                        {o.appliedTransport ? ` → ${o.appliedTransport}` : ''}
                        {steps ? <span className="text-gray-500 dark:text-white/30"> ({steps})</span> : null}
                      </span>
                    </div>
                  );
                })}
              </div>
            );
          })()}
          {logTab === 'platform' && !useBp && (
            implLog.length === 0 ? (
              <p className="text-sm text-gray-500 dark:text-white/40 text-center py-6">No implementation events yet.</p>
            ) : (
              <div className="space-y-1 font-mono text-xs max-h-80 overflow-y-auto">
                {implLog.map((entry, i) => (
                  <div key={i} className="flex items-start gap-3 py-1.5 px-2 rounded hover:bg-gray-50 dark:hover:bg-white/5">
                    <span className="text-gray-400 dark:text-white/25 flex-shrink-0">{new Date(entry.appliedAt).toLocaleTimeString()}</span>
                    <span className="text-green-600 dark:text-green-400 font-bold flex-shrink-0 w-8"> OK </span>
                    <span className="text-gray-600 dark:text-white/60">
                      <span className="text-blue-600 dark:text-blue-400">{entry.objectName}</span>
                      {' '}{entry.markedManual ? 'marked done manually' : 'applied'}{entry.transport ? ` → ${entry.transport}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            )
          )}

          {logTab === 'runs' && useBp && (() => {
            const runs = (settings['sap_blueprint'] ?? {})[caseData.id]?.runs ?? [];
            if (!runs.length) return (
              <p className="text-sm text-gray-500 dark:text-white/40 text-center py-6">No runs recorded yet. Runs started from the blueprint canvas or the Run step are recorded here from now on.</p>
            );
            return (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {[...runs].reverse().map(run => {
                  const objs = run.objects ?? [];
                  const n = st => objs.filter(o => o.status === st).length;
                  const warn = objs.filter(o => ['inactive', 'unverified'].includes(o.status)).length;
                  const isExpanded = expandedRun === run.runId;
                  const secs = run.finishedAt ? Math.round((new Date(run.finishedAt) - new Date(run.startedAt)) / 1000) : null;
                  return (
                    <div key={run.runId} className="rounded-xl border border-gray-200 dark:border-white/10 overflow-hidden">
                      <button className="w-full flex items-center gap-2.5 px-3 py-2.5 bg-gray-50 dark:bg-white/5 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors text-left"
                        onClick={() => setExpandedRun(isExpanded ? null : run.runId)}>
                        <ChevronRight size={12} className={`text-gray-500 dark:text-white/40 flex-shrink-0 transition-transform ${isExpanded ? 'rotate-90' : ''}`} />
                        <span className="text-xs font-bold text-gray-700 dark:text-white/70">Run {run.runNumber}</span>
                        <span className="text-[10px] text-gray-500 dark:text-white/35 truncate">
                          {new Date(run.startedAt).toLocaleString()}{secs != null ? ` · ${secs < 90 ? secs + 's' : Math.round(secs / 60) + 'm'}` : ''}{run.transport ? ` · ${run.transport}` : ''}
                        </span>
                        <div className="flex gap-2 ml-auto flex-shrink-0">
                          {n('done')  > 0 && <span className="text-[10px] font-bold text-green-600 dark:text-green-400">{n('done')} done</span>}
                          {warn       > 0 && <span className="text-[10px] font-bold text-orange-700 dark:text-orange-300">{warn} unconfirmed</span>}
                          {n('error') > 0 && <span className="text-[10px] font-bold text-red-600 dark:text-red-400">{n('error')} error</span>}
                          {run.stoppedReason && <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400">{run.stoppedReason}</span>}
                        </div>
                      </button>
                      {isExpanded && (
                        <div className="px-3 py-2.5 space-y-2 bg-gray-50 dark:bg-black/20 border-t border-gray-100 dark:border-white/5">
                          <div className="space-y-1">
                            {objs.map(o => (
                              <div key={o.id}>
                              <div className="flex items-center gap-2 font-mono text-xs">
                                <span className={`flex-shrink-0 font-bold ${o.status === 'done' ? 'text-green-600 dark:text-green-400' : o.status === 'error' ? 'text-red-600 dark:text-red-400' : ['inactive', 'unverified'].includes(o.status) ? 'text-orange-700 dark:text-orange-300' : 'text-gray-500 dark:text-white/30'}`}>
                                  {o.status === 'done' ? '✓' : o.status === 'error' ? '✗' : ['inactive', 'unverified'].includes(o.status) ? '!' : '·'}
                                </span>
                                <span className="text-gray-700 dark:text-white/70 truncate">{o.name}</span>
                                <span className="text-gray-500 dark:text-white/30 text-[10px] flex-shrink-0">{BP_STATUS_LABEL[o.status] ?? o.status}</span>
                                {o.error && <span className="text-red-300/70 text-[10px] truncate flex-1" title={o.error}>{o.error}</span>}
                              </div>
                              {o.ai && (
                                <details className="ml-5 mt-0.5 mb-1">
                                  <summary className="cursor-pointer text-[10px] text-blue-600 dark:text-blue-300 select-none">
                                    {o.ai.reused ? 'AI not called — previous code re-applied' : `Prompt sent to AI${o.ai.model ? ` · ${o.ai.model}` : ''}${o.ai.at ? ` · ${new Date(o.ai.at).toLocaleTimeString()}` : ''}`}
                                  </summary>
                                  {!o.ai.reused && (o.ai.trimmed
                                    ? <p className="text-[10px] text-gray-500 dark:text-white/40 mt-1">Prompt text kept only for the last 10 runs.</p>
                                    : (
                                      <div className="mt-1 space-y-1">
                                        {o.ai.system && <p className="text-[10px] text-gray-500 dark:text-white/40"><span className="font-semibold">System:</span> {o.ai.system}</p>}
                                        <pre className="text-[11px] whitespace-pre-wrap font-mono text-gray-700 dark:text-white/60 bg-gray-50 dark:bg-black/30 border border-gray-200 dark:border-white/10 rounded-lg p-2 max-h-72 overflow-y-auto">{o.ai.prompt}</pre>
                                        <button onClick={() => navigator.clipboard?.writeText(o.ai.prompt ?? '')} className="text-[10px] text-gray-500 dark:text-white/40 hover:text-gray-800 dark:hover:text-white/70 flex items-center gap-1"><Copy size={10} /> Copy prompt</button>
                                      </div>
                                    ))}
                                </details>
                              )}
                              </div>
                            ))}
                          </div>
                          {run.log?.length > 0 && (
                            <div className="rounded-lg bg-gray-100 dark:bg-black/30 border border-gray-100 dark:border-white/5 p-2 max-h-48 overflow-y-auto font-mono text-[11px] space-y-0.5">
                              {run.log.map((l, j) => (
                                <div key={j} className={l.status === 'error' ? 'text-red-700 dark:text-red-300' : l.status === 'done' ? 'text-green-700 dark:text-green-300' : ['warn', 'skipped'].includes(l.status) ? 'text-amber-700 dark:text-amber-300' : 'text-gray-600 dark:text-white/50'}>
                                  <span className="text-gray-400 dark:text-white/25">{l.ts}</span> {l.msg}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })()}

          {logTab === 'runs' && !useBp && (
            implRuns.length === 0 ? (
              <p className="text-sm text-gray-500 dark:text-white/40 text-center py-6">No runs recorded yet. Click <strong className="text-gray-600 dark:text-white/60">Run Again</strong> from the Results step to start tracking run history.</p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {[...implRuns].reverse().map(run => {
                  const doneObjs   = (run.objects ?? []).filter(o => o.status === 'done');
                  const errorObjs  = (run.objects ?? []).filter(o => o.status === 'error');
                  const manualObjs = (run.objects ?? []).filter(o => o.status === 'manual');
                  const isExpanded = expandedRun === run.runId;
                  return (
                    <div key={run.runId} className="rounded-xl border border-gray-200 dark:border-white/10 overflow-hidden">
                      <button className="w-full flex items-center gap-2.5 px-3 py-2.5 bg-gray-50 dark:bg-white/5 hover:bg-gray-100 dark:hover:bg-white/8 transition-colors text-left"
                        onClick={() => setExpandedRun(isExpanded ? null : run.runId)}>
                        <ChevronRight size={12} className={`text-gray-500 dark:text-white/40 flex-shrink-0 transition-transform ${isExpanded ? 'rotate-90' : ''}`} />
                        <span className="text-xs font-bold text-gray-700 dark:text-white/70">Run {run.runNumber}</span>
                        <span className="text-[10px] text-gray-500 dark:text-white/35 truncate">{new Date(run.startedAt).toLocaleString()}</span>
                        <div className="flex gap-2 ml-auto flex-shrink-0">
                          {doneObjs.length   > 0 && <span className="text-[10px] font-bold text-green-600 dark:text-green-400">{doneObjs.length} done</span>}
                          {errorObjs.length  > 0 && <span className="text-[10px] font-bold text-red-600 dark:text-red-400">{errorObjs.length} error</span>}
                          {manualObjs.length > 0 && <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400">{manualObjs.length} manual</span>}
                        </div>
                      </button>
                      {isExpanded && (
                        <div className="px-3 py-2.5 space-y-1.5 bg-gray-50 dark:bg-black/20 border-t border-gray-100 dark:border-white/5">
                          {run.feedback && (
                            <div className="text-xs text-gray-600 dark:text-white/50 italic bg-blue-500/10 rounded-lg px-2.5 py-2 border border-blue-500/20 mb-2 flex items-start gap-1.5">
                              <MessageSquare size={11} className="flex-shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
                              <span>"{run.feedback}"</span>
                            </div>
                          )}
                          {(run.objects ?? []).map((o, j) => (
                            <div key={j} className="flex items-center gap-2 font-mono text-xs">
                              <span className={`flex-shrink-0 font-bold ${o.status === 'done' ? 'text-green-600 dark:text-green-400' : o.status === 'error' ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'}`}>
                                {o.status === 'done' ? '✓' : o.status === 'error' ? '✗' : '⊘'}
                              </span>
                              <span className="text-gray-600 dark:text-white/60 font-mono truncate">{o.objectName || o.activityTitle}</span>
                              {o.error && <span className="text-red-300/60 text-[10px] truncate flex-1" title={o.error}>{o.error}</span>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          )}

          {logTab === 'ai' && useBp && (() => {
            const withCode = bpSorted.filter(o => o.generatedCode);
            if (!withCode.length) return (
              <p className="text-sm text-gray-500 dark:text-white/40 text-center py-6">No code generated yet. Run the pipeline and the generated code for each object appears here.</p>
            );
            return (
              <div className="space-y-3 max-h-[28rem] overflow-y-auto">
                {withCode.map(o => {
                  const isOpen = expandedRun === `ai_${o.id}`;
                  const lines = o.generatedCode.split('\n').length;
                  return (
                    <div key={o.id} className="rounded-xl border border-gray-200 dark:border-white/10 overflow-hidden">
                      <button onClick={() => setExpandedRun(isOpen ? null : `ai_${o.id}`)}
                        className="w-full px-3 py-2 bg-gray-50 dark:bg-white/5 border-b border-gray-200 dark:border-white/10 flex items-center gap-2 text-left">
                        <Sparkles size={11} className="text-blue-700 dark:text-blue-300 flex-shrink-0" />
                        <span className="font-mono text-xs font-semibold text-gray-800 dark:text-white/80">{o.name}</span>
                        <span className="text-[10px] text-gray-500 dark:text-white/35">{BP_TYPES[o.type]?.label ?? o.type} · {lines} lines</span>
                        <span className={`ml-auto text-[10px] font-bold px-1.5 py-0.5 rounded border ${BP_STATUS_DARK[o.status] ?? 'bg-gray-100 dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-400'}`}>{BP_STATUS_LABEL[o.status] ?? o.status}</span>
                      </button>
                      {o.lastPrompt?.prompt ? (
                        <details className="px-3 py-2 text-xs border-b border-gray-100 dark:border-white/5 bg-blue-500/10">
                          <summary className="cursor-pointer text-blue-700 dark:text-blue-300 select-none">
                            Prompt sent to AI{o.lastPrompt.model ? ` · ${o.lastPrompt.model}` : ''}{o.lastPrompt.at ? ` · ${new Date(o.lastPrompt.at).toLocaleString()}` : ''}
                          </summary>
                          {o.lastPrompt.system && <p className="mt-1 text-[10px] text-gray-500 dark:text-white/40"><span className="font-semibold">System:</span> {o.lastPrompt.system}</p>}
                          <pre className="mt-1 text-[11px] whitespace-pre-wrap font-mono text-gray-700 dark:text-white/60 max-h-72 overflow-y-auto">{o.lastPrompt.prompt}</pre>
                          <button onClick={() => navigator.clipboard?.writeText(o.lastPrompt.prompt)} className="mt-1 text-[10px] text-gray-500 dark:text-white/40 hover:text-gray-800 dark:hover:text-white/70 flex items-center gap-1"><Copy size={10} /> Copy prompt</button>
                        </details>
                      ) : o.description ? (
                        <div className="px-3 py-2 text-xs text-blue-700 dark:text-blue-300/70 border-b border-gray-100 dark:border-white/5 bg-blue-500/10">
                          <span className="font-mono text-[10px] text-blue-600/70 dark:text-blue-300/50">SPEC → </span>{o.description}
                        </div>
                      ) : null}
                      <div className={`px-3 py-2 overflow-y-auto ${isOpen ? 'max-h-96' : 'max-h-28'}`}>
                        <pre className="text-xs text-gray-600 dark:text-white/60 font-mono leading-relaxed whitespace-pre-wrap">
                          {isOpen ? o.generatedCode : o.generatedCode.slice(0, 600) + (o.generatedCode.length > 600 ? '\n…' : '')}
                        </pre>
                      </div>
                      <div className="px-3 py-1.5 border-t border-gray-100 dark:border-white/5 flex items-center gap-3 text-[10px] text-gray-500 dark:text-white/35">
                        {o.appliedTransport && <span>Transport <span className="font-mono text-gray-600 dark:text-white/60">{o.appliedTransport}</span></span>}
                        {o.appliedAt && <span>Applied {new Date(o.appliedAt).toLocaleString()}</span>}
                        <button onClick={() => navigator.clipboard?.writeText(o.generatedCode)} className="ml-auto flex items-center gap-1 hover:text-gray-800 dark:hover:text-white/70">
                          <Copy size={10} /> Copy
                        </button>
                        <button onClick={() => setExpandedRun(isOpen ? null : `ai_${o.id}`)} className="hover:text-gray-800 dark:hover:text-white/70">{isOpen ? 'Collapse' : 'Show all'}</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}

          {logTab === 'ai' && !useBp && (
            <div className="space-y-3 max-h-80 overflow-y-auto">
              {implActivities
                .filter(a => actState[a.id]?.generatedCode)
                .map(act => {
                  const obj = objectMap[act.id] ?? {};
                  const as  = actState[act.id] ?? {};
                  return (
                    <div key={act.id} className="rounded-xl border border-gray-200 dark:border-white/10 overflow-hidden">
                      <div className="px-3 py-2 bg-gray-50 dark:bg-white/5 border-b border-gray-200 dark:border-white/10 flex justify-between items-center">
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 dark:text-white/70">
                          <Sparkles size={11} /> {obj.objectName || act.title}
                        </span>
                        <span className="text-[10px] text-green-600 dark:text-green-400 font-semibold">Generated</span>
                      </div>
                      <div className="px-3 py-2 text-xs text-blue-300/70 border-b border-gray-100 dark:border-white/5 bg-blue-500/10 font-mono">
                        PROMPT → {obj.objectType ?? 'program'} {obj.objectName} · {act.title}
                      </div>
                      <div className="px-3 py-2 max-h-28 overflow-y-auto">
                        <pre className="text-xs text-gray-600 dark:text-white/60 font-mono leading-relaxed whitespace-pre-wrap">
                          {as.generatedCode?.slice(0, 600)}{as.generatedCode?.length > 600 ? '\n…' : ''}
                        </pre>
                      </div>
                    </div>
                  );
                })}
              {implActivities.filter(a => actState[a.id]?.generatedCode).length === 0 && (
                <p className="text-sm text-gray-500 dark:text-white/40 text-center py-6">No code generated yet. Go to <strong>Run</strong> and use Generate on any activity.</p>
              )}
            </div>
          )}

          <StepNav prev={5} next={7} nextLabel="Tech tests →" />
        </Panel>
      )}

      {/* ── STEP 7: Technical tests ──────────────────────── */}
      {implStep === 7 && (
        <Panel icon={<ListChecks size={15} />} title="Technical tests"
          sub="Read-only checks in the chosen SAP environment before the functional tests, without a transport to QA">
          <TechTestsPanel caseData={caseData} auth={auth} environments={sapEnvironments} enrichEnv={enrichWithVpn}
            defaultEnvId={sapCaseEnvMap[caseData.id] ?? sapProjectEnvMap[caseData.project_id] ?? null}
            settings={settings} ssCtx={ssCtx} genModel={genModel} packageReq={packageReq} transportReq={transportReq} />
          <StepNav prev={6} />
        </Panel>
      )}
    </div>
  );
}

// ============================================================
// SAP MCP POLICY PANEL (System Settings — 4-layer config UI)
// ============================================================
function SapMcpPolicyPanel({ auth }) {
  const ssCtx = useSystemSettings();
  const { settings } = ssCtx;
  const canEdit = auth.isAdmin || auth.isManager;

  const [activeLayer, setActiveLayer] = useState('rules');
  const [saving, setSaving] = useState(false);
  const [saved,  setSaved]  = useState(false);

  const [rulesText, setRulesText] = useState(() => settings['sap_mcp_rules'] ?? SAP_MCP_RULES_DEFAULTS);
  useEffect(() => { setRulesText(settings['sap_mcp_rules'] ?? SAP_MCP_RULES_DEFAULTS); }, [settings]);

  const [objectMap, setObjectMap] = useState(() => settings['sap_adt_object_map'] ?? {});
  useEffect(() => { setObjectMap(settings['sap_adt_object_map'] ?? {}); }, [settings]);

  const [policy, setPolicy] = useState(() => ({ ...SAP_ADT_WRITE_POLICY_DEFAULTS, ...(settings['sap_adt_write_policy'] ?? {}) }));
  useEffect(() => { setPolicy({ ...SAP_ADT_WRITE_POLICY_DEFAULTS, ...(settings['sap_adt_write_policy'] ?? {}) }); }, [settings]);

  const [caps, setCaps] = useState(() => ({ ...SAP_ADT_CAPABILITIES_DEFAULTS, ...(settings['sap_adt_capabilities'] ?? {}) }));
  useEffect(() => { setCaps({ ...SAP_ADT_CAPABILITIES_DEFAULTS, ...(settings['sap_adt_capabilities'] ?? {}) }); }, [settings]);

  const _buildPP = (s) => {
    const stored = s['mcp_adt_pipeline_policy'] ?? {};
    return {
      stages:       { ...MCP_ADT_PIPELINE_POLICY_DEFAULTS.stages,       ...(stored.stages       ?? {}) },
      object_types: { ...MCP_ADT_PIPELINE_POLICY_DEFAULTS.object_types, ...(stored.object_types ?? {}) },
    };
  };
  const [pipelinePolicy, setPipelinePolicy] = useState(() => _buildPP(settings));
  useEffect(() => { setPipelinePolicy(_buildPP(settings)); }, [settings]);

  const [impl, setImpl] = useState(() => implPolicy(settings));
  useEffect(() => { setImpl(implPolicy(settings)); }, [settings]);

  async function handleSave() {
    setSaving(true);
    try {
      if (activeLayer === 'rules')    await ssCtx.setSetting('sap_mcp_rules', rulesText);
      if (activeLayer === 'objects')  await ssCtx.setSetting('sap_adt_object_map', objectMap);
      if (activeLayer === 'policy')   await ssCtx.setSetting('sap_adt_write_policy', policy);
      if (activeLayer === 'caps')     await ssCtx.setSetting('sap_adt_capabilities', caps);
      if (activeLayer === 'pipeline') await ssCtx.setSetting('mcp_adt_pipeline_policy', pipelinePolicy);
      if (activeLayer === 'impl')     await ssCtx.setSetting('sap_impl_policy', impl);
      setSaved(true); setTimeout(() => setSaved(false), 2500);
    } catch (e) { alert('Save failed: ' + e.message); }
    finally { setSaving(false); }
  }

  async function handleReset() {
    if (!window.confirm('Reset this layer to defaults?')) return;
    setSaving(true);
    try {
      if (activeLayer === 'rules')    { setRulesText(SAP_MCP_RULES_DEFAULTS); await ssCtx.setSetting('sap_mcp_rules', SAP_MCP_RULES_DEFAULTS); }
      if (activeLayer === 'objects')  { setObjectMap({}); await ssCtx.setSetting('sap_adt_object_map', {}); }
      if (activeLayer === 'policy')   { setPolicy({ ...SAP_ADT_WRITE_POLICY_DEFAULTS }); await ssCtx.setSetting('sap_adt_write_policy', {}); }
      if (activeLayer === 'caps')     { setCaps({ ...SAP_ADT_CAPABILITIES_DEFAULTS }); await ssCtx.setSetting('sap_adt_capabilities', {}); }
      if (activeLayer === 'pipeline') { setPipelinePolicy(_buildPP({})); await ssCtx.setSetting('mcp_adt_pipeline_policy', {}); }
      if (activeLayer === 'impl')     { setImpl({ ...SAP_IMPL_POLICY_DEFAULTS }); await ssCtx.setSetting('sap_impl_policy', {}); }
      setSaved(true); setTimeout(() => setSaved(false), 2500);
    } catch (e) { alert('Reset failed: ' + e.message); }
    finally { setSaving(false); }
  }

  const LAYERS = [
    { id: 'rules',    label: 'MCP Rules',       desc: 'Prompt rules for generation' },
    { id: 'objects',  label: 'Object Types',    desc: 'ADT path templates' },
    { id: 'policy',   label: 'Write Policy',    desc: 'Syntax check, activate, verify' },
    { id: 'caps',     label: 'Capabilities',    desc: 'SAP feature flags' },
    { id: 'pipeline', label: 'Pipeline Policy', desc: 'Per-stage MCP control' },
    { id: 'impl',     label: 'Implementation',  desc: 'Blueprint, generation, writes, health' },
  ];

  // Fields of the 'impl' layer (system_settings.sap_impl_policy). kind: number | text | select
  const IMPL_SECTIONS = [
    { title: 'Blueprint', fields: [
      { key: 'blueprint_spec_source', kind: 'select', label: 'Blueprint spec source', desc: 'Spec preselected in "AI Suggest from Spec". Approved = the spec signed off / sent to the customer, falling back to C, A, B, D.',
        opts: [['approved', 'Approved spec'], ['a', 'Spec A — ABAP custom development'], ['b', 'Spec B — Standard SAP'], ['c', 'Spec C — Customer proposal'], ['d', 'Spec D — Customer summary']] },
      { key: 'blueprint_spec_chars',  kind: 'number', min: 1,   label: 'Spec characters', desc: 'Characters of the spec sent to the blueprint prompt.' },
      { key: 'blueprint_min_objects', kind: 'number', min: 1,   label: 'Minimum objects', desc: 'Lower bound in "Suggest N-M objects" of the blueprint prompts.' },
      { key: 'blueprint_max_objects', kind: 'number', min: 1,   label: 'Maximum objects', desc: 'Upper bound in "Suggest N-M objects" of the blueprint prompts.' },
      { key: 'blueprint_max_tokens',  kind: 'number', min: 256, label: 'Blueprint max tokens', desc: 'Maximum output tokens of a blueprint generation.' },
    ]},
    { title: 'Code generation', fields: [
      { key: 'implementation_model', kind: 'select', label: 'Implementation model', desc: 'Model that writes ABAP, DDL and DDIC definitions. The blueprint and instructions keep the generation model (Settings → AI).',
        opts: [['', 'Same as the generation model'], ['claude-haiku-4-5-20251001', 'Claude Haiku 4.5'], ['claude-haiku-5-5', 'Claude Haiku 5.5'], ['claude-sonnet-4-6', 'Claude Sonnet 4.6'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5'], ['claude-opus-5-5', 'Claude Opus 5.5']] },
      { key: 'code_max_tokens',            kind: 'number', min: 256, label: 'Code max tokens', desc: 'Maximum output tokens of an ABAP / DDL source generation (pipeline run, ADT code, config scripts).' },
      { key: 'previous_code_chars',        kind: 'number', min: 0,   label: 'Previous version characters', desc: 'Characters of the previous version sent when an object is regenerated with feedback.' },
      { key: 'revise_existing', kind: 'select', label: 'Objects that already exist in SAP', desc: 'Revise = before generating, the run reads the object\'s current source in SAP (e.g. written by a previous consultant) and the model revises it to meet the spec, keeping what already complies. Rewrite = generate it from scratch and overwrite it, as before.',
        opts: [['on', 'Revise the current version'], ['off', 'Rewrite from scratch']] },
      { key: 'keep_prev_versions', kind: 'number', min: 0, label: 'Keep previous versions in SAP', desc: 'Before the platform writes an object that already exists in SAP, it reads its current source and keeps a copy in the blueprint (the last N copies per object), with who and when. The Write step of the object shows them, with the differences to the code written. 0 = do not keep copies.' },
      { key: 'prev_version_on_fail', kind: 'select', label: 'When the previous version cannot be read', desc: 'Stop = the object is not written (its current version in SAP could not be read, so it could not be kept). Warn = log it and write anyway.',
        opts: [['stop', 'Do not write'], ['warn', 'Warn and write']] },
      { key: 'prev_version_max_chars', kind: 'number', min: 1000, label: 'Previous version max characters', desc: 'Longer sources are kept cut at this length (the blueprint is stored in the platform settings).' },
      { key: 'review_before_write', kind: 'select', label: 'Review before writing to SAP', desc: 'The run generates the code, stops on that object and shows the changes against the version in SAP (line by line). Nothing is written until you press "Write to SAP"; you can also discard it or regenerate it with notes. Objects that already exist = only objects already in SAP (e.g. a previous consultant\'s class); new objects are written directly.',
        opts: [['existing', 'Objects that already exist in SAP'], ['all', 'Every object'], ['off', 'Never (write right after generating)']] },
      { key: 'existing_object_chars', kind: 'number', min: 1000, label: 'Existing object max characters', desc: 'Largest current source sent for revision. A larger object is not rewritten (the model would only see part of it): it stops with an error so it is changed by hand.' },
      { key: 'ddic_definition_max_tokens', kind: 'number', min: 256, label: 'DDIC definition max tokens', desc: 'Maximum output tokens of a domain / data element definition.' },
      { key: 'activity_code_max_tokens',   kind: 'number', min: 256, label: 'Activity code max tokens', desc: 'Maximum output tokens of "Generate" on an implementation activity.' },
      { key: 'existing_source_chars',      kind: 'number', min: 0,   label: 'Existing source characters', desc: 'Characters of the existing SAP source sent when an activity modifies an object.' },
    ]},
    { title: 'Checks before writing (generated code)', fields: [
      { key: 'coverage_check', kind: 'select', label: 'Coverage check before writing', desc: 'The AI compares the generated code with the object description, the review notes and the in-scope requirements of the case (REQ-xx) and lists each point as covered, partial or missing. Automatic = right after generating; Manual = with the "Check coverage" button of the review card.',
        opts: [['auto', 'Automatic after generating'], ['manual', 'Manual (button)'], ['off', 'Off']] },
      { key: 'coverage_gate', kind: 'select', label: 'Writing without full coverage', desc: 'What "Write to SAP" does when the code has no coverage check, or the check found gaps. Confirm = asks before writing; Block = not allowed until the check passes (regenerate with notes); Off = writes directly.',
        opts: [['confirm', 'Ask for confirmation'], ['block', 'Block'], ['off', 'Off']] },
      { key: 'consumers_context', kind: 'select', label: 'Objects that use this one', desc: 'The generation of each object sees the other blueprint objects that use it (their description or code names it), with the rule that every method, type and constant they call stays in the PUBLIC SECTION with the same signature.',
        opts: [['on', 'On'], ['off', 'Off']] },
      { key: 'preserve_logic', kind: 'select', label: 'Preserve the verified logic', desc: 'For an object that already exists in SAP, the generation changes only what the description lists as changes and keeps the rest of the logic (SELECTs, views, fields, derivation) as it is, with the facts verified in the technical tests and the runtime confirmation. With the coverage check, any other logic change is a deviation: Block = "Write to SAP" is not allowed; Warn = asks before writing; Off = no rule and no check.',
        opts: [['warn', 'Warn'], ['block', 'Block'], ['off', 'Off']] },
      { key: 'change_justification', kind: 'select', label: 'Justify each change', desc: 'The coverage check of an object that already exists compares the code with its version in SAP and explains each change (which point of the spec or which review note it implements), and lists the leftovers: interfaces no longer used, stale header, dead code, methods other objects call that are not public.',
        opts: [['on', 'On'], ['off', 'Off']] },
      { key: 'ref_check', kind: 'select', label: 'Verify references in SAP before writing', desc: 'Read-only check, with the SAP MCP tools, that every table, CDS view, class, interface, type and field the generated code uses exists in the system (and whether SAP objects are released). Automatic = right after generating; Manual = with the button of the review card.',
        opts: [['auto', 'Automatic after generating'], ['manual', 'Manual (button)'], ['off', 'Off']] },
      { key: 'ref_check_gate', kind: 'select', label: 'Writing with references not found', desc: 'What "Write to SAP" does when a reference of the code was not found in SAP. Block = not allowed (regenerate with notes); Warn = asks before writing; Off = writes directly. Without a current check it always asks.',
        opts: [['block', 'Block'], ['warn', 'Warn'], ['off', 'Off']] },
      { key: 'cleanup_delete', kind: 'select', label: 'Remove cleanup objects in SAP', desc: 'Adds "Remove in SAP" to the cleanup objects of a case (objects of a previous solution marked obsolete in the blueprint). Protections: only customer objects (Z / Y) of the case package and of the blueprint cleanup list, never QA / production, the user types the object name to confirm, the bridge refuses when another object still uses it, keeps a copy of its source in the blueprint, records the removal in the case request (or the one SAP already locks it in) and then verifies it. BOPF objects are removed by hand in /BOBF/CUST_UI. Server-checked: the role needs permission to write to SAP.',
        opts: [['off', 'Off'], ['on', 'On']] },
      { key: 'coverage_accept', kind: 'select', label: 'Accept coverage gaps', desc: 'Who may accept, with a reason, the points of a coverage check that stay partial or missing (the step turns green and the write gate respects it).',
        opts: [['all', 'Anyone who can run the implementation'], ['leads', 'Admins, managers, area leaders and project managers'], ['off', 'Nobody (fix or regenerate the code)']] },
      { key: 'locked_object_transport', kind: 'select', label: 'Object locked in another request', desc: 'An object SAP already holds in another transport request (e.g. the request of the person who created it by hand): write it into that request with a warning, or stop and write nothing.',
        opts: [['use', 'Write it into that request (warning)'], ['stop', 'Stop (nothing is written)']] },
      { key: 'retry_max_tokens', kind: 'number', min: 4000, label: 'Tokens when an answer is cut', desc: 'An AI answer cut by max_tokens (generated code, technical tests, repair of a cut JSON) is asked again once with at least these tokens (twice the original when that is more; at most 64000).' },
      { key: 'cleanup_delete_bopf', kind: 'select', label: 'Remove BOPF cleanup objects (experimental)', desc: 'Separate from "Remove cleanup objects in SAP" (which must also be on): lets the platform try to remove BOPF cleanup objects (e.g. an enhancement object of a standard business object, type BOBX) with the generic ADT removal. Not tested on every release: SAP accepts or refuses the removal as a whole; after it the bridge searches the object again and the removal check confirms nothing is left (determinations and their classes are separate cleanup objects). Off = BOPF objects are removed by hand in /BOBF/CUST_UI.',
        opts: [['off', 'Off'], ['on', 'On (experimental)']] },
      { key: 'prefer_released_cds', kind: 'select', label: 'Released CDS views before tables', desc: 'Data is read through RELEASED CDS views (I_*, C1 contract) whenever one exists, never with a SELECT on a standard SAP table — also inside an approved Clean Core exception: the exception covers only the point that needs it (e.g. the enhanced standard method), the rest stays as Clean Core as possible. The generation gets this rule and the reference check reports every standard table read with its CDS alternative. Block = "Write to SAP" is not allowed while one is found; Warn = asks; Off = no rule.',
        opts: [['block', 'Block'], ['warn', 'Warn'], ['off', 'Off']] },
      { key: 'exception_language_version', kind: 'select', label: 'Standard ABAP for Clean Core exceptions', desc: 'A class that inherits from a standard class that is not released (e.g. a view exit subclass) cannot be "ABAP for Cloud Development": SAP does not activate it. Automatic = when writing it, the bridge switches the class to Standard ABAP (the same property as Eclipse → Properties → ABAP Language Version) before activating, and the generation does not apply the released-only rule to it. Needs the current ADT bridge on the VM.',
        opts: [['auto', 'Automatic'], ['off', 'Off']] },
      { key: 'parent_investigation', kind: 'select', label: 'Investigate generic parameters of the parent class', desc: 'For a subclass of a standard class whose methods have generic parameters (ANY TABLE / ANY / DATA), before generating the AI reads SAP with read-only tools (the parent implementation, its callers, the list structures) to find the real row type and the component names the code needs. The facts go into the generation prompt and are kept in the object.',
        opts: [['auto', 'Automatic'], ['off', 'Off']] },
      { key: 'parent_investigation_max_tokens', kind: 'number', min: 1000, label: 'Parent investigation max tokens', desc: 'Maximum output tokens of that investigation.' },
      { key: 'ref_check_max_tokens', kind: 'number', min: 1000, label: 'Reference check max tokens', desc: 'Maximum output tokens of one check of references in SAP.' },
      { key: 'coverage_max_tokens', kind: 'number', min: 1000, label: 'Coverage check max tokens', desc: 'Maximum output tokens of one coverage check.' },
    ]},
    { title: 'Writing to SAP', fields: [
      { key: 'write_timeout_s',          kind: 'number', min: 1, label: 'Write timeout (s)', desc: 'Timeout of one write or release request through the ADT bridge.' },
      { key: 'write_retries',            kind: 'number', min: 0, max: 5, label: 'Write retries', desc: 'Extra tries on network errors, timeouts and HTTP 5xx. SAP validation errors are never retried.' },
      { key: 'auto_fix_syntax_attempts', kind: 'number', min: 0, max: 5, label: 'Auto-fix syntax errors', desc: 'Times the implementation model may fix the code from the SAP syntax error and write it again (0 = off).' },
    ]},
    { title: 'Transport naming', fields: [
      { key: 'transport_description_template', kind: 'text', label: 'Transport description', desc: 'Short text of the transport created for a case. Placeholders: {case_ref} {title} {case_id} {date}.' },
      { key: 'transport_description_max',      kind: 'number', min: 1, max: 60, label: 'Description max length', desc: 'Characters of the transport short text (SAP allows at most 60).' },
    ]},
    { title: 'Bridge / VPN health', fields: [
      { key: 'bridge_poll_s',       kind: 'number', min: 1, label: 'Bridge poll interval (s)', desc: 'How often the VM / ADT bridge is checked while waiting for it to reconnect after a restart.' },
      { key: 'vpn_wait_s',          kind: 'number', min: 0, label: 'VPN start wait (s)', desc: 'Wait after the VPN start command before checking the VPN status again.' },
      { key: 'sap_check_attempts',  kind: 'number', min: 1, max: 10, label: 'SAP check attempts', desc: 'Attempts of the SAP connectivity check in the infrastructure check.' },
      { key: 'sap_check_timeout_s', kind: 'number', min: 1, label: 'SAP check timeout (s)', desc: 'Timeout of each SAP connectivity check attempt.' },
      { key: 'mcp_test_timeout_s',  kind: 'number', min: 1, label: 'MCP tool test timeout (s)', desc: 'Timeout of the MCP tool chain test (R+W and R/O servers) in the infrastructure check.' },
    ]},
    { title: 'Existing objects in SAP (safety net)', fields: [
      { key: 'existing_detect', kind: 'select', label: 'Detect existing objects in the Setup', desc: 'Adds "Existing objects in SAP" to the pipeline Setup: the AI reads SAP (transports whose text names the case, the case\'s package and transport, object texts) and matches what it finds to the blueprint objects. Accepting a match renames the blueprint object to the SAP name, so the run revises it instead of creating a duplicate.',
        opts: [['on', 'On'], ['off', 'Off']] },
      { key: 'existing_detect_before_run', kind: 'select', label: 'Before a run', desc: 'When the blueprint changed since the last detection, the run detects again first. Stop = nothing is written while a blueprint object has an unconfirmed counterpart in SAP (accept or dismiss it in the Setup). Warn = log it and continue. Off = no check.',
        opts: [['stop', 'Stop the run'], ['warn', 'Warn only'], ['off', 'Off']] },
      { key: 'existing_detect_max_tokens', kind: 'number', min: 1000, label: 'Detection max tokens', desc: 'Maximum output tokens of one detection.' },
      { key: 'existing_detect_max_age_min', kind: 'number', min: 0, label: 'Detect again after (minutes)', desc: 'A run — of one object or of all — detects again first when the last detection is older than this, or when the blueprint changed. 0 = before every run.' },
    ]},
    { title: 'Technical tests', fields: [
      { key: 'tech_test_model', kind: 'select', label: 'Technical tests model', desc: 'Model that plans and runs the read-only technical tests (last step of the pipeline).',
        opts: [['', 'Same as the generation model'], ['claude-haiku-5-5', 'Claude Haiku 5.5'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5'], ['claude-opus-5-5', 'Claude Opus 5.5']] },
      { key: 'tech_test_max_tool_calls', kind: 'number', min: 3, label: 'Maximum SAP tool calls', desc: 'Read-only SAP tool calls the AI may make in one run of the technical tests.' },
      { key: 'tech_test_max_tokens', kind: 'number', min: 2000, label: 'Technical tests max tokens', desc: 'Maximum output tokens of one run.' },
      { key: 'tech_test_keep_runs', kind: 'number', min: 1, label: 'Runs kept per case', desc: 'Older runs are removed from the history.' },
      { key: 'tech_test_instructions', kind: 'text', label: 'Extra instructions', desc: 'Added to every technical test (e.g. checks your organization always wants).' },
      { key: 'tech_report_standby', kind: 'select', label: 'Report with alternatives', desc: 'Sending a technical tests report that asks the customer to choose an alternative puts the case on standby (with a comment) until the customer decides on the report page.',
        opts: [['on', 'Put the case on standby'], ['off', 'Do not change the case status']] },
      { key: 'tech_test_split', kind: 'select', label: 'Technical tests in two calls', desc: 'Two shorter AI calls (objects and the call of the enhancement / customizing, test data and logic), each with half of the SAP tool calls, merged in one run — each one ends within the AI server time limit. Off = one call with everything.',
        opts: [['on', 'Two calls'], ['off', 'One call']] },
      { key: 'tech_test_source_objects', kind: 'number', min: 0, label: 'Sources read by the platform', desc: 'Objects whose source the SAP tools cannot open (e.g. the code of an implicit enhancement): the platform reads them by their ADT path and gives them to the test. 0 = off.' },
      { key: 'tech_test_source_chars', kind: 'number', min: 1000, label: 'Characters of each source', desc: 'Characters of each of those sources given to the test.' },
      { key: 'runtime_confirmations_keep', kind: 'number', min: 1, label: 'Runtime confirmations kept', desc: 'Confirmations recorded by the consultant (process run in the system, result seen on screen) kept per case.' },
      { key: 'ui_layer_rule', kind: 'textarea', label: 'UI layer and Clean Core rule', desc: 'Added to every investigation in SAP (alternatives, chosen alternative, technical tests report): where to look when the requirement only shows data on a screen, verify how the standard creates a class before proposing a subclass, released CDS views even inside a Clean Core exception. Empty = the platform default.' },
      { key: 'tech_report_to_functional', kind: 'select', label: 'Report without decisions', desc: 'Sending a technical tests report with no alternatives and verdict ready (or ready with warnings) moves the case to Functional Test (when its lifecycle has that stage). The customer then records the results of the functional tests on the report page: the checklist, incidents, comments and attachments.',
        opts: [['on', 'Move the case to Functional Test'], ['off', 'Do not change the case status']] },
      { key: 'test_plan_max_scenarios', kind: 'number', min: 1, label: 'Test plan by scenarios: maximum scenarios', desc: 'Activities → Generate test plan (functional / UAT): the AI designs as many scenarios as the scope needs (main flow, variants, validations, negative, boundary, regression), up to this number. Sources: approved spec and its requirements, technical tests report (checklist and customer results), last technical test run, runtime confirmations.' },
      { key: 'test_plan_max_tokens', kind: 'number', min: 4000, label: 'Test plan by scenarios: tokens', desc: 'Maximum output of the plan; a cut answer is asked again once with twice this (at most 64000).' },
      { key: 'test_plan_spec_chars', kind: 'number', min: 2000, label: 'Test plan by scenarios: characters of the spec', desc: 'Characters of the approved specification sent to the plan.' },
      { key: 'tech_report_checklist_min', kind: 'number', min: 1, label: 'Functional tests checklist: minimum points', desc: 'Points the AI proposes for the customer to test (the consultant can edit them in the draft).' },
      { key: 'tech_report_checklist_max', kind: 'number', min: 1, label: 'Functional tests checklist: maximum points', desc: 'Upper limit of those points.' },
      { key: 'tech_report_files_max', kind: 'number', min: 0, label: 'Attachments of the test results', desc: 'Files (notes of the tests, screenshots) the person who tested can attach on the report page. 0 = no attachments.' },
      { key: 'tech_report_file_mb', kind: 'number', min: 1, label: 'MB per attachment', desc: 'Size of each attachment (at most 10 MB, the storage limit).' },
      { key: 'tech_report_link_days', kind: 'number', min: 1, label: 'Days the report link is valid', desc: 'Counted from the last save of the report; after that the page shows the link expired.' },
      { key: 'tech_report_pending_categories', kind: 'textarea', label: 'Categories of the pending items', desc: 'One per line: Name | #colour | words that classify an item (comma separated). An item can also start with [Name]. The last line is used when no word matches. Known names (Transporte, Datos de prueba, Configuración, Código, Accesos y autorizaciones, Limpieza, Pruebas funcionales) keep their icon.' },
      { key: 'tech_report_pending_defaults', kind: 'textarea', label: 'Pending items always reminded', desc: 'One per line, added to the pending items of every report. The report also adds the objects in a local package and the manual objects not verified.' },
      { key: 'tech_test_module_hints', kind: 'hints', label: 'Hints per module', desc: 'Knowledge of a module (tables, how its enhancements are called, what cannot be read) added to the technical tests of the cases that mention one of the match terms (title, description, SAP area or objects). The general instructions stay the same for every module.' },
    ]},
    { title: 'Changes to existing code', fields: [
      { key: 'modification_rules', kind: 'select', label: 'Mark the changes', desc: 'When the platform revises an object that already exists in SAP, the model must put every added block between BEGIN / END comment lines of the case and, for code it replaces, leave the old code commented out with its own comment line instead of deleting it.',
        opts: [['on', 'On'], ['off', 'Off']] },
      { key: 'modification_old_code', kind: 'select', label: 'Replaced code', desc: 'Comment out = the old code stays in the object, commented out, after its comment line. Delete = it may be removed (the new code is still marked).',
        opts: [['comment', 'Comment it out'], ['delete', 'Delete it']] },
      { key: 'modification_tag', kind: 'text', label: 'Tag of the marks', desc: 'Identifies the change in the comments. Placeholders: {case_ref} {transport} {case_id}.' },
      { key: 'modification_mark_begin', kind: 'text', label: 'Begin of added code', desc: 'Comment line before each added block. Placeholders: {tag} {date} {user} {reason} (the model writes the reason). ABAP comments start with " (or * in column 1).' },
      { key: 'modification_mark_end', kind: 'text', label: 'End of added code', desc: 'Comment line after each added block. Placeholders: {tag} {date} {user}.' },
      { key: 'modification_mark_commented', kind: 'text', label: 'Before commented-out code', desc: 'Comment line before the old code left commented out. Placeholders: {tag} {date} {user} {reason}.' },
      { key: 'modification_check', kind: 'select', label: 'Check of changes to existing code', desc: 'Before writing (and in the review): previous code lines that are neither in the new code nor left commented out, and added code with no BEGIN mark of the case. Block = the object is not written. Warn = shown in the review and the log.',
        opts: [['block', 'Block the write'], ['warn', 'Warn'], ['off', 'Off']] },
    ]},
    { title: 'Package check before the release', fields: [
      { key: 'package_check', kind: 'select', label: 'Check the package of the objects in SAP', desc: 'Adds "Package in SAP" to Results and to Transports → Release: a read-only search in SAP (no AI) reads the package of each blueprint object (key-user fields by their generated objects) and flags the ones in a local package, which cannot be transported.',
        opts: [['on', 'On'], ['off', 'Off']] },
      { key: 'package_check_on_release', kind: 'select', label: 'Releasing with objects in a local package', desc: 'When the case\'s transport is released, the check runs first. Block = the release stops while an object is in a local package. Warn = log it and release. Off = no check at release.',
        opts: [['block', 'Block the release'], ['warn', 'Warn only'], ['off', 'Off']] },
      { key: 'package_check_local_packages', kind: 'text', label: 'Local packages', desc: 'Packages that cannot be transported, separated by commas. Packages that start with $ are always local.' },
    ]},
    { title: 'Manual objects — verification in SAP', fields: [
      { key: 'manual_verify', kind: 'select', label: 'Verify manual objects in SAP', desc: 'Adds "Verify in SAP" to manual objects (custom fields, customizing, BAdI implementations, packages): the AI reads SAP with read-only tools and confirms the object exists with the expected type, length and package. Automatic objects then wait until the manual objects they depend on are verified. Off = "Mark done (manual)" only, as before.',
        opts: [['on', 'On'], ['off', 'Off']] },
      { key: 'manual_verify_before_run', kind: 'select', label: 'Verify before the run', desc: 'At the start of a run, verify the manual objects the automatic ones need (the ones that do not wait for an automatic object themselves) that were not verified yet.',
        opts: [['on', 'On'], ['off', 'Off']] },
      { key: 'manual_verify_on_fail', kind: 'select', label: 'When a manual object is not in place', desc: 'Stop the run = nothing is written until it is created. Block dependents = only the automatic objects that depend on it wait. Warn = continue anyway.',
        opts: [['stop', 'Stop the run'], ['dependents', 'Block dependents'], ['warn', 'Warn only']] },
      { key: 'manual_verify_unverifiable', kind: 'select', label: 'When SAP cannot be read', desc: 'For objects the read-only tools cannot read (some customizing, or the SAP connection is down).',
        opts: [['continue', 'Continue (log a warning)'], ['fail', 'Treat as not in place']] },
      { key: 'manual_verify_model', kind: 'select', label: 'Verification model', desc: 'Model that reads SAP to verify manual objects.',
        opts: [['', 'Same as the implementation model'], ['claude-haiku-4-5-20251001', 'Claude Haiku 4.5'], ['claude-haiku-5-5', 'Claude Haiku 5.5'], ['claude-sonnet-4-6', 'Claude Sonnet 4.6'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5']] },
      { key: 'manual_verify_max_tokens', kind: 'number', min: 512, label: 'Verification max tokens', desc: 'Maximum output tokens of one manual-object verification.' },
      { key: 'autoconfig_packages', kind: 'select', label: 'Customizing tools on packages', desc: 'Package objects of the blueprint (e.g. TRANSPORT_PKG_<name>, or a description that starts with "Paquete" / "Package") are repository objects created in ADT or SE21. Block = their config object shows an ADT / SE21 package guide instead of SPRO / BCset / Auto Config. Allow = show all the tools, as before.',
        opts: [['block', 'Block (package guide only)'], ['allow', 'Allow']] },
      { key: 'autoconfig_keyuser_fields', kind: 'select', label: 'Customizing tools on key-user custom fields', desc: 'Key-user custom fields (ZZ1_ / YY1_) are created only in the Custom Fields app. Block = their config object shows a Custom Fields app guide instead of SPRO / BCset / Auto Config (an ABAP script cannot create them). Allow = show all the tools, as before.',
        opts: [['block', 'Block (app guide only)'], ['allow', 'Allow']] },
    ]},
  ];

  const OBJECT_TYPE_ROWS = Object.keys(SAP_ADT_OBJECT_MAP_DEFAULTS);

  function Toggle({ value, onChange, label, desc, disabled }) {
    return (
      <div className="flex items-start gap-3 py-3 border-b border-gray-100 last:border-b-0">
        <button
          type="button"
          onClick={() => onChange(!value)}
          disabled={disabled}
          className={`mt-0.5 w-9 h-5 rounded-full transition-colors flex-shrink-0 ${value ? 'bg-blue-500' : 'bg-gray-300'} disabled:opacity-50`}
        >
          <span className={`block w-4 h-4 rounded-full bg-white shadow transition-transform mx-0.5 ${value ? 'translate-x-4' : 'translate-x-0'}`} />
        </button>
        <div>
          <div className="text-sm font-medium text-gray-800">{label}</div>
          {desc && <div className="text-xs text-gray-500 mt-0.5">{desc}</div>}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
      <div className="px-6 py-4 border-b border-gray-100">
        <h3 className="text-sm font-semibold text-gray-800">SAP MCP ADT Policy</h3>
        <p className="text-xs text-gray-500 mt-0.5">4-layer configuration for SAP MCP operations — rules, object type mapping, write policy and system capabilities.</p>
      </div>

      <div className="flex gap-0 border-b border-gray-100 overflow-x-auto">
        {LAYERS.map(l => (
          <button
            key={l.id}
            type="button"
            onClick={() => setActiveLayer(l.id)}
            className={`px-4 py-3 text-xs font-medium transition-colors border-b-2 -mb-px whitespace-nowrap ${activeLayer === l.id ? 'border-blue-500 text-blue-700 bg-blue-50' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
          >
            <div>{l.label}</div>
            <div className="text-gray-400 font-normal hidden sm:block">{l.desc}</div>
          </button>
        ))}
      </div>

      <div className="p-6 space-y-4">

        {activeLayer === 'rules' && (
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">MCP Operation Rules (injected into generation prompt for non-ADT mode)</label>
            <textarea
              value={rulesText}
              onChange={e => setRulesText(e.target.value)}
              disabled={!canEdit}
              rows={20}
              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50 bg-white resize-y"
            />
            <p className="text-xs text-gray-400 mt-1">These rules are appended to the generation prompt so the LLM follows your SAP conventions when using MCP tools.</p>
          </div>
        )}

        {activeLayer === 'objects' && (
          <div>
            <p className="text-xs text-gray-500 mb-3">Override ADT path templates per object type. Leave blank to use built-in defaults. Only fill rows you need to customise.</p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-gray-100">
                    <th className="text-left py-2 pr-3 text-gray-600 font-medium w-28">Type</th>
                    <th className="text-left py-2 pr-2 text-gray-600 font-medium">Path template (override)</th>
                    <th className="text-left py-2 pr-2 text-gray-600 font-medium">URL template (override)</th>
                    <th className="text-left py-2 text-gray-600 font-medium w-28">Objtype</th>
                  </tr>
                </thead>
                <tbody>
                  {OBJECT_TYPE_ROWS.map(ot => {
                    const dflt = SAP_ADT_OBJECT_MAP_DEFAULTS[ot];
                    const override = objectMap[ot] ?? {};
                    const inpCls = "w-full border border-gray-200 rounded-lg px-2 py-1 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-gray-50 bg-white placeholder:text-gray-300";
                    return (
                      <tr key={ot} className="border-b border-gray-50">
                        <td className="py-1.5 pr-3 font-mono text-gray-700 align-top">{ot}</td>
                        <td className="py-1.5 pr-2 align-top">
                          <input value={override.pathTpl ?? ''} disabled={!canEdit} placeholder={dflt.pathTpl ?? '(no source)'} className={inpCls}
                            onChange={e => setObjectMap(p => { const v = e.target.value; const cur = p[ot] ?? {}; return { ...p, [ot]: v ? { ...cur, pathTpl: v } : (({ pathTpl: _, ...r }) => r)(cur) }; })} />
                        </td>
                        <td className="py-1.5 pr-2 align-top">
                          <input value={override.urlTpl ?? ''} disabled={!canEdit} placeholder={dflt.urlTpl ?? '(no URL)'} className={inpCls}
                            onChange={e => setObjectMap(p => { const v = e.target.value; const cur = p[ot] ?? {}; return { ...p, [ot]: v ? { ...cur, urlTpl: v } : (({ urlTpl: _, ...r }) => r)(cur) }; })} />
                        </td>
                        <td className="py-1.5 align-top">
                          <input value={override.objtype ?? ''} disabled={!canEdit} placeholder={dflt.objtype ?? ''} className={inpCls}
                            onChange={e => setObjectMap(p => { const v = e.target.value; const cur = p[ot] ?? {}; return { ...p, [ot]: v ? { ...cur, objtype: v } : (({ objtype: _, ...r }) => r)(cur) }; })} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-gray-400 mt-2">Placeholders: <code className="bg-gray-100 px-1 rounded">{'{N}'}</code> object name, <code className="bg-gray-100 px-1 rounded">{'{FG}'}</code> function group, <code className="bg-gray-100 px-1 rounded">{'{FM}'}</code> function module.</p>
          </div>
        )}

        {activeLayer === 'policy' && (
          <div>
            <p className="text-xs text-gray-500 mb-1">These toggles control what the bridge does on each write operation. Changes take effect immediately on the next run.</p>
            {(() => {
              const pkgMode = resolvePolicies(settings).sap_require_package.mode;
              return (
                <div className="flex items-start gap-3 py-2.5 border-b border-gray-100 dark:border-white/10">
                  <Lock size={14} className="text-gray-400 mt-0.5 flex-shrink-0" />
                  <div className="text-xs">
                    <p className="font-medium text-gray-800 dark:text-white/80">Require Package: <span className="font-semibold">{pkgMode === 'block' ? 'Block' : pkgMode === 'warn' ? 'Warn' : 'Off'}</span> (global)</p>
                    <p className="text-gray-500 dark:text-white/45 mt-0.5">Set in Settings → Validations → "SAP package required (no $TMP)", where partners, customers and projects can override it. The bridge follows that rule.</p>
                  </div>
                </div>
              );
            })()}
            <Toggle value={policy.transportDescFromSpec}  onChange={v => setPolicy(p => ({ ...p, transportDescFromSpec: v }))}  disabled={!canEdit} label="Transport description from approved spec" desc="When a case has no transport description of its own, use the one the approved spec requires (a quoted order name, e.g. PYSHIFT TM-015: ... V01) instead of the default template. The consultant can still change it per case in the SAP Implementation setup." />
            <Toggle value={policy.packageFromSpec}        onChange={v => setPolicy(p => ({ ...p, packageFromSpec: v }))}        disabled={!canEdit} label="Package from approved spec" desc="When a case's SAP package is empty, fill it in with the development package the approved spec names (e.g. a Z package in its technical objects). The consultant can still change it." />
            <Toggle value={policy.autoCreateTransport}    onChange={v => setPolicy(p => ({ ...p, autoCreateTransport: v }))}    disabled={!canEdit} label="Auto-create Transport"     desc="Automatically create a Workbench transport request when package ≠ $TMP and no TR is provided." />
            <Toggle value={policy.syntaxCheckBeforeWrite} onChange={v => setPolicy(p => ({ ...p, syntaxCheckBeforeWrite: v }))} disabled={!canEdit} label="Syntax Check Before Write" desc="Run syntaxCheckCode via R+W MCP before saving. Requires the syntaxCheckCode tool." />
            <Toggle value={policy.stopOnSyntaxError}      onChange={v => setPolicy(p => ({ ...p, stopOnSyntaxError: v }))}      disabled={!canEdit} label="Stop on Syntax Error"      desc="Abort the write if syntax check returns errors. Only relevant when Syntax Check is enabled." />
            <Toggle value={policy.activateAfterWrite}     onChange={v => setPolicy(p => ({ ...p, activateAfterWrite: v }))}     disabled={!canEdit} label="Activate After Write"      desc="Call activateByName after setObjectSource to make the object active in SAP." />
            <Toggle value={policy.verifyAfterWrite}       onChange={v => setPolicy(p => ({ ...p, verifyAfterWrite: v }))}       disabled={!canEdit} label="Verify After Write (R/O)"  desc="Read back the object with the R/O MCP server after write to confirm it exists in SAP." />
          </div>
        )}

        {activeLayer === 'caps' && (
          <div>
            <p className="text-xs text-gray-500 mb-1">Mark which features your SAP system supports. The bridge skips unavailable operations automatically.</p>
            <Toggle value={caps.hasCts}        onChange={v => setCaps(p => ({ ...p, hasCts: v }))}        disabled={!canEdit} label="CTS API (transport creation)"    desc="SAP supports ADT CTS REST API for creating transport requests (/sap/bc/adt/cts/transportrequests)." />
            <Toggle value={caps.hasRwMcp}      onChange={v => setCaps(p => ({ ...p, hasRwMcp: v }))}      disabled={!canEdit} label="R+W MCP (mcp-abap-abap-adt-api)" desc="The 127-tool read+write MCP server is installed and running on the VM alongside the bridge." />
            <Toggle value={caps.hasRoMcp}      onChange={v => setCaps(p => ({ ...p, hasRoMcp: v }))}      disabled={!canEdit} label="R/O MCP (mcp-abap-adt)"          desc="The 16-tool read-only MCP server is installed and running on the VM alongside the bridge." />
            <Toggle value={caps.hasSyntaxCheck} onChange={v => setCaps(p => ({ ...p, hasSyntaxCheck: v }))} disabled={!canEdit} label="Syntax Check tool"              desc="The syntaxCheckCode tool is available in the R+W MCP server." />
            <Toggle value={caps.hasActivation} onChange={v => setCaps(p => ({ ...p, hasActivation: v }))} disabled={!canEdit} label="Activation tool"                  desc="The activateByName tool is available in the R+W MCP server." />
          </div>
        )}

        {activeLayer === 'impl' && (
          <div className="space-y-5">
            <p className="text-xs text-gray-500 dark:text-white/45">Settings of the automatic SAP implementation. Empty or invalid numbers use the default shown as placeholder. Changes apply on the next run.</p>
            {IMPL_SECTIONS.map(sec => (
              <div key={sec.title} className="border border-gray-100 dark:border-white/10 rounded-xl overflow-hidden">
                <div className="px-4 py-2 bg-gray-50 dark:bg-white/5 border-b border-gray-100 dark:border-white/10">
                  <span className="text-xs font-semibold text-gray-700 dark:text-white/80">{sec.title}</span>
                </div>
                <div className="px-4">
                  {sec.fields.map(f => {
                    const inpCls = "w-full border border-gray-200 dark:border-white/15 rounded-lg px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-gray-50 dark:disabled:bg-gray-800 bg-white dark:bg-gray-800 dark:text-white placeholder:text-gray-300";
                    const dflt = SAP_IMPL_POLICY_DEFAULTS[f.key];
                    return (
                      <div key={f.key} className="grid grid-cols-1 sm:grid-cols-[1fr_14rem] gap-2 sm:gap-4 py-3 border-b border-gray-100 dark:border-white/10 last:border-b-0 items-center">
                        <div>
                          <div className="text-sm font-medium text-gray-800 dark:text-white/85">{f.label}</div>
                          <div className="text-xs text-gray-500 dark:text-white/45 mt-0.5">{f.desc}</div>
                        </div>
                        {f.kind === 'select' ? (
                          <select value={impl[f.key] ?? dflt} disabled={!canEdit} className={inpCls}
                            onChange={e => setImpl(p => ({ ...p, [f.key]: e.target.value }))}>
                            {f.opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                          </select>
                        ) : f.kind === 'textarea' ? (
                          <textarea rows={4} value={impl[f.key] ?? dflt ?? ''} disabled={!canEdit} className={`${inpCls} w-full`}
                            onChange={e => setImpl(p => ({ ...p, [f.key]: e.target.value }))} />
                        ) : f.kind === 'hints' ? (
                          <div className="space-y-2 w-full">
                            {(Array.isArray(impl[f.key]) ? impl[f.key] : (Array.isArray(dflt) ? dflt : [])).map((h, i, arr) => {
                              const upd = patch => setImpl(p => ({ ...p, [f.key]: arr.map((x, k) => k === i ? { ...x, ...patch } : x) }));
                              return (
                                <div key={i} className="rounded-lg border border-gray-200 dark:border-white/10 p-2 space-y-1">
                                  <div className="flex gap-2">
                                    <input value={h.name ?? ''} disabled={!canEdit} placeholder="SAP TM" className={`${inpCls} w-32`} onChange={e => upd({ name: e.target.value })} />
                                    <input value={h.match ?? ''} disabled={!canEdit} placeholder="/SCMTMS/, freight unit" className={`${inpCls} flex-1 font-mono`} onChange={e => upd({ match: e.target.value })} />
                                    {canEdit && <button type="button" onClick={() => setImpl(p => ({ ...p, [f.key]: arr.filter((_, k) => k !== i) }))} className="text-red-600 px-1"><X size={12} /></button>}
                                  </div>
                                  <textarea rows={4} value={h.hint ?? ''} disabled={!canEdit} className={`${inpCls} w-full text-xs`} onChange={e => upd({ hint: e.target.value })} />
                                </div>
                              );
                            })}
                            {canEdit && <button type="button" onClick={() => setImpl(p => ({ ...p, [f.key]: [...(Array.isArray(p[f.key]) ? p[f.key] : (Array.isArray(dflt) ? dflt : [])), { name: '', match: '', hint: '' }] }))}
                              className="text-xs font-semibold text-blue-600">+ Add module</button>}
                            <p className="text-[10px] text-gray-400">Name · match terms (comma separated, any of them in the case) · hint</p>
                          </div>
                        ) : f.kind === 'text' ? (
                          <input value={impl[f.key] ?? ''} disabled={!canEdit} placeholder={String(dflt)} className={`${inpCls} font-mono`}
                            onChange={e => setImpl(p => ({ ...p, [f.key]: e.target.value }))} />
                        ) : (
                          <input type="number" min={f.min} max={f.max} value={impl[f.key] ?? ''} disabled={!canEdit} placeholder={String(dflt)} className={inpCls}
                            onChange={e => setImpl(p => ({ ...p, [f.key]: e.target.value === '' ? '' : Number(e.target.value) }))} />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {activeLayer === 'pipeline' && (
          <div className="space-y-5">
            <p className="text-xs text-gray-500">Control which pipeline stages use MCP/ADT and what context they include. Changes apply immediately on the next run.</p>

            {/* Stage controls */}
            {[
              { key: 'analyze',   label: 'Analyze Context',   toggles: [
                { field: 'use_mcp',           label: 'Use MCP for SAP object verification',        desc: 'Pass MCP servers when verifying SAP object existence during the Analyze stage.' },
                { field: 'include_mcp_rules', label: 'Include MCP Rules in analyze prompt',        desc: 'Append sap_mcp_rules text to the analyze system prompt.' },
              ]},
              { key: 'specs',     label: 'Generate Specs',    toggles: [
                { field: 'use_mcp',              label: 'Use MCP for spec generation',             desc: 'Pass MCP servers to Claude when generating specifications.' },
                { field: 'include_mcp_rules',    label: 'Include MCP Rules in spec generation',   desc: 'Append sap_mcp_rules text to the spec generation system prompt.' },
                { field: 'include_capabilities', label: 'Include SAP Capabilities in context',    desc: 'Add the Capabilities flags (S/4HANA, CDS, CTS, syntax check, activation) to the spec generation prompt.' },
              ]},
              { key: 'blueprint', label: 'Generate Blueprint', toggles: [
                { field: 'use_mcp',              label: 'Use MCP for blueprint generation',       desc: 'Pass MCP servers when generating the blueprint object list (non-ADT connections only).' },
                { field: 'include_mcp_rules',    label: 'Include MCP Rules',                      desc: 'Append sap_mcp_rules text to the blueprint generation prompt.' },
                { field: 'include_capabilities', label: 'Include SAP Capabilities in context',    desc: 'Add the Capabilities flags to the blueprint generation prompt.' },
              ]},
              { key: 'implement', label: 'Implement Objects', toggles: [
                { field: 'use_mcp',              label: 'Use MCP (non-ADT mode)',                 desc: 'Pass MCP servers during ABAP code generation in non-ADT mode.' },
                { field: 'include_mcp_rules',    label: 'Include MCP Rules in generation prompt', desc: 'Append sap_mcp_rules text to the ABAP code generation prompt.' },
                { field: 'include_capabilities', label: 'Include SAP Capabilities in context',    desc: 'Add the Capabilities flags to the ABAP code generation prompt.' },
              ]},
            ].map(({ key, label, toggles }) => {
              const dflt = MCP_ADT_PIPELINE_POLICY_DEFAULTS.stages[key] ?? {};
              const cur  = { ...dflt, ...(pipelinePolicy.stages?.[key] ?? {}) };
              return (
                <div key={key} className="border border-gray-100 rounded-xl overflow-hidden">
                  <div className="px-4 py-2 bg-gray-50 border-b border-gray-100">
                    <span className="text-xs font-semibold text-gray-700">{label}</span>
                  </div>
                  <div className="px-4">
                    {toggles.map(t => (
                      <Toggle key={t.field}
                        value={cur[t.field] ?? false}
                        onChange={v => setPipelinePolicy(p => ({
                          ...p,
                          stages: { ...p.stages, [key]: { ...(p.stages?.[key] ?? dflt), [t.field]: v } },
                        }))}
                        disabled={!canEdit}
                        label={t.label}
                        desc={t.desc}
                      />
                    ))}
                  </div>
                </div>
              );
            })}

            {/* Object type mode table */}
            <div>
              <p className="text-xs font-medium text-gray-600 mb-2">Object Type Modes</p>
              <p className="text-xs text-gray-400 mb-3">Controls how each SAP object type is handled during blueprint generation and implementation.</p>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-gray-100">
                      <th className="text-left py-2 pr-4 text-gray-600 font-medium w-36">Object Type</th>
                      <th className="text-left py-2 text-gray-600 font-medium">Mode</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.keys(MCP_ADT_PIPELINE_POLICY_DEFAULTS.object_types).map(ot => {
                      const cur = pipelinePolicy.object_types?.[ot] ?? MCP_ADT_PIPELINE_POLICY_DEFAULTS.object_types[ot];
                      return (
                        <tr key={ot} className="border-b border-gray-50">
                          <td className="py-1.5 pr-4 font-mono text-gray-700 align-middle">{ot}</td>
                          <td className="py-1.5 align-middle">
                            <select
                              value={cur}
                              disabled={!canEdit}
                              onChange={e => setPipelinePolicy(p => ({
                                ...p,
                                object_types: { ...p.object_types, [ot]: e.target.value },
                              }))}
                              className="border border-gray-200 rounded-lg px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-gray-50 bg-white"
                            >
                              <option value="manual">manual — configure in SAP</option>
                              <option value="adt-create-only">adt-create-only — ADT skeleton, set props in SE11/SE91</option>
                              <option value="ai-generate">ai-generate — AI generates ABAP, writes via ADT</option>
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

      </div>

      {canEdit && (
        <div className="px-6 py-4 border-t border-gray-100 flex items-center gap-3">
          <button type="button" onClick={handleSave} disabled={saving}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl disabled:opacity-50 transition-colors">
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button type="button" onClick={handleReset} disabled={saving}
            className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-xl disabled:opacity-50 transition-colors">
            Reset to defaults
          </button>
          {saved && <span className="text-xs text-green-600 font-medium flex items-center gap-1"><CheckCircle2 size={12} />Saved</span>}
        </div>
      )}
    </div>
  );
}

export { useClientProfile, sapCapabilitiesNote, pipelineStage, sapMcpRulesText, ABAP_STANDARDS_DEFAULTS, resolveAbapStandards, buildAbapStandardsPrompt, sapObjectPath, SAP_ENV_TYPE_META, SapIntegrationPanel, ProjectSapEnvPanel, ProjectOwnSapPanel, AbapStandardsPanel, AbapTemplatesSection, SAP_OBJECT_TYPES, SapImplementationTab, SapBlueprintCanvas, BP_PHASES, BP_TYPES, BP_STATUS_STYLE, sapLiveCheck, sapFetchSource, detectSapObjectType, SapMcpPolicyPanel, SAP_ADT_WRITE_POLICY_DEFAULTS, SAP_ADT_CAPABILITIES_DEFAULTS, SAP_MCP_RULES_DEFAULTS, SAP_ADT_OBJECT_MAP_DEFAULTS, resolveObjectTypeConfig, MCP_ADT_PIPELINE_POLICY_DEFAULTS, ABAP_CLOUD_ADT_OBJECT_MAP_PRESET };
