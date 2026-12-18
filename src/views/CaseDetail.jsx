import { isVideoDoc, isVideoFile, VIDEO_EXTS, videoAnalysisName, analyzeVideoToDocument } from "../lib/videoAnalysis.js";
import { sapIntegrationForMe } from "../lib/sapCreds.js";
import { specAnalysisPolicy, modificationRegex } from "../lib/specAnalysisPolicy.js";
import { Film as _LFilm, Sparkles as _LSparkles } from "lucide-react";
import { PauseCircle as _LPauseCircle } from "lucide-react";
import { Lock as _LLock } from "lucide-react";
import { AlertTriangle as _LAlertTriangle } from "lucide-react";
import { Zap as _LZap } from "lucide-react";
import { Ico } from "../components/Ico.jsx";
import { BRAND_MARK_HTML } from "../lib/brand.js";
import { CaseSlaPanel } from "../components/SlaPanels.jsx";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { ClosePlanModal, PlanVersionsCard, specVersionOf, previousPlanActivities } from "../components/PlanVersions.jsx";
import {
  Activity, AlertTriangle, Archive, BadgeCheck, BarChart2, Briefcase,
  Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp,
  ClipboardList, Clock, Code2, Crosshair, Download, ExternalLink, Eye, FileImage, FileText,
  Flag, FolderOpen, Globe, Handshake, Inbox, Layers, LayoutTemplate, Link,
  Link2, ListChecks, Lock, MessageSquare, Monitor, Paperclip, PauseCircle, Pencil,
  Play, Receipt, RefreshCw, RotateCcw, Search, Send, SlidersHorizontal, Sparkles, Star,
  Target, Trash2, TrendingUp, Truck, Upload, User, UserCheck, UserPlus, Users,
  Wand2, X, XCircle, Zap,
} from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { useT } from "../i18n/index.jsx";
import { useAuth } from "../hooks/useAuth.jsx";
import {
  useMilestones, useCaseComments, useSlaConfig, useSubCases,
  useClientTeamMembers, useInvoices, useTimeEntries, useCaseActivities,
  useCaseDocuments, useProjectDbConnections, getStageRules, activityAdherence,
} from "../hooks/useCoreHooks.js";
import { useCases, useApplications, useRatings } from "../hooks/useCaseHooks.js";
import { useLifecycleTemplates } from "../hooks/useLifecycleHooks.js";
import { usePlanConfig, useSystemSettings, useVisibilitySettings, usePermissions } from "../hooks/useSystemSettings.jsx";
import { pickPlanSpec, devPlanSettings, planObjects, alignWithObjects, planDesignHours, scaleDesign, planTestActivities, applySpecArena, SPEC_NAMES, devPlanItemsForStore } from "../lib/devPlanBase.js";
import { openHtml } from "../lib/openDoc.js";
import ProcessBlueprintTab from "../components/ProcessBlueprintTab.jsx";
import { Workflow as WorkflowIcon } from "lucide-react";
import { notify, notifyManagers, notifyCaseParticipants, callClaude, logEvent, sendEmailToUser } from "../lib/utils.js";
import { Badge, ROLE_LABELS, Spinner, TrustBadge } from "../components/ProfileComponents.jsx";
import { EmptyState, Modal, Input, Textarea, Select } from "../components/ui.jsx";
import { CaseFeedbackModal, ApplicantRankingSection } from "../components/RankingComponents.jsx";
import {
  ProjectFieldEditor,
  getStageIcon, CaseLifecycleTrack, LifecycleFlowDiagram,
  SpecificationTab, GenerationProfileModal,
  buildContextString, buildSectionConstraint, buildGenSuffix, openHtmlInNewTab, htmlStringToPdfBlob,
} from "../components/CaseSubPanels.jsx";
import { TimeLogPanel } from "../components/TimeLogPanel.jsx";
import { CaseFilesPanel } from "../components/CaseFilesPanel.jsx";
import { InvoiceModal } from "../components/InvoiceModal.jsx";
import { InviteConsultantDrawer } from "../components/InviteConsultantDrawer.jsx";
import {
  fmtDate, fmt, cap,
  STATUS_LABEL_KEYS, PRIORITY_LABEL_KEYS, WORK_MODE_LABEL_KEYS,
  EXPERTISE_LABEL_KEYS, AVAIL_LABEL_KEYS, SLA_TIER_LABEL_KEYS,
  INVOICE_STATUS_COLORS, INV_STATUS_LABEL_KEYS, timeAgo,
} from "../lib/uiUtils.jsx";
import { SAP_ENV_TYPE_META, SapImplementationTab, sapLiveCheck, sapFetchSource, detectSapObjectType } from "../components/SapPanels.jsx";
import { TransportTab } from "../components/TransportTab.jsx";
import { useCaseSpecification } from "../hooks/useNotificationHooks.js";
import { GENERATION_CONTEXT_DEFAULTS } from "../lib/constants.js";
import { SaveCaseAsTemplateModal } from "./CaseTemplates.jsx";
import { CreateCaseWizard } from "../components/CreateCaseWizard.jsx";
import { PersonAvatar, ProjectAvatar } from "./Projects.jsx";
import { ClientRatingModal, RatingModal } from "./SystemSettingsView.jsx";
import {
  STATUS_COLORS, CASE_CARD_COLORS, PRIORITY_COLORS, STATUS_CARD_ICONS,
  ROLE_COLORS, APP_STATUS_COLORS, PROJECT_TYPES,
  SAP_AREAS, INDUSTRY_AREAS, LIFECYCLE_PRESETS, lifecycleChoices,
  DEFAULT_ACTIVITY_PHASES, getLifecycleStages, GATE_CONDITIONS, withProposalStage,
  gateTabs,
} from "../lib/businessConstants.js";
import { resolveGate, caseValidationScope } from "../lib/validationPolicies.js";
import { applyArenaEstimate, arenaHours, estimateTotals, IMPL_MODE_LABEL, SENIORITY_LABEL, SENIORITY_LEVELS, estimationFactors } from "../lib/estimation.js";
import { caseEstimationContext, activeAssignment } from "../lib/estimationContext.js";
import { setAiContext } from "../lib/utils.js";
import { setEffortContext, startActivityTracker, flushEffort } from "../lib/effort.js";
import { CaseCostsTab } from "../components/CaseCostsTab.jsx";
import { TimeRangeFields } from "../components/ui.jsx";
import { Coins } from "lucide-react";
import { EffectiveRulesPanel } from "../components/ValidationRulesPanel.jsx";
import { docLanguageFor } from "../lib/specHours.js";
import { generateScenarioTestPlan, createScenarioActivities, applyResultsToPlan, storedTestPlan } from "../lib/functionalTestPlan.js";

// ── HTML document builder for AI-generated markdown docs ──────────────────────
import { buildMarkdownHtmlDoc } from "../lib/markdownDoc.js";
import { countsInPlan } from "../lib/testExecution.js";
import { TestExecutionControl } from "../components/TestExecutionControl.jsx";
import { CaseStatusTab } from "../components/CaseStatusTab.jsx";
import { CaseProposalPendingBanner } from "../components/ProposalCaseApproval.jsx";
import { isAutorunCase, autorunTab } from "../lib/analysisAutorun.js";
import { isHoursTemplateDoc } from "../lib/customerHoursFormat.js";
import { useCaseEffectiveAuth } from "../hooks/useCaseRole.js";

// ── Stable doc-tab helpers (defined outside CaseDetail so refs never change) ──
function DocSectionHeader({ Icon, iconClass, label, count, accent, children }) {
  return (
    <div className="space-y-2">
      <div className={`flex items-center gap-2 pb-1 border-b ${accent ?? 'border-gray-100'}`}>
        <Icon className={`w-3.5 h-3.5 flex-shrink-0 ${iconClass ?? 'text-gray-400'}`} />
        <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</span>
        {count != null && <span className="ml-auto text-xs text-gray-400">{count}</span>}
      </div>
      {children}
    </div>
  );
}
function DocRow({ doc, auth, deleteDocument, canDeleteDoc, openDocInNewTab, t, onDownloadPdf, canDownloadPdf, videoCtl }) {
  const isHtml = doc.file_name?.toLowerCase().endsWith('.html') || (doc.file_type ?? '').includes('html');
  const icon = doc.file_type?.includes("pdf")
    ? <FileText className="w-4 h-4 text-red-600 dark:text-red-400" />
    : doc.file_type?.includes("image")
    ? <FileImage className="w-4 h-4 text-blue-600 dark:text-blue-400" />
    : isHtml
    ? <FileText className="w-4 h-4 text-violet-600 dark:text-violet-400" />
    : isVideoDoc(doc)
    ? <_LFilm className="w-4 h-4 text-blue-600 dark:text-blue-400" />
    : <Paperclip className="w-4 h-4 text-gray-400" />;
  return (
    <div className="flex items-center gap-3 p-3 border border-gray-100 rounded-xl hover:bg-gray-50">
      <div className="flex-shrink-0">{icon}</div>
      <div className="flex-1 min-w-0">
        <button onClick={() => openDocInNewTab(doc)}
          className="font-medium text-sm text-blue-600 hover:underline truncate block text-left w-full">{doc.file_name}</button>
        <div className="text-xs text-gray-400 mt-0.5">
          {doc.file_size_kb ? `${doc.file_size_kb} KB · ` : ""}
          {doc.uploader?.full_name ?? t("reports.unknown")} · {doc.created_at ? new Date(doc.created_at).toLocaleDateString() : ""}
        </div>
        {doc.notes && (
          <p className="text-xs text-gray-500 mt-0.5">{doc.notes.replace(/^\[[^\]]+\]\s*/, '')}</p>
        )}
        {videoCtl?.status && <p className={`text-xs mt-0.5 ${videoCtl.error ? 'text-red-600' : 'text-blue-600'}`}>{videoCtl.status}</p>}
      </div>
      {videoCtl?.onAnalyze && (
        <button onClick={videoCtl.onAnalyze} disabled={videoCtl.busy}
          title={videoCtl.done ? videoCtl.redoTitle : videoCtl.title}
          className="text-xs text-blue-700 px-2 py-1 rounded border border-blue-200 hover:bg-blue-50 flex-shrink-0 whitespace-nowrap inline-flex items-center gap-1 disabled:opacity-50">
          <_LSparkles className={`w-3.5 h-3.5 ${videoCtl.busy ? 'animate-pulse' : ''}`} />{videoCtl.busy ? videoCtl.busyLabel : videoCtl.done ? videoCtl.redoLabel : videoCtl.label}
        </button>
      )}
      {isHtml && canDownloadPdf && onDownloadPdf && (
        <button onClick={() => onDownloadPdf(doc)}
          className="text-xs text-violet-600 hover:text-violet-800 px-2 py-1 rounded border border-violet-200 hover:bg-violet-50 flex-shrink-0 whitespace-nowrap">
          PDF
        </button>
      )}
      {(canDeleteDoc ? canDeleteDoc(doc) : (auth.isAdmin || auth.isManager)) && (
        <button onClick={() => { if (window.confirm(t("cd.confirm_delete_doc").replace("{name}", doc.file_name ?? ""))) deleteDocument(doc.id, doc.file_url).catch(e => alert(e.message)); }}
          className="text-xs text-red-600 dark:text-red-400 hover:text-red-600 px-2 py-1 rounded border border-red-100 hover:bg-red-50 flex-shrink-0">
          {t("action.remove")}
        </button>
      )}
    </div>
  );
}

function CaseDetail({ caseData: caseDataProp, auth: authProp, onStatusChange, onDelete, onApply, onUpdate, onBack, onCaseUpdate }) {
  // Parents pass a snapshot of the case taken when it was opened, so assignment changes
  // made here (accepting an application, co-assigning, releasing) never reached the
  // detail card. Keep the case's assignments fresh locally and merge them in.
  const [liveAssignments, setLiveAssignments] = useState(null);
  const refreshAssignments = useCallback(async () => {
    if (!caseDataProp?.id) return;
    const { data, error } = await supabase.from("case_assignments")
      .select("consultant_id, time_commitment, is_active, released_at, users:consultant_id(id, full_name, email, avatar_url)")
      .eq("case_id", caseDataProp.id);
    if (!error && data) setLiveAssignments(data);
  }, [caseDataProp?.id]);
  useEffect(() => { setLiveAssignments(null); refreshAssignments(); }, [refreshAssignments]);
  const caseData = useMemo(
    () => (liveAssignments && caseDataProp ? { ...caseDataProp, case_assignments: liveAssignments } : caseDataProp),
    [caseDataProp, liveAssignments]
  );
  // Inside a partner's case, the lifecycle and the role permissions follow the person's role in that partner
  // (useCaseRole.js). Everything below — and every panel it renders — uses this effective auth.
  const auth = useCaseEffectiveAuth(authProp, caseData);
  const { t, lang } = useT();
  const { settings: cdSettings } = useSystemSettings();
  const visCfg        = useVisibilitySettings();
  const genModel      = cdSettings["ai_model"]       ?? 'claude-haiku-5-5';
  const analysisModel = cdSettings["analysis_model"] ?? 'claude-haiku-5-5';
  // Compiled-context analysis settings (Settings → Spec quality, spec_analysis_policy): video, live check.
  const pol = specAnalysisPolicy(cdSettings);
  const { applications, apply, reviewApplication } = useApplications(caseData.id);
  const { milestones, toggleMilestone, addMilestone, updateMilestone, deleteMilestone } = useMilestones(caseData.id);
  const { comments, addComment } = useCaseComments(caseData.id);
  const { subCases, createSubCase, refetch: refetchSubCases } = useSubCases(caseData.id);
  const { documents, addDocument, deleteDocument, refetch: refetchDocuments } = useCaseDocuments(caseData.id);
  const { entries: timeEntries, addTimeEntry, approveEntry, refetch: refetchTimeEntries } = useTimeEntries(caseData.id);
  const { invoices } = useInvoices(caseData.id);
  const [actRefreshKey, setActRefreshKey] = useState(0);
  const { activities: allActivities, addActivity, updateActivity, deleteActivity, refetch: refetchActivities } = useCaseActivities(caseData.id, actRefreshKey);
  // Development plan documents kept in the case (case_dev_plans), newest first: page / PDF built when asked.
  const [devPlans, setDevPlans] = useState([]);
  useEffect(() => {
    let off = false;
    supabase.from('case_dev_plans').select('*').eq('case_id', caseData.id).order('created_at', { ascending: false })
      .then(({ data }) => { if (!off) setDevPlans(data ?? []); });
    return () => { off = true; };
  }, [caseData.id, actRefreshKey]);
  // Who does the Basis activities of the case (team | partner | customer): the badge of the activities marked Basis.
  const [basisExec, setBasisExec] = useState('team');
  useEffect(() => {
    let off = false;
    supabase.rpc('case_test_executor', { p_case: caseData.id, p_phase: 'basis' }).then(({ data }) => { if (!off && data) setBasisExec(data); });
    return () => { off = true; };
  }, [caseData.id, actRefreshKey]);
  // Activities of a superseded plan version (src/components/PlanVersions.jsx) keep their hours but are out of the
  // current plan: progress, planned hours, gates and the activity list use the current ones only.
  const activities = useMemo(() => (allActivities ?? []).filter(a => a.status !== 'superseded'), [allActivities]);
  const [closePlan, setClosePlan] = useState(null);   // activities of the previous plan to close before confirming a new one

  // AI calls made from this case are recorded against it (Costs tab).
  useEffect(() => {
    setAiContext({ caseId: caseData.id, projectId: caseData.project_id ?? null });
    return () => setAiContext(null);
  }, [caseData.id, caseData.project_id]);

  // Real effort tracking: consultant active time is attributed to this case and the tab on screen.
  useEffect(() => {
    startActivityTracker();
    setEffortContext({ caseId: caseData.id, projectId: caseData.project_id ?? null, activityId: null, objectName: null });
    return () => { setEffortContext({ caseId: null, projectId: null, tab: null, activityId: null, objectName: null }); flushEffort(); };
  }, [caseData.id, caseData.project_id]);

  // ── Arena estimate: recalculate from the standard hours (no AI call) ──
  // Used when the consultant is assigned (their seniority replaces the case's expected one), when
  // the case's expected seniority changes, or from the "Recalculate" button.
  const [recalcingEstimate, setRecalcingEstimate] = useState(false);
  async function recalcArenaEstimate({ silent = false } = {}) {
    const withStd = (activities ?? []).filter(a => a.est_hours_manual != null);
    if (!withStd.length) return 0;
    setRecalcingEstimate(true);
    try {
      const ctx = await caseEstimationContext(caseData, cdSettings, { isStaff: auth.isAdmin || auth.isManager });
      const next = applyArenaEstimate(withStd, { ...ctx, keepModes: true });
      let changed = 0;
      for (const a of next) {
        const old = withStd.find(x => x.id === a.id);
        if (!old || (Number(old.est_hours) === Number(a.est_hours) && old.seniority === a.seniority)) continue;
        const { error } = await supabase.from('case_activities').update({ est_hours: a.est_hours, seniority: a.seniority }).eq('id', a.id);
        if (!error) changed++;
      }
      if (changed) setActRefreshKey(k => k + 1);
      if (!silent) alert(lang === 'es'
        ? `Estimación Arena recalculada (${(SENIORITY_LABEL.es)[ctx.seniority]}): ${changed} actividad(es) actualizada(s).`
        : `Arena estimate recalculated (${(SENIORITY_LABEL.en)[ctx.seniority]}): ${changed} activit${changed === 1 ? 'y' : 'ies'} updated.`);
      return changed;
    } finally { setRecalcingEstimate(false); }
  }
  // Auto: when the seniority the estimate should use differs from the one stored on the activities.
  const _assignedId = activeAssignment(caseData)?.consultant_id ?? null;
  useEffect(() => {
    if (!(activities ?? []).some(a => a.est_hours_manual != null)) return;
    let alive = true;
    (async () => {
      const ctx = await caseEstimationContext(caseData, cdSettings, { isStaff: auth.isAdmin || auth.isManager }).catch(() => null);
      if (!alive || !ctx) return;
      // Activities with the spec's Arena hours (arena_source 'spec') keep them: they do not trigger a recalculation.
      if ((activities ?? []).some(a => a.est_hours_manual != null && a.arena_source !== 'spec' && a.seniority && a.seniority !== ctx.seniority)) {
        recalcArenaEstimate({ silent: true });
      }
    })();
    return () => { alive = false; };
  }, [_assignedId, caseData.expected_seniority, activities?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const [caseTransportReqs, setCaseTransportReqs] = useState([]);
  useEffect(() => {
    if (!caseData.id) return;
    supabase.from("case_transport_requests").select("id, status, released_at, qa_imported_at, prd_imported_at").eq("case_id", caseData.id)
      .then(({ data }) => setCaseTransportReqs(data ?? []));
  }, [caseData.id]);

  const [creatorName, setCreatorName] = useState(null);
  useEffect(() => {
    if (!caseData.created_by) return;
    supabase.from('users').select('full_name').eq('id', caseData.created_by).single()
      .then(({ data }) => setCreatorName(data?.full_name ?? null));
  }, [caseData.created_by]);

  // Transition gate modal
  const [gateModal, setGateModal] = useState(null); // { toStatus, toLabel, blockers: [...], warnings: [...] }

  // A queued analysis (analysis runner) opens the case on its Specification tab, where "Run all analysis" runs.
  const [activeTab, setActiveTab]   = useState(() => autorunTab(caseData.id) ?? "detail");
  const carouselRef = useRef(null);
  const carouselScrolling = useRef(false);
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640);
  const pipelineRef = useRef(null);
  const pipelineScrolling = useRef(false);
  const [pipelineActiveIdx, setPipelineActiveIdx] = useState(0);
  const [mountedSlides, setMountedSlides] = useState(() => new Set(["detail"]));
  const [manualCompletions, setManualCompletionsRaw] = useState(() => {
    try { return JSON.parse(localStorage.getItem(`tc_mc_${caseData.id}`) ?? "{}"); } catch { return {}; }
  });
  function setManualComplete(tabId, done) {
    setManualCompletionsRaw(prev => {
      const next = { ...prev, [tabId]: done };
      try { localStorage.setItem(`tc_mc_${caseData.id}`, JSON.stringify(next)); } catch {}
      return next;
    });
  }

  // Resolve active SAP environment for display in header
  // Priority: client-linked envs → project-owned envs (when no client)
  const ssCtxCD = useSystemSettings();
  const _sapAllConfigs  = cdSettings['sap_integration'] ?? {};
  // Same chain as the specification and generation: the project's own environments first, then the
  // customer's (or the legacy client account's).
  const _sapEnvsOf      = e => (e?.environments ?? (e?.host ? [e] : []));
  const _sapProjEnvs    = caseData.project_id ? _sapEnvsOf(_sapAllConfigs[`proj_${caseData.project_id}`]) : [];
  const _sapEnvs        = _sapProjEnvs.length ? _sapProjEnvs : _sapEnvsOf(_sapAllConfigs[caseData.customer_id ?? caseData.client_id] ?? _sapAllConfigs[caseData.client_id]);
  const _sapCaseEnvMap  = cdSettings['sap_case_env'] ?? {};
  const _sapCaseEnvId   = _sapCaseEnvMap[caseData.id]
                       ?? (cdSettings['sap_project_env'] ?? {})[caseData.project_id]
                       ?? null;
  const _activeSapEnv   = _sapEnvs.length > 0
    ? (_sapCaseEnvId ? (_sapEnvs.find(e => e.id === _sapCaseEnvId) ?? _sapEnvs[0]) : _sapEnvs[0])
    : null;
  const [showSapEnvPicker, setShowSapEnvPicker] = useState(false);

  async function _saveCaseEnv(envId) {
    try { await ssCtxCD.setSettingEntry('sap_case_env', caseData.id, envId || null); }
    catch (e) { alert(e.message); }
    setShowSapEnvPicker(false);
  }

  const [newMilestone, setNewMilestone] = useState("");
  const [milestoneError, setMilestoneError] = useState(null);
  const [editingMilestoneId, setEditingMilestoneId] = useState(null);
  const [editingMilestoneTitle, setEditingMilestoneTitle] = useState("");
  const [commentForm, setCommentForm]  = useState({ body: "", hoursLogged: 0, progressUpdate: "", isInternal: false });
  const [sendingComment, setSendingComment] = useState(false);
  const [progressPct, setProgressPct]       = useState(caseData.progress_pct ?? 0);
  const [pendingStageKey, setPendingStageKey] = useState(null); // soft-warning inline confirm
  const [showSubCaseForm, setShowSubCaseForm] = useState(false);
  const [subCaseForm, setSubCaseForm] = useState({ title: "", description: "", priority: "medium", status: "open" });
  const [savingSubCase, setSavingSubCase] = useState(false);
  const [selectedSubCase, setSelectedSubCase] = useState(null);
  const [drillDownCase, setDrillDownCase] = useState(null);
  // V9 Document state
  const docFileRef = useRef();
  const [docNotes, setDocNotes]         = useState("");
  const [docCategory, setDocCategory]   = useState("requirements");
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [showDocForm, setShowDocForm]   = useState(false);
  const [pendingDocFile, setPendingDocFile] = useState(null);
  const [videoJobs, setVideoJobs] = useState({});   // { [docId | fileName]: { busy, status, error } }
  // V9 Time entry state
  const [showTimeForm, setShowTimeForm] = useState(false);
  const [timeForm, setTimeForm]         = useState({ date: new Date().toISOString().slice(0, 10), hours: 1, description: "", is_billable: true, activity_id: "" });
  const [savingTime, setSavingTime]     = useState(false);
  const [logTimeActId, setLogTimeActId]       = useState(null);
  const [generatingTestPlan, setGeneratingTestPlan] = useState(false);
  const [testPlanSaved, setTestPlanSaved]     = useState(false);
  const [testPlanTarget, setTestPlanTarget]   = useState(null); // { fromPhase, toPhase } while generating
  const [testPlanPreview, setTestPlanPreview] = useState(null); // { targetPhase, activities: [], markdown } | null
  const [confirmingTestPlan, setConfirmingTestPlan] = useState(false); // creating activities from preview
  const [generatedPlanPhases, setGeneratedPlanPhases] = useState([]); // phase keys already generated this session
  const [generatingAdjustment, setGeneratingAdjustment] = useState(false);
  const [adjustmentTarget, setAdjustmentTarget]         = useState(null); // { testPhase, adjPhase }
  const [adjustmentPreview, setAdjustmentPreview]       = useState(null); // { adjPhase, adjLabel, activities[], markdown }
  const [confirmingAdjustment, setConfirmingAdjustment] = useState(false);
  const [generatedAdjPhases, setGeneratedAdjPhases]     = useState([]); // adj phase keys done this session
  // Activities state
  const [actView, setActView]           = useState("list");  // "list" | "flow"
  const [clientActivityPhases, setClientActivityPhases] = useState(null);
  const [showActForm, setShowActForm]   = useState(false);
  const [actForm, setActForm]           = useState({ title: "", description: "", detail: "", est_hours: 4, start_date_plan: "", end_date_plan: "", phase: "", predecessor_ids: [] });
  const [savingAct, setSavingAct]       = useState(false);
  const [editingActId, setEditingActId] = useState(null);
  const [editActForm, setEditActForm]   = useState({});
  const [expandedActId, setExpandedActId] = useState(null);
  const [selectedActIds, setSelectedActIds] = useState(new Set());
  const [deletingBulkActs, setDeletingBulkActs] = useState(false);
  const [selectedSubIds, setSelectedSubIds] = useState(new Set());
  const [deletingBulkSubs, setDeletingBulkSubs] = useState(false);
  const [actType, setActType]             = useState("task");       // "task" | "sub_case"
  const [subCaseMode, setSubCaseMode]     = useState("create");     // "create" | "link"
  const [caseSearchQuery, setCaseSearchQuery]   = useState("");
  const [caseSearchResults, setCaseSearchResults] = useState([]);
  const [searchingCases, setSearchingCases]       = useState(false);
  const [selectedLinkedCase, setSelectedLinkedCase] = useState(null);
  // Import activities from document
  const [showImportAct, setShowImportAct]         = useState(false);
  const [importDocId, setImportDocId]             = useState(null);
  const [importDocFile, setImportDocFile]         = useState(null);
  const importActFileRef                          = useRef();
  const [extractingActs, setExtractingActs]       = useState(false);
  const [extractedActs, setExtractedActs]         = useState([]);
  const [importingActs, setImportingActs]         = useState(false);
  const [importResult, setImportResult]           = useState(null); // { count } | { error }
  const [importStep, setImportStep]               = useState('select'); // 'select' | 'preview' | 'done'

  const [showEditWizard, setShowEditWizard]     = useState(false);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [showSaveAsTemplate, setShowSaveAsTemplate] = useState(false);
  const [showInviteDrawer, setShowInviteDrawer] = useState(false);
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [clientLifecycle, setClientLifecycle] = useState(null);
  const [parentCaseLifecycle, setParentCaseLifecycle] = useState(null);
  const [cancelModal, setCancelModal] = useState(null); // { caseId, isSubCase }
  const [cancelReason, setCancelReason] = useState("");
  const [cancelNotes, setCancelNotes] = useState("");
  const [standbyModal, setStandbyModal] = useState(false);
  const [standbyReason, setStandbyReason] = useState("");
  const [standbyNotes, setStandbyNotes] = useState("");
  const [approvalModal, setApprovalModal]     = useState(false);
  const [approvalBypass, setApprovalBypass]   = useState("");
  const [ratingModal, setRatingModal]         = useState(null); // { caseId, caseTitle, rateeId, rateeName, rateeRole, raterRole }
  const [clientRatingModal, setClientRatingModal] = useState(null); // { caseId, caseTitle, clientId, clientName }
  const [coAssignSearch, setCoAssignSearch]   = useState("");
  const [coAssignResults, setCoAssignResults] = useState([]);
  const [coAssignLoading, setCoAssignLoading] = useState(false);
  const [showCoAssign, setShowCoAssign]       = useState(false);
  const [releasingId, setReleasingId]         = useState(null);
  const [generatingClosure, setGeneratingClosure] = useState(false);
  const [generatingDevPlan, setGeneratingDevPlan] = useState(false);
  const [devPlanPreview, setDevPlanPreview]   = useState(null);
  const [confirmingDevPlan, setConfirmingDevPlan] = useState(false);
  const [devPlanOutputMode, setDevPlanOutputMode] = useState('activities');
  const [devPlanGenerated, setDevPlanGenerated] = useState(false);
  const [showDevPlanModal, setShowDevPlanModal] = useState(false);
  const [pendingDevPlanIsRegen, setPendingDevPlanIsRegen] = useState(false);
  const [projectLifecycle, setProjectLifecycle] = useState(null);
  const [lcMode, setLcMode] = useState(caseData.case_lifecycle?.preset ?? ssCtxCD.settings?.["default_lifecycle_config"]?.case?.preset ?? "standard");
  const [lcResolved, setLcResolved] = useState(!!caseData.case_lifecycle?.preset);
  const [reopenTo, setReopenTo] = useState(caseData.case_lifecycle?.reopen_to ?? "open");
  const [savingLc, setSavingLc] = useState(false);
  const { templates: caseLcTemplates, getTemplateStages: getCaseTmplStages } = useLifecycleTemplates();
  const { spec: caseSpec } = useCaseSpecification(caseData.id, auth.user?.id);
  const [hhProposals, setHhProposals] = useState([]);
  const [hhProposalsSaving, setHhProposalsSaving] = useState(false);

  const [caseFilesForSpec, setCaseFilesForSpec] = useState([]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const handler = e => setIsMobile(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    if (!caseData.is_head_hunter) return;
    supabase.from("hh_proposals")
      .select("*, headhunter:headhunter_id(id, full_name, avatar_url)")
      .eq("case_id", caseData.id)
      .order("submitted_at", { ascending: false })
      .then(({ data }) => setHhProposals(data ?? []));
  }, [caseData.id, caseData.is_head_hunter]);

  useEffect(() => {
    if (!caseData.id) return;
    supabase.from("case_files").select("id, file_name").eq("case_id", caseData.id)
      .then(({ data }) => setCaseFilesForSpec(data ?? []));
  }, [caseData.id]);

  async function reviewHhProposal(proposalId, newStatus) {
    setHhProposalsSaving(true);
    const updates = { status: newStatus, reviewed_at: new Date().toISOString(), reviewed_by: auth.user?.id };
    await supabase.from("hh_proposals").update(updates).eq("id", proposalId);
    if (newStatus === "accepted") {
      const proposal = hhProposals.find(p => p.id === proposalId);
      if (proposal) {
        await supabase.from("cases").update({ head_hunter_id: proposal.headhunter_id }).eq("id", caseData.id);
        await supabase.from("hh_proposals").update({ status: "rejected", reviewed_at: new Date().toISOString(), reviewed_by: auth.user?.id })
          .eq("case_id", caseData.id).neq("id", proposalId).eq("status", "pending");
        onUpdate?.({ ...caseData, head_hunter_id: proposal.headhunter_id });
        notify(proposal.headhunter_id, "Proposal accepted", `Your proposal to manage "${caseData.title}" has been accepted.`, 'headhunter');
        sendEmailToUser(proposal.headhunter_id, `Proposal Accepted — ${caseData.title}`, `Your proposal to manage "${caseData.title}" has been accepted. Log in to get started.`, 'headhunter');
      }
    }
    if (newStatus === "rejected") {
      const proposal = hhProposals.find(p => p.id === proposalId);
      if (proposal) {
        notify(proposal.headhunter_id, "Proposal not selected", `Your proposal for "${caseData.title}" was not selected.`, 'headhunter');
        sendEmailToUser(proposal.headhunter_id, `Proposal Not Selected — ${caseData.title}`, `Your proposal for "${caseData.title}" was reviewed but not selected.`, 'headhunter');
      }
    }
    const { data } = await supabase.from("hh_proposals")
      .select("*, headhunter:headhunter_id(id, full_name, avatar_url)")
      .eq("case_id", caseData.id).order("submitted_at", { ascending: false });
    setHhProposals(data ?? []);
    setHhProposalsSaving(false);
  }

  useEffect(() => {
    if (!caseData.client_id) return;
    supabase.from("client_profiles")
      .select("case_lifecycle, activity_phases")
      .eq("id", caseData.client_id)
      .single()
      .then(({ data }) => {
        setClientLifecycle(data?.case_lifecycle ?? null);
        setClientActivityPhases(data?.activity_phases ?? null);
      });
  }, [caseData.client_id]);

  useEffect(() => {
    if (!caseData.project_id) return;
    supabase.from("projects")
      .select("case_lifecycle")
      .eq("id", caseData.project_id)
      .single()
      .then(({ data }) => setProjectLifecycle(data?.case_lifecycle ?? null));
  }, [caseData.project_id]);

  // Fetch parent case lifecycle for subcases
  useEffect(() => {
    if (!caseData.parent_case_id) return;
    supabase.from("cases")
      .select("case_lifecycle")
      .eq("id", caseData.parent_case_id)
      .maybeSingle()
      .then(({ data }) => setParentCaseLifecycle(data?.case_lifecycle ?? null));
  }, [caseData.parent_case_id]);

  // Sync lcMode once inherited lifecycle resolves.
  // Chain: parent case → project → client → system default
  // lcResolved=false = still loading; warning shown when resolved + no valid preset found
  useEffect(() => {
    if (!caseData.case_lifecycle) {
      if (ssCtxCD.loading) return; // wait for settings
      const sysDefault = ssCtxCD.settings?.["default_lifecycle_config"]?.case?.preset;
      const effectivePreset = parentCaseLifecycle?.preset ?? projectLifecycle?.preset ?? clientLifecycle?.preset ?? sysDefault;
      if (effectivePreset) setLcMode(effectivePreset);
      setLcResolved(true);
    }
  }, [parentCaseLifecycle, projectLifecycle, clientLifecycle, ssCtxCD.settings, ssCtxCD.loading]);

  const effectiveLifecycle = caseData.case_lifecycle ?? parentCaseLifecycle ?? projectLifecycle ?? clientLifecycle;
  // "Proposal pending" only appears while the case is in a customer proposal.
  const lifecycleStages = withProposalStage(getLifecycleStages(effectiveLifecycle, caseLcTemplates), caseData.status);
  const subCaseInitialStatus = (lifecycleStages.find(s => s.is_initial) ?? lifecycleStages.find(s => !s.is_terminal))?.key ?? "open";

  // Scroll pipeline carousel to current status whenever status or stages change
  useEffect(() => {
    const allDisplay = lifecycleStages;
    const idx = allDisplay.findIndex(s => s.key === caseData.status);
    if (idx < 0) return;
    setPipelineActiveIdx(idx);
    const timer = setTimeout(() => {
      const el = pipelineRef.current;
      if (!el) return;
      const child = el.children[idx];
      if (child) child.scrollIntoView({ behavior: "instant", block: "nearest", inline: "center" });
    }, 80);
    return () => clearTimeout(timer);
  }, [caseData.status, lifecycleStages.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const scrollCarouselToKey = useCallback((key) => {
    const idx = lifecycleStages.findIndex(s => s.key === key);
    if (idx < 0) return;
    setPipelineActiveIdx(idx);
    const el = pipelineRef.current;
    if (el) {
      const child = el.children[idx];
      if (child) child.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }
  }, [lifecycleStages]); // eslint-disable-line react-hooks/exhaustive-deps

  // Resolve the lifecycle key used to look up gates
  const lifecycleKey = effectiveLifecycle?.preset ?? effectiveLifecycle?.key ?? "standard";

  // Gate runtime data bundle (same shape as GATE_CONDITIONS checks)
  // SAP objects of the case blueprint (what the SAP implementation actually builds).
  const sapBlueprintObjects = ((cdSettings['sap_blueprint'] ?? {})[caseData.id]?.objects) ?? [];
  const gateData = { milestones, timeEntries, documents, invoices, activities, applications, spec: caseSpec, hhProposals, transportRequests: caseTransportReqs, sapObjects: sapBlueprintObjects, testPlan: storedTestPlan(cdSettings, caseData.id) };

  // Returns { blockers: [...], warnings: [...] } for a given target status
  // Gates: global (Settings → Workflow) with customer and project overrides applied.
  const validationScope = caseValidationScope(caseData);
  function checkTransitionGates(toStatus) {
    // Built-in gate: a case waiting for its proposal leaves Proposal pending only through
    // the proposal (approval, rejection or withdrawal). Arena admins may override.
    if (caseData.status === "proposal_pending" && toStatus !== "proposal_pending" && !auth.isAdmin) {
      const def = GATE_CONDITIONS.find(d => d.key === "proposal_approved");
      return { blockers: [{ key: def.key, label: def.label, fixHint: def.fixHint }], warnings: [] };
    }
    const gate = resolveGate(cdSettings, lifecycleKey, toStatus, validationScope);
    if (!gate?.enabled) return { blockers: [], warnings: [] };

    // Check if user's role is exempt
    const exemptRoles = gate.exempt_roles ?? ["admin"];
    if (exemptRoles.includes(auth.role)) return { blockers: [], warnings: [] };

    const activeConditions = (gate.conditions ?? []).filter(c => c.enabled);
    const blockers = [];
    const warnings = [];

    for (const cond of activeConditions) {
      const def = GATE_CONDITIONS.find(d => d.key === cond.key);
      if (!def) continue;
      const passed = def.check(caseData, { ...gateData, toStatus });
      if (!passed) {
        const item = { key: cond.key, label: def.label, fixHint: def.fixHint };
        if (cond.mode === "block") blockers.push(item);
        else warnings.push(item);
      }
    }
    return { blockers, warnings };
  }

  // Intercept status change: check gates, show modal if needed, else proceed
  function handleStatusChangeWithGates(caseId, toStatus, extra) {
    if (!onStatusChange) return;
    const toStage = lifecycleStages.find(s => s.key === toStatus);
    const { blockers, warnings } = checkTransitionGates(toStatus);
    if (blockers.length > 0 || warnings.length > 0) {
      setGateModal({ caseId, toStatus, toLabel: toStage?.label ?? toStatus, toColor: toStage?.color, blockers, warnings, extra });
      return;
    }
    onStatusChange(caseId, toStatus, extra);
  }

  async function handleReviewApplication(appId, appStatus, notes) {
    await reviewApplication(appId, appStatus, notes);
    if (appStatus === "accepted") { await refreshAssignments(); onCaseUpdate?.(); }
    if (appStatus === "accepted" && onStatusChange) {
      if (caseData.status === "assigned") return; // already in target status
      const curStage = lifecycleStages.find(s => s.key === caseData.status);
      const isTerminal = curStage?.is_terminal ?? ["completed","cancelled"].includes(caseData.status);
      if (isTerminal) return;
      const allowedNextKeys = curStage?.allowed_next?.length
        ? curStage.allowed_next
        : lifecycleStages.map(s => s.key).filter(k => k !== caseData.status);
      const autoStage = lifecycleStages.find(s =>
        allowedNextKeys.includes(s.key) &&
        (s.trigger === "auto" || s.trigger === "both")
      );
      // Use auto-trigger stage from lifecycle config, or fall back to "assigned"
      await onStatusChange(caseData.id, autoStage?.key ?? "assigned");
    }
  }
  useEffect(() => {
    setSubCaseForm(p => ({ ...p, status: subCaseInitialStatus }));
  }, [subCaseInitialStatus]);
  const isTerminalStatus = lifecycleStages.find(s => s.key === caseData.status)?.is_terminal
    ?? ["completed","cancelled"].includes(caseData.status);
  const currentStage = lifecycleStages.find(s => s.key === caseData.status);
  const perms        = usePermissions(auth);
  // Stage rules (lifecycle) AND the role permission must both allow the action.
  const _stageRulesRaw = getStageRules(currentStage, auth);
  const stageRules   = {
    ..._stageRulesRaw,
    can_upload_docs:    _stageRulesRaw.can_upload_docs    && perms.can('upload_docs'),
    can_add_activities: _stageRulesRaw.can_add_activities && perms.can('add_activities'),
    can_log_time:       _stageRulesRaw.can_log_time       && perms.can('log_time'),
  };
  const canEditPhase        = perms.can('edit_activity_phase');
  const canDeleteDoc = doc => perms.can('delete_docs') || (perms.can('delete_own_docs') && !!doc?.uploaded_by && doc.uploaded_by === auth.user?.id);
  const canEditPredecessors = perms.can('edit_activity_predecessors');
  const canBulkDeleteActs   = perms.can('bulk_delete_activities');
  const canBulkDeleteSubs   = perms.can('bulk_delete_subcases');
  const canEditCase  = onUpdate && !isTerminalStatus && stageRules.editable
    && (auth.isAdmin || auth.isManager || (auth.isClient && caseData.client_id === auth.user?.id)
        // Partner area leaders / project managers manage the cases of their partner (the database allows it too).
        || (auth.caseRoleSource === "partner" && ["area_leader", "project_manager"].includes(auth.role)));

  async function handleSaveCaseLc() {
    if (!lcMode) return;
    setSavingLc(true);
    try {
      await onUpdate(caseData.id, { case_lifecycle: { preset: lcMode, reopen_to: reopenTo } });
    } catch (e) { console.error("Save lifecycle failed:", e.message); }
    setSavingLc(false);
  }

  const CANCEL_REASONS = [
    t("cd.cancel_reason_withdrew"),
    t("cd.cancel_reason_budget"),
    t("cd.cancel_reason_timeline"),
    t("cd.cancel_reason_requirements"),
    t("cd.cancel_reason_duplicate"),
    t("cd.cancel_reason_no_candidate"),
    t("cd.cancel_reason_proj_changed"),
    t("cd.cancel_reason_other"),
  ];

  const STANDBY_REASONS = [
    t("cd.standby_reason_client"),
    t("cd.standby_reason_budget"),
    t("cd.standby_reason_resources"),
    t("cd.standby_reason_external"),
    t("cd.standby_reason_pause"),
    t("cd.standby_reason_deliverable"),
    t("cd.cancel_reason_other"),
  ];

  function initCancelModal(caseId, isSubCase = false) {
    setCancelReason("");
    setCancelNotes("");
    setCancelModal({ caseId, isSubCase });
  }

  async function confirmCancellation() {
    if (!cancelReason || !cancelNotes.trim()) return;
    if (cancelModal.isSubCase) {
      await supabase.from("cases")
        .update({ status: "cancelled", cancellation_reason: cancelReason, cancellation_notes: cancelNotes || null })
        .eq("id", cancelModal.caseId);
      logEvent('case.cancelled', { entityType: 'case', entityId: cancelModal?.caseId, entityName: selectedSubCase?.title, newValue: { status: 'cancelled' }, metadata: { reason: cancelReason } });
      setSelectedSubCase(prev => ({ ...prev, status: "cancelled" }));
    } else {
      await onStatusChange(cancelModal.caseId, "cancelled", {
        cancellation_reason: cancelReason,
        cancellation_notes: cancelNotes || null,
      });
    }
    setCancelModal(null);
  }

  async function confirmStandby() {
    if (!standbyReason) return;
    const detail = standbyNotes.trim() ? ` — ${standbyNotes.trim()}` : "";
    await onStatusChange(caseData.id, "standby", {
      standby_reason: standbyReason,
      standby_notes: standbyNotes || null,
    });
    await addComment({
      body: `Case placed on standby.\nReason: ${standbyReason}${detail}`,
      isInternal: false,
    });
    await notifyCaseParticipants(caseData.id, auth.user?.id,
      "Case on standby",
      `"${caseData.title}" has been placed on standby. Reason: ${standbyReason}${detail}`,
      { case_id: caseData.id, event_type: "status_change" }
    );
    setStandbyModal(false);
    setStandbyReason("");
    setStandbyNotes("");
  }

  const myApp = applications.find(a => a.consultant_id === auth.user?.id);
  const doneMilestones = milestones.filter(m => m.is_done).length;
  const milestonePct = milestones.length ? Math.round((doneMilestones / milestones.length) * 100) : 0;
  const canAddSubCase = perms.can("add_subcases")
    && !["completed", "cancelled"].includes(caseData.status)
    && stageRules.editable;

  const canDelete =
    caseData.status === "open" &&
    (auth.isAdmin || auth.isManager || (auth.isClient && caseData.client_id === auth.user?.id));

  async function handleAddMilestone() {
    if (!newMilestone.trim()) return;
    setMilestoneError(null);
    try {
      await addMilestone(newMilestone.trim());
      setNewMilestone("");
    } catch (e) {
      setMilestoneError(e?.message ?? "Failed to add milestone");
    }
  }

  async function handleComment() {
    if (!commentForm.body.trim()) return;
    setSendingComment(true);
    try {
      await addComment({
        body: commentForm.body,
        hoursLogged: Number(commentForm.hoursLogged) || 0,
        progressUpdate: commentForm.progressUpdate !== "" ? Number(commentForm.progressUpdate) : null,
        isInternal: commentForm.isInternal,
      });
      if (commentForm.progressUpdate !== "") setProgressPct(Number(commentForm.progressUpdate));
      setCommentForm({ body: "", hoursLogged: 0, progressUpdate: "", isInternal: false });
    } catch (e) { alert(e.message); }
    setSendingComment(false);
  }

  async function handleBulkDeleteActs() {
    if (!selectedActIds.size) return;
    if (!window.confirm(`Delete ${selectedActIds.size} activit${selectedActIds.size === 1 ? 'y' : 'ies'}? This cannot be undone.`)) return;
    setDeletingBulkActs(true);
    try {
      const ids = [...selectedActIds];
      const { error } = await supabase.from('case_activities').delete().in('id', ids);
      if (error) throw error;
      setSelectedActIds(new Set());
      setActRefreshKey(k => k + 1);
    } catch (e) { alert('Failed to delete: ' + e.message); }
    setDeletingBulkActs(false);
  }

  async function handleBulkDeleteSubs() {
    if (!selectedSubIds.size) return;
    if (!window.confirm(`Delete ${selectedSubIds.size} sub-case${selectedSubIds.size === 1 ? '' : 's'}? This cannot be undone.`)) return;
    setDeletingBulkSubs(true);
    try {
      const ids = [...selectedSubIds];
      // Delete sub-cases + any linked activity rows in parent case
      await supabase.from('case_activities').delete().in('linked_case_id', ids);
      const { error } = await supabase.from('cases').delete().in('id', ids);
      if (error) throw error;
      setSelectedSubIds(new Set());
      await refetchSubCases();
      setActRefreshKey(k => k + 1);
    } catch (e) { alert('Failed to delete sub-cases: ' + e.message); }
    setDeletingBulkSubs(false);
  }

  async function handleCreateSubCase() {
    if (!subCaseForm.title.trim()) return;
    setSavingSubCase(true);
    try {
      await createSubCase({
        ...subCaseForm,
        client_id: caseData.client_id,
        manager_id: caseData.manager_id,
      });
      setSubCaseForm({ title: "", description: "", priority: "medium", status: subCaseInitialStatus });
      setShowSubCaseForm(false);
    } catch (e) { alert(e.message); }
    setSavingSubCase(false);
  }

  const totalTimeHours = timeEntries.reduce((s, e) => s + (e.hours ?? 0), 0);

  async function openDocInNewTab(doc) {
    const isPdf  = doc.file_name?.toLowerCase().endsWith('.pdf') || (doc.file_type ?? '').includes('pdf');
    const isHtml = doc.file_name?.toLowerCase().endsWith('.html') || (doc.file_type ?? '').includes('html');
    if (isPdf || isHtml) {
      // Open the window synchronously (before any await) so iOS Safari doesn't block it as a popup.
      // Then redirect it once we have the blob URL.
      const win = window.open('', '_blank');
      try {
        const resp = await fetch(doc.file_url);
        if (isHtml) {
          if (win) { win.document.open(); win.document.write(await resp.text()); win.document.close(); }
          else openHtmlInNewTab(await resp.text());
        } else {
          const blob = new Blob([await resp.blob()], { type: 'application/pdf' });
          const url = URL.createObjectURL(blob);
          if (win) {
            win.location.href = url;
            setTimeout(() => URL.revokeObjectURL(url), 60000);
          } else {
            window.open(url, '_blank');
          }
        }
      } catch (_) {
        if (win) win.location.href = doc.file_url;
        else window.open(doc.file_url, '_blank');
      }
    } else {
      window.open(doc.file_url, '_blank');
    }
  }

  async function downloadDocAsPdf(doc) {
    // Open window sync first so iOS Safari doesn't block
    const win = window.open('', '_blank');
    try {
      const resp = await fetch(doc.file_url);
      const html = await resp.text();
      if (win) {
        win.document.open();
        win.document.write(html);
        win.document.close();
        setTimeout(() => win.print(), 800);
      } else {
        const w2 = window.open('', '_blank');
        if (w2) { w2.document.open(); w2.document.write(html); w2.document.close(); setTimeout(() => w2.print(), 800); }
      }
    } catch (_) {
      if (win) win.location.href = doc.file_url;
      else window.open(doc.file_url, '_blank');
    }
  }

  // Video → frames → AI description saved as a document of the case (src/lib/videoAnalysis.js).
  const LV = (en, es) => (lang === 'es' ? es : en);
  async function runVideoAnalysis(key, src, fileName, notes) {
    const setJob = v => setVideoJobs(p => ({ ...p, [key]: v }));
    setJob({ busy: true, status: LV('Taking frames from the video…', 'Tomando fotogramas del video…') });
    try {
      const r = await analyzeVideoToDocument({
        src, fileName, addDocument, model: analysisModel, lang, caseId: caseData.id, options: pol.video,
        context: { caseTitle: caseData.title, caseDescription: caseData.description, notes },
        onProgress: p => setJob({ busy: true, status: p.phase === 'frames'
          ? LV(`Taking frames from the video… ${Math.round((p.done / p.total) * 100)}%`, `Tomando fotogramas del video… ${Math.round((p.done / p.total) * 100)}%`)
          : LV(`AI is describing the video… part ${Math.min(p.done + 1, p.total)} of ${p.total}`, `La IA está describiendo el video… parte ${Math.min(p.done + 1, p.total)} de ${p.total}`) }),
      });
      setJob({ busy: false, status: LV(`Analyzed: ${r.frames} frames. The description was saved as "${videoAnalysisName(fileName)}" and is used by the analysis and the coverage check.`,
        `Analizado: ${r.frames} fotogramas. La descripción se guardó como "${videoAnalysisName(fileName)}" y la usan el análisis y la verificación de cobertura.`) });
    } catch (e) {
      setJob({ busy: false, error: true, status: LV(`The video could not be analyzed: ${e.message}`, `No se pudo analizar el video: ${e.message}`) });
    }
  }
  function videoCtlFor(doc) {
    if (!isVideoDoc(doc)) return null;
    const job = videoJobs[doc.id] ?? videoJobs[doc.file_name];
    const done = (documents ?? []).some(d => d.file_name === videoAnalysisName(doc.file_name));
    return {
      ...job, done,
      onAnalyze: stageRules.can_upload_docs ? () => {
        if (done && !window.confirm(LV('This video was already analyzed. Analyze it again? A new description document is added.', 'Este video ya fue analizado. ¿Analizarlo de nuevo? Se agrega un nuevo documento de descripción.'))) return;
        runVideoAnalysis(doc.id, doc.file_url, doc.file_name, (doc.notes ?? '').replace(/^\[[^\]]+\]\s*/, ''));
      } : null,
      label: LV('Analyze with AI', 'Analizar con IA'), redoLabel: LV('Analyze again', 'Analizar de nuevo'), busyLabel: LV('Analyzing…', 'Analizando…'),
      title: LV('The AI looks at frames of the video and writes what it shows, with timestamps', 'La IA revisa fotogramas del video y escribe lo que muestra, con el minuto'),
      redoTitle: LV('Analyze the video again', 'Analizar el video de nuevo'),
    };
  }

  async function handleDocUpload() {
    if (!pendingDocFile) return;
    const video = isVideoFile(pendingDocFile);
    if (video && pendingDocFile.size > pol.video.max_mb * 1024 * 1024) { alert(LV(`The video is larger than ${pol.video.max_mb} MB. Trim it or lower its resolution and try again.`, `El video pesa más de ${pol.video.max_mb} MB. Recórtelo o baje su resolución e inténtelo de nuevo.`)); return; }
    setUploadingDoc(true);
    try {
      const catLabels = { requirements: "Requirements", deliverable: "Deliverable", reference: "Reference", other: "Other" };
      const tag = catLabels[docCategory] ?? "Other";
      const fullNotes = docNotes.trim() ? `[${tag}] ${docNotes.trim()}` : `[${tag}]`;
      const file = pendingDocFile, note = docNotes.trim();
      await addDocument(file, fullNotes);
      setPendingDocFile(null); setDocNotes(""); setDocCategory("requirements"); setShowDocForm(false);
      // Videos are analyzed right away from the local file (no second download).
      if (video) runVideoAnalysis(file.name, file, file.name, note);
    } catch (e) {
      alert(/exceeded the maximum allowed size|Payload too large|413/i.test(e.message ?? '')
        ? LV('The file is larger than the storage upload limit. Trim the video or lower its resolution and try again.', 'El archivo supera el límite de subida del almacenamiento. Recorte el video o baje su resolución e inténtelo de nuevo.')
        : e.message);
    }
    setUploadingDoc(false);
  }

  async function handleTimeLog() {
    if (!timeForm.hours || !timeForm.description.trim()) return;
    setSavingTime(true);
    try {
      const entryData = { ...timeForm, case_id: caseData.id, hours: Number(timeForm.hours), start_time: timeForm.start_time || null, end_time: timeForm.end_time || null };
      if (!entryData.activity_id) delete entryData.activity_id;
      await addTimeEntry(entryData);
      // Auto-transition: if activity was pending, move it to in_progress
      if (timeForm.activity_id) {
        const act = activities.find(a => a.id === timeForm.activity_id);
        if (act?.status === "pending") await updateActivity(timeForm.activity_id, { status: "in_progress" });
      }
      // Auto-transition: if case is "assigned" and this is the first time entry, move to in_progress
      if (caseData.status === "assigned" && timeEntries.length === 0 && onStatusChange) {
        await onStatusChange(caseData.id, "in_progress");
      }
      setTimeForm({ date: new Date().toISOString().slice(0, 10), hours: 1, description: "", is_billable: true, activity_id: "" });
      setShowTimeForm(false);
    } catch (e) { alert(e.message); }
    setSavingTime(false);
  }

  async function handleDelete() {
    const blockers = [];
    if (applications.length > 0) blockers.push(`${applications.length} application(s)`);
    if (timeEntries.length > 0)  blockers.push(`${timeEntries.length} time entr${timeEntries.length === 1 ? "y" : "ies"}`);
    if (documents.length > 0)    blockers.push(`${documents.length} document(s)`);
    if (subCases.length > 0)     blockers.push(`${subCases.length} sub-case(s)`);
    if (blockers.length > 0) {
      alert(t("cd.alert_cannot_delete").replace("{blockers}", blockers.join(", ")));
      return;
    }
    if (!window.confirm(t("cd.confirm_delete_case").replace("{n}", caseData.title))) return;
    try { await onDelete(); } catch (e) { alert(e.message); }
  }

  // ── Import activities from document ─────────────────────────
  async function extractActivitiesFromDoc() {
    setExtractingActs(true);
    setExtractedActs([]);
    try {
      let block;
      if (importDocFile) {
        const reader = new FileReader();
        const b64 = await new Promise((res, rej) => {
          reader.onload = () => res(reader.result.split(',')[1]);
          reader.onerror = rej;
          reader.readAsDataURL(importDocFile);
        });
        const isPdf = importDocFile.type === 'application/pdf' || importDocFile.name.endsWith('.pdf');
        if (isPdf) {
          block = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } };
        } else {
          const text = await importDocFile.text();
          block = { type: 'text', text: `[Document: ${importDocFile.name}]\n${text.slice(0, 12000)}` };
        }
      } else if (importDocId) {
        const doc = documents.find(d => d.id === importDocId);
        if (!doc) throw new Error(t("error.doc_not_found"));
        const resp = await fetch(doc.file_url);
        const isPdf = (doc.file_name ?? '').toLowerCase().endsWith('.pdf') || (doc.file_type ?? '').includes('pdf');
        if (isPdf) {
          const blob = await resp.blob();
          const reader = new FileReader();
          const b64 = await new Promise((res, rej) => {
            reader.onload = () => res(reader.result.split(',')[1]);
            reader.onerror = rej;
            reader.readAsDataURL(blob);
          });
          block = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } };
        } else {
          const text = await resp.text();
          block = { type: 'text', text: `[Document: ${doc.file_name}]\n${text.slice(0, 12000)}` };
        }
      } else {
        throw new Error(t("error.select_doc_or_file"));
      }
      const prompt = `Extract a list of activities, tasks, or work items from the document above.

For each activity found, return a JSON object with:
- title: short task name (required)
- description: one-sentence summary (optional)
- detail: acceptance criteria or details (optional)
- est_hours: estimated hours as a number (default 4 if not found)
- start_date_plan: ISO date YYYY-MM-DD if mentioned (null if not)
- end_date_plan: ISO date YYYY-MM-DD if mentioned (null if not)

Respond ONLY with a valid JSON array, no markdown fences:
[{"title":"...","description":"...","detail":"...","est_hours":4,"start_date_plan":null,"end_date_plan":null}]

Extract every discrete task, activity, deliverable, or work item. If you find none, return [].`;

      const raw = await callClaude({ feature: 'activities_ai', 
        model: analysisModel,
        system: 'You are a project analyst. Extract structured activity lists from documents. Return only valid JSON arrays.',
        messages: [{ role: 'user', content: [block, { type: 'text', text: prompt }] }],
        max_tokens: 4096,
      });
      let parsed;
      try { parsed = JSON.parse(raw.trim()); } catch (_) {
        const m = raw.match(/\[[\s\S]*\]/);
        try { parsed = m ? JSON.parse(m[0]) : []; } catch (_2) { parsed = []; }
      }
      setExtractedActs((parsed ?? []).map((a, i) => ({ ...a, _id: i, _selected: true })));
      setImportStep('preview');
    } catch (e) {
      alert(t("alert.extract_failed") + e.message);
    }
    setExtractingActs(false);
  }

  function toIsoDate(v) {
    if (!v) return null;
    const s = String(v).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;   // already ISO
    const d = new Date(s);
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    return null;
  }

  async function importSelectedActivities() {
    const toImport = extractedActs.filter(a => a._selected);
    if (!toImport.length) return;
    setImportingActs(true);
    setImportResult(null);
    try {
      const maxNo = activities.length ? Math.max(...activities.map(a => a.task_no)) : 0;
      const rows = toImport.map((a, i) => ({
        case_id: caseData.id,
        task_no: maxNo + i + 1,
        sort_order: maxNo + i + 1,
        title: String(a.title ?? '').slice(0, 500) || 'Untitled',
        description: String(a.description ?? ''),
        detail: String(a.detail ?? ''),
        est_hours: Math.max(0, Number(a.est_hours) || 0) || null,
        start_date_plan: toIsoDate(a.start_date_plan),
        end_date_plan: toIsoDate(a.end_date_plan),
        activity_type: 'task',
        status: 'pending',
        progress_pct: 0,
      }));
      const { error } = await supabase.from('case_activities').insert(rows);
      if (error) throw error;
      // Incrementing actRefreshKey changes the useCallback dependency in
      // useCaseActivities, which triggers the useEffect to re-run fetchActivities.
      // This is the reliable React pattern — no timing hacks needed.
      setImportResult({ count: rows.length });
      setImportStep('done');
      setActRefreshKey(k => k + 1);
    } catch (e) {
      setImportResult({ error: e.message || JSON.stringify(e) });
    } finally {
      setImportingActs(false);
    }
  }

  // Phase-to-next-test-phase mapping
  const PHASE_TEST_TRIGGERS = [
    { fromPhase: "development",           toPhase: "technical_test",  label: t("cd.phase_technical_test") },
    { fromPhase: "technical_test",        toPhase: "functional_test", label: t("cd.phase_functional_test") },
    { fromPhase: "technical_adjustment",  toPhase: "functional_test", label: t("cd.phase_functional_test") },
    { fromPhase: "functional_test",       toPhase: "user_test",       label: t("cd.phase_user_test") },
    { fromPhase: "functional_adjustment", toPhase: "user_test",       label: t("cd.phase_user_test") },
  ];

  const PHASE_ADJ_TRIGGERS = [
    { testPhase: "technical_test",  adjPhase: "technical_adjustment",  adjLabel: t("cd.phase_technical_adj") },
    { testPhase: "functional_test", adjPhase: "functional_adjustment", adjLabel: t("cd.phase_functional_adj") },
    { testPhase: "user_test",       adjPhase: "user_adjustment",       adjLabel: t("cd.phase_user_adj") },
  ];

  async function generateTestPlan(toPhaseKey, fromPhaseActivities) {
    const trigger = PHASE_TEST_TRIGGERS.find(t => t.toPhase === toPhaseKey);
    const targetLabel = trigger?.label ?? toPhaseKey.replace(/_/g, ' ');
    const sourceActivities = fromPhaseActivities ?? activities;
    const actList = sourceActivities.map((a, i) =>
      `${i + 1}. ${a.title}${a.description ? ': ' + a.description : ''}`
    ).join('\n');

    const stageInstructions = {
      technical_test:  'Focus on technical validation: code correctness (no syntax/runtime errors), edge cases, error handling, performance benchmarks, and data integrity at the DB level.',
      functional_test: 'Focus on functional validation: each feature behaves per the functional specification, business rules are enforced, reports match expected output, and all integration points work correctly.',
      user_test:       'Focus on user acceptance: real end-to-end business scenarios, usability from the end-user perspective, data entry validation, and confirmation that all business requirements are met for sign-off.',
    };

    const prompt = `Generate a detailed ${targetLabel} Plan for this SAP consulting case.

Case: ${caseData.title}
Description: ${caseData.description ?? '(none)'}
SAP Module: ${caseData.area_sap ?? 'N/A'}
Industry: ${caseData.area_industry ?? 'N/A'}

Completed activities being tested:
${actList || '(no activities defined)'}

${stageInstructions[toPhaseKey] ?? ''}

IMPORTANT: After the markdown test plan, output a JSON block with the test activities to create.
Format exactly like this (all fields required):

\`\`\`json
{
  "activities": [
    {
      "title": "Test scenario title (concise, max 100 chars)",
      "description": "What is being tested and why",
      "acceptance_criteria": "Specific pass/fail criteria",
      "est_hours": 2
    }
  ]
}
\`\`\`

Generate 4–10 test activities covering the most critical scenarios. Each activity maps to one or more of the completed activities above.

Then provide the full test plan in markdown:

## 1. Scope & Objectives
## 2. Test Scenarios
For each activity: Scenario name, Test Steps (numbered), Expected Result, Test Data required, Pass/Fail Criteria.
## 3. Execution Log
Table: # | Scenario | Tester | Date | Result (Pass/Fail/Blocked) | Observations
## 4. Sign-off
Tester signature, Approver signature, Date.`;

    setGeneratingTestPlan(true);
    setTestPlanTarget({ fromPhase: trigger?.fromPhase, toPhase: toPhaseKey });
    setTestPlanSaved(false);
    // Functional / user tests: plan by scenarios from the technical tests report (checklist and customer results),
    // the last technical test run, the approved spec and its requirements (src/lib/functionalTestPlan.js).
    if (['functional_test', 'user_test'].includes(toPhaseKey)) {
      try {
        const { built, stored } = await generateScenarioTestPlan({ caseData, settings: ssCtxCD.settings, setSettingEntry: ssCtxCD.setSettingEntry, uiLang: lang,
          phaseKey: toPhaseKey, model: analysisModel, callClaude, buildMarkdownHtmlDoc });
        const es = built.lang === 'es';
        if (refetchDocuments) await refetchDocuments();
        setTestPlanSaved(true);
        if (built.cut || built.uncovered.length) alert(es ? `Plan guardado con ${built.scenarios} escenarios.${built.cut ? ' La respuesta de la IA se cortó: pueden faltar escenarios (sube "Tokens del plan de pruebas" en la configuración).' : ''}${built.uncovered.length ? ` Requerimientos sin escenario: ${built.uncovered.join(', ')}.` : ''}` : `Plan saved with ${built.scenarios} scenarios.${built.cut ? ' The AI answer was cut: scenarios may be missing.' : ''}${built.uncovered.length ? ` Requirements without a scenario: ${built.uncovered.join(', ')}.` : ''}`);
        setTestPlanPreview({ targetPhase: toPhaseKey, targetLabel: stored.title, activities: built.activities, markdown: built.markdown, es, scenarioPlan: true });
      } catch (e) {
        alert(t("alert.testplan_failed") + e.message);
      } finally {
        setGeneratingTestPlan(false);
        setTestPlanTarget(null);
      }
      return;
    }
    try {
      const raw = await callClaude({ feature: 'activities_ai', 
        model: analysisModel,
        system: 'You are an SAP testing specialist. Generate clear, professional test plans. Follow the output format exactly — JSON block first, then the markdown plan.',
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 6000,
      });

      // Extract JSON activities block
      let parsedActivities = [];
      const jsonMatch = raw.match(/```json\s*([\s\S]*?)```/);
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[1]);
          parsedActivities = (parsed.activities ?? []).map(a => ({
            title: String(a.title ?? '').slice(0, 200),
            description: String(a.description ?? ''),
            acceptance_criteria: String(a.acceptance_criteria ?? ''),
            est_hours: Math.max(0.5, Math.min(40, Number(a.est_hours) || 2)),
            _selected: true,
          }));
        } catch (_) {
          // JSON parse failed — PDF saved, activities skipped
        }
      }

      // Strip JSON block from markdown
      const markdown = raw.replace(/```json[\s\S]*?```/, '').trim();

      // Save as HTML document
      const date = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
      const htmlContent = buildMarkdownHtmlDoc({
        eyebrow: 'SAP CONSULTING — TEST PLAN',
        title: targetLabel,
        caseTitle: caseData.title ?? '',
        date,
        accentRgb: [26, 75, 140],
        metaRows: [
          ['Case', caseData.title ?? ''],
          ['SAP Module', caseData.area_sap ?? ''],
          ['Industry', caseData.area_industry ?? ''],
          ['Test Type', targetLabel],
          ['Date', date],
        ],
        markdown,
      });
      const safeName = (caseData.title ?? 'Case').replace(/[^a-z0-9]/gi, '_');
      const fileName = `TestPlan_${toPhaseKey}_${safeName}_${new Date().toISOString().slice(0, 10)}.html`;
      const file = new File([htmlContent], fileName, { type: 'text/html' });
      await addDocument(file, `${targetLabel} Plan — auto-generated`);
      if (refetchDocuments) await refetchDocuments();
      setTestPlanSaved(true);

      // Show preview modal if we parsed activities
      if (parsedActivities.length > 0) {
        setTestPlanPreview({ targetPhase: toPhaseKey, targetLabel, activities: parsedActivities, markdown });
      } else {
        setGeneratedPlanPhases(prev => [...prev, toPhaseKey]);
      }
    } catch (e) {
      alert(t("alert.testplan_failed") + e.message);
    } finally {
      setGeneratingTestPlan(false);
      setTestPlanTarget(null);
    }
  }

  // Results the functional consultant recorded on the report page → execution log of the plan and test activities.
  const [applyingResults, setApplyingResults] = useState(false);
  async function updatePlanWithResults() {
    setApplyingResults(true);
    try {
      const r = await applyResultsToPlan({ caseData, settings: ssCtxCD.settings, setSettingEntry: ssCtxCD.setSettingEntry, uiLang: lang, buildMarkdownHtmlDoc });
      if (refetchDocuments) await refetchDocuments();
      setActRefreshKey(k => k + 1);
      alert(lang === 'es' ? `Registro de ejecución actualizado: ${r.passed} escenario(s) satisfactorio(s), ${r.failed} con ajustes. El plan con los resultados quedó en Docs.` : `Execution log updated: ${r.passed} scenario(s) passed, ${r.failed} need adjustment. The plan with the results is in Docs.`);
    } catch (e) { alert(e.message); }
    setApplyingResults(false);
  }

  async function confirmTestPlanActivities() {
    if (!testPlanPreview) return;
    setConfirmingTestPlan(true);
    try {
      const { targetPhase, activities: previewActs } = testPlanPreview;
      const selected = previewActs.filter(a => a._selected);
      if (!selected.length) { setTestPlanPreview(null); return; }

      if (testPlanPreview.scenarioPlan) {
        await createScenarioActivities({ caseId: caseData.id, activities: selected, phase: targetPhase, settings: ssCtxCD.settings, setSettingEntry: ssCtxCD.setSettingEntry, existingActivities: activities, es: testPlanPreview.es });
        setActRefreshKey(k => k + 1);
        setGeneratedPlanPhases(prev => [...prev, targetPhase]);
        setTestPlanPreview(null);
        await addComment({ body: testPlanPreview.es ? `${testPlanPreview.targetLabel}: ${selected.length} actividades de prueba creadas (una por escenario).` : `${testPlanPreview.targetLabel}: ${selected.length} test activities created (one per scenario).`, isInternal: true });
        return;
      }
      // Get current max task_no
      const maxNo = activities.reduce((m, a) => Math.max(m, a.task_no ?? 0), 0);

      // Insert activities sequentially; each gets the previous one as predecessor
      const insertedIds = [];
      for (let i = 0; i < selected.length; i++) {
        const a = selected[i];
        const row = {
          case_id: caseData.id,
          task_no: maxNo + i + 1,
          sort_order: maxNo + i + 1,
          title: a.title,
          description: `${a.description}${a.acceptance_criteria ? `\n\n${testPlanPreview.es ? 'Criterio de aceptación' : 'Acceptance criteria'}: ` + a.acceptance_criteria : ''}`,
          detail: '',
          est_hours: a.est_hours,
          activity_type: 'task',
          status: 'pending',
          progress_pct: 0,
          phase: targetPhase,
          predecessor_ids: insertedIds.length > 0 ? [insertedIds[insertedIds.length - 1]] : null,
        };
        const { data, error } = await supabase.from('case_activities').insert(row).select('id').single();
        if (error) throw error;
        insertedIds.push(data.id);
      }

      setActRefreshKey(k => k + 1);
      setGeneratedPlanPhases(prev => [...prev, targetPhase]);
      setTestPlanPreview(null);
      await addComment({
        body: `${testPlanPreview.targetLabel} Plan generated: ${selected.length} test activities added with sequential dependencies.`,
        isInternal: true,
      });
    } catch (e) {
      alert(t("alert.create_acts_failed") + e.message);
    } finally {
      setConfirmingTestPlan(false);
    }
  }

  async function generateAdjustmentPlan(testPhaseKey, failedActivities) {
    const trigger = PHASE_ADJ_TRIGGERS.find(t => t.testPhase === testPhaseKey);
    const adjLabel = trigger?.adjLabel ?? t("cd.phase_adjustment");
    const adjPhase = trigger?.adjPhase ?? "adjustment";

    // Build context from failed test activities with their feedback
    const failedList = failedActivities.map((a, i) =>
      `${i + 1}. ${a.title}` +
      (a.adjustment_notes ? `\n   Issue: ${a.adjustment_notes}` : '') +
      (a.coverage_pct != null ? `\n   Requirement coverage: ${a.coverage_pct}%` : '')
    ).join('\n\n');

    const prompt = `Generate a detailed ${adjLabel} Plan for this SAP consulting case.

Case: ${caseData.title}
Description: ${caseData.description ?? '(none)'}
SAP Module: ${caseData.area_sap ?? 'N/A'}
Industry: ${caseData.area_industry ?? 'N/A'}

Failed / needs-adjustment test activities and their issues:
${failedList || '(no specific issues recorded)'}

Generate specific corrective activities to address every issue found. Each adjustment activity should:
- Directly address one or more specific issues identified in the test
- Have a clear, actionable title
- Include what change/fix needs to be made and how to verify it is resolved

IMPORTANT: After the markdown plan, output a JSON block with the adjustment activities to create.
Format exactly like this (all fields required):

\`\`\`json
{
  "activities": [
    {
      "title": "Corrective action title (concise, max 100 chars)",
      "description": "What needs to be fixed and why",
      "fix_approach": "Specific approach to resolve the issue",
      "est_hours": 3
    }
  ]
}
\`\`\`

Generate 3–8 targeted adjustment activities. Then provide the full adjustment plan in markdown:

## 1. Issues Summary
## 2. Corrective Actions
For each issue: Root Cause, Corrective Action, Verification Steps, Responsible.
## 3. Re-test Plan
After adjustments, which test scenarios need to be re-executed and in what order.
## 4. Sign-off
Approver signature, Date.`;

    setGeneratingAdjustment(true);
    setAdjustmentTarget({ testPhase: testPhaseKey, adjPhase });
    try {
      const raw = await callClaude({ feature: 'activities_ai', 
        model: analysisModel,
        system: 'You are an SAP quality specialist. Generate clear, targeted adjustment plans. Follow the output format exactly — JSON block first, then the markdown plan.',
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 6000,
      });

      // Parse activities JSON
      let parsedActivities = [];
      const jsonMatch = raw.match(/```json\s*([\s\S]*?)```/);
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[1]);
          parsedActivities = (parsed.activities ?? []).map(a => ({
            title: String(a.title ?? '').slice(0, 200),
            description: String(a.description ?? '') + (a.fix_approach ? '\n\nFix approach: ' + a.fix_approach : ''),
            est_hours: Math.max(0.5, Math.min(40, Number(a.est_hours) || 3)),
            _selected: true,
          }));
        } catch (_) {
          // JSON parse failed — PDF saved, activities skipped
        }
      }
      const markdown = raw.replace(/```json[\s\S]*?```/, '').trim();

      // Save as HTML document
      const date = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
      const htmlContent = buildMarkdownHtmlDoc({
        eyebrow: 'SAP CONSULTING — ADJUSTMENT PLAN',
        title: adjLabel,
        caseTitle: caseData.title ?? '',
        date,
        accentRgb: [14, 116, 144],
        metaRows: [
          ['Case', caseData.title ?? ''],
          ['SAP Module', caseData.area_sap ?? ''],
          ['Issues Found', String(failedActivities.length)],
          ['Adjustment Type', adjLabel],
          ['Date', date],
        ],
        markdown,
      });
      const safeName = (caseData.title ?? 'Case').replace(/[^a-z0-9]/gi, '_');
      const fileName = `AdjPlan_${adjPhase}_${safeName}_${new Date().toISOString().slice(0, 10)}.html`;
      const file = new File([htmlContent], fileName, { type: 'text/html' });
      await addDocument(file, `${adjLabel} Plan — auto-generated from test results`);
      if (refetchDocuments) await refetchDocuments();

      if (parsedActivities.length > 0) {
        setAdjustmentPreview({ adjPhase, adjLabel, activities: parsedActivities, markdown });
      } else {
        setGeneratedAdjPhases(prev => [...prev, adjPhase]);
      }
    } catch (e) {
      alert(t("alert.adjplan_failed") + e.message);
    } finally {
      setGeneratingAdjustment(false);
      setAdjustmentTarget(null);
    }
  }

  async function confirmAdjustmentActivities() {
    if (!adjustmentPreview) return;
    setConfirmingAdjustment(true);
    try {
      const { adjPhase, adjLabel, activities: previewActs } = adjustmentPreview;
      const selected = previewActs.filter(a => a._selected);
      if (!selected.length) { setAdjustmentPreview(null); return; }

      const maxNo = activities.reduce((m, a) => Math.max(m, a.task_no ?? 0), 0);
      const insertedIds = [];
      for (let i = 0; i < selected.length; i++) {
        const a = selected[i];
        const row = {
          case_id: caseData.id,
          task_no: maxNo + i + 1,
          sort_order: maxNo + i + 1,
          title: a.title,
          description: a.description,
          detail: '',
          est_hours: a.est_hours,
          activity_type: 'task',
          status: 'pending',
          progress_pct: 0,
          phase: adjPhase,
          predecessor_ids: insertedIds.length > 0 ? [insertedIds[insertedIds.length - 1]] : null,
        };
        const { data, error } = await supabase.from('case_activities').insert(row).select('id').single();
        if (error) throw error;
        insertedIds.push(data.id);
      }

      setActRefreshKey(k => k + 1);
      setGeneratedAdjPhases(prev => [...prev, adjPhase]);
      setAdjustmentPreview(null);
      await addComment({
        body: `${adjLabel} Plan generated: ${selected.length} corrective activities added with sequential dependencies.`,
        isInternal: true,
      });
    } catch (e) {
      alert(t("alert.create_adj_acts_failed") + e.message);
    } finally {
      setConfirmingAdjustment(false);
    }
  }

  const DEV_PLAN_STRINGS = {
    en: {
      locale: 'en-US', htmlLang: 'en',
      savePdf: '⬇ Save as PDF',
      docEyebrow: 'SAP Consulting · Project Plan',
      h1: 'Design &amp; Development Plan',
      metaSapModule: 'SAP Module', metaIndustry: 'Industry',
      metaPlanType: 'Plan Type', metaDate: 'Date',
      metaPlanTypeValue: 'Design &amp; Development',
      kpiTotalHrs: 'Total estimated hours', kpiActivities: 'Planned activities',
      kpiDesign: 'Design activities', kpiDev: 'Development activities',
      phaseBandDesign: 'Design Phase', phaseBandDev: 'Development Phase',
      phaseBandNarrative: 'Plan Narrative',
      chartEyebrow: 'Visualization', chartTitle: 'Task & Time Distribution',
      chartGantt: 'Schedule — Gantt', chartHours: 'Hours by Activity',
      chartDonut: 'Phase Distribution', chartBar: 'Design vs Development',
      donutDesign: 'Design', donutDev: 'Development', donutTotal: 'total',
      barDesign: 'Design', barDev: 'Development', weekPrefix: 'W',
      execSummary: 'Executive Summary',
      kpiTotalEffort: 'Total estimated effort', kpiPlannedActs: 'Planned activities',
      kpiEstDuration: 'Estimated duration', kpiPhases: 'Project phases',
      tlTitle: 'Phase Timeline',
      actRegister: 'Activity Register', projTotal: 'Project Total',
      keysRisks: 'Key Dependencies &amp; Risks',
      r1t: 'Design sign-off gates development start',
      r1b: 'All design deliverables must be approved before ABAP/configuration development begins. Any delay shifts the entire development phase.',
      r2t: 'SAP system access required',
      r3t: 'Test data preparation by client',
      r4t: 'Scope change management',
      pHigh: 'High', pMedium: 'Medium', pNormal: 'Normal',
      phaseDesign: 'Design', phaseDev: 'Development',
    },
    es: {
      locale: 'es-MX', htmlLang: 'es',
      savePdf: '⬇ Guardar como PDF',
      docEyebrow: 'SAP Consulting · Plan de Proyecto',
      h1: 'Plan de Diseño &amp; Desarrollo',
      metaSapModule: 'Módulo SAP', metaIndustry: 'Industria',
      metaPlanType: 'Tipo de Plan', metaDate: 'Fecha',
      metaPlanTypeValue: 'Diseño &amp; Desarrollo',
      kpiTotalHrs: 'Horas totales estimadas', kpiActivities: 'Actividades planificadas',
      kpiDesign: 'Actividades de diseño', kpiDev: 'Actividades de desarrollo',
      phaseBandDesign: 'Fase de Diseño', phaseBandDev: 'Fase de Desarrollo',
      phaseBandNarrative: 'Narrativa del Plan',
      chartEyebrow: 'Visualización', chartTitle: 'Distribución de Tareas y Tiempos',
      chartGantt: 'Cronograma — Gantt', chartHours: 'Horas por Actividad',
      chartDonut: 'Distribución por Fase', chartBar: 'Diseño vs Desarrollo',
      donutDesign: 'Diseño', donutDev: 'Desarrollo', donutTotal: 'total',
      barDesign: 'Diseño', barDev: 'Desarrollo', weekPrefix: 'S',
      execSummary: 'Resumen Ejecutivo',
      kpiTotalEffort: 'Esfuerzo total estimado', kpiPlannedActs: 'Actividades planificadas',
      kpiEstDuration: 'Duración estimada', kpiPhases: 'Fases del proyecto',
      tlTitle: 'Cronograma de Fases',
      actRegister: 'Registro de Actividades', projTotal: 'Total del Proyecto',
      keysRisks: 'Dependencias Clave y Riesgos',
      r1t: 'Firma del diseño requerida para iniciar desarrollo',
      r1b: 'Todos los entregables de diseño deben aprobarse antes de iniciar el desarrollo ABAP/configuración. Cualquier retraso desplaza toda la fase de desarrollo.',
      r2t: 'Acceso al sistema SAP requerido',
      r3t: 'Preparación de datos de prueba por el cliente',
      r4t: 'Gestión de cambios de alcance',
      pHigh: 'Alta', pMedium: 'Media', pNormal: 'Normal',
      phaseDesign: 'Diseño', phaseDev: 'Desarrollo',
    },
  };

  function buildDevPlanHtml(cd, acts, mdNarrative, lang = 'en') {
    const s = DEV_PLAN_STRINGS[lang] || DEV_PLAN_STRINGS.en;
    const date = new Date().toLocaleDateString(s.locale, { year: 'numeric', month: 'long', day: 'numeric' });
    acts = acts.filter(countsInPlan);
    const designActs = acts.filter(a => a.phase === 'design');
    const devActs    = acts.filter(a => a.phase === 'development');
    const totalHrs   = acts.reduce((s, a) => s + (a.est_hours || 0), 0);
    const designHrs  = designActs.reduce((s, a) => s + (a.est_hours || 0), 0);
    const devHrs     = devActs.reduce((s, a) => s + (a.est_hours || 0), 0);
    // Standard (by hand) vs Arena estimate.
    const stdOf      = a => Number(a.est_hours_manual ?? a.est_hours) || 0;
    const stdTotal   = Math.round(acts.reduce((s, a) => s + stdOf(a), 0) * 10) / 10;
    const stdDesign  = Math.round(designActs.reduce((s, a) => s + stdOf(a), 0) * 10) / 10;
    const stdDev     = Math.round(devActs.reduce((s, a) => s + stdOf(a), 0) * 10) / 10;
    const savedPct   = stdTotal > 0 ? Math.round((1 - totalHrs / stdTotal) * 100) : 0;
    const hasArena   = acts.some(a => a.est_hours_manual != null && Number(a.est_hours_manual) !== Number(a.est_hours));
    const modeLbl    = (IMPL_MODE_LABEL[lang] ?? IMPL_MODE_LABEL.en);
    const L2 = (en, es) => (lang === 'es' ? es : en);

    const esc = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

    const actCard = (a, phase) => `
      <div class="activity ${phase}">
        <div class="rail"></div>
        <div class="activity-inner">
          <div class="act-head">
            <h3>${esc(a.title)}</h3>
            <span class="act-hours">${hasArena ? `<span style="opacity:.6;text-decoration:line-through">${stdOf(a)}h</span> → ` : ''}${a.est_hours}h${hasArena && a.impl_mode ? ` · ${modeLbl[a.impl_mode] ?? a.impl_mode}` : ''}</span>
          </div>
          ${a.description ? `<p class="act-desc">${esc(a.description)}</p>` : ''}
          ${a.acceptance_criteria ? `<div class="act-crit"><span class="crit-icon">✓</span>${esc(a.acceptance_criteria)}</div>` : ''}
        </div>
      </div>`;

    const mdToHtml = md => {
      if (!md) return '';
      return md.split('\n').map(line => {
        if (line.startsWith('## '))  return `<h2 class="md-h2">${esc(line.slice(3))}</h2>`;
        if (line.startsWith('### ')) return `<h3 class="md-h3">${esc(line.slice(4))}</h3>`;
        if (line.startsWith('- ') || line.startsWith('* ')) return `<li>${esc(line.slice(2))}</li>`;
        if (/^\d+\.\s/.test(line)) return `<li class="ol">${esc(line.replace(/^\d+\.\s/,''))}</li>`;
        const t = line.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
        return line.trim() ? `<p>${t}</p>` : '<br>';
      }).join('\n');
    };

    // Gantt data: spread activities across weeks proportionally
    const TOTAL_WEEKS = 8;
    const ganttItems = [
      ...designActs.map((a, i) => ({
        label: a.title.length > 32 ? a.title.slice(0, 30) + '…' : a.title,
        phase: 'design',
        ws: 1 + (i / Math.max(designActs.length, 1)) * 2,
        we: 1 + ((i + 1) / Math.max(designActs.length, 1)) * 2.8,
      })),
      ...devActs.map((a, i) => ({
        label: a.title.length > 32 ? a.title.slice(0, 30) + '…' : a.title,
        phase: 'dev',
        ws: 4 + (i / Math.max(devActs.length, 1)) * 3,
        we: 4 + ((i + 1) / Math.max(devActs.length, 1)) * 3.8,
      })),
    ];

    // Executive summary helpers
    const getPriority = a => a.est_hours >= 10 ? [s.pHigh,'#FEE2E2','#991B1B'] : a.est_hours >= 6 ? [s.pMedium,'#FEF3C7','#92400E'] : [s.pNormal,'#E0E7FF','#3730A3'];
    const pBadge = a => { const [l,bg,fg] = getPriority(a); return `<span style="display:inline-block;font-size:0.59rem;font-weight:700;padding:0.13rem 0.45rem;border-radius:20px;text-transform:uppercase;letter-spacing:.07em;white-space:nowrap;background:${bg};color:${fg}">${l}</span>`; };
    const estDesignEnd = designActs.length > 0 ? 1 + (designActs.length / Math.max(designActs.length, 1)) * 2.8 : 3;
    const estDevStart  = devActs.length > 0 ? 4 : Math.ceil(estDesignEnd);
    const estDevEnd    = devActs.length > 0 ? 4 + (devActs.length / Math.max(devActs.length, 1)) * 3.8 : estDesignEnd;
    const estWeeks     = Math.ceil(devActs.length > 0 ? estDevEnd : estDesignEnd);
    const tlDesignW    = Math.round(estDesignEnd / TOTAL_WEEKS * 100);
    const tlDevL       = Math.round((estDevStart - 1) / TOTAL_WEEKS * 100);
    const tlDevW       = Math.min(100 - tlDevL, Math.round((estDevEnd - estDevStart + 0.5) / TOTAL_WEEKS * 100));

    return `<!DOCTYPE html>
<html lang="${s.htmlLang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Plan D&D — ${esc(cd.title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Serif+Display:ital@0;1&family=IBM+Plex+Sans:wght@300;400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap">
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:'IBM Plex Sans',system-ui,sans-serif;background:#F6F7FB;color:#1A2A4A;font-size:0.9rem;line-height:1.65}
.doc-header{background:#1A2A4A;color:#fff;padding:2.5rem 3rem 2rem}
.doc-header-top{display:flex;align-items:flex-start;justify-content:space-between;gap:1.5rem;margin-bottom:0}
.doc-header .eyebrow{font-family:'IBM Plex Mono',monospace;font-size:0.65rem;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.4);margin-bottom:0.5rem}
.doc-header h1{font-family:'DM Serif Display',Georgia,serif;font-size:clamp(1.5rem,3vw,2.3rem);font-weight:400;line-height:1.15;color:#fff;margin-bottom:0.3rem}
.doc-header h1 em{font-style:italic;color:rgba(255,255,255,0.65)}
.meta-row{display:flex;flex-wrap:wrap;gap:1.5rem;margin-top:1.2rem;padding-top:1.1rem;border-top:1px solid rgba(255,255,255,0.1)}
.meta-item{display:flex;flex-direction:column;gap:0.15rem}
.meta-item .lbl{font-family:'IBM Plex Mono',monospace;font-size:0.6rem;letter-spacing:0.14em;text-transform:uppercase;color:rgba(255,255,255,0.35)}
.meta-item .val{font-size:0.8rem;color:rgba(255,255,255,0.8);font-weight:500}
.doc-body{max-width:860px;margin:0 auto;padding:0 1.5rem 4rem}
.kpi-strip{display:grid;grid-template-columns:repeat(4,1fr);gap:1px;background:#DDE1EE;border:1px solid #DDE1EE;border-radius:10px;overflow:hidden;margin:2rem 0}
.kpi{background:#fff;padding:0.9rem 1.1rem}
.kpi .num{font-family:'DM Serif Display',serif;font-size:1.8rem;line-height:1;color:#0056A0;font-variant-numeric:tabular-nums}
.kpi .desc{font-size:0.72rem;color:#4A5878;line-height:1.3}
.section-band{display:flex;align-items:center;gap:0.7rem;padding:0.6rem 1rem;border-radius:6px;margin:2rem 0 1rem}
.section-band.design{background:#E6EFF8}.section-band.dev{background:#e8f5ee}.section-band.charts{background:#1A2A4A}
.section-band h2{font-family:'IBM Plex Sans',sans-serif;font-size:0.74rem;font-weight:600;letter-spacing:0.1em;text-transform:uppercase;color:#1A2A4A}
.section-band.charts h2{color:#fff}
.num-badge{font-family:'IBM Plex Mono',monospace;font-size:0.62rem;font-weight:500;padding:0.18rem 0.45rem;border-radius:4px;flex-shrink:0;color:#fff}
.section-band.design .num-badge{background:#1254A0}.section-band.dev .num-badge{background:#1C6B3A}.section-band.charts .num-badge{background:rgba(255,255,255,0.2);color:#fff}
.activity{display:grid;grid-template-columns:3px 1fr;background:#fff;border:1px solid #DDE1EE;border-radius:8px;overflow:hidden;margin-bottom:0.9rem}
.activity .rail{background:#1254A0}.activity.dev .rail{background:#1C6B3A}
.activity-inner{padding:0.9rem 1rem}
.act-head{display:flex;align-items:flex-start;justify-content:space-between;gap:0.7rem;margin-bottom:0.5rem}
.act-head h3{font-size:0.85rem;font-weight:600;color:#1A2A4A;line-height:1.35}
.act-hours{font-family:'IBM Plex Mono',monospace;font-size:0.72rem;font-weight:500;background:#F6F7FB;color:#4A5878;padding:0.18rem 0.5rem;border-radius:20px;white-space:nowrap;flex-shrink:0}
.act-desc{font-size:0.78rem;color:#4A5878;margin-bottom:0.4rem}
.act-crit{display:flex;gap:0.4rem;font-size:0.75rem;color:#1C6B3A;font-weight:500;margin-top:0.35rem}
.crit-icon{flex-shrink:0;font-size:0.7rem}
.narrative{background:#fff;border:1px solid #DDE1EE;border-radius:8px;padding:1.2rem 1.4rem;margin-bottom:1rem}
.narrative p{font-size:0.82rem;color:#4A5878;margin-bottom:0.6rem}
.narrative li{font-size:0.82rem;color:#4A5878;margin-left:1.2rem;margin-bottom:0.3rem}
.md-h2{font-family:'IBM Plex Sans',sans-serif;font-size:0.76rem;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#1254A0;margin:1.1rem 0 0.5rem;padding-bottom:0.3rem;border-bottom:1px solid #DDE1EE}
.md-h3{font-size:0.82rem;font-weight:600;color:#1A2A4A;margin:0.8rem 0 0.3rem}
.chart-section{background:#1A2A4A;margin:2.5rem -1.5rem 0;padding:2rem 1.5rem 2.5rem}
.chart-section .inner{max-width:860px;margin:0 auto}
.chart-eyebrow{font-family:'IBM Plex Mono',monospace;font-size:0.6rem;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.35);margin-bottom:0.3rem}
.chart-title{font-family:'DM Serif Display',serif;font-size:1.4rem;font-weight:400;color:#fff;margin-bottom:1.5rem}
.charts-grid{display:grid;grid-template-columns:1fr 1fr;gap:1.2rem}
.chart-card{background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:1.1rem}
.chart-card.full{grid-column:1/-1}
.chart-lbl{font-family:'IBM Plex Mono',monospace;font-size:0.6rem;letter-spacing:0.12em;text-transform:uppercase;color:rgba(255,255,255,0.38);margin-bottom:0.7rem}
canvas{display:block;width:100%}
.print-btn{position:fixed;bottom:1.5rem;right:1.5rem;background:#0056A0;color:#fff;border:none;border-radius:8px;padding:0.7rem 1.3rem;font-family:'IBM Plex Sans',sans-serif;font-size:0.82rem;font-weight:600;cursor:pointer;box-shadow:0 4px 16px rgba(0,86,160,0.4)}
.print-btn:hover{background:#004080}
@media print{.print-btn{display:none}body{background:#fff}.chart-section{margin:2rem 0;border-radius:8px}}
/* ── Executive Summary ───────────────────────────────── */
.exec-summ{margin:0 0 1.5rem}
.es-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:1px;background:#DDE1EE;border:1px solid #DDE1EE;border-radius:10px;overflow:hidden;margin-bottom:1.2rem}
.es-kpi{background:#fff;padding:0.9rem 1rem}
.es-num{font-family:'DM Serif Display',serif;font-size:1.8rem;line-height:1;color:#0056A0;font-variant-numeric:tabular-nums}
.es-unit{font-size:0.75rem;font-weight:500;opacity:0.6}
.es-lbl{font-size:0.7rem;color:#4A5878;font-weight:500;margin-top:0.25rem}
.es-bar{height:3px;background:#DDE1EE;border-radius:2px;margin-top:0.5rem;overflow:hidden}
.es-bar-f{height:100%;background:#0056A0;border-radius:2px}
.es-timeline{background:#fff;border:1px solid #DDE1EE;border-radius:10px;overflow:hidden;margin-bottom:1.2rem}
.es-tl-head{background:#1A2A4A;padding:0.7rem 1.1rem;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem}
.es-tl-title{font-size:0.78rem;font-weight:600;color:#fff}
.es-tl-sub{font-family:'IBM Plex Mono',monospace;font-size:0.62rem;color:rgba(255,255,255,0.35)}
.es-tl-body{padding:0.9rem 1.1rem;display:flex;flex-direction:column;gap:0.6rem}
.es-lane-row{display:grid;grid-template-columns:100px 1fr;align-items:center;gap:0.75rem}
.es-lane-lbl{font-size:0.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.08em}
.es-lane-track{position:relative;height:28px;background:#EBF2FA;border-radius:6px;overflow:hidden}
.es-lane-fill{position:absolute;top:0;bottom:0;border-radius:6px;display:flex;align-items:center;padding:0 0.6rem;font-size:0.61rem;font-weight:600;color:#fff;white-space:nowrap;overflow:hidden}
.es-wk-row{display:grid;grid-template-columns:100px 1fr;gap:0.75rem;padding:0 1.1rem 0.7rem}
.es-wk-ticks{display:flex}
.es-wk-tick{flex:1;font-family:'IBM Plex Mono',monospace;font-size:0.57rem;color:#8B9AB5;text-align:center;border-top:1px solid #DDE1EE;padding-top:0.25rem}
.es-acts-wrap{background:#fff;border:1px solid #DDE1EE;border-radius:10px;overflow:hidden;margin-bottom:1.2rem}
.es-acts-head{background:#EBF2FA;padding:0.55rem 1rem;font-size:0.65rem;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#0056A0;border-bottom:1px solid #DDE1EE}
.es-acts-tbl{width:100%;border-collapse:collapse;font-size:0.76rem}
.es-acts-tbl thead th{padding:0.42rem 0.9rem;font-size:0.61rem;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:#4A5878;background:#F6F7FB;border-bottom:1.5px solid #DDE1EE;text-align:left;white-space:nowrap}
.es-acts-tbl tbody td{padding:0.42rem 0.9rem;border-bottom:1px solid #DDE1EE;vertical-align:middle}
.es-acts-tbl tbody tr:nth-child(even) td{background:#FAFBFD}
.es-acts-tbl .es-ph-row td{background:inherit}
.es-act-id{font-family:'IBM Plex Mono',monospace;font-size:0.65rem;color:#8B9AB5;font-variant-numeric:tabular-nums}
.es-act-name{font-weight:500;color:#1A2A4A}
.es-act-ph{font-size:0.63rem;font-weight:600}
.es-ph-d{color:#1254A0}.es-ph-v{color:#1C6B3A}
.es-act-h{font-family:'IBM Plex Mono',monospace;font-size:0.7rem;font-weight:600;color:#0056A0;white-space:nowrap;font-variant-numeric:tabular-nums}
.es-tot-row td{background:#1A2A4A !important;color:#fff;font-size:0.76rem}
.es-risks-wrap{background:#fff;border:1px solid #DDE1EE;border-radius:10px;overflow:hidden}
.es-risks-head{background:#EBF2FA;padding:0.55rem 1rem;font-size:0.65rem;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#0056A0;border-bottom:1px solid #DDE1EE}
.es-risks-grid{display:grid;grid-template-columns:1fr 1fr;padding:0.6rem;gap:0}
.es-risk{display:flex;gap:0.6rem;align-items:flex-start;padding:0.6rem;border-radius:6px}
.es-risk-ico{font-size:0.9rem;line-height:1;flex-shrink:0;margin-top:0.05rem}
.es-risk-t{font-size:0.72rem;font-weight:600;color:#1A2A4A;margin-bottom:0.18rem}
.es-risk-b{font-size:0.68rem;color:#4A5878;line-height:1.5}
@media(max-width:600px){.es-kpis{grid-template-columns:repeat(2,1fr)}.es-lane-row{grid-template-columns:70px 1fr}.es-risks-grid{grid-template-columns:1fr}}
</style>
</head>
<body>
<button class="print-btn" onclick="window.print()">${s.savePdf}</button>

<header class="doc-header">
  <div class="doc-header-top">
    <div>
      <div class="eyebrow">${s.docEyebrow}</div>
      <h1>${s.h1}<br><em>${esc(cd.title)}</em></h1>
    </div>
    <div style="display:flex;align-items:center;gap:0.5rem;flex-shrink:0"><svg width="36" height="36" viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg"><defs><radialGradient id="og" cx="36%" cy="33%" r="78%"><stop offset="0%" stop-color="#4F6EF7"/><stop offset="100%" stop-color="#0D1F3C"/></radialGradient></defs><circle cx="40" cy="40" r="39" fill="none" stroke="#4F6EF7" stroke-opacity="0.18" stroke-width="1"/><circle cx="40" cy="40" r="28" fill="none" stroke="#4F6EF7" stroke-opacity="0.35" stroke-width="1"/><circle cx="40" cy="40" r="13" fill="url(#og)"/><text x="40" y="46" text-anchor="middle" font-family="Arial,sans-serif" font-weight="800" font-size="16" fill="#fff">A</text><circle cx="40" cy="1.5" r="3" fill="#4F6EF7"/><circle cx="13" cy="64" r="2.2" fill="#818cf8" opacity="0.8"/><circle cx="68" cy="18" r="2.5" fill="#6366f1"/></svg><div style="line-height:1.25"><div style="font-size:0.6rem;font-weight:700;color:rgba(255,255,255,0.8);white-space:nowrap"><span style="color:#7B9BFF">Arena</span> Solutions Platform${BRAND_MARK_HTML}</div><div style="font-size:0.5rem;color:#93C5FD;letter-spacing:0.06em;white-space:nowrap">Consultant Case Management</div></div></div>
  </div>
  <div class="meta-row">
    <div class="meta-item"><span class="lbl">${s.metaSapModule}</span><span class="val">${esc(cd.area_sap || 'N/A')}</span></div>
    <div class="meta-item"><span class="lbl">${s.metaIndustry}</span><span class="val">${esc(cd.area_industry || 'N/A')}</span></div>
    <div class="meta-item"><span class="lbl">${s.metaPlanType}</span><span class="val">${s.metaPlanTypeValue}</span></div>
    <div class="meta-item"><span class="lbl">${s.metaDate}</span><span class="val">${date}</span></div>
  </div>
</header>

<div class="doc-body">

  <!-- ══ Executive Summary ══ -->
  <div class="exec-summ">
    <div class="section-band charts" style="margin-top:0;margin-bottom:1.2rem">
      <span class="num-badge">◆</span>
      <h2>${s.execSummary}</h2>
    </div>

    <div class="es-kpis">
      <div class="es-kpi"><div class="es-num">${totalHrs}<span class="es-unit">h</span></div><div class="es-lbl">${s.kpiTotalEffort}${hasArena ? ` — ${L2('with Arena', 'con Arena')}` : ''}</div><div class="es-bar"><div class="es-bar-f" style="width:${Math.min(100,Math.round(totalHrs/1.2))}%"></div></div></div>
      ${hasArena ? `<div class="es-kpi"><div class="es-num">${stdTotal}<span class="es-unit">h</span></div><div class="es-lbl">${L2('Standard estimate (by hand)', 'Estimación estándar (manual)')} · −${savedPct}% ${L2('with Arena', 'con Arena')}</div><div class="es-bar"><div class="es-bar-f" style="width:${Math.min(100,Math.round(stdTotal/1.2))}%"></div></div></div>` : ''}
      <div class="es-kpi"><div class="es-num">${acts.length}</div><div class="es-lbl">${s.kpiPlannedActs}</div><div class="es-bar"><div class="es-bar-f" style="width:${Math.min(100,acts.length*7)}%"></div></div></div>
      <div class="es-kpi"><div class="es-num">${estWeeks}<span class="es-unit">w</span></div><div class="es-lbl">${s.kpiEstDuration}</div><div class="es-bar"><div class="es-bar-f" style="width:${Math.round(estWeeks/12*100)}%"></div></div></div>
      <div class="es-kpi"><div class="es-num">2</div><div class="es-lbl">${s.kpiPhases}</div><div class="es-bar"><div class="es-bar-f" style="width:20%"></div></div></div>
    </div>

    <div class="es-timeline">
      <div class="es-tl-head">
        <span class="es-tl-title">${s.tlTitle}</span>
        <span class="es-tl-sub">${s.weekPrefix}1 → ${s.weekPrefix}${estWeeks} · ${estWeeks} ${s.weekPrefix === 'S' ? 'semanas' : 'weeks'} estimated</span>
      </div>
      <div class="es-tl-body">
        ${designActs.length > 0 ? `<div class="es-lane-row"><span class="es-lane-lbl" style="color:#1254A0">${s.phaseDesign}</span><div class="es-lane-track"><div class="es-lane-fill" style="left:0%;width:${tlDesignW}%;background:#1254A0">${s.weekPrefix}1–${s.weekPrefix}${Math.ceil(estDesignEnd)} · ${designHrs}h · ${designActs.length} tasks</div></div></div>` : ''}
        ${devActs.length > 0 ? `<div class="es-lane-row"><span class="es-lane-lbl" style="color:#1C6B3A">${s.phaseDev}</span><div class="es-lane-track"><div class="es-lane-fill" style="left:${tlDevL}%;width:${tlDevW}%;background:#1C6B3A">${s.weekPrefix}${Math.ceil(estDevStart)}–${s.weekPrefix}${estWeeks} · ${devHrs}h · ${devActs.length} tasks</div></div></div>` : ''}
      </div>
      <div class="es-wk-row">
        <div></div>
        <div class="es-wk-ticks">${Array.from({length: TOTAL_WEEKS}, (_,i) => `<span class="es-wk-tick">${s.weekPrefix}${i+1}</span>`).join('')}</div>
      </div>
    </div>

    <div class="es-acts-wrap">
      <div class="es-acts-head">${s.actRegister}</div>
      <table class="es-acts-tbl">
        <thead><tr><th>ID</th><th>${lang === 'es' ? 'Actividad' : 'Activity'}</th><th>${lang === 'es' ? 'Fase' : 'Phase'}</th>${hasArena ? `<th>${L2('Standard', 'Estándar')}</th><th>${L2('Arena', 'Arena')}</th>` : `<th>${lang === 'es' ? 'Hrs. Est.' : 'Est. Hours'}</th>`}<th>${lang === 'es' ? 'Prioridad' : 'Priority'}</th></tr></thead>
        <tbody>
          ${designActs.length > 0 ? `<tr class="es-ph-row"><td colspan="${hasArena ? 6 : 5}" style="background:#E6EEF8;color:#1254A0;font-size:0.62rem;font-weight:800;letter-spacing:.09em;text-transform:uppercase;padding:0.3rem 0.9rem">◆ ${s.phaseBandDesign} — ${hasArena ? `${stdDesign}h → ` : ''}${designHrs}h · ${designActs.length} ${lang === 'es' ? 'actividades' : 'activities'}</td></tr>${designActs.map((a, i) => `<tr><td class="es-act-id">1.${i+1}</td><td class="es-act-name">${esc(a.title)}</td><td class="es-act-ph es-ph-d">${s.phaseDesign}</td>${hasArena ? `<td class="es-act-h" style="opacity:.6">${stdOf(a)}h</td>` : ''}<td class="es-act-h">${a.est_hours}h${hasArena && a.impl_mode ? ` <span style="font-size:.6rem;opacity:.7">${modeLbl[a.impl_mode] ?? ''}</span>` : ''}</td><td>${pBadge(a)}</td></tr>`).join('')}` : ''}
          ${devActs.length > 0 ? `<tr class="es-ph-row"><td colspan="${hasArena ? 6 : 5}" style="background:#E5F0EA;color:#1C6B3A;font-size:0.62rem;font-weight:800;letter-spacing:.09em;text-transform:uppercase;padding:0.3rem 0.9rem">◆ ${s.phaseBandDev} — ${hasArena ? `${stdDev}h → ` : ''}${devHrs}h · ${devActs.length} ${lang === 'es' ? 'actividades' : 'activities'}</td></tr>${devActs.map((a, i) => `<tr><td class="es-act-id">2.${i+1}</td><td class="es-act-name">${esc(a.title)}</td><td class="es-act-ph es-ph-v">${s.phaseDev}</td>${hasArena ? `<td class="es-act-h" style="opacity:.6">${stdOf(a)}h</td>` : ''}<td class="es-act-h">${a.est_hours}h${hasArena && a.impl_mode ? ` <span style="font-size:.6rem;opacity:.7">${modeLbl[a.impl_mode] ?? ''}</span>` : ''}</td><td>${pBadge(a)}</td></tr>`).join('')}` : ''}
          <tr class="es-tot-row"><td></td><td colspan="2"><strong>${s.projTotal}</strong></td>${hasArena ? `<td class="es-act-h"><strong>${stdTotal}h</strong></td>` : ''}<td class="es-act-h"><strong>${totalHrs}h</strong>${hasArena ? ` <span style="font-size:.65rem">(−${savedPct}%)</span>` : ''}</td><td style="font-size:0.68rem;color:rgba(255,255,255,0.4)">${acts.length} ${lang === 'es' ? 'actividades' : 'activities'}</td></tr>
        </tbody>
      </table>
    </div>

    <div class="es-risks-wrap">
      <div class="es-risks-head">${s.keysRisks}</div>
      <div class="es-risks-grid">
        <div class="es-risk"><span class="es-risk-ico">!</span><div><div class="es-risk-t">${s.r1t}</div><div class="es-risk-b">${s.r1b}</div></div></div>
        <div class="es-risk"><span class="es-risk-ico">&#8645;</span><div><div class="es-risk-t">${s.r2t}</div><div class="es-risk-b">${esc(cd.area_sap || 'SAP')} connectivity and RFC credentials must be confirmed before development kick-off (${s.weekPrefix}${Math.ceil(estDevStart)}).</div></div></div>
        <div class="es-risk"><span class="es-risk-ico">&#9776;</span><div><div class="es-risk-t">${s.r3t}</div><div class="es-risk-b">Client must supply representative ${esc(cd.area_sap || 'SAP')} test data before unit and integration testing begins.</div></div></div>
        <div class="es-risk"><span class="es-risk-ico">&#8635;</span><div><div class="es-risk-t">${s.r4t}</div><div class="es-risk-b">Any functional scope additions after design sign-off will require a change request and may impact the ${estWeeks}-${lang === 'es' ? 'semana' : 'week'} delivery timeline.</div></div></div>
      </div>
    </div>
  </div>
  <!-- ══ / Executive Summary ══ -->

  <div class="kpi-strip">
    <div class="kpi"><div class="num">${totalHrs}</div><div class="desc">${s.kpiTotalHrs}</div></div>
    <div class="kpi"><div class="num">${acts.length}</div><div class="desc">${s.kpiActivities}</div></div>
    <div class="kpi"><div class="num">${designActs.length}</div><div class="desc">${s.kpiDesign}</div></div>
    <div class="kpi"><div class="num">${devActs.length}</div><div class="desc">${s.kpiDev}</div></div>
  </div>

  ${designActs.length > 0 ? `
  <div class="section-band design">
    <span class="num-badge">D</span>
    <h2>${s.phaseBandDesign} — ${designHrs}h</h2>
  </div>
  ${designActs.map(a => actCard(a, 'design')).join('')}` : ''}

  ${devActs.length > 0 ? `
  <div class="section-band dev">
    <span class="num-badge">V</span>
    <h2>${s.phaseBandDev} — ${devHrs}h</h2>
  </div>
  ${devActs.map(a => actCard(a, 'dev')).join('')}` : ''}

  ${mdNarrative ? `
  <div class="section-band design" style="margin-top:2rem">
    <span class="num-badge">≡</span>
    <h2>${s.phaseBandNarrative}</h2>
  </div>
  <div class="narrative">${mdToHtml(mdNarrative)}</div>` : ''}
</div>

<div class="chart-section">
  <div class="inner">
    <div class="chart-eyebrow">${s.chartEyebrow}</div>
    <div class="chart-title">${s.chartTitle}</div>
    <div class="charts-grid">
      <div class="chart-card full"><div class="chart-lbl">${s.chartGantt}</div><canvas id="ganttC" height="220"></canvas></div>
      <div class="chart-card full"><div class="chart-lbl">${s.chartHours}</div><canvas id="hoursC" height="${Math.max(160, acts.length * 24)}"></canvas></div>
      <div class="chart-card"><div class="chart-lbl">${s.chartDonut}</div><canvas id="donutC" height="200"></canvas></div>
      <div class="chart-card"><div class="chart-lbl">${s.chartBar}</div><canvas id="barC" height="200"></canvas></div>
    </div>
  </div>
</div>

<script>
(function(){
  const DC='#4A9FE8', VC='#4CB87A';
  const ganttItems=${JSON.stringify(ganttItems)};
  const hoursData=${JSON.stringify(acts.map(a => ({ label: a.title.length > 30 ? a.title.slice(0,28)+'…' : a.title, h: a.est_hours, phase: a.phase })))};
  const totalHrs=${totalHrs}, designHrs=${designHrs}, devHrs=${devHrs};

  function drawGantt(){
    const cv=document.getElementById('ganttC');
    const gc=cv.getContext('2d');
    const W=cv.offsetWidth, H=220;
    cv.width=W*devicePixelRatio; cv.height=H*devicePixelRatio;
    gc.scale(devicePixelRatio,devicePixelRatio);
    const labelW=180, pad=10, chartW=W-labelW-pad*2, rowH=18, weeks=8;
    gc.clearRect(0,0,W,H);
    for(let w=1;w<=weeks;w++){
      const x=labelW+(w-1)/weeks*chartW;
      gc.fillStyle='rgba(255,255,255,0.12)'; gc.fillRect(x,18,1,H-18);
      gc.font='500 9px IBM Plex Mono,monospace'; gc.fillStyle='rgba(255,255,255,0.3)';
      gc.fillText('${s.weekPrefix}'+w,x+2,13);
    }
    ganttItems.forEach((a,i)=>{
      const y=22+i*(rowH+3), color=a.phase==='design'?DC:VC;
      gc.font='400 9.5px IBM Plex Sans,sans-serif'; gc.fillStyle='rgba(255,255,255,0.6)';
      gc.fillText(a.label,pad,y+rowH/2+3);
      gc.fillStyle='rgba(255,255,255,0.05)'; gc.beginPath(); gc.roundRect(labelW,y,chartW,rowH,3); gc.fill();
      const bx=labelW+(a.ws-1)/weeks*chartW, bw=(a.we-a.ws)/weeks*chartW;
      gc.fillStyle=color; gc.globalAlpha=0.85; gc.beginPath(); gc.roundRect(bx,y,bw,rowH,3); gc.fill(); gc.globalAlpha=1;
    });
  }

  function drawHours(){
    const cv=document.getElementById('hoursC');
    const hc=cv.getContext('2d');
    const W=cv.offsetWidth, H=Math.max(160,hoursData.length*26);
    cv.width=W*devicePixelRatio; cv.height=H*devicePixelRatio;
    hc.scale(devicePixelRatio,devicePixelRatio);
    const labelW=140, pad=10, chartW=W-labelW-pad*2-30;
    const maxH=Math.max(...hoursData.map(d=>d.h));
    const rowH=18, gap=4;
    hc.clearRect(0,0,W,H);
    hoursData.forEach((d,i)=>{
      const y=pad+i*(rowH+gap), color=d.phase==='design'?DC:VC;
      const bw=(d.h/maxH)*chartW;
      hc.font='400 9px IBM Plex Sans,sans-serif'; hc.fillStyle='rgba(255,255,255,0.55)';
      hc.fillText(d.label,pad,y+rowH-4);
      hc.fillStyle='rgba(255,255,255,0.05)'; hc.beginPath(); hc.roundRect(labelW,y,chartW,rowH,3); hc.fill();
      hc.fillStyle=color; hc.globalAlpha=0.85; hc.beginPath(); hc.roundRect(labelW,y,bw,rowH,3); hc.fill(); hc.globalAlpha=1;
      hc.font='500 9px IBM Plex Mono,monospace'; hc.fillStyle='rgba(255,255,255,0.45)';
      hc.fillText(d.h+'h',labelW+bw+5,y+rowH-4);
    });
  }

  function drawDonut(){
    const cv=document.getElementById('donutC');
    const dc=cv.getContext('2d');
    const W=cv.offsetWidth, H=200;
    cv.width=W*devicePixelRatio; cv.height=H*devicePixelRatio;
    dc.scale(devicePixelRatio,devicePixelRatio);
    const cx=W*0.4, cy=H/2, r=Math.min(cx,cy)*0.72, ri=r*0.58;
    const slices=[{v:designHrs,label:'${s.donutDesign}',color:DC},{v:devHrs,label:'${s.donutDev}',color:VC}];
    let angle=-Math.PI/2;
    slices.forEach(s=>{
      const sweep=(s.v/totalHrs)*Math.PI*2;
      dc.beginPath(); dc.moveTo(cx,cy); dc.arc(cx,cy,r,angle,angle+sweep); dc.closePath();
      dc.fillStyle=s.color; dc.globalAlpha=0.9; dc.fill(); dc.globalAlpha=1;
      dc.beginPath(); dc.arc(cx,cy,ri,0,Math.PI*2); dc.fillStyle='#1A2A4A'; dc.fill();
      angle+=sweep;
    });
    dc.font="bold 20px 'DM Serif Display',serif"; dc.fillStyle='rgba(255,255,255,0.9)';
    dc.textAlign='center'; dc.fillText(totalHrs+'h',cx,cy+4);
    dc.font="400 9px 'IBM Plex Mono',monospace"; dc.fillStyle='rgba(255,255,255,0.35)';
    dc.fillText('${s.donutTotal}',cx,cy+17); dc.textAlign='left';
    const lx=W*0.85;
    slices.forEach((s,i)=>{
      const ly=cy-14+i*26;
      dc.fillStyle=s.color; dc.globalAlpha=0.9; dc.beginPath(); dc.roundRect(lx-46,ly,9,9,2); dc.fill(); dc.globalAlpha=1;
      dc.font="400 9px 'IBM Plex Sans',sans-serif"; dc.fillStyle='rgba(255,255,255,0.6)'; dc.fillText(s.label,lx-33,ly+8);
      dc.font="500 9px 'IBM Plex Mono',monospace"; dc.fillStyle='rgba(255,255,255,0.4)'; dc.fillText(s.v+'h',lx-33,ly+19);
    });
  }

  function drawBar(){
    const cv=document.getElementById('barC');
    const bc=cv.getContext('2d');
    const W=cv.offsetWidth, H=200;
    cv.width=W*devicePixelRatio; cv.height=H*devicePixelRatio;
    bc.scale(devicePixelRatio,devicePixelRatio);
    const data=[{label:'${s.barDesign}',h:designHrs,color:DC},{label:'${s.barDev}',h:devHrs,color:VC}];
    const pad=24, bw=(W-pad*2)/data.length*0.5, maxH=Math.max(designHrs,devHrs);
    const chartH=H-50;
    data.forEach((d,i)=>{
      const x=pad+i*(W-pad*2)/data.length+(W-pad*2)/data.length*0.25;
      const barH=(d.h/maxH)*chartH;
      const y=H-30-barH;
      bc.fillStyle=d.color; bc.globalAlpha=0.85;
      bc.beginPath(); bc.roundRect(x,y,bw,barH,4); bc.fill(); bc.globalAlpha=1;
      bc.font="500 11px 'DM Serif Display',serif"; bc.fillStyle='rgba(255,255,255,0.85)';
      bc.textAlign='center'; bc.fillText(d.h+'h',x+bw/2,y-6);
      bc.font="400 9px 'IBM Plex Sans',sans-serif"; bc.fillStyle='rgba(255,255,255,0.45)';
      bc.fillText(d.label,x+bw/2,H-14); bc.textAlign='left';
    });
  }

  function drawAll(){drawGantt();drawHours();drawDonut();drawBar();}
  if(document.fonts&&document.fonts.ready){document.fonts.ready.then(drawAll);}else{setTimeout(drawAll,300);}
  let raf; window.addEventListener('resize',()=>{cancelAnimationFrame(raf);raf=requestAnimationFrame(drawAll);});
})();
</script>
</body>
</html>`;
  }

  async function buildDevPlanContext() {
    const genCtx = { ...GENERATION_CONTEXT_DEFAULTS, ...(cdSettings["generation_context"] ?? {}) };
    const extra = {};
    const fetches = [];

    if (genCtx.include_sap_profile && caseData.client_id) {
      fetches.push(
        supabase.from("db_connections")
          .select("*")
          .eq("client_id", caseData.client_id)
          .is("project_id", null)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle()
          .then(({ data }) => { if (data) extra.connection = data; })
      );
    }

    if (genCtx.include_project_ctx && caseData.project_id) {
      fetches.push(
        supabase.from("projects")
          .select("name, description, goals, deliverables")
          .eq("id", caseData.project_id)
          .maybeSingle()
          .then(({ data }) => { if (data) extra.project = data; })
      );
    }

    if (genCtx.include_project_docs && caseData.project_id) {
      fetches.push(
        supabase.from("system_settings")
          .select("value")
          .eq("key", "project_docs")
          .maybeSingle()
          .then(async ({ data }) => {
            const allDocs = data?.value ?? {};
            // The customer's hours-report template is for the status reports, not requirement context.
            const docs = (allDocs[caseData.project_id] ?? []).filter(d => !isHoursTemplateDoc(d));
            if (!docs.length) return;
            const extracted = await Promise.all(docs.map(async doc => {
              try {
                const r = await fetch("/api/extract-text", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ url: doc.url, fileName: doc.name }),
                });
                const { text } = await r.json();
                return { name: doc.name, type: doc.type, text: text || "" };
              } catch {
                return { name: doc.name, type: doc.type, text: "" };
              }
            }));
            extra.projectDocs = extracted.filter(d => d.text);
          })
      );
    }

    if (genCtx.include_related_cases && caseData.client_id && caseData.area_sap) {
      const n = genCtx.related_cases_count ?? 3;
      fetches.push(
        supabase.from("cases")
          .select("title, status, area_sap")
          .eq("client_id", caseData.client_id)
          .eq("area_sap", caseData.area_sap)
          .neq("id", caseData.id)
          .order("created_at", { ascending: false })
          .limit(n)
          .then(({ data }) => { if (data?.length) extra.relatedCases = data; })
      );
    }

    await Promise.all(fetches);

    if (caseData.project_id || caseData.customer_id || caseData.client_id) {
      const [{ data: sapCfgRow }, { data: sapProjEnvRow }, { data: sapCaseEnvRow }] = await Promise.all([
        supabase.from('system_settings').select('value').eq('key', 'sap_integration').maybeSingle(),
        supabase.from('system_settings').select('value').eq('key', 'sap_project_env').maybeSingle(),
        supabase.from('system_settings').select('value').eq('key', 'sap_case_env').maybeSingle(),
      ]);
      // Same chain as the SAP connection panel: the project's own environments first, then the
      // customer's (or the legacy client account's).
      const _allSap = await sapIntegrationForMe(sapCfgRow?.value ?? {});
      const _envsOf = (e) => (e?.environments ?? (e?.host ? [e] : []));
      const _projEnvs = caseData.project_id ? _envsOf(_allSap[`proj_${caseData.project_id}`]) : [];
      const clientSapData = _allSap[caseData.customer_id ?? caseData.client_id] ?? _allSap[caseData.client_id] ?? {};
      const sapEnvs = _projEnvs.length ? _projEnvs : _envsOf(clientSapData);
      const selectedEnvId = (sapCaseEnvRow?.value ?? {})[caseData.id]
        ?? (sapProjEnvRow?.value ?? {})[caseData.project_id]
        ?? null;
      const sapCfg = selectedEnvId
        ? (sapEnvs.find(e => e.id === selectedEnvId) ?? sapEnvs[0] ?? null)
        : (sapEnvs[0] ?? null);
      // Resolution order: per-case (if allowed) > per-environment > project (if allowed) > client > global
      const envLiveCheck = sapCfg?.liveCheckOnGenerate;
      const projectLiveCheckVal = (cdSettings['sap_project_live_check'] ?? {})[caseData.project_id] ?? null;
      const clientLiveCheckVal = (cdSettings['sap_client_live_check'] ?? {})[caseData.client_id] ?? null;
      const clientPermsCD = (cdSettings['sap_client_live_check_perms'] ?? {})[caseData.client_id] ?? {};
      const projectAllowsCaseCD = (cdSettings['sap_project_allow_case_override'] ?? {})[caseData.project_id] !== false;
      const caseAllowedCD = clientPermsCD.allowCase !== false && projectAllowsCaseCD;
      const clientAllowsProjectCD = clientPermsCD.allowProject !== false;
      const caseLiveCheckCD = (cdSettings['case_sap_live_check'] ?? {})[caseData.id] ?? null;
      const shouldLiveCheck = (caseAllowedCD && caseLiveCheckCD !== null) ? caseLiveCheckCD
        : envLiveCheck !== undefined ? envLiveCheck
        : (clientAllowsProjectCD && projectLiveCheckVal !== null) ? projectLiveCheckVal
        : clientLiveCheckVal !== null ? clientLiveCheckVal
        : genCtx.sap_live_check;
      if (shouldLiveCheck) {
        if (!sapCfg?.host || !sapCfg?.username) {
          throw new Error('SAP live check is enabled but no SAP environment is configured for this case. Configure credentials in SAP Integration settings or disable SAP live check.');
        }
        supabase.rpc('log_sap_op', { p_case: caseData.id, p_kind: 'live_check' }).then(() => {}, () => {});
        const liveData = await sapLiveCheck(sapCfg);
        if (liveData?.error !== undefined) {
          const detail = liveData.message ? ` (${liveData.message})` : liveData.error ? ` (HTTP ${liveData.error})` : '';
          throw new Error(`SAP live check failed — cannot generate documents without a live connection.${detail}`);
        }
        extra.sapLiveData = { ...liveData, sourceChars: pol.live_check.source_chars };
        // For modification/update cases, try to fetch existing ABAP object source
        // (words and limits: Settings → Spec quality, spec_analysis_policy.live_check)
        const combinedText = caseData.title + ' ' + (caseData.description ?? '');
        const isModification = !!modificationRegex(pol.live_check.modification_keywords)?.test(combinedText);
        if (isModification) {
          const objMatches = [...combinedText.matchAll(/\b([ZY][A-Z0-9_]{1,30})\b/g)]
            .map(m => m[1])
            .filter((v, i, a) => a.indexOf(v) === i)
            .slice(0, pol.live_check.max_objects);
          if (objMatches.length) {
            const typeHint = detectSapObjectType(combinedText);
            const typesToTry = typeHint
              ? [typeHint, 'program', 'class', 'function_module', 'table'].filter((v, i, a) => a.indexOf(v) === i)
              : ['program', 'class', 'function_module', 'table'];
            let found = false;
            for (const objName of objMatches) {
              for (const objType of typesToTry) {
                const src = await sapFetchSource(sapCfg, objType, objName).catch(() => null);
                if (src) {
                  extra.sapLiveData = { ...extra.sapLiveData, existingSource: src, existingObjectName: objName, existingObjectType: objType };
                  found = true;
                  break;
                }
              }
              if (found) break;
            }
            if (!found) {
              extra.sapLiveData = { ...extra.sapLiveData, existingObjectMissing: true, existingObjectName: objMatches[0] };
            }
          }
        }
      }
    }

    return buildContextString(caseData, genCtx, extra);
  }

  async function generateDevelopmentPlan(genProfile = null, outputMode = 'activities') {
    if (!genProfile) {
      setPendingDevPlanIsRegen(false);
      setShowDevPlanModal(true);
      return;
    }
    setGeneratingDevPlan(true);
    try {
      // Base spec from System settings → Spec quality → Development plan (default: the approved one, Spec C).
      const planPick = pickPlanSpec(caseSpec, cdSettings);
      const planCfg = devPlanSettings(cdSettings);
      const range = (a, b) => (a === b ? `${a}` : `${a}–${b}`);
      // With align_objects the development activities follow the spec's objects (one per object).
      const devRangeText = specObjs => planCfg.align_objects && specObjs.length
        ? 'the Development phase activities (one per technical object of the specification, as listed below)'
        : `${range(planCfg.dev_min, planCfg.dev_max)} Development phase activities`;
      const specContent = planPick?.text ?? '';
      const specObjs = planPick?.cfg?.align_objects ? planObjects(planPick, cdSettings) : [];
      const specLabel = planPick?.key ? (SPEC_NAMES[planPick.key]?.[0] ?? `Spec ${planPick.key.toUpperCase()}`) : 'Specification';
      const contextStr = await buildDevPlanContext();
      const objectsBlock = specObjs.length ? `

TECHNICAL OBJECTS OF THE SPECIFICATION (with the platform's calculated standard hours). Create ONE development activity per object to build or modify, naming the object in the title and using exactly these hours as est_hours. Standard SAP tables or objects that are only read are not separate activities:
${specObjs.map(o => `- ${o.name} (${o.type || o.kind}, ${o.complexity}): ${o.std} h${o.description ? ` — ${o.description}` : ''}`).join('\n')}` : '';
      const ctx = `Case: ${caseData.title}
Description: ${caseData.description ?? '(none)'}
SAP Module: ${caseData.area_sap ?? 'N/A'}
Industry: ${caseData.area_industry ?? 'N/A'}${contextStr}

Approved Functional Specification (${specLabel}):
${specContent || '(Spec content not available — use the case description to infer scope)'}${objectsBlock}`;

      // ── Call 1: JSON activities only ──────────────────────────────
      const jsonRaw = await callClaude({ feature: 'dev_plan', 
        model: genModel,
        system: 'You are an SAP project delivery expert. Respond with ONLY a valid JSON object. No markdown, no code fences, no explanation — just the JSON object.',
        messages: [{
          role: 'user',
          content: `${ctx}

Generate ${range(planCfg.design_min, planCfg.design_max)} Design phase activities and ${devRangeText(specObjs)} for this SAP case.

est_hours is the STANDARD estimate: the hours a mid-level SAP consultant needs doing the work by hand (no automation). For each development activity that builds one SAP object, set sap_object_type to one of: program, report, include, class, function_module, bapi, badi, enhancement, table, structure, domain, data_element, message_class, odata, smartform, config — or "none" when it is not about one object (testing, transport, documentation…). Prefer one activity per object.

Return ONLY this JSON object (no other text):
{
  "activities": [
    { "title": "short title", "description": "what this activity entails", "acceptance_criteria": "done criteria", "est_hours": 4, "phase": "design", "sap_object_type": "none" },
    { "title": "short title", "description": "what this activity entails", "acceptance_criteria": "done criteria", "est_hours": 8, "phase": "development", "sap_object_type": "function_module" }
  ]
}

Rules: phase must be exactly "design" or "development". Return ONLY the JSON, nothing else.`,
        }],
        max_tokens: planCfg.json_max_tokens,
      });

      const mapActivity = a => ({
        title: String(a.title ?? '').slice(0, 200),
        description: String(a.description ?? ''),
        acceptance_criteria: String(a.acceptance_criteria ?? ''),
        est_hours: Math.max(0.5, Math.min(planCfg.max_hours, Number(a.est_hours) || 4)),
        phase: ['design', 'development'].includes(a.phase) ? a.phase : 'development',
        sap_object_type: typeof a.sap_object_type === 'string' ? a.sap_object_type : null,
        _selected: true,
        _type: outputMode === 'subcases' ? 'subcase' : 'activity',
      });
      const tryParse = str => {
        try {
          const p = JSON.parse(str.trim());
          return Array.isArray(p) ? p.map(mapActivity)
               : Array.isArray(p.activities) ? p.activities.map(mapActivity)
               : null;
        } catch (_) { return null; }
      };

      // Attempt parse: direct → strip accidental fences → brute-force object extraction
      const stripped = jsonRaw.replace(/^```json?\s*/i, '').replace(/```\s*$/i, '').trim();
      const objMatch = (jsonRaw.match(/\{[\s\S]*\}/) ?? [])[0] ?? '{}';
      const parsedRaw = tryParse(jsonRaw) ?? tryParse(stripped) ?? tryParse(objMatch) ?? [];
      // Hours of the spec's objects (and any object the AI left out) — the plan matches the approved estimate.
      const aligned = specObjs.length ? alignWithObjects(parsedRaw, specObjs, docLanguageFor(planPick?.notes?.docLang, cdSettings, lang)) : parsedRaw;
      // Design activities add up to the spec's "Analysis & design" hours.
      const scaled = planPick?.cfg?.align_objects ? scaleDesign(aligned, planDesignHours(planPick), estimationFactors(cdSettings)) : aligned;
      // Unit tests and UAT support from the spec's estimate, so the plan adds up to the spec's total.
      const parsedStandard = planPick?.cfg?.include_tests
        ? [...scaled, ...planTestActivities(planPick, docLanguageFor(planPick?.notes?.docLang, cdSettings, lang), outputMode === 'subcases' ? 'subcase' : 'activity')]
        : scaled;
      // Arena estimate next to the standard one (automation × seniority, see lib/estimation.js).
      const estCtx = await caseEstimationContext(caseData, cdSettings, { isStaff: auth.isAdmin || auth.isManager });
      // Arena hours written in the approved spec win over the formula, so the plan matches the document.
      const parsedActivities = planPick?.cfg?.align_objects ? applySpecArena(applyArenaEstimate(parsedStandard, estCtx), planPick, estCtx.factors) : applyArenaEstimate(parsedStandard, estCtx);
      const estTot = estimateTotals(parsedActivities);

      console.log('[DevPlan] raw length:', jsonRaw.length, '| parsedActivities:', parsedActivities.length);
      if (!parsedActivities.length) {
        console.warn('[DevPlan] JSON raw (first 600):', jsonRaw.slice(0, 600));
        throw new Error(t("error.extract_acts_failed"));
      }

      // ── Call 2: Markdown narrative for PDF ────────────────────────
      const actSummary = parsedActivities.map((a, i) =>
        `${i + 1}. [${a.phase.toUpperCase()}] ${a.title} — standard ${a.est_hours_manual}h, with Arena ${a.est_hours}h (${a.impl_mode})`).join('\n')
        + `\nTOTAL: standard ${estTot.manual}h, with Arena ${estTot.arena}h (${estTot.saved}% less). Seniority used: ${estCtx.seniority}. Arena SAP implementation: ${estCtx.arenaAvailable ? 'available (ABAP ADT + live SAP check)' : 'not available — only design gains apply'}.`;
      const markdown = await callClaude({ feature: 'dev_plan', 
        model: genModel,
        system: 'You are an SAP project delivery expert. Write clear, concise project documentation.',
        messages: [{
          role: 'user',
          content: `${ctx}

The following activities have been planned:
${actSummary}

Write a brief project plan document in markdown covering:
## 1. Project Scope Summary
## 2. Design Phase
For each design activity: objectives and deliverables.
## 3. Development Phase
For each development activity: technical approach and deliverables.
## 4. Dependencies & Risks
## 5. Estimated Timeline
Include a table comparing, per phase and in total, the STANDARD estimate (by hand) with the ARENA estimate (Arena platform: automatic SAP implementation, live SAP checks, and the consultant seniority), using exactly the hours given above, and one sentence explaining the difference.

Keep each section concise.${buildSectionConstraint('dev_plan', genProfile)}${buildGenSuffix(genProfile)}`,
        }],
        max_tokens: planCfg.doc_max_tokens,
      });

      // Build HTML plan preview (PDF will be generated at confirm time)
      const planHtml = buildDevPlanHtml(caseData, parsedActivities, markdown, lang);

      // Show preview step — user can edit, reorder type, deselect before confirming
      setDevPlanPreview({ items: parsedActivities, defaultMode: outputMode, markdown, planHtml, estCtx: { factors: estCtx.factors, seniority: estCtx.seniority, senioritySource: estCtx.senioritySource, liveCheck: estCtx.liveCheck, arenaAvailable: estCtx.arenaAvailable } });
    } catch (e) {
      alert(t("alert.devplan_failed") + e.message);
    } finally {
      setGeneratingDevPlan(false);
    }
  }

  async function confirmDevPlan(opts = {}) {
    if (!devPlanPreview) return;
    // A plan from a newer spec version: the open activities of the previous version are closed first (real hours,
    // billable decision per entry, 'superseded'), so the new plan does not add up with the old one.
    const planVersion = specVersionOf(caseSpec);
    const previousPlan = previousPlanActivities(activities, planVersion);
    if (previousPlan.length && !opts.skipClose) { setClosePlan(previousPlan); return; }
    setConfirmingDevPlan(true);
    try {
      const { items, markdown } = devPlanPreview;
      const selected = items.filter(a => a._selected);
      if (!selected.length) { alert('No items selected.'); return; }

      const actItems = selected.filter(a => a._type === 'activity');
      const subItems = selected.filter(a => a._type === 'subcase');

      // The plan document stays in the case, like the specification: its page and PDF are built from this
      // row when asked (Activities tab → Plan), with the confirmed items so edited hours appear too.
      const { error: planErr } = await supabase.from('case_dev_plans').insert({
        case_id: caseData.id, plan_version: planVersion, spec_key: pickPlanSpec(caseSpec, cdSettings)?.key ?? null, lang,
        markdown, items: devPlanItemsForStore(selected), totals: estimateTotals(selected), created_by: auth.user?.id ?? null,
      });
      if (planErr) throw planErr;

      // Insert activities
      const maxNo = (allActivities ?? []).reduce((m, a) => Math.max(m, a.task_no ?? 0), 0);   // numbers continue after superseded activities too
      const insertedIds = [];
      for (let i = 0; i < actItems.length; i++) {
        const a = actItems[i];
        const row = {
          case_id: caseData.id,
          task_no: maxNo + i + 1,
          sort_order: maxNo + i + 1,
          title: a.title,
          description: `${a.description}${a.acceptance_criteria ? '\n\nAcceptance criteria: ' + a.acceptance_criteria : ''}`,
          detail: '',
          est_hours: a.est_hours,
          est_hours_manual: a.est_hours_manual ?? null,
          impl_mode: a.impl_mode ?? null,
          seniority: a.seniority ?? null,
          arena_source: a.arena_source ?? null,
          activity_type: 'task',
          plan_version: planVersion,
          status: 'pending',
          progress_pct: 0,
          phase: a.phase,
          predecessor_ids: insertedIds.length > 0 ? [insertedIds[insertedIds.length - 1]] : null,
        };
        const { data, error } = await supabase.from('case_activities').insert(row).select('id').single();
        if (error) throw error;
        insertedIds.push(data.id);
      }

      // Insert sub-cases + linked activity rows so they appear in the list and count toward progress
      const subTaskNoBase = maxNo + actItems.length;
      for (let i = 0; i < subItems.length; i++) {
        const a = subItems[i];
        const desc = `${a.description}${a.acceptance_criteria ? '\n\nAcceptance criteria: ' + a.acceptance_criteria : ''}`;
        const newSubCase = await createSubCase({
          title: a.title,
          description: desc,
          priority: 'medium',
          status: 'open',
          area_sap: caseData.area_sap ?? null,
          area_industry: caseData.area_industry ?? null,
          client_id: caseData.client_id ?? null,
          manager_id: caseData.manager_id ?? null,
          project_id: caseData.project_id ?? null,
        });
        // Create the linked activity so it appears in the activities list and contributes to progress
        const { error: actErr } = await supabase.from('case_activities').insert({
          case_id: caseData.id,
          task_no: subTaskNoBase + i + 1,
          sort_order: subTaskNoBase + i + 1,
          title: a.title,
          description: desc,
          activity_type: 'sub_case',
          linked_case_id: newSubCase.id,
          plan_version: planVersion,
          est_hours: a.est_hours,
          est_hours_manual: a.est_hours_manual ?? null,
          impl_mode: a.impl_mode ?? null,
          seniority: a.seniority ?? null,
          arena_source: a.arena_source ?? null,
          status: 'pending',
          progress_pct: 0,
          phase: a.phase,
        });
        if (actErr) throw actErr;
      }

      logEvent('devplan.confirmed', { entityType: 'case', entityId: caseData.id, entityName: caseData.title, metadata: { activities: actItems.length, subcases: subItems.length } });
      setActRefreshKey(k => k + 1);
      setDevPlanGenerated(true);
      setDevPlanPreview(null);

      const parts = [];
      if (actItems.length) parts.push(`${actItems.length} activit${actItems.length === 1 ? 'y' : 'ies'}`);
      if (subItems.length) parts.push(`${subItems.length} sub-case${subItems.length === 1 ? '' : 's'}`);
      await addComment({
        body: `Design & Development Plan confirmed: ${parts.join(' and ')} created from approved spec.`,
        isInternal: true,
      });
    } catch (e) {
      alert('Failed to confirm plan: ' + e.message);
    } finally {
      setConfirmingDevPlan(false);
    }
  }

  async function generateClosureReport(bypass, bypassReason) {
    setGeneratingClosure(true);
    try {
      // Fetch spec from DB
      const { data: specData } = await supabase
        .from("case_specifications")
        .select("*")
        .eq("case_id", caseData.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      const specContent = specData?.content ?? null;
      const specMode    = specData?.mode ?? null;

      // Build activity context by phase
      const phaseOrder = ['design','development','technical_test','technical_adjustment',
                          'functional_test','functional_adjustment','user_test','user_adjustment'];
      const allPhaseActs = phaseOrder.map(pk => {
        const phaseDef = DEFAULT_ACTIVITY_PHASES.find(p => p.key === pk);
        const acts = activities.filter(a => a.phase === pk);
        return { phase: phaseDef ?? { key: pk, label: pk.replace(/_/g, ' '), color: '#6b7280' }, acts };
      }).filter(g => g.acts.length > 0);

      const unassignedActs = activities.filter(a => !a.phase || !phaseOrder.includes(a.phase));

      // Build dev summary
      const devActs = activities.filter(a => a.phase === 'development');
      const devSummary = devActs.map(a =>
        `- ${a.title}${a.description ? ': ' + a.description : ''} (${a.est_hours ?? 0}h est.)`
      ).join('\n') || '(no development activities)';

      // Build test summary
      const testPhases = ['technical_test','functional_test','user_test'];
      const testSummary = testPhases.map(pk => {
        const label = DEFAULT_ACTIVITY_PHASES.find(p => p.key === pk)?.label ?? pk;
        const acts = activities.filter(a => a.phase === pk);
        if (!acts.length) return null;
        const passed = acts.filter(a => a.test_outcome === 'passed').length;
        const failed = acts.filter(a => a.test_outcome === 'needs_adjustment').length;
        const pending = acts.filter(a => !a.test_outcome).length;
        const rows = acts.map(a =>
          `  • ${a.title}: ${a.test_outcome === 'passed' ? '✓ Passed' : a.test_outcome === 'needs_adjustment' ? '⚠ Needs Adj.' : 'Pending'}` +
          (a.adjustment_notes ? ` — ${a.adjustment_notes}` : '') +
          (a.coverage_pct != null ? ` (coverage: ${a.coverage_pct}%)` : '')
        ).join('\n');
        return `${label}: ${passed} passed, ${failed} adjusted, ${pending} pending\n${rows}`;
      }).filter(Boolean).join('\n\n') || '(no test activities)';

      // Build adjustment summary
      const adjPhases = ['technical_adjustment','functional_adjustment','user_adjustment'];
      const adjSummary = adjPhases.map(pk => {
        const label = DEFAULT_ACTIVITY_PHASES.find(p => p.key === pk)?.label ?? pk;
        const acts = activities.filter(a => a.phase === pk);
        if (!acts.length) return null;
        const rows = acts.map(a => `  • ${a.title}${a.description ? ': ' + a.description.slice(0,120) : ''}`).join('\n');
        return `${label}:\n${rows}`;
      }).filter(Boolean).join('\n\n') || '(no adjustments required)';

      // AI prompt for User Manual section
      const userManualPrompt = `Write a concise user manual for the following SAP consulting delivery.

Case: ${caseData.title}
SAP Module: ${caseData.area_sap ?? 'N/A'}
Industry: ${caseData.area_industry ?? 'N/A'}
Description: ${caseData.description ?? '(none)'}

What was developed:
${devSummary}

${specContent ? `Functional specification (summary):\n${specContent.slice(0, 2000)}` : ''}

Write a practical user manual in markdown. Include:
## How to Access and Navigate
## Key Features and How to Use Them
(one subsection per main feature/activity developed)
## Common Scenarios and Step-by-Step Guides
## Troubleshooting and Support

Be practical, concise, and written from the end-user perspective. Avoid technical jargon.`;

      const userManual = await callClaude({ feature: 'user_manual', 
        model: analysisModel,
        system: 'You are a technical writer specializing in SAP end-user documentation. Write clear, practical user manuals.',
        messages: [{ role: 'user', content: userManualPrompt }],
        max_tokens: 4000,
      });

      // Build HTML closure report
      const crLocale = lang === 'es' ? 'es-MX' : 'en-US';
      const dateStr = new Date().toLocaleDateString(crLocale, { year: 'numeric', month: 'long', day: 'numeric' });
      const totalHrs = timeEntries.reduce((s, e) => s + (e.hours ?? 0), 0);
      const testPhasesDone = testPhases.filter(pk => activities.some(a => a.phase === pk));
      const adjPhasesDone = adjPhases.filter(pk => activities.some(a => a.phase === pk));
      const deliveredActs = activities.filter(a => actEffectivePct(a) === 100 && a.activity_type !== 'sub_case');

      const he = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

      function mdToHtml(md) {
        const lines = (md ?? '').split('\n');
        let out = ''; let inUl = false;
        for (const rawL of lines) {
          const l = rawL.trimEnd();
          if (l.startsWith('## ')) { if (inUl){out+='</ul>';inUl=false;} out+=`<h3 class="md2">${he(l.slice(3))}</h3>`; }
          else if (l.startsWith('### ')) { if (inUl){out+='</ul>';inUl=false;} out+=`<h4 class="md3">${he(l.slice(4))}</h4>`; }
          else if (l.startsWith('- ')||l.startsWith('* ')) { if(!inUl){out+='<ul>';inUl=true;} out+=`<li>${he(l.slice(2))}</li>`; }
          else if (/^\d+\. /.test(l)) { if(inUl){out+='</ul>';inUl=false;} out+=`<li style="list-style:decimal;margin-left:20px">${he(l.replace(/^\d+\. /,''))}</li>`; }
          else if (l.trim()) { if(inUl){out+='</ul>';inUl=false;} out+=`<p>${he(l).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')}</p>`; }
          else { if(inUl){out+='</ul>';inUl=false;} out+='<div style="height:6px"></div>'; }
        }
        if(inUl) out+='</ul>';
        return out;
      }

      function tableHtml(head, rows, colWidths) {
        const ths = head.map((h,i) => `<th style="${colWidths?.[i]?`width:${colWidths[i]}`:''}">${he(h)}</th>`).join('');
        const trs = rows.map(r => `<tr>${r.map(c=>`<td>${he(c)}</td>`).join('')}</tr>`).join('');
        return `<table class="t"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;
      }

      let customerInput = '';
      if (specData?.notes) {
        try { const n = JSON.parse(specData.notes); if (n.analysisCustomerContent) customerInput = n.analysisCustomerContent.slice(0,1500); } catch(_){}
      }

      const closureHtml = `<!DOCTYPE html><html lang="${lang === 'es' ? 'es' : 'en'}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${lang === 'es' ? 'Reporte de Cierre' : 'Closure Report'} — ${he(caseData.title ?? '')}</title><style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:system-ui,-apple-system,sans-serif;font-size:13px;line-height:1.6;color:#1a1a2e;background:#fff;max-width:900px;margin:0 auto;padding:32px 24px}
.cover{background:#1A2A4A;color:#fff;padding:28px;border-radius:8px;margin-bottom:28px;border-bottom:4px solid #10b981}
.cover-top{display:flex;align-items:flex-start;justify-content:space-between;gap:1rem}
.cover .ey{font-size:10px;font-weight:600;letter-spacing:.1em;text-transform:uppercase;opacity:.7;margin-bottom:8px}
.cover h1{font-size:24px;font-weight:700;margin-bottom:6px}
.cover .dt{font-size:12px;opacity:.7;margin-top:8px}
.meta-grid{display:grid;grid-template-columns:1fr 1fr;gap:0;margin-bottom:28px;border:1px solid #e5e7eb;border-radius:6px;overflow:hidden;font-size:12px}
.meta-grid div{padding:8px 12px;border-bottom:1px solid #e5e7eb}
.meta-grid div:last-child,.meta-grid div:nth-last-child(2){border-bottom:none}
.meta-grid .mk{font-weight:600;color:#6b7280;background:#f9fafb}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:28px}
.stat{text-align:center;padding:12px;background:#f0f5ff;border-radius:6px}
.stat .n{font-size:22px;font-weight:700;color:#1a4b8c}
.stat .l{font-size:11px;color:#6b7280;margin-top:2px}
h2{font-size:14px;font-weight:700;color:#fff;background:#1a4b8c;padding:8px 14px;border-radius:4px;margin:28px 0 12px}
h2.green{background:#10b981}
h3.md2{font-size:13px;font-weight:700;color:#fff;background:#1a4b8c;padding:4px 10px;border-radius:3px;margin:14px 0 6px}
h4.md3{font-size:12px;font-weight:600;color:#1a4b8c;margin:10px 0 4px}
p{margin:4px 0 8px;color:#374151}
ul{padding-left:20px;margin:6px 0 10px}
li{margin:3px 0;color:#374151}
table.t{width:100%;border-collapse:collapse;margin:8px 0 16px;font-size:12px}
table.t th{background:#1a4b8c;color:#fff;padding:6px 8px;text-align:left;font-weight:600}
table.t td{padding:5px 8px;border-bottom:1px solid #e5e7eb;vertical-align:top}
table.t tr:nth-child(even) td{background:#f9fafb}
.pass{color:#059669;font-weight:600}
.adj{color:#b45309;font-weight:600}
.signoff table.t th{background:#6b7280}
.subsec{font-size:12px;font-weight:600;color:#1a4b8c;margin:12px 0 6px;padding-bottom:4px;border-bottom:1px solid #dbeafe}
@media print{body{max-width:none;padding:0}.stats{break-inside:avoid}}
</style></head><body>
<div class="cover">
  <div class="cover-top">
    <div>
      <div class="ey">${lang === 'es' ? 'SAP CONSULTING — REPORTE DE CIERRE DE CASO' : 'SAP CONSULTING — CASE CLOSURE REPORT'}</div>
      <h1>${he(caseData.title ?? 'Case Closure Report')}</h1>
      <div class="dt">${he(dateStr)}</div>
    </div>
    <div style="display:flex;align-items:center;gap:0.5rem;flex-shrink:0"><svg width="36" height="36" viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg"><defs><radialGradient id="og" cx="36%" cy="33%" r="78%"><stop offset="0%" stop-color="#4F6EF7"/><stop offset="100%" stop-color="#0D1F3C"/></radialGradient></defs><circle cx="40" cy="40" r="39" fill="none" stroke="#4F6EF7" stroke-opacity="0.18" stroke-width="1"/><circle cx="40" cy="40" r="28" fill="none" stroke="#4F6EF7" stroke-opacity="0.35" stroke-width="1"/><circle cx="40" cy="40" r="13" fill="url(#og)"/><text x="40" y="46" text-anchor="middle" font-family="Arial,sans-serif" font-weight="800" font-size="16" fill="#fff">A</text><circle cx="40" cy="1.5" r="3" fill="#4F6EF7"/><circle cx="13" cy="64" r="2.2" fill="#818cf8" opacity="0.8"/><circle cx="68" cy="18" r="2.5" fill="#6366f1"/></svg><div style="line-height:1.25"><div style="font-size:0.6rem;font-weight:700;color:rgba(255,255,255,0.8);white-space:nowrap"><span style="color:#7B9BFF">Arena</span> Solutions Platform${BRAND_MARK_HTML}</div><div style="font-size:0.5rem;color:#93C5FD;letter-spacing:0.06em;white-space:nowrap">Consultant Case Management</div></div></div>
  </div>
</div>
<div class="meta-grid">
  <div class="mk">${lang === 'es' ? 'Referencia del Caso' : 'Case Reference'}</div><div>${he(caseData.case_ref ?? '—')}</div>
  <div class="mk">${lang === 'es' ? 'Cliente' : 'Client'}</div><div>${he(caseData.client_name ?? '—')}</div>
  <div class="mk">${lang === 'es' ? 'Módulo SAP' : 'SAP Module'}</div><div>${he(caseData.area_sap ?? '—')}</div>
  <div class="mk">${lang === 'es' ? 'Industria' : 'Industry'}</div><div>${he(caseData.area_industry ?? '—')}</div>
  <div class="mk">${lang === 'es' ? 'Prioridad' : 'Priority'}</div><div>${he(caseData.priority ?? '—')}</div>
  <div class="mk">${lang === 'es' ? 'Aprobado' : 'Approved'}</div><div>${he(dateStr)}</div>
  <div class="mk">${bypass ? (lang === 'es' ? 'Nota de Aprobación' : 'Approval Note') : (lang === 'es' ? 'Aprobación' : 'Approval')}</div><div>${bypass ? he(`${lang === 'es' ? 'Omitido' : 'Bypassed'} — ${bypassReason}`) : (lang === 'es' ? 'Todas las actividades al 100%' : 'All activities at 100%')}</div>
</div>
<div class="stats">
  <div class="stat"><div class="n">${he(String(activities.length))}</div><div class="l">${lang === 'es' ? 'Total de Actividades' : 'Total Activities'}</div></div>
  <div class="stat"><div class="n">${he(totalHrs.toFixed(1))}h</div><div class="l">${lang === 'es' ? 'Horas Registradas' : 'Hours Logged'}</div></div>
  <div class="stat"><div class="n">${he(String(testPhasesDone.length))}</div><div class="l">${lang === 'es' ? 'Fases de Prueba' : 'Test Phases'}</div></div>
  <div class="stat"><div class="n">${he(String(adjPhasesDone.length))}</div><div class="l">${lang === 'es' ? 'Ajustes' : 'Adjustments'}</div></div>
</div>

<h2>${lang === 'es' ? '1. Solicitud Inicial' : '1. Initial Request'}</h2>
<p>${he(caseData.description ?? (lang === 'es' ? '(Sin descripción.)' : '(No description provided.)'))}</p>
${customerInput ? `<p class="subsec">${lang === 'es' ? 'Entrada del Cliente' : 'Customer Input'}</p><p>${he(customerInput)}</p>` : ''}

<h2>${lang === 'es' ? '2. Especificación Funcional' : '2. Functional Specification'}</h2>
${specContent ? mdToHtml(specContent.slice(0,4000)) : `<p>${lang === 'es' ? '(No se registró especificación funcional para este caso.)' : '(No functional specification was recorded for this case.)'}</p>`}

<h2>${lang === 'es' ? '3. Alcance de Desarrollo' : '3. Development Scope'}</h2>
${devActs.length > 0 ? tableHtml(lang === 'es' ? ['#','Actividad','Descripción','Hrs. Est.','Avance'] : ['#','Activity','Description','Est. Hours','Progress'],
  devActs.map((a,i) => [String(i+1), a.title, (a.description??'').slice(0,80), String(a.est_hours??'—'), actEffectivePct(a)+'%'])
) : `<p>${lang === 'es' ? '(Sin actividades de desarrollo registradas.)' : '(No development activities recorded.)'}</p>`}

<h2>${lang === 'es' ? '4. Aseguramiento de Calidad — Resultados de Prueba' : '4. Quality Assurance — Test Results'}</h2>
${testPhasesDone.length > 0 ? testPhasesDone.map(pk => {
  const lbl = DEFAULT_ACTIVITY_PHASES.find(p=>p.key===pk)?.label??pk;
  const phActs = activities.filter(a=>a.phase===pk);
  const passed = phActs.filter(a=>a.test_outcome==='passed').length;
  const rows = phActs.map(a => {
    const outcomeHtml = a.test_outcome==='passed'
      ? `<span class="pass">${lang === 'es' ? '✓ Aprobado' : '✓ Passed'}</span>`
      : a.test_outcome==='needs_adjustment'
      ? `<span class="adj">${lang === 'es' ? 'Ajuste' : 'Adjustment'}</span>`
      : (lang === 'es' ? 'Pendiente' : 'Pending');
    return `<tr><td>${he(a.title)}</td><td>${outcomeHtml}</td><td>${a.coverage_pct!=null?he(a.coverage_pct+'%'):'—'}</td><td>${he((a.adjustment_notes??'').slice(0,100))}</td></tr>`;
  }).join('');
  return `<p class="subsec">${he(lbl)} — ${he(String(passed))}/${he(String(phActs.length))} ${lang === 'es' ? 'aprobados' : 'passed'}</p>
<table class="t"><thead><tr><th>${lang === 'es' ? 'Actividad' : 'Activity'}</th><th style="width:100px">${lang === 'es' ? 'Resultado' : 'Outcome'}</th><th style="width:80px">${lang === 'es' ? 'Cobertura' : 'Coverage'}</th><th>${lang === 'es' ? 'Problema / Notas' : 'Issue / Notes'}</th></tr></thead><tbody>${rows}</tbody></table>`;
}).join('') : `<p>${lang === 'es' ? '(Sin actividades de prueba registradas.)' : '(No test activities recorded.)'}</p>`}

<h2>${lang === 'es' ? '5. Ajustes Realizados' : '5. Adjustments Made'}</h2>
${adjPhasesDone.length > 0 ? adjPhasesDone.map(pk => {
  const lbl = DEFAULT_ACTIVITY_PHASES.find(p=>p.key===pk)?.label??pk;
  const phActs = activities.filter(a=>a.phase===pk);
  return `<p class="subsec">${he(lbl)}</p>${tableHtml(lang === 'es' ? ['#','Actividad Correctiva','Descripción','Hrs. Est.'] : ['#','Corrective Activity','Description','Est. Hours'],
    phActs.map((a,i)=>[String(i+1),a.title,(a.description??'').slice(0,100),String(a.est_hours??'—')]))}`;
}).join('') : `<p>${lang === 'es' ? '(No se requirieron ajustes.)' : '(No adjustments were required.)'}</p>`}

<h2>${lang === 'es' ? '6. Alcance Final Entregado' : '6. Final Delivered Scope'}</h2>
${deliveredActs.length > 0 ? tableHtml(lang === 'es' ? ['Fase','Entregable','Horas Reg.'] : ['Phase','Delivered Item','Hours Logged'],
  deliveredActs.map(a => {
    const phaseDef = DEFAULT_ACTIVITY_PHASES.find(p=>p.key===a.phase);
    const logged = timeEntries.filter(e=>e.activity_id===a.id).reduce((s,e)=>s+(e.hours??0),0);
    return [phaseDef?.label??(lang === 'es' ? 'Sin asignar' : 'Unassigned'), a.title, logged.toFixed(1)+'h'];
  })
) : `<p>${lang === 'es' ? '(Sin actividades completadas registradas.)' : '(No completed activities recorded.)'}</p>`}

<h2 class="green">${lang === 'es' ? '7. Manual de Usuario' : '7. User Manual'}</h2>
${mdToHtml(userManual)}

<div class="signoff">
<h2>${lang === 'es' ? 'Firma de Conformidad' : 'Sign-Off'}</h2>
${tableHtml(lang === 'es' ? ['Rol','Nombre','Firma','Fecha'] : ['Role','Name','Signature','Date'],[
  [lang === 'es' ? 'Gerente de Proyecto' : 'Project Manager','','',''],
  [lang === 'es' ? 'Consultor Líder' : 'Lead Consultant','','',''],
  [lang === 'es' ? 'Representante del Cliente' : 'Client Representative','','',''],
  [lang === 'es' ? 'Aprobador de Calidad' : 'Quality Approver','','',''],
])}
</div>
</body></html>`;

      // Save as HTML
      const safeName = (caseData.title ?? 'Case').replace(/[^a-z0-9]/gi, '_');
      const fileName = `ClosureReport_${safeName}_${new Date().toISOString().slice(0, 10)}.html`;
      const file = new File([closureHtml], fileName, { type: 'text/html' });
      await addDocument(file, lang === 'es' ? 'Reporte de Cierre de Caso — generado automáticamente al aprobar' : 'Case Closure Report — auto-generated on approval');
      if (refetchDocuments) await refetchDocuments();

      // Change status to approved
      await onStatusChange(caseData.id, 'approved');
      await addComment({
        body: `Case approved${bypass ? ` (bypassed by ${auth.user?.email ?? 'manager'}: ${bypassReason})` : ''}. Case Closure Report saved to Docs.`,
        isInternal: false,
      });
      setApprovalModal(false);
    } catch (e) {
      alert(t("alert.closure_failed") + e.message);
    } finally {
      setGeneratingClosure(false);
    }
  }

  // Activities-derived progress — time-logged hours blend in when est_hours is set.
  // effectivePct = hours worked (billable or not) / est_hours, capped at 100; a completed activity is 100 %.
  // Hours and progress: without cancelled activities and tests the customer runs (no hours, only their result).
  const planActs = activities.filter(countsInPlan);
  const totalEstHours = planActs.reduce((s, a) => s + (a.est_hours || 0), 0);
  function actEffectivePct(act) {
    if (act.activity_type === "sub_case") return act.sub_progress ?? 0;
    const logged = timeEntries.filter(e => e.activity_id === act.id).reduce((s, e) => s + (e.hours ?? 0), 0);
    if (act.status === "completed") return 100;
    return act.est_hours > 0 ? Math.min(100, Math.round((logged / act.est_hours) * 100)) : 0;
  }
  const caseProgress  = planActs.length === 0 ? (caseData.progress_pct ?? 0) :
    Math.round(
      planActs.reduce((s, a) => s + actEffectivePct(a) * (a.est_hours || 1), 0) /
      planActs.reduce((s, a) => s + (a.est_hours || 1), 0)
    );
  // Done: every plan activity at 100 %, and every customer test with its result.
  const allActivitiesDone = planActs.length > 0 && planActs.every(a => actEffectivePct(a) === 100)
    && activities.filter(a => a.customer_run && a.status !== 'cancelled').every(a => !!a.test_outcome || a.status === 'completed');

  // Notify when all activities first reach 100%
  const prevAllDoneRef = useRef(false);
  useEffect(() => {
    if (allActivitiesDone && !prevAllDoneRef.current) {
      notifyCaseParticipants(caseData.id, null, "All activities complete", `All activities for "${caseData.title}" are done — ready to move to the test phase.`, { case_id: caseData.id, event_type: "milestone" });
      notifyManagers("Case ready for testing", `"${caseData.title}" has all activities at 100% and is ready for Technical Test.`);
    }
    prevAllDoneRef.current = allActivitiesDone;
  }, [allActivitiesDone]);

  // Transition gate condition → the tab where it is resolved (status carousel: click a condition to go there).
  const GATE_TAB = gateTabs(ssCtxCD.settings);   // System settings → Lifecycle → Transition gates
  function goToGate(cond) {
    const tab = GATE_TAB[cond.key];
    if (!tab) return;
    setActiveTab(tab);   // the section carousel follows activeTab
    requestAnimationFrame(() => carouselRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    // Activities not created yet: open the development plan generator when it can be generated.
    const canPlan = stageRules.can_add_activities;
    if (cond.key === 'activities_created' && !cond.passed && canPlan && caseSpec?.status === 'approved' && perms.can('generate_dev_plan')) {
      setPendingDevPlanIsRegen(false);
      setTimeout(() => setShowDevPlanModal(true), 350);
    }
  }

  const sysLcDefault = ssCtxCD.settings?.["default_lifecycle_config"];
  const caseOverrideAllowed = !caseData.client_id ? true : (clientLifecycle?.allow_case_override ?? sysLcDefault?.case?.allow_override ?? true);
  const caseVisibility = visCfg.getCaseVisibility(caseData.id, caseData.client_id);

  const canSeeImplTab = perms.can("view_sap_implementation") || perms.can("run_sap_implementation");
  const canSeeTransportTab = perms.can("view_transports") || perms.can("release_transports") || perms.can("confirm_transport_imports");
  const allTabs = [
    { id: "detail",     label: t("case.tab_details"),    icon: ClipboardList, count: null },
    { id: "status",     label: lang === "es" ? "Estatus" : "Status", icon: BarChart2, count: `${caseProgress}%` },
    { id: "activities", label: t("case.tab_activities"), icon: ListChecks,    count: activities.length || null },
    { id: "milestones", label: t("case.tab_milestones"), icon: Flag,          count: `${doneMilestones}/${milestones.length}` },
    { id: "comments",   label: t("case.tab_comments"),   icon: MessageSquare, count: comments.length },
    { id: "subcases",   label: t("case.tab_subcases"),   icon: Layers,        count: subCases.length },
    { id: "documents",  label: t("case.tab_docs"),       icon: Paperclip,     count: (documents.length + caseFilesForSpec.length) || null },
    { id: "time",       label: t("case.tab_time"),       icon: Clock,         count: `${totalTimeHours.toFixed(1)}h` },
    ...((auth.isAdmin || auth.isManager || auth.isClient) && (auth.isAdmin || caseVisibility !== 'private') ? [{ id: "applications", label: t("case.tab_applicants"), icon: Users, count: applications.length }] : []),
    ...(caseData.is_head_hunter && (auth.isAdmin || auth.isManager || auth.isClient || auth.isHeadhunter) ? [{ id: "hh_proposals", label: t("case.tab_hh_proposals"), icon: Crosshair, count: auth.isHeadhunter ? null : (hhProposals.filter(p => p.status === "pending").length || null) }] : []),
    ...(perms.can("view_lifecycle") && (auth.isAdmin || caseOverrideAllowed) ? [{ id: "lifecycle", label: t("case.tab_lifecycle"), icon: TrendingUp, count: null }] : []),
    { id: "spec",           label: t("case.tab_spec"),         icon: FileText, count: null },
    // Functional process blueprint (internal team only).
    ...(canSeeImplTab && !auth.isClient ? [{ id: "process", label: lang === "es" ? "Proceso" : "Process", icon: WorkflowIcon, count: null }] : []),
    // Settings → Roles: seeing the tab, or being allowed to act in it.
    ...(canSeeImplTab ? [{ id: "implementation", label: t("sap.impl_tab_title"), icon: Code2, count: null }] : []),
    ...(canSeeTransportTab ? [{ id: "transport", label: t("sap.tab_transport"), icon: Truck, count: null }] : []),
    ...(perms.can("view_audit_log") ? [{ id: "audit_log", label: t("case.tab_audit_log"), icon: ClipboardList, count: null }] : []),
  ];
  const tabs = (() => {
    const filtered0 = (stageRules.visible_tabs
      ? allTabs.filter(t => stageRules.visible_tabs.includes(t.id) || (t.id === "process" && (stageRules.visible_tabs.includes("spec") || stageRules.visible_tabs.includes("implementation"))))
      : allTabs).filter(t => t.id !== 'documents' || perms.can('view_docs'));
    // Costs: Arena administrators and managers only, on every stage.
    const filtered = perms.can("view_case_costs")
      ? [...filtered0, { id: "costs", label: lang === 'es' ? 'Costos' : 'Costs', icon: Coins, count: null }]
      : filtered0;
    const order = stageRules.tab_order;
    if (!order?.length) return filtered;
    return [...filtered].sort((a, b) => {
      const ia = order.indexOf(a.id), ib = order.indexOf(b.id);
      if (ia < 0 && ib < 0) return 0;
      if (ia < 0) return 1;
      if (ib < 0) return -1;
      return ia - ib;
    });
  })();

  // Auto-detect completion per tab; manual overrides take precedence
  const tabStatus = (() => {
    const r = {};
    for (const tab of tabs) {
      if (manualCompletions[tab.id] !== undefined) {
        r[tab.id] = manualCompletions[tab.id] ? "complete" : "none"; continue;
      }
      switch (tab.id) {
        case "detail":         r[tab.id] = "in_progress"; break;
        case "documents":      r[tab.id] = documents.length > 0 ? "complete" : "none"; break;
        case "milestones":     r[tab.id] = milestones.length === 0 ? "none" : doneMilestones === milestones.length ? "complete" : "in_progress"; break;
        case "comments":       r[tab.id] = comments.length > 0 ? "in_progress" : "none"; break;
        case "activities":     r[tab.id] = activities.length === 0 ? "none" : allActivitiesDone ? "complete" : "in_progress"; break;
        case "time":           r[tab.id] = totalTimeHours > 0 ? "in_progress" : "none"; break;
        case "applications":   r[tab.id] = applications.length > 0 ? "complete" : "none"; break;
        case "hh_proposals":   r[tab.id] = hhProposals.some(p => p.status === "accepted") ? "complete" : hhProposals.length > 0 ? "in_progress" : "none"; break;
        case "subcases":       r[tab.id] = subCases.length > 0 ? "in_progress" : "none"; break;
        case "spec": {
          const inDocs  = documents.some(d => d.category === "spec" || d.doc_type === "spec" || (d.name ?? "").toLowerCase().includes("spec") || (d.file_name ?? "").toLowerCase().includes("spec"));
          const inFiles = caseFilesForSpec.some(f => (f.file_name ?? f.name ?? "").toLowerCase().includes("spec"));
          r[tab.id] = (inDocs || inFiles) ? "complete" : "none"; break;
        }
        case "process":        r[tab.id] = ssCtxCD.settings?.sap_process_blueprint?.[caseData.id] ? "in_progress" : "none"; break;
        case "implementation": r[tab.id] = caseData.implementation_status === "complete" ? "complete" : caseData.implementation_status ? "in_progress" : "none"; break;
        default:               r[tab.id] = "none";
      }
    }
    return r;
  })();

  // Queued job: keep its tab open (Specification for an analysis, SAP implementation for a sap_impl job;
  // the carousel's first scroll would move it back).
  useEffect(() => {
    const want = autorunTab(caseData.id);
    if (want && activeTab !== want && tabs.some(t => t.id === want)) setActiveTab(want);
  }, [activeTab, tabs.length, caseData.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // If the active tab was hidden by stage rules, fall back to first visible tab
  useEffect(() => {
    if (!stageRules.visible_tabs) return;
    if (!tabs.some(t => t.id === activeTab) && !stageRules.visible_tabs.includes(activeTab)) {
      const fallback = stageRules.visible_tabs[0];
      if (fallback && fallback !== activeTab) setActiveTab(fallback);
    }
  }, [stageRules.visible_tabs, activeTab]);

  useEffect(() => {
    setMountedSlides(prev => { const s = new Set(prev); s.add(activeTab); return s; });
    const el = carouselRef.current;
    if (!el) return;
    const idx = tabs.findIndex(t => t.id === activeTab);
    if (idx < 0) return;
    const slide = el.children[idx];
    if (!slide) return;
    carouselScrolling.current = true;
    if (window.innerWidth < 640) {
      el.scrollTo({ top: slide.offsetTop, behavior: 'smooth' });
    } else {
      const targetLeft = slide.offsetLeft - (el.offsetWidth - slide.offsetWidth) / 2;
      el.scrollTo({ left: targetLeft, behavior: 'smooth' });
    }
    const tid = setTimeout(() => { carouselScrolling.current = false; }, 600);
    return () => clearTimeout(tid);
  }, [activeTab]);
  useEffect(() => { setEffortContext({ tab: activeTab, objectName: null, activityId: null }); }, [activeTab]);

  // Sub-case drill-down: render sub-case as full CaseDetail with back button
  if (drillDownCase) {
    return (
      <CaseDetail
        caseData={drillDownCase}
        auth={auth}
        onBack={() => setDrillDownCase(null)}
        onStatusChange={(id, status) => {
          setDrillDownCase(prev => ({ ...prev, status }));
        }}
        onDelete={() => { setDrillDownCase(null); refetchSubCases(); }}
        onUpdate={(id, updates) => { setDrillDownCase(prev => ({ ...prev, ...updates })); }}
        onCaseUpdate={() => refetchSubCases()}
      />
    );
  }

  async function searchCoAssign(q) {
    if (!q.trim()) { setCoAssignResults([]); return; }
    setCoAssignLoading(true);
    const { data } = await supabase.from("users")
      .select("id, full_name, email, avatar_url")
      .or(`full_name.ilike.%${q}%,email.ilike.%${q}%`)
      .in("role", ["consultant", "internal_consultant"])
      .limit(8);
    const activeIds = new Set((caseData.case_assignments ?? [])
      .filter(a => a.is_active !== false).map(a => a.consultant_id));
    setCoAssignResults((data ?? []).filter(u => !activeIds.has(u.id)));
    setCoAssignLoading(false);
  }

  async function addCoConsultant(user) {
    const { error } = await supabase.from("case_assignments").upsert(
      { case_id: caseData.id, consultant_id: user.id, time_commitment: 100, is_active: true },
      { onConflict: "case_id,consultant_id" }
    );
    if (error) return;
    notify(user.id, "Case Assignment", `You have been assigned to "${caseData.title}" as a co-consultant.`, "case_assignment");
    sendEmailToUser(user.id, `Case Assignment: ${caseData.title}`, `You have been assigned to "${caseData.title}" as a co-consultant.`, "case_assignment");
    setShowCoAssign(false);
    setCoAssignSearch("");
    setCoAssignResults([]);
    await refreshAssignments();
    await onCaseUpdate?.();
  }

  async function releaseConsultant(consultantId) {
    if (!window.confirm("Release this consultant? Their assignment will be kept for records and the case will return to the arena stage.")) return;
    setReleasingId(consultantId);
    // The case's own lifecycle (template or preset) decides which stage is the Arena stage.
    // (The previous lookup called .catch() on a Supabase query, which has no .catch, so
    // every release failed before anything was saved.)
    const arenaKey = lifecycleStages.find(s => s.is_arena)?.key ?? "estimated";
    const { error: relErr } = await supabase.from("case_assignments")
      .update({ is_active: false, released_at: new Date().toISOString() })
      .eq("case_id", caseData.id)
      .eq("consultant_id", consultantId);
    if (relErr) { setReleasingId(null); alert(`Could not release the consultant: ${relErr.message}`); return; }
    const remaining = (caseData.case_assignments ?? [])
      .filter(a => a.consultant_id !== consultantId && a.is_active !== false);
    if (remaining.length === 0 && caseData.status !== arenaKey) {
      // Back to the Arena stage only when nobody else is still assigned.
      if (onStatusChange) await onStatusChange(caseData.id, arenaKey);
      else await supabase.from("cases").update({ status: arenaKey }).eq("id", caseData.id);
    }
    notify(consultantId, "Assignment Released", `Your assignment to "${caseData.title}" has been released.`, "case_assignment");
    sendEmailToUser(consultantId, `Assignment Released: ${caseData.title}`, `Your assignment to "${caseData.title}" has been released.`, "case_assignment");
    setReleasingId(null);
    await refreshAssignments();
    await onCaseUpdate?.();
  }

  return (
    <div className="space-y-4">

      {/* Full-page header — only when rendered outside a modal */}
      {onBack && (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
          <button onClick={onBack}
            className="flex items-center gap-2 text-sm text-gray-500 hover:text-gray-700 mb-4">
            {t("case.back")}
          </button>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-4 min-w-0 flex-1">
              <ProjectAvatar
                project={caseData.project ?? { name: caseData.client?.client_profiles?.company_name || caseData.client?.full_name || caseData.title, client: caseData.client }}
                size={52}
                className="flex-shrink-0 mt-0.5"
              />
              <div className="min-w-0 flex-1">
                <h1 className="text-xl md:text-2xl font-bold text-gray-900 leading-tight">{caseData.title}</h1>
                {caseData.project?.name && (
                  <p className="text-sm text-gray-500 font-medium mt-0.5">{caseData.project.name}</p>
                )}
                <div className="flex flex-wrap gap-2 mt-2">
                  {(() => {
                    const stage = lifecycleStages.find(s => s.key === caseData.status);
                    return stage
                      ? <span data-testid="lc-stage-badge" className="px-2 py-0.5 text-xs font-semibold rounded-lg" style={{ backgroundColor: stage.color + "22", color: stage.color }}>{stage.label}</span>
                      : <Badge className={STATUS_COLORS[caseData.status] ?? "bg-gray-100 text-gray-600"}>{STATUS_LABEL_KEYS[caseData.status] ? t(STATUS_LABEL_KEYS[caseData.status]) : cap(fmt(caseData.status))}</Badge>;
                  })()}
                  <Badge className={PRIORITY_COLORS[caseData.priority]}>{PRIORITY_LABEL_KEYS[caseData.priority] ? t(PRIORITY_LABEL_KEYS[caseData.priority]) : cap(caseData.priority)}</Badge>
                  {auth.caseRoleSource === "partner" && (
                    <span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded-lg text-xs font-semibold"
                      title={lang === "es"
                        ? `En los casos de ${auth.casePartnerName}, el ciclo de vida y los permisos siguen tu rol en el partner`
                        : `In ${auth.casePartnerName}'s cases, the lifecycle and permissions follow your role in the partner`}>
                      {lang === "es" ? "Tu rol aquí" : "Your role here"}: {({ owner: "Owner", admin: "Admin", area_leader: lang === "es" ? "Líder de área" : "Area leader",
                        project_manager: "Project manager", consultant: lang === "es" ? "Consultor" : "Consultant", viewer: lang === "es" ? "Observador" : "Viewer" })[auth.casePartnerRole] ?? auth.casePartnerRole}
                    </span>
                  )}
                  {caseData.is_confidential && <span className="px-2 py-0.5 bg-gray-800 text-white rounded-lg text-xs font-semibold">{t("case.badge_private")}</span>}
                  {caseData.nda_required && <span className="px-2 py-0.5 bg-amber-100 text-amber-800 rounded-lg text-xs font-semibold">{t("case.badge_nda")}</span>}
                  {caseData.application_mode === "team"       && <span className="flex items-center gap-1 px-2 py-0.5 bg-indigo-100 text-indigo-700 rounded-lg text-xs font-semibold"><Users size={9}/> Teams only</span>}
                  {caseData.application_mode === "individual" && <span className="flex items-center gap-1 px-2 py-0.5 bg-gray-100 text-gray-600 rounded-lg text-xs font-semibold"><User size={9}/> Individual only</span>}
                  {(caseData.application_mode === "both" || !caseData.application_mode) && <span className="flex items-center gap-1 px-2 py-0.5 bg-green-100 text-green-700 rounded-lg text-xs font-semibold"><Users size={9}/> Teams & Individual</span>}
                  {(() => {
                    const v = visCfg.getCaseVisibility(caseData.id, caseData.client_id);
                    if (v === 'private')      return <span className="px-2 py-0.5 bg-gray-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1"><Lock size={9}/>{t('case.vis_private')}</span>;
                    if (v === 'invite-only')  return <span className="px-2 py-0.5 bg-blue-100 text-blue-700 rounded-lg text-xs font-semibold flex items-center gap-1"><UserPlus size={9}/>{t('case.vis_invite')}</span>;
                    return null;
                  })()}
                  {_activeSapEnv && (auth.isAdmin || auth.isManager || auth.isConsultant) && (() => {
                    const meta = SAP_ENV_TYPE_META[_activeSapEnv.envType] ?? SAP_ENV_TYPE_META.dev;
                    const canSwitch = _sapEnvs.length > 1 && perms.can("change_case_sap_env");
                    return (
                      <div className="relative">
                        <button
                          onClick={() => canSwitch && setShowSapEnvPicker(p => !p)}
                          className={`px-2 py-0.5 rounded-lg text-xs font-semibold flex items-center gap-1 ${meta.color} ${canSwitch ? 'cursor-pointer hover:opacity-80' : 'cursor-default'}`}
                          title={`SAP: ${_activeSapEnv.host || _activeSapEnv.name}${canSwitch ? ' — click to change' : ''}`}>
                          <Code2 size={9} />{_activeSapEnv.name}
                          {canSwitch && <ChevronDown size={9} />}
                        </button>
                        {showSapEnvPicker && canSwitch && (
                          <>
                            <div className="fixed inset-0 z-40" onClick={() => setShowSapEnvPicker(false)} />
                            <div className="absolute left-0 top-full mt-1 z-50 bg-white rounded-xl shadow-lg border border-gray-100 py-1 min-w-[180px]">
                              <div className="px-3 py-1.5 text-[10px] font-semibold text-gray-400 uppercase tracking-wide border-b border-gray-100 mb-1">SAP Environment</div>
                              {_sapEnvs.map(env => {
                                const em = SAP_ENV_TYPE_META[env.envType] ?? SAP_ENV_TYPE_META.dev;
                                const isActive = env.id === _activeSapEnv?.id;
                                return (
                                  <button key={env.id}
                                    onClick={() => _saveCaseEnv(env.id)}
                                    className={`w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-gray-50 transition-colors ${isActive ? 'font-semibold' : ''}`}>
                                    <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${em.color}`}>{em.label.split(' ')[0]}</span>
                                    <span className="flex-1 text-left truncate">{env.name}</span>
                                    {isActive && <CheckCircle2 size={12} className="text-blue-500 flex-shrink-0" />}
                                  </button>
                                );
                              })}
                              {_sapCaseEnvMap[caseData.id] && (
                                <>
                                  <div className="border-t border-gray-100 mt-1 pt-1">
                                    <button onClick={() => _saveCaseEnv(null)}
                                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-gray-400 hover:bg-gray-50 transition-colors">
                                      Reset to project default
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })()}
                  {caseData.status === "standby" && caseData.standby_reason && (
                    <span className="px-2 py-0.5 bg-yellow-100 text-yellow-800 rounded-lg text-xs font-semibold flex items-center gap-1">
                      <_LPauseCircle size={12} />{caseData.standby_reason}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              {canEditCase && (
                <button onClick={() => setShowEditWizard(true)}
                  className="text-sm border border-gray-200 text-gray-600 hover:bg-gray-50 rounded-xl px-3 py-1.5">
                  {t("action.edit")}
                </button>
              )}
            </div>
          </div>
          {caseData.description && (
            <p className="text-sm text-gray-600 leading-relaxed mt-3">{caseData.description}</p>
          )}
        </div>
      )}

      {/* Waiting for its proposal: the team records an approval of this case on its own (e-mail from the customer) */}
      <CaseProposalPendingBanner caseData={caseData} L={(en, es) => (lang === "es" ? es : en)}
        onApproved={async target => { try { await onUpdate?.({ status: target }); } catch (_) { /* already changed by the proposal */ } onCaseUpdate?.(); }} />

      {/* Lifecycle Track */}
      <CaseLifecycleTrack stages={lifecycleStages} currentStatus={caseData.status} onStageClick={scrollCarouselToKey} />

      {/* Overall progress: Status tab */}

      {/* Ready-to-test banner */}
      {allActivitiesDone && activities.length > 0 && !['technical_test','functional_test','user_test','completed','terminated','cancelled','closed','approved'].includes(caseData.status) && (
        <div className="flex items-start gap-3 bg-emerald-50 border border-emerald-200 rounded-xl p-4">
          <CheckCircle2 size={18} className="text-emerald-500 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-emerald-800">{t("cd.ready_for_testing")}</p>
            <p className="text-xs text-emerald-600 mt-0.5">{t("cd.ready_for_testing_sub")}</p>
          </div>
        </div>
      )}

      {/* Lifecycle Pipeline — same carousel style as section cards */}
      {onStatusChange && (() => {
        const curStage = lifecycleStages.find(s => s.key === caseData.status);
        const allowedNext      = curStage?.allowed_next?.length      ? curStage.allowed_next      : null;
        const allowedRoles     = curStage?.allowed_roles?.length     ? curStage.allowed_roles     : null;
        const allowedRelations = curStage?.allowed_relations?.length ? curStage.allowed_relations : null;
        const isOwner    = caseData.created_by === auth.user?.id;
        const isAssigned = applications?.some(a => a.consultant_id === auth.user?.id && a.status === "accepted");
        const caseRelation = isOwner ? "owner" : isAssigned ? "assigned" : "viewer";
        const roleOk     = !allowedRoles     || allowedRoles.includes(auth.role);
        const relationOk = !allowedRelations || allowedRelations.includes(caseRelation);
        // When both role + relation are set: either suffices (OR). Single constraint: must match it. Neither: backward-compat.
        const canChange = auth.isAdmin || (
          (allowedRoles && allowedRelations) ? (roleOk || relationOk) :
          allowedRoles                       ? roleOk                 :
          allowedRelations                   ? relationOk             :
          (isOwner || roleOk)
        );
        if (!canChange && !curStage) return null;
        const statusInLifecycle = lifecycleStages.some(s => s.key === caseData.status);
        const curIdx = lifecycleStages.findIndex(s => s.key === caseData.status);
        const validNextKeys = new Set(
          allowedNext
            ? lifecycleStages.filter(s => allowedNext.includes(s.key) && s.trigger !== "auto").map(s => s.key)
            : lifecycleStages.filter(s => (s.key !== caseData.status || !statusInLifecycle) && s.trigger !== "auto").map(s => s.key)
        );

        const TEST_STAGES = ['technical_test', 'functional_test', 'user_test'];

        function stageGateItems(stageKey) {
          const gate = resolveGate(cdSettings, lifecycleKey, stageKey, validationScope);
          if (!gate?.enabled) return [];
          return (gate.conditions ?? []).filter(c => c.enabled).map(c => {
            const def = GATE_CONDITIONS.find(d => d.key === c.key);
            return { key: c.key, label: def?.label ?? c.key, mode: c.mode, passed: def ? def.check(caseData, { ...gateData, toStatus: stageKey }) : false };
          });
        }

        function stageState(s, idx) {
          if (s.key === caseData.status) return "current";
          if (idx < curIdx) return "past";
          if (!curStage?.is_terminal && validNextKeys.has(s.key)) {
            // Access rules live on the DESTINATION stage: who can enter it
            const destRoles     = s.allowed_roles?.length     ? s.allowed_roles     : null;
            const destRelations = s.allowed_relations?.length ? s.allowed_relations : null;
            const destRoleOk     = !destRoles     || destRoles.includes(auth.role);
            const destRelationOk = !destRelations || destRelations.includes(caseRelation);
            const canEnterDest = auth.isAdmin || (
              (destRoles && destRelations) ? (destRoleOk || destRelationOk) :
              destRoles                    ? destRoleOk                     :
              destRelations                ? destRelationOk                 :
              (isOwner || destRoleOk)
            );
            if (canEnterDest) return "reachable";
          }
          return "future";
        }

        // All non-auto stages in original lifecycle order; carousel starts at current
        const allDisplayStages = lifecycleStages;
        if (!allDisplayStages.length) return null;
        const displayStages = allDisplayStages;

        const clampedActive = Math.max(0, Math.min(pipelineActiveIdx, displayStages.length - 1));

        function pipelineScrollTo(idx) {
          const clamped = Math.max(0, Math.min(idx, displayStages.length - 1));
          setPipelineActiveIdx(clamped);
          pipelineScrolling.current = true;
          const el = pipelineRef.current;
          if (el) {
            const child = el.children[clamped];
            if (child) child.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
          }
          setTimeout(() => { pipelineScrolling.current = false; }, 600);
        }

        function onPipelineScroll() {
          if (pipelineScrolling.current) return;
          const el = pipelineRef.current;
          if (!el) return;
          const center = el.scrollLeft + el.offsetWidth / 2;
          let closest = 0, minDist = Infinity;
          Array.from(el.children).forEach((child, i) => {
            const dist = Math.abs((child.offsetLeft + child.offsetWidth / 2) - center);
            if (dist < minDist) { minDist = dist; closest = i; }
          });
          if (closest !== pipelineActiveIdx) setPipelineActiveIdx(closest);
        }

        return (
          <div style={{ position: "relative" }}>
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">{t("case.next_steps")}</p>

            {/* Left arrow */}
            {clampedActive > 0 && (
              <button onClick={() => pipelineScrollTo(clampedActive - 1)}
                style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", zIndex: 10, width: 32, height: 32, borderRadius: "50%", border: "1.5px solid var(--t-arrow-border)", background: "var(--t-arrow-bg)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", boxShadow: "0 2px 8px rgba(0,0,0,.15)", marginTop: 10 }}>
                <ChevronLeft size={16} style={{ color: "var(--t-text2)" }} />
              </button>
            )}
            {/* Right arrow */}
            {clampedActive < displayStages.length - 1 && (
              <button onClick={() => pipelineScrollTo(clampedActive + 1)}
                style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", zIndex: 10, width: 32, height: 32, borderRadius: "50%", border: "1.5px solid var(--t-arrow-border)", background: "var(--t-arrow-bg)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", boxShadow: "0 2px 8px rgba(0,0,0,.15)", marginTop: 10 }}>
                <ChevronRight size={16} style={{ color: "var(--t-text2)" }} />
              </button>
            )}

            {/* Carousel track */}
            <div ref={pipelineRef} onScroll={onPipelineScroll}
              style={{ display: "flex", overflowX: "scroll", scrollSnapType: "x mandatory", scrollbarWidth: "none", WebkitOverflowScrolling: "touch", gap: 10, padding: "0 20px" }}>
              {displayStages.map((s, displayIdx) => {
                const origIdx = allDisplayStages.findIndex(st => st.key === s.key);
                const state = stageState(s, origIdx);
                const isActive = displayIdx === clampedActive;
                const isCancelled = s.key === "cancelled";
                const color = isCancelled ? "#EF4444" : (s.color ?? "#6B7280");
                const gateItems = stageGateItems(s.key);
                const isTestStage = TEST_STAGES.includes(s.key);
                const needsConfirm = isTestStage && caseProgress < 100 && activities.length > 0;
                const isPending = pendingStageKey === s.key;
                const hasBlockers = gateItems.some(c => !c.passed && c.mode === "block");
                const hasWarnings = gateItems.some(c => !c.passed && c.mode === "warn");

                const borderColor = state === "past" ? "rgba(100,160,220,0.2)"
                  : state === "current" ? color
                  : state === "reachable" ? color + "88"
                  : "rgba(100,160,220,0.15)";
                const bgColor = state === "past" ? "var(--t-pill-inactive-bg)"
                  : state === "current" ? color + "18"
                  : "var(--t-card-bg)";
                const WIcon = getStageIcon(s.key);

                return (
                  <div key={s.key}
                    style={{ flex: isMobile ? "0 0 calc(66.667% - 8px)" : "0 0 calc(33.333% - 8px)", width: isMobile ? "calc(66.667% - 8px)" : "calc(33.333% - 8px)", maxWidth: isMobile ? "calc(66.667% - 8px)" : "calc(33.333% - 8px)", minWidth: 0, overflow: "hidden", scrollSnapAlign: "center", scrollSnapStop: "always", opacity: isActive ? 1 : 0.5, transform: isActive ? "scale(1)" : "scale(0.97)", transition: "opacity .25s, transform .25s" }}>
                    <div style={{ borderRadius: 12, border: `1px solid ${isActive ? borderColor : "#E2E8F0"}`, background: bgColor, overflow: "hidden", width: "100%", boxSizing: "border-box", height: 320, display: "flex", flexDirection: "column", boxShadow: isActive ? "0 4px 20px rgba(0,0,0,.08)" : "none", transition: "box-shadow .25s", cursor: isActive ? "default" : "pointer", position: "relative" }}
                      onClick={() => !isActive && pipelineScrollTo(displayIdx)}>

                      {/* Watermark icon */}
                      <WIcon size={120} style={{ position: "absolute", bottom: 12, right: 12, opacity: 0.30, color: state === "current" ? color : "#94A3B8", pointerEvents: "none", zIndex: 0, flexShrink: 0 }} />

                      {/* Card header */}
                      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 16px", borderBottom: "1px solid var(--t-tab-border)", background: isActive ? (state === "current" ? color + "22" : "var(--t-tab-active)") : "var(--t-tab-inactive)", flexShrink: 0, position: "relative", zIndex: 1 }}>
                        {/* State dot */}
                        {state === "past"
                          ? <div style={{ width: 16, height: 16, borderRadius: "50%", background: "#22C55E", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Check size={9} color="white" strokeWidth={3} /></div>
                          : state === "current"
                            ? <div style={{ width: 8, height: 8, borderRadius: "50%", background: color, flexShrink: 0, marginRight: 2 }} />
                            : <div style={{ width: 8, height: 8, borderRadius: "50%", background: "rgba(100,160,220,0.3)", flexShrink: 0, marginRight: 2 }} />
                        }
                        <span style={{ flex: 1, fontSize: 13, fontWeight: 700, color: isActive ? (state === "current" ? color : "var(--t-text)") : "var(--t-text2)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {s.label}
                        </span>
                        {/* State badge */}
                        <span style={{ fontSize: 10, fontWeight: 600, padding: "2px 8px", borderRadius: 99, background: isActive ? (state === "current" ? color + "33" : state === "reachable" ? color + "33" : "var(--t-badge-inact-bg)") : "var(--t-badge-inact-bg)", color: isActive ? (state === "current" ? color : state === "reachable" ? color : "var(--t-text2)") : "var(--t-text2)", flexShrink: 0 }}>
                          {state === "past" ? "Done" : state === "current" ? "Current" : state === "reachable" ? (hasBlockers ? <><Ico i={_LAlertTriangle} size={11} />Blocked</> : hasWarnings ? <><Ico i={_LZap} size={11} />Warn</> : "→ Next") : s.trigger === "auto" ? <span style={{display:"flex",alignItems:"center",gap:3}}><Zap size={10}/>Auto</span> : "Upcoming"}
                        </span>
                      </div>

                      {/* Card body */}
                      <div style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 12, flex: 1, overflowY: "auto", position: "relative", zIndex: 1 }}>
                        {/* Gate checklist */}
                        {gateItems.length > 0 ? (
                          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            {gateItems.map(cond => {
                              const isPassed = cond.passed;
                              const isBlock = !isPassed && cond.mode === "block";
                              const isWarn = !isPassed && cond.mode !== "block";
                              const bg = isPassed ? "rgba(16,185,129,.08)" : isBlock ? "rgba(239,68,68,.08)" : "rgba(245,158,11,.08)";
                              const border = isPassed ? "rgba(16,185,129,.3)" : isBlock ? "rgba(239,68,68,.3)" : "rgba(245,158,11,.3)";
                              const iconColor = isPassed ? "#10B981" : isBlock ? "#F87171" : "#FB923C";
                              const textColor = isPassed ? "var(--t-text2)" : isBlock ? "#F87171" : "#FB923C";
                              const IconEl = isPassed ? CheckCircle2 : isBlock ? XCircle : AlertTriangle;
                              return (
                                <button type="button" key={cond.key} onClick={() => goToGate(cond)} disabled={!GATE_TAB[cond.key]}
                                  title={GATE_TAB[cond.key] ? (lang === 'es' ? 'Ir a la pestaña donde se resuelve' : 'Go to the tab where this is done') : undefined}
                                  style={{ display: "flex", alignItems: "center", gap: 8, background: bg, border: `1px solid ${border}`, borderRadius: 8, padding: "6px 10px", opacity: !isActive ? 0.6 : 1, textAlign: "left", width: "100%", cursor: GATE_TAB[cond.key] ? "pointer" : "default" }}>
                                  <IconEl size={13} style={{ color: iconColor, flexShrink: 0 }} />
                                  <span style={{ fontSize: 11.5, lineHeight: 1.4, color: textColor, fontWeight: isPassed ? 400 : 500, flex: 1 }}>
                                    {cond.label}
                                  </span>
                                  {GATE_TAB[cond.key] && <ChevronRight size={12} style={{ color: iconColor, flexShrink: 0, opacity: 0.7 }} />}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <p style={{ fontSize: 12, color: "var(--t-text2)", margin: 0 }}>
                            {state === "past" ? "Completed" : state === "current" ? "No gate conditions configured" : "No requirements set"}
                          </p>
                        )}

                        {/* Valid next stage, but this user's role may not move the case into it */}
                        {state === "future" && !curStage?.is_terminal && validNextKeys.has(s.key) && (() => {
                          const roles = (s.allowed_roles ?? []).filter(Boolean);
                          const ROLE_NAMES = { manager: "Manager", admin: "Admin", client: "Client", key_user: "Key User", consultant: "Consultant", internal_consultant: "Internal Consultant", project_manager: "Project Manager", final_user: "End User" };
                          return (
                            <p style={{ fontSize: 11.5, color: "var(--t-text2)", margin: "8px 0 0", lineHeight: 1.45 }}>
                              <Ico i={_LLock} />{roles.length
                                ? `Only ${roles.map(r => ROLE_NAMES[r] ?? r).join(", ")} can move the case to ${s.label}.`
                                : `Your role can't move the case to ${s.label}.`}
                            </p>
                          );
                        })()}


                        {isPending && isActive && (
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <span style={{ fontSize: 11, color: "var(--ad-amber)" }}>{caseProgress}% done</span>
                            <button onClick={e => { e.stopPropagation(); setPendingStageKey(null); }}
                              style={{ fontSize: 11, color: "var(--t-text2)", background: "none", border: "none", cursor: "pointer", textDecoration: "underline" }}>Cancel</button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Dot indicators */}
            {displayStages.length > 1 && (
              <div style={{ display: "flex", justifyContent: "center", gap: 5, marginTop: 10 }}>
                {displayStages.map((_, i) => (
                  <button key={i} onClick={() => pipelineScrollTo(i)}
                    style={{ width: i === clampedActive ? 18 : 6, height: 6, borderRadius: 99, background: i === clampedActive ? "var(--t-text-accent)" : "var(--t-dot-none)", border: "none", cursor: "pointer", padding: 0, transition: "all .2s" }} />
                ))}
              </div>
            )}

            {/* Next-step buttons (the only status buttons): one per stage this user may move the
                case to. Clicking one brings that stage's card to the front, then moves the case
                (gate modal when requirements are missing; confirmation for unfinished test stages). */}
            {!curStage?.is_terminal && (() => {
              const curDisplayIdx = displayStages.findIndex(ds => ds.key === caseData.status);
              const targets = [];
              displayStages.forEach((ds, i) => {
                if (ds.key === caseData.status) return;
                if (stageState(ds, i) === "reachable") targets.push(ds);
              });
              // Next manual stage reached through auto stages (e.g. Estimated → Assigned (auto) → In Progress).
              if (curDisplayIdx >= 0) {
                const afterCurrent = displayStages.slice(curDisplayIdx + 1);
                const autoTarget = afterCurrent.find(ds => ds.trigger !== "auto" && !ds.is_terminal);
                const autosBetween = autoTarget ? afterCurrent.slice(0, afterCurrent.indexOf(autoTarget)) : [];
                if (autoTarget && autosBetween.length > 0 && !targets.some(t => t.key === autoTarget.key)
                    && (!allowedNext || autosBetween.some(ds => allowedNext.includes(ds.key)))) {
                  const tRoles = autoTarget.allowed_roles?.length ? autoTarget.allowed_roles : null;
                  const tRelations = autoTarget.allowed_relations?.length ? autoTarget.allowed_relations : null;
                  const tRoleOk = !tRoles || tRoles.includes(auth.role);
                  const tRelationOk = !tRelations || tRelations.includes(caseRelation);
                  const ok = auth.isAdmin || ((tRoles && tRelations) ? (tRoleOk || tRelationOk) : tRoles ? tRoleOk : tRelations ? tRelationOk : (isOwner || tRoleOk));
                  if (ok) targets.push(autoTarget);
                }
              }
              if (!targets.length) return null;
              // Forward stages first (lifecycle order), then the ones that go back, then cancel.
              const orderOf = (t) => t.key === "cancelled" ? 3000 : (displayStages.findIndex(ds => ds.key === t.key) < curDisplayIdx ? 2000 : 0) + displayStages.findIndex(ds => ds.key === t.key);
              targets.sort((x, y) => orderOf(x) - orderOf(y));

              async function goTo(target) {
                const idx = displayStages.findIndex(ds => ds.key === target.key);
                if (idx >= 0) pipelineScrollTo(idx);
                const isCancel = target.key === "cancelled";
                const color = isCancel ? "#EF4444" : (target.color ?? "#6B7280");
                if (isCancel) { initCancelModal(caseData.id); return; }
                if (target.key === "standby") { setStandbyReason(""); setStandbyNotes(""); setStandbyModal(true); return; }
                if (target.key === "approved") { setApprovalBypass(""); setApprovalModal(true); return; }
                const needsConfirm = TEST_STAGES.includes(target.key) && caseProgress < 100 && activities.length > 0;
                if (needsConfirm && pendingStageKey !== target.key) { setPendingStageKey(target.key); return; }
                setPendingStageKey(null);
                const { blockers: gb, warnings: gw } = checkTransitionGates(target.key);
                if (gb.length > 0 || gw.length > 0) {
                  setGateModal({ caseId: caseData.id, toStatus: target.key, toLabel: target.label, toColor: color, blockers: gb, warnings: gw });
                  return;
                }
                await onStatusChange(caseData.id, target.key);
                if (target.key === "completed") {
                  if (auth.isConsultant) {
                    if (caseData.client?.id) setClientRatingModal({ caseId: caseData.id, caseTitle: caseData.title, clientId: caseData.client.id, clientName: caseData.client.full_name ?? 'Client' });
                  } else {
                    const ratee = { id: activeAssignment(caseData)?.users?.id, name: activeAssignment(caseData)?.users?.full_name, role: "consultant" };
                    if (ratee.id) setRatingModal({ caseId: caseData.id, caseTitle: caseData.title, rateeId: ratee.id, rateeName: ratee.name, rateeRole: ratee.role, raterRole: auth.role });
                  }
                }
              }

              return (
                <div style={{ marginTop: 14, display: "flex", justifyContent: "center", flexWrap: "wrap", gap: 10 }}>
                  {targets.map(target => {
                    const isCancel = target.key === "cancelled";
                    const fColor = isCancel ? "#EF4444" : (target.color ?? "#6B7280");
                    const pending = pendingStageKey === target.key;
                    return (
                      <button key={target.key} onClick={() => goTo(target)}
                        style={{ padding: "10px 24px", fontSize: 13, fontWeight: 700, borderRadius: 10, color: "white", background: fColor, border: "none", cursor: "pointer", transition: "opacity .15s", boxShadow: `0 2px 12px ${fColor}55` }}
                        onMouseEnter={e => e.currentTarget.style.opacity = "0.85"}
                        onMouseLeave={e => e.currentTarget.style.opacity = "1"}>
                        {pending ? `Confirm ${target.label}?` : isCancel ? "Cancel case" : `→ ${target.label}`}
                      </button>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        );
      })()}

      {/* Reopen Case — terminal stages only, permission-gated */}
      {isTerminalStatus && perms.can("reopen_cases") && onStatusChange && (() => {
        const effectiveReopenTo = caseData.case_lifecycle?.reopen_to ?? "open";
        const targetStage = lifecycleStages.find(s => s.key === effectiveReopenTo);
        const targetLabel = targetStage?.label ?? effectiveReopenTo;
        const targetColor = targetStage?.color ?? "#2563EB";
        return (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-amber-800">{t("case.reopen_title")}</p>
              <p className="text-xs text-amber-600 mt-0.5">{t("case.reopen_desc").replace("{status}", targetLabel)}</p>
            </div>
            <button
              onClick={async () => {
                await onStatusChange(caseData.id, effectiveReopenTo);
                logEvent("case.reopened", { entityType: "case", entityId: caseData.id, entityName: caseData.title, oldValue: { status: caseData.status }, newValue: { status: effectiveReopenTo } });
              }}
              style={{ background: targetColor }}
              className="shrink-0 px-4 py-2 text-white text-sm font-semibold rounded-xl hover:opacity-90 transition-opacity">
              {t("case.reopen_btn").replace("{status}", targetLabel)}
            </button>
          </div>
        );
      })()}

      {/* Test Plan generator — visible only during test stages */}
      {['technical_test','functional_test','user_test'].includes(caseData.status) && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2">
            <Code2 size={16} className="text-indigo-600" />
            <p className="text-sm font-semibold text-indigo-800">
              {lifecycleStages.find(s => s.key === caseData.status)?.label ?? 'Test'} Plan
            </p>
          </div>
          <p className="text-xs text-indigo-600">
            {t("cd.test_plan_desc")}
          </p>
          {(() => {
            // A plan of this stage already exists (saved with the case): the button regenerates it, after a confirmation,
            // instead of offering to generate it again as if there were none.
            const sp0 = storedTestPlan(ssCtxCD.settings, caseData.id);
            const hasPlan = !!sp0 && (sp0.phase ?? 'functional_test') === caseData.status;
            if (!hasPlan) return (
              <button
                onClick={() => generateTestPlan(caseData.status)}
                disabled={generatingTestPlan || testPlanSaved}
                className="flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors">
                {generatingTestPlan ? <><Spinner size={12} /> {t("case.generating")}</> : testPlanSaved ? <><Check size={12} className="mr-1 inline" />{t("case.test_plan_saved")}</> : <><Sparkles size={12} /> {t("case.gen_test_plan")}</>}
              </button>
            );
            return (
              <button
                onClick={() => { if (window.confirm(lang === 'es' ? `Ya existe un plan de pruebas del ${new Date(sp0.at).toLocaleDateString()} (${(sp0.plan?.scenarios ?? []).length} escenarios). ¿Generar uno nuevo que lo reemplace?` : `A test plan of ${new Date(sp0.at).toLocaleDateString()} already exists (${(sp0.plan?.scenarios ?? []).length} scenarios). Generate a new one to replace it?`)) generateTestPlan(caseData.status); }}
                disabled={generatingTestPlan}
                className="flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-lg border border-indigo-300 text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 transition-colors">
                {generatingTestPlan ? <><Spinner size={12} /> {t("case.generating")}</> : <><RefreshCw size={12} /> {lang === 'es' ? 'Regenerar plan de pruebas' : 'Regenerate test plan'}</>}
              </button>
            );
          })()}
          {(() => {
            const sp = storedTestPlan(ssCtxCD.settings, caseData.id);
            if (!sp || !['functional_test', 'user_test'].includes(caseData.status)) return null;
            return (
              <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-indigo-700">
                <span>{lang === 'es' ? `Plan por escenarios del ${new Date(sp.at).toLocaleDateString()}: ${(sp.plan?.scenarios ?? []).length} escenarios` : `Scenario plan of ${new Date(sp.at).toLocaleDateString()}: ${(sp.plan?.scenarios ?? []).length} scenarios`}</span>
                {sp.doc?.url && <a href={`/doc?u=${encodeURIComponent(sp.doc.url)}`} target="_blank" rel="noreferrer" className="underline">{lang === 'es' ? 'Ver plan' : 'Open plan'}</a>}
                {sp.results_doc?.url && <a href={`/doc?u=${encodeURIComponent(sp.results_doc.url)}`} target="_blank" rel="noreferrer" className="underline">{lang === 'es' ? 'Ver plan con resultados' : 'Open plan with results'}</a>}
                <button type="button" onClick={updatePlanWithResults} disabled={applyingResults}
                  className="px-3 py-1.5 font-semibold rounded-lg border border-indigo-300 text-indigo-700 hover:bg-indigo-100 disabled:opacity-50">
                  {applyingResults ? <Spinner size={12} /> : null}{lang === 'es' ? 'Actualizar registro de ejecución con los resultados del informe' : 'Update the execution log with the report results'}</button>
              </div>
            );
          })()}
        </div>
      )}

      {/* Progress bar */}
      {(() => {
        const done = tabs.filter(t => tabStatus[t.id] === "complete").length;
        if (done === 0) return null;
        return (
          <div style={{ display:'flex', alignItems:'center', gap:10 }}>
            <div style={{ flex:1, height:4, borderRadius:99, background:'var(--t-progress-track)', overflow:'hidden' }}>
              <div style={{ height:'100%', width:`${(done/tabs.length)*100}%`, background:'linear-gradient(90deg,var(--t-text-accent),#3B82F6)', borderRadius:99, transition:'width .4s' }}/>
            </div>
            <span style={{ fontSize:11, fontWeight:700, color:'var(--t-text-accent)', whiteSpace:'nowrap' }}>{done}/{tabs.length} done</span>
          </div>
        );
      })()}

      {/* Section Carousel */}
      {(() => {
        const carouselIdx = Math.max(0, tabs.findIndex(t => t.id === activeTab));
        
        function scrollTo(idx) {
          // Only update state; useEffect handles the actual scroll + flag
          setActiveTab(tabs[Math.max(0, Math.min(idx, tabs.length - 1))]?.id ?? activeTab);
        }

        function onScroll() {
          if (carouselScrolling.current) return;
          if (isAutorunCase(caseData.id)) return;   // queued job: stays on its tab
          const el = carouselRef.current;
          if (!el) return;
          let closest = 0, minDist = Infinity;
          if (window.innerWidth < 640) {
            const center = el.scrollTop + el.offsetHeight / 2;
            Array.from(el.children).forEach((child, i) => {
              const dist = Math.abs((child.offsetTop + child.offsetHeight / 2) - center);
              if (dist < minDist) { minDist = dist; closest = i; }
            });
          } else {
            const center = el.scrollLeft + el.offsetWidth / 2;
            Array.from(el.children).forEach((child, i) => {
              const dist = Math.abs((child.offsetLeft + child.offsetWidth / 2) - center);
              if (dist < minDist) { minDist = dist; closest = i; }
            });
          }
          const tab = tabs[closest];
          if (tab && tab.id !== activeTab) setActiveTab(tab.id);
        }

        return (
          <div style={{ position:'relative' }}>
            {/* Desktop: left/right arrows — Mobile: up/down arrows */}
            {isMobile ? (
              <>
                {carouselIdx > 0 && (
                  <button onClick={() => scrollTo(carouselIdx - 1)}
                    style={{ position:'absolute', top:8, left:'50%', transform:'translateX(-50%)', zIndex:10, width:32, height:32, borderRadius:'50%', border:'1.5px solid var(--t-arrow-border)', background:'var(--t-arrow-bg)', display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer', boxShadow:'0 2px 8px rgba(0,0,0,.15)' }}>
                    <ChevronUp size={16} style={{color:'var(--t-text2)'}}/>
                  </button>
                )}
                {carouselIdx < tabs.length - 1 && (
                  <button onClick={() => scrollTo(carouselIdx + 1)}
                    style={{ position:'absolute', bottom:8, left:'50%', transform:'translateX(-50%)', zIndex:10, width:32, height:32, borderRadius:'50%', border:'1.5px solid var(--t-arrow-border)', background:'var(--t-arrow-bg)', display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer', boxShadow:'0 2px 8px rgba(0,0,0,.15)' }}>
                    <ChevronDown size={16} style={{color:'var(--t-text2)'}}/>
                  </button>
                )}
              </>
            ) : (
              <>
                {carouselIdx > 0 && (
                  <button onClick={() => scrollTo(carouselIdx - 1)}
                    style={{ position:'absolute', left:8, top:'50%', transform:'translateY(-50%)', zIndex:10, width:32, height:32, borderRadius:'50%', border:'1.5px solid var(--t-arrow-border)', background:'var(--t-arrow-bg)', display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer', boxShadow:'0 2px 8px rgba(0,0,0,.15)', marginTop:-20 }}>
                    <ChevronLeft size={16} style={{color:'var(--t-text2)'}}/>
                  </button>
                )}
                {carouselIdx < tabs.length - 1 && (
                  <button onClick={() => scrollTo(carouselIdx + 1)}
                    style={{ position:'absolute', right:8, top:'50%', transform:'translateY(-50%)', zIndex:10, width:32, height:32, borderRadius:'50%', border:'1.5px solid var(--t-arrow-border)', background:'var(--t-arrow-bg)', display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer', boxShadow:'0 2px 8px rgba(0,0,0,.15)', marginTop:-20 }}>
                    <ChevronRight size={16} style={{color:'var(--t-text2)'}}/>
                  </button>
                )}
              </>
            )}

            {/* Scroll track — horizontal on desktop, vertical on mobile */}
            <div ref={carouselRef} onScroll={onScroll}
              style={isMobile
                ? { display:'flex', flexDirection:'column', overflowY:'scroll', overflowX:'hidden', scrollSnapType:'y mandatory', scrollbarWidth:'none', WebkitOverflowScrolling:'touch', gap:12, padding:'44px 0', maxHeight:'80vh' }
                : { display:'flex', overflowX:'scroll', scrollSnapType:'x mandatory', scrollbarWidth:'none', WebkitOverflowScrolling:'touch', gap:10, padding:'0 60px' }}>

              {tabs.map((tab, i) => {
                const isActive = tab.id === activeTab;
                const Icon = tab.icon;
                return (
                  <div key={tab.id}
                    style={isMobile
                      ? { flex:'0 0 auto', width:'100%', maxWidth:'100%', minWidth:0, overflow:'hidden', scrollSnapAlign:'start', scrollSnapStop:'always', opacity: isActive ? 1 : 0.85, transition:'opacity .25s' }
                      : { flex:'0 0 calc(100% - 120px)', width:'calc(100% - 120px)', maxWidth:'calc(100% - 120px)', minWidth:0, overflow:'hidden', scrollSnapAlign:'center', scrollSnapStop:'always', opacity: isActive ? 1 : 0.5, transform: isActive ? 'scale(1)' : 'scale(0.97)', transition:'opacity .25s, transform .25s' }}>
                    <div style={{ borderRadius:12, border:`1px solid ${isActive?'var(--t-border-active)':'var(--t-border)'}`, background:'var(--t-card-bg)', overflow:'hidden', width:'100%', boxSizing:'border-box', height: isMobile ? undefined : 700, minHeight: isMobile ? 400 : undefined, display:'flex', flexDirection:'column', boxShadow: isActive ? '0 4px 20px rgba(0,0,0,.12)' : 'none', transition:'box-shadow .25s' }}>
                      {/* Card header */}
                      {(() => {
                        const st = tabStatus[tab.id];
                        return (
                          <div style={{ display:'flex', alignItems:'center', gap:8, padding:'10px 16px', borderBottom:'1px solid var(--t-tab-border)', background: isActive ? 'var(--t-tab-active)' : 'var(--t-tab-inactive)', flexShrink:0, cursor: isActive ? 'default' : 'pointer' }}
                            onClick={() => !isActive && scrollTo(i)}>
                            {/* Status dot */}
                            {st === "complete"
                              ? <div style={{width:16,height:16,borderRadius:'50%',background:'#22C55E',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}><Check size={9} color="white" strokeWidth={3}/></div>
                              : st === "in_progress"
                                ? <div style={{width:8,height:8,borderRadius:'50%',background:'#3B82F6',flexShrink:0,marginRight:2}}/>
                                : <div style={{width:8,height:8,borderRadius:'50%',background:'var(--t-badge-inact-bg)',flexShrink:0,marginRight:2}}/>
                            }
                            <Icon size={13} style={{color: isActive ? 'var(--t-text-accent)' : 'var(--t-text2)', flexShrink:0}}/>
                            <span style={{flex:1, fontSize:12, fontWeight:700, color: isActive ? 'var(--t-text)' : 'var(--t-text2)', minWidth:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap'}}>{tab.label}</span>
                            {tab.count !== null && <span style={{fontSize:10, fontWeight:600, padding:'1px 6px', borderRadius:99, background: isActive ? 'var(--t-badge-act-bg)' : 'var(--t-badge-inact-bg)', color: isActive ? 'var(--t-badge-act-color)' : 'var(--t-badge-inact-color)', flexShrink:0}}>{tab.count}</span>}
                            {/* Mark done toggle — active cards only, not lifecycle */}
                            {isActive && tab.id !== "lifecycle" && (
                              <button
                                onClick={e => { e.stopPropagation(); setManualComplete(tab.id, st !== "complete"); }}
                                title={st === "complete" ? "Mark incomplete" : "Mark complete"}
                                style={{ flexShrink:0, display:'flex', alignItems:'center', gap:3, fontSize:10, fontWeight:600, padding:'2px 7px', borderRadius:99, border:`1px solid ${st === "complete" ? 'var(--t-done-border)' : 'var(--t-pill-inactive-bdr)'}`, background: st === "complete" ? 'var(--t-done-bg)' : 'var(--t-tab-inactive)', color: st === "complete" ? 'var(--t-done-color)' : 'var(--t-text2)', cursor:'pointer', transition:'all .15s', whiteSpace:'nowrap' }}>
                                <Check size={9} strokeWidth={3}/>
                                {st === "complete" ? "Done" : "Mark done"}
                              </button>
                            )}
                          </div>
                        );
                      })()}
                      {/* Content */}
                      {mountedSlides.has(tab.id) ? (
                        <div className="space-y-4" style={{ flex:1, overflowY:'auto', padding:'18px 20px', color:'var(--t-text)' }}>
                          {/* Stage lock banner (shown only on active tab, only to roles that can edit) */}
                          {isActive && currentStage?.rules && (perms.can('add_activities') || perms.can('log_time') || perms.can('upload_docs')) && (() => {
                            const locked = [
                              !stageRules.editable && t("cd.lock_editing"),
                              !stageRules.can_log_time && t("cd.lock_time"),
                              !stageRules.can_add_activities && t("cd.lock_activities"),
                              !stageRules.can_comment && t("cd.lock_comments"),
                              !stageRules.can_upload_docs && t("cd.lock_doc_uploads"),
                            ].filter(Boolean);
                            if (!locked.length) return null;
                            return (
                              <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex items-start gap-2.5">
                                <AlertTriangle size={14} className="text-amber-500 flex-shrink-0 mt-0.5" />
                                <p className="text-xs text-amber-800">
                                  <span className="font-semibold">{currentStage.label} {t("cd.stage_restricted")} </span>
                                  {locked.join(", ")} {t("cd.stage_restricted_msg")}
                                </p>
                              </div>
                            );
                          })()}


                    {/* Detail Tab */}
                    {tab.id === "detail" && (
        <div className="space-y-4">
          <EffectiveRulesPanel caseData={caseData} lifecycleKey={lifecycleKey} stages={lifecycleStages} />
          {/* Start-date countdown banner */}
          {caseData.status === "assigned" && caseData.start_date && (() => {
            const d = Math.ceil((new Date(caseData.start_date + "T00:00:00") - Date.now()) / 86400000);
            if (d > 7) return null;
            const late = d < 0;
            const urgent = d <= 1;
            const bannerCls = late
              ? "bg-red-50 border-red-200 text-red-800"
              : urgent ? "bg-orange-50 border-orange-200 text-orange-800"
              : "bg-amber-50 border-amber-200 text-amber-800";
            const msg = late
              ? t(Math.abs(d) === 1 ? "cd.banner_start_late_one" : "cd.banner_start_late_many").replace("{n}", Math.abs(d)).replace("{date}", caseData.start_date)
              : d === 0 ? t("cd.banner_start_today").replace("{date}", caseData.start_date)
              : d === 1 ? t("cd.banner_start_tomorrow").replace("{date}", caseData.start_date)
              : t("cd.banner_starts_in").replace("{n}", d).replace("{date}", caseData.start_date);
            return (
              <div className={`flex items-start gap-3 p-3 rounded-xl border text-sm ${bannerCls}`}>
                <Clock className="w-4 h-4 mt-0.5 flex-shrink-0" />
                <span>{msg}</span>
              </div>
            );
          })()}

          {/* Badges row with optional Edit button */}
          <div className="flex items-center justify-between">
            <div className="flex flex-wrap gap-2">
              {showEditWizard && (() => {
                const stage = lifecycleStages.find(s => s.key === caseData.status);
                return stage
                  ? <span className="px-2 py-0.5 text-xs font-semibold rounded-lg" style={{ backgroundColor: stage.color + "22", color: stage.color }}>{stage.label}</span>
                  : <Badge className={STATUS_COLORS[caseData.status] ?? "bg-gray-100 text-gray-600"}>{STATUS_LABEL_KEYS[caseData.status] ? t(STATUS_LABEL_KEYS[caseData.status]) : cap(fmt(caseData.status))}</Badge>;
              })()}
              {showEditWizard && <Badge className={PRIORITY_COLORS[caseData.priority]}>{PRIORITY_LABEL_KEYS[caseData.priority] ? t(PRIORITY_LABEL_KEYS[caseData.priority]) : cap(caseData.priority)}</Badge>}
              {caseData.parent_case_id && (
                <Badge className="bg-violet-100 text-blue-700">{t("case.badge_subcase")}</Badge>
              )}
              {caseData.is_confidential && (
                <span className="px-2 py-0.5 bg-gray-800 text-white rounded-lg text-xs font-semibold">{t("case.badge_private")}</span>
              )}
              {caseData.nda_required && (
                <span className="px-2 py-0.5 bg-amber-100 text-amber-800 rounded-lg text-xs font-semibold">{t("case.badge_nda")}</span>
              )}
              {caseData.application_mode === 'team'       && <span className="flex items-center gap-1 px-2 py-0.5 bg-indigo-100 text-indigo-700 rounded-lg text-xs font-semibold"><Users size={9}/> Teams only</span>}
              {caseData.application_mode === 'individual' && <span className="flex items-center gap-1 px-2 py-0.5 bg-gray-100 text-gray-600 rounded-lg text-xs font-semibold"><User size={9}/> Individual only</span>}
              {(caseData.application_mode === 'both' || !caseData.application_mode) && <span className="flex items-center gap-1 px-2 py-0.5 bg-green-50 text-green-700 rounded-lg text-xs font-semibold"><Users size={9}/> Teams & Individual</span>}
              {(() => {
                const v = visCfg.getCaseVisibility(caseData.id, caseData.client_id);
                if (v === 'private')     return <span className="px-2 py-0.5 bg-gray-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1"><Lock size={9}/>{t('case.vis_private')}</span>;
                if (v === 'invite-only') return <span className="px-2 py-0.5 bg-blue-100 text-blue-700 rounded-lg text-xs font-semibold flex items-center gap-1"><UserPlus size={9}/>{t('case.vis_invite')}</span>;
                return <span className="px-2 py-0.5 bg-green-100 text-green-700 rounded-lg text-xs font-semibold flex items-center gap-1"><Globe size={9}/>{t('case.vis_public')}</span>;
              })()}
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              {perms.can('manage_invoices') && (
                <button onClick={() => setShowInvoiceModal(true)}
                  className="text-sm border border-blue-200 text-blue-600 hover:bg-blue-50 rounded-xl px-3 py-1.5 flex items-center gap-1.5 flex-shrink-0 transition-colors">
                  <Receipt className="w-3.5 h-3.5" />{t("invoice.generate")}
                </button>
              )}
              {canEditCase && (
                <button onClick={() => setShowEditWizard(true)}
                  className="text-sm border border-gray-200 text-gray-600 hover:bg-gray-50 rounded-xl px-3 py-1.5 flex-shrink-0">
                  {t("action.edit")}
                </button>
              )}
            </div>
          </div>
          <div className="mt-2"><CaseSlaPanel caseId={caseData.id} lang={lang} canEdit={!!canEditCase} refreshKey={`${caseData.status}|${caseData.priority}`} /></div>

          {showEditWizard && (
            <p className="text-gray-700 text-sm leading-relaxed">{caseData.description || t("cd.no_description")}</p>
          )}

          {/* Overview card */}
          <div className="border border-gray-100 rounded-xl p-4">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">{t("cd.overview")}</p>
            <div className="grid grid-cols-2 gap-y-2 gap-x-4 text-sm">
              {caseData.budget && <div><span className="text-gray-400">{t("label.budget")}: </span><span className="font-medium">${Number(caseData.budget).toLocaleString()}</span></div>}
              {caseData.due_date && <div><span className="text-gray-400">{t("label.due")}</span><span className="font-medium">{fmtDate(caseData.due_date)}</span></div>}
              {caseData.start_date && <div><span className="text-gray-400">{t("label.starts")}</span><span className="font-medium">{fmtDate(caseData.start_date)}</span></div>}
              {creatorName && <div><span className="text-gray-400">{t("case.created_by")}: </span><span className="font-medium">{creatorName}</span></div>}
              {caseData.client?.full_name && <div><span className="text-gray-400">{t("label.client")}: </span><span className="font-medium">{caseData.client.full_name}</span></div>}
              {caseData.manager?.full_name && <div><span className="text-gray-400">{t("case.manager")}</span><span className="font-medium">{caseData.manager.full_name}</span></div>}
              {caseData.area_sap && <div><span className="text-gray-400">{t("case.sap_area")}</span><span className="font-medium">{caseData.area_sap}</span></div>}
              {caseData.area_industry && <div><span className="text-gray-400">{t("label.industry")}: </span><span className="font-medium">{caseData.area_industry}</span></div>}
              <div><span className="text-gray-400">Applications: </span><span className="font-medium">
                {caseData.application_mode === "team" ? "Teams only" : caseData.application_mode === "individual" ? "Individual only" : "Teams & Individual"}
              </span></div>
            </div>
            {activities.length > 0 && (
              <div className="mt-3 pt-3 border-t border-gray-100">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-semibold text-gray-400 uppercase tracking-wide flex items-center gap-1.5">
                    <ListChecks size={12} className="text-blue-600 dark:text-blue-400" /> {t("case.plan_progress")}
                  </span>
                  <span className="text-sm font-bold text-blue-700">{caseProgress}%</span>
                </div>
                <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                  <div className={`h-full rounded-full transition-all ${caseProgress === 100 ? "bg-emerald-500" : "bg-blue-500"}`}
                    style={{ width: `${caseProgress}%` }} />
                </div>
                <div className="flex justify-between text-[10px] text-gray-400 mt-1">
                  <span>{activities.filter(a => a.status === "completed").length}/{activities.length} activities</span>
                  <span>{totalEstHours}h estimated</span>
                </div>
              </div>
            )}
            <div className="mt-3">
              <ProjectFieldEditor caseData={caseData} auth={auth} />
            </div>
          </div>

          {/* Client Invitation */}
          {perms.can("invite_case_client") && (
            <CaseInviteCard caseData={caseData} auth={auth} />
          )}

          {showInviteDrawer && (
            <InviteConsultantDrawer caseData={caseData} auth={auth} onClose={() => setShowInviteDrawer(false)} />
          )}

          {/* Skills */}
          {caseData.skills_required?.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">{t("label.skills")}</div>
              <div className="flex flex-wrap gap-2">
                {caseData.skills_required.map(s => (
                  <span key={s} className="px-2 py-1 bg-blue-50 text-blue-700 rounded-lg text-xs">{s}</span>
                ))}
              </div>
            </div>
          )}

          {/* Visibility Control card */}
          {(() => {
            const caseVis = visCfg.getCaseVisibility(caseData.id, caseData.client_id);
            const canChange = auth.isAdmin || auth.isManager || (auth.isClient && auth.user?.id === caseData.client_id);
            const VIS_OPTIONS = [
              { id: 'public',      label: t('case.vis_public'),  desc: t('case.vis_pub_desc'),  cls: 'border-green-400 bg-green-50 text-green-700',  inact: 'border-gray-200 text-gray-500 hover:border-green-200' },
              { id: 'private',     label: t('case.vis_private'), desc: t('case.vis_priv_desc'), cls: 'border-gray-600 bg-gray-700 text-white',         inact: 'border-gray-200 text-gray-500 hover:border-gray-400' },
              { id: 'invite-only', label: t('case.vis_invite'),  desc: t('case.vis_inv_desc'),  cls: 'border-blue-400 bg-blue-50 text-blue-700',       inact: 'border-gray-200 text-gray-500 hover:border-blue-200' },
            ];
            return (
              <div className="border border-gray-100 rounded-xl p-4">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide flex items-center gap-1.5">
                    <Eye size={12} className="text-blue-600 dark:text-blue-400" />{t('case.vis_label')}
                  </p>
                  {(caseVis === 'private' || caseVis === 'invite-only') && (auth.isAdmin || auth.isManager || auth.isClient) && (
                    <button onClick={() => setShowInviteDrawer(true)}
                      className="text-xs px-2.5 py-1 bg-blue-600 text-white rounded-lg font-semibold hover:bg-blue-700 flex items-center gap-1 transition-colors">
                      <UserPlus size={11} />{t('case.invite_btn')}
                    </button>
                  )}
                </div>
                {canChange ? (
                  <div className="flex gap-2">
                    {VIS_OPTIONS.map(opt => (
                      <button key={opt.id}
                        onClick={async () => {
                          setSavingVisibility(true);
                          await visCfg.setCaseVisibility(caseData.id, opt.id);
                          setSavingVisibility(false);
                        }}
                        disabled={savingVisibility}
                        className={`flex-1 px-3 py-2 rounded-xl border-2 text-xs font-semibold transition-all text-left disabled:opacity-50 ${caseVis === opt.id ? opt.cls : opt.inact}`}>
                        <div className="font-bold mb-0.5">{opt.label}</div>
                        <div className={`font-normal text-[10px] leading-tight ${caseVis === opt.id ? 'opacity-80' : 'text-gray-400'}`}>{opt.desc}</div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="text-sm text-gray-600">
                    {VIS_OPTIONS.find(o => o.id === caseVis)?.label ?? caseVis}
                    <span className="text-xs text-gray-400 ml-2">{VIS_OPTIONS.find(o => o.id === caseVis)?.desc}</span>
                  </div>
                )}
                {visCfg.getCaseInvitations(caseData.id).length > 0 && (
                  <div className="mt-2 pt-2 border-t border-gray-100">
                    <p className="text-[10px] text-gray-400 font-medium mb-1">Invited: {visCfg.getCaseInvitations(caseData.id).map(i => i.consultantName).join(', ')}</p>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Work Arrangement card */}
          {caseData.work_mode && (
            <div className="border border-gray-100 rounded-xl p-4">
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">{t("case.work_arrangement")}</p>
              <div className="flex flex-wrap gap-2 items-center">
                <span className="px-2 py-0.5 bg-sky-50 text-sky-700 rounded-lg text-xs font-semibold capitalize">{caseData.work_mode}</span>
                {caseData.work_location && <span className="text-sm text-gray-600">{caseData.work_location}</span>}
                {caseData.travel_required && (
                  <span className="px-2 py-0.5 bg-amber-100 text-amber-700 rounded-lg text-xs font-semibold">{t("case.travel_required")}</span>
                )}
              </div>
            </div>
          )}

          {/* Case Team card */}
          {(() => {
            const consultant = (caseData.case_assignments ?? []).find(a => a.is_active !== false);
            const reviewerMember = (caseData.case_key_users ?? []).find(ku => ku.area === 'reviewer');
            const teamMembers = (caseData.case_key_users ?? []).filter(ku => ku.area !== 'reviewer');
            const reviewerDisplay = caseData.reviewer_name ?? reviewerMember?.users?.full_name ?? caseData.reviewer_email;
            const hasTeam = consultant || teamMembers.length > 0 || caseData.key_user_email || caseData.is_head_hunter || caseData.reviewer_email;
            if (!hasTeam) return null;
            const ROLE_BADGE = {
              consultant:          "bg-green-100 text-green-700",
              key_user:            "bg-amber-100 text-amber-700",
              final_user:          "bg-teal-100 text-teal-700",
              internal_consultant: "bg-indigo-100 text-indigo-700",
              project_manager:     "bg-rose-100 text-rose-700",
            };
            const ROLE_NAME = {
              consultant:          ROLE_LABELS.consultant,
              key_user:            ROLE_LABELS.key_user,
              final_user:          ROLE_LABELS.final_user,
              internal_consultant: ROLE_LABELS.internal_consultant,
              project_manager:     ROLE_LABELS.project_manager,
            };
            return (
              <div className="border border-gray-100 rounded-xl p-4">
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">Case Team</p>
                <div className="space-y-1.5">
                  {/* Active consultants */}
                  {(caseData.case_assignments ?? []).filter(a => a.is_active !== false).map(a => (
                    <div key={a.consultant_id} className="flex items-center gap-2 bg-green-50 border border-green-100 rounded-lg px-2.5 py-1.5">
                      <Briefcase className="w-3.5 h-3.5 text-green-600 flex-shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-gray-900 text-xs truncate">{a.users?.full_name ?? "—"}</div>
                        <div className="text-[10px] text-gray-400 truncate">{a.users?.email}</div>
                      </div>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 bg-green-100 text-green-700 rounded flex-shrink-0">Consultant</span>
                      {perms.can("manage_case_consultants") && (
                        <button onClick={() => releaseConsultant(a.consultant_id)} disabled={releasingId === a.consultant_id}
                          title="Release consultant"
                          className="ml-1 p-0.5 rounded hover:bg-red-100 text-gray-300 hover:text-red-500 transition-colors flex-shrink-0">
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                  {/* Released consultants (history) */}
                  {(caseData.case_assignments ?? []).filter(a => a.is_active === false).map(a => (
                    <div key={a.consultant_id} className="flex items-center gap-2 bg-gray-50 border border-gray-100 rounded-lg px-2.5 py-1.5 opacity-60">
                      <Briefcase className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-gray-500 text-xs truncate line-through">{a.users?.full_name ?? "—"}</div>
                        <div className="text-[10px] text-gray-400 truncate">{a.released_at ? `Released ${fmtDate(a.released_at)}` : "Released"}</div>
                      </div>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 bg-gray-100 text-gray-500 rounded flex-shrink-0">Released</span>
                    </div>
                  ))}
                  {/* Add co-consultant button */}
                  {perms.can("manage_case_consultants") && !showCoAssign && (
                    <button onClick={() => setShowCoAssign(true)}
                      className="flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-700 font-semibold mt-1 px-1">
                      <UserPlus className="w-3.5 h-3.5" /> Add co-consultant
                    </button>
                  )}
                  {/* Co-assign panel */}
                  {perms.can("manage_case_consultants") && showCoAssign && (
                    <div className="mt-2 rounded-lg p-2.5" style={{ border:'1px solid var(--t-border)', background:'var(--t-tab-inactive)' }}>
                      <div className="flex items-center gap-2 mb-2">
                        <input autoFocus value={coAssignSearch}
                          onChange={e => { setCoAssignSearch(e.target.value); searchCoAssign(e.target.value); }}
                          placeholder="Search consultants…"
                          className="flex-1 text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-400"
                          style={{ border:'1px solid var(--t-border)', background:'var(--t-card-bg)', color:'var(--t-text)' }} />
                        <button onClick={() => { setShowCoAssign(false); setCoAssignSearch(""); setCoAssignResults([]); }}
                          className="p-1 rounded-lg" style={{ color:'var(--t-text2)' }}>
                          <X className="w-3.5 h-3.5 text-gray-400" />
                        </button>
                      </div>
                      {coAssignLoading && <div className="text-[10px] px-1" style={{ color:'var(--t-text2)' }}>Searching…</div>}
                      {coAssignResults.map(u => (
                        <button key={u.id} onClick={() => addCoConsultant(u)}
                          className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left transition-colors hover:opacity-80"
                          style={{ background:'transparent' }}>
                          <div className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold flex-shrink-0"
                            style={{ background:'rgba(37,99,235,0.15)', color:'var(--t-text-accent)' }}>
                            {(u.full_name ?? u.email ?? "?")[0].toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-medium truncate" style={{ color:'var(--t-text)' }}>{u.full_name ?? "—"}</div>
                            <div className="text-[10px] truncate" style={{ color:'var(--t-text2)' }}>{u.email}</div>
                          </div>
                        </button>
                      ))}
                      {!coAssignLoading && coAssignSearch && coAssignResults.length === 0 && (
                        <div className="text-[10px] px-1" style={{ color:'var(--t-text2)' }}>No consultants found.</div>
                      )}
                    </div>
                  )}
                  {teamMembers.map(ku => {
                    const role = ku.users?.role ?? "key_user";
                    const badge = ROLE_BADGE[role] ?? "bg-gray-100 text-gray-600";
                    const roleName = ROLE_NAME[role] ?? role;
                    return (
                      <div key={ku.user_id} className="flex items-center gap-2 bg-gray-50 border border-gray-100 rounded-lg px-2.5 py-1.5">
                        <UserCheck className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-gray-900 text-xs truncate">{ku.users?.full_name ?? "—"}</div>
                          <div className="text-[10px] text-gray-400 truncate">{ku.users?.email}</div>
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          {ku.area && <span className="text-[10px] font-semibold px-1.5 py-0.5 bg-violet-100 text-violet-700 rounded">{ku.area}</span>}
                          <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${badge}`}>{roleName}</span>
                        </div>
                      </div>
                    );
                  })}
                  {caseData.key_user_email && !teamMembers.length && (
                    <div className="text-xs text-gray-500 px-1">{t("case.key_user_invited")}: {caseData.key_user_email}</div>
                  )}
                  {caseData.reviewer_email && (
                    <div className="flex items-center gap-2 bg-indigo-50 border border-indigo-100 rounded-lg px-2.5 py-1.5">
                      <UserCheck className="w-3.5 h-3.5 text-indigo-500 flex-shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-gray-900 text-xs truncate">{reviewerDisplay}</div>
                        {(caseData.reviewer_name || reviewerMember?.users?.full_name) && (
                          <div className="text-[10px] text-gray-400 truncate">{caseData.reviewer_email}</div>
                        )}
                        <div className="text-[10px] text-indigo-600 dark:text-indigo-400">Blueprint Reviewer</div>
                      </div>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 bg-indigo-100 text-indigo-700 rounded flex-shrink-0">
                        {caseData.reviewer_user_id ? 'In-app' : 'External'}
                      </span>
                    </div>
                  )}
                  {caseData.is_head_hunter && (
                    <div className="flex items-center gap-2 bg-pink-50 border border-pink-100 rounded-lg px-2.5 py-1.5">
                      <Handshake className="w-3.5 h-3.5 text-pink-500 flex-shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-gray-900 text-xs truncate">{caseData.head_hunter_name || t("case.head_hunter_yes")}</div>
                      </div>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 bg-pink-100 text-pink-700 rounded flex-shrink-0">Headhunter</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Qualifications card */}
          {(caseData.certifications_required?.length > 0 || caseData.languages_required?.length > 0 ||
            caseData.min_years_experience || caseData.security_clearance) && (
            <div className="border border-gray-100 rounded-xl p-4">
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">{t("case.requirements")}</p>
              <div className="space-y-2 text-sm">
                {caseData.min_years_experience && (
                  <div className="text-gray-700">{caseData.min_years_experience} years minimum experience</div>
                )}
                {caseData.security_clearance && (
                  <span className="inline-block px-2 py-0.5 bg-red-50 text-red-700 rounded-lg text-xs font-semibold">{t("case.security_clearance")}</span>
                )}
                {caseData.certifications_required?.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {caseData.certifications_required.map((c, i) => (
                      <span key={i} className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded-lg text-xs">{c}</span>
                    ))}
                  </div>
                )}
                {caseData.languages_required?.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {caseData.languages_required.map((l, i) => (
                      <span key={i} className="px-2 py-0.5 bg-green-50 text-green-700 rounded-lg text-xs">{l}</span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Interview card */}
          {caseData.interview_required && (
            <div className="border border-gray-100 rounded-xl p-4">
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">{t("case.interview")}</p>
              <div className="flex flex-wrap gap-2 items-center text-sm">
                <span className="px-2 py-0.5 bg-sky-50 text-sky-700 rounded-lg text-xs font-semibold capitalize">
                  {caseData.interview_format?.replace("_", " ")}
                </span>
                <span className="text-gray-600">{caseData.interview_rounds} round{caseData.interview_rounds > 1 ? "s" : ""}</span>
                {caseData.technical_assessment && (
                  <span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded-lg text-xs font-semibold">{t("case.technical_assessment")}</span>
                )}
              </div>
            </div>
          )}

          {/* Rate Client button — assigned consultant, case already completed */}
          {auth.isConsultant && caseData.status === "completed" &&
            caseData.case_assignments?.some(a => a.consultant_id === auth.user?.id) &&
            caseData.client?.id && (
            <div className="border-t border-gray-100 pt-4">
              <button
                onClick={() => setClientRatingModal({ caseId: caseData.id, caseTitle: caseData.title, clientId: caseData.client.id, clientName: caseData.client.full_name ?? 'Client' })}
                className="w-full bg-amber-500 hover:bg-amber-600 text-white font-semibold py-2.5 rounded-xl text-sm transition-colors shadow-sm">
                {t('rating.rate_client')}
              </button>
            </div>
          )}

          {/* Consultant apply section */}
          {auth.isConsultant && caseData.status === "open" && (
            <div className="border-t border-gray-100 pt-4">
              {myApp ? (
                <div className="flex items-center justify-between">
                  <span className="text-sm text-gray-600">{t("case.your_application")}</span>
                  <Badge className={APP_STATUS_COLORS[myApp.status]}>{STATUS_LABEL_KEYS[myApp.status] ? t(STATUS_LABEL_KEYS[myApp.status]) : cap(myApp.status)}</Badge>
                </div>
              ) : onApply ? (
                <button onClick={onApply}
                  className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2.5 rounded-xl text-sm transition-colors shadow-sm">
                  {t("case.apply")}
                </button>
              ) : null}
            </div>
          )}

          {/* Status transition buttons — role + allowed_next aware */}
          {onStatusChange && (() => {
            const curStage = lifecycleStages.find(s => s.key === caseData.status);
            const allowedNext = curStage?.allowed_next?.length ? curStage.allowed_next : null;
            const isOwner2    = caseData.created_by === auth.user?.id;
            const isAssigned2 = applications?.some(a => a.consultant_id === auth.user?.id && a.status === "accepted");
            const caseRelation2 = isOwner2 ? "owner" : isAssigned2 ? "assigned" : "viewer";
            const statusInLifecycle2 = lifecycleStages.some(s => s.key === caseData.status);
            const candidateNext = curStage?.is_terminal ? []
              : allowedNext
                ? lifecycleStages.filter(s => allowedNext.includes(s.key) && s.trigger !== "auto")
                : lifecycleStages.filter(s => (s.key !== caseData.status || !statusInLifecycle2) && s.trigger !== "auto");
            // Filter by destination stage access rules (allowed_roles/allowed_relations live on the dest stage)
            const validNext = candidateNext.filter(s => {
              const destRoles     = s.allowed_roles?.length     ? s.allowed_roles     : null;
              const destRelations = s.allowed_relations?.length ? s.allowed_relations : null;
              const destRoleOk     = !destRoles     || destRoles.includes(auth.role);
              const destRelationOk = !destRelations || destRelations.includes(caseRelation2);
              return auth.isAdmin || (
                (destRoles && destRelations) ? (destRoleOk || destRelationOk) :
                destRoles                    ? destRoleOk                     :
                destRelations                ? destRelationOk                 :
                (isOwner2 || destRoleOk)
              );
            });
            if (!validNext.length) return null;
            return (
              <div className="border-t border-gray-100 pt-4 flex flex-wrap gap-2">
                {validNext.map(s => (
                  <button key={s.key}
                    onClick={() => {
                      if (s.key === "cancelled") { initCancelModal(caseData.id); return; }
                      if (s.key === "standby") { setStandbyReason(""); setStandbyNotes(""); setStandbyModal(true); return; }
                      const { blockers: gb, warnings: gw } = checkTransitionGates(s.key);
                      if (gb.length > 0 || gw.length > 0) {
                        setGateModal({ caseId: caseData.id, toStatus: s.key, toLabel: s.label, toColor: s.color, blockers: gb, warnings: gw });
                        return;
                      }
                      onStatusChange(caseData.id, s.key);
                    }}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors hover:opacity-90"
                    style={{ borderColor: s.color + "55", color: s.color, backgroundColor: s.color + "12" }}>
                    → {s.label}
                  </button>
                ))}
              </div>
            );
          })()}

          {/* Delete — visible to creator (client) or admin/manager when case is Open with no dependencies */}
          {canDelete && (
            <div className="border-t border-red-50 pt-4 mt-2">
              <button onClick={handleDelete}
                className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-red-600 border border-red-200 rounded-xl hover:bg-red-50 transition-colors">
                <Trash2 className="w-4 h-4 mr-1" /> {t("cd.delete_case")}
              </button>
              <p className="text-xs text-gray-400 mt-1.5">
                {t("cd.delete_note")}
              </p>
            </div>
          )}
          {perms.can("save_as_template") && (
            <div className="border-t border-gray-100 pt-4 mt-2">
              <button onClick={() => setShowSaveAsTemplate(true)}
                className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-600 border border-gray-200 rounded-xl hover:bg-gray-50 transition-colors">
                <LayoutTemplate className="w-4 h-4" /> {t("template.save_as")}
              </button>
            </div>
          )}
        </div>
      )}

                    {/* Milestones Tab */}
                    {tab.id === "milestones" && (
        <div className="space-y-3">
          {milestones.length > 0 && (
            <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden mb-4">
              <div className="h-full bg-emerald-500 transition-all" style={{ width: `${milestonePct}%` }} />
            </div>
          )}
          {milestones.map(m => (
            <div key={m.id} className="flex items-center gap-3 p-3 border border-gray-100 dark:border-gray-700 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-800/50 group">
              {/* Checkbox — toggle done */}
              <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-colors cursor-pointer ${
                m.is_done ? "bg-emerald-500 border-emerald-500" : "border-gray-300 dark:border-gray-600"}`}
                onClick={() => editingMilestoneId !== m.id && toggleMilestone(m.id, m.is_done)}>
                {m.is_done && <Check className="w-3 h-3 text-white" />}
              </div>

              {/* Title — inline edit when editing */}
              {editingMilestoneId === m.id ? (
                <input
                  autoFocus
                  value={editingMilestoneTitle}
                  onChange={e => setEditingMilestoneTitle(e.target.value)}
                  onKeyDown={async e => {
                    if (e.key === "Enter" && editingMilestoneTitle.trim()) {
                      await updateMilestone(m.id, editingMilestoneTitle.trim());
                      setEditingMilestoneId(null);
                    } else if (e.key === "Escape") {
                      setEditingMilestoneId(null);
                    }
                  }}
                  className="flex-1 text-sm border border-blue-300 dark:border-blue-600 rounded-lg px-2 py-0.5 focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100"
                />
              ) : (
                <span className={`text-sm flex-1 ${m.is_done ? "line-through text-gray-400 dark:text-gray-500" : "text-gray-800 dark:text-gray-100"}`}>
                  {m.title}
                </span>
              )}

              {/* Done-at date */}
              {m.is_done && m.done_at && editingMilestoneId !== m.id && (
                <span className="text-xs text-gray-300 dark:text-gray-600">{fmtDate(m.done_at)}</span>
              )}

              {/* Edit / Delete — visible on hover (admins/managers/consultants only) */}
              {perms.can("manage_milestones") && stageRules.editable && (
                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                  {editingMilestoneId === m.id ? (
                    <>
                      <button
                        onClick={async () => {
                          if (editingMilestoneTitle.trim()) {
                            await updateMilestone(m.id, editingMilestoneTitle.trim());
                          }
                          setEditingMilestoneId(null);
                        }}
                        className="p-1 rounded text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/30">
                        <Check size={13} />
                      </button>
                      <button
                        onClick={() => setEditingMilestoneId(null)}
                        className="p-1 rounded text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700">
                        <X size={13} />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => { setEditingMilestoneId(m.id); setEditingMilestoneTitle(m.title); }}
                        className="p-1 rounded text-gray-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
                        title={t("action.edit")}>
                        <Pencil size={13} />
                      </button>
                      <button
                        onClick={() => deleteMilestone(m.id)}
                        className="p-1 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors"
                        title={t("action.delete")}>
                        <Trash2 size={13} />
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          ))}
          {milestones.length === 0 && (
            <p className="text-sm text-gray-400 text-center py-4">{t("case.no_milestones")}</p>
          )}
          {perms.can("manage_milestones") && stageRules.editable && (
            <div className="mt-4 space-y-1.5">
              <div className="flex gap-2">
                <input value={newMilestone} onChange={e => setNewMilestone(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && handleAddMilestone()}
                  placeholder={t("cs.ph_milestone")}
                  className="flex-1 border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                <button onClick={handleAddMilestone}
                  className="px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-xl hover:bg-blue-700">
                  {t("action.add")}
                </button>
              </div>
              {milestoneError && (
                <p className="text-xs text-red-500 px-1">{milestoneError}</p>
              )}
            </div>
          )}
        </div>
      )}

                    {/* Activity / Comments Tab */}
                    {tab.id === "comments" && (
        <div className="space-y-4">
          <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
            {comments.map(c => (
              <div key={c.id} className={`rounded-xl p-4 text-sm border ${c.is_internal ? "bg-amber-50 dark:bg-amber-950 border-amber-200 dark:border-amber-800" : "bg-gray-50 dark:bg-gray-800/50 border-gray-100 dark:border-gray-700"}`}>
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-2">
                    <PersonAvatar name={c.author?.full_name} avatarUrl={c.author?.avatar_url} size={24} />
                    <span className="font-medium text-gray-900 dark:text-gray-100">{c.author?.full_name ?? t("reports.unknown")}</span>
                    {c.is_internal && <Badge className="bg-amber-100 text-amber-900 dark:bg-amber-400 dark:text-amber-950">{t("case.badge_internal")}</Badge>}
                  </div>
                  <span className="text-xs text-gray-400">{fmtDate(c.created_at)}</span>
                </div>
                <p className="text-gray-700 dark:text-gray-300 leading-relaxed">{c.body}</p>
                <div className="flex gap-4 mt-2 text-xs text-gray-400">
                  {c.hours_logged > 0 && <span className="flex items-center gap-0.5"><Clock className="w-3 h-3 inline-block" /> {t("cd.hrs_logged").replace("{n}", c.hours_logged)}</span>}
                  {c.progress_update !== null && <span className="flex items-center gap-0.5"><TrendingUp className="w-3 h-3 inline-block" /> {t("cd.progress_to").replace("{n}", c.progress_update)}</span>}
                </div>
              </div>
            ))}
            {comments.length === 0 && (
              <p className="text-sm text-gray-400 text-center py-4">{t("case.no_activity")}</p>
            )}
          </div>

          {/* Add comment */}
          {!stageRules.can_comment && (
            <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex items-center gap-2">
              <AlertTriangle size={13} className="flex-shrink-0" /> {t("cd.comments_locked").replace("{n}", currentStage?.label ?? "")}
            </div>
          )}
          {stageRules.can_comment && <div className="border border-gray-200 rounded-xl p-4 space-y-3">
            <Textarea label={t("case.comment_label")} value={commentForm.body}
              onChange={e => setCommentForm(p => ({ ...p, body: e.target.value }))}
              placeholder={t("case.comment_ph")} />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">{t("label.hours")}</label>
                <input type="number" min="0" value={commentForm.hoursLogged}
                  onChange={e => setCommentForm(p => ({ ...p, hoursLogged: e.target.value }))}
                  className="w-full border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">{t("case.update_progress")}</label>
                <input type="number" min="0" max="100" value={commentForm.progressUpdate}
                  onChange={e => setCommentForm(p => ({ ...p, progressUpdate: e.target.value }))}
                  placeholder={t("case.ph_progress_eg")}
                  className="w-full border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
            </div>
            {perms.can("post_internal_comments") && (
              <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
                <input type="checkbox" checked={commentForm.isInternal}
                  onChange={e => setCommentForm(p => ({ ...p, isInternal: e.target.checked }))}
                  className="rounded accent-blue-600" />
                {t("case.internal_note")}
              </label>
            )}
            <button onClick={handleComment} disabled={sendingComment}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold py-2 rounded-xl disabled:opacity-50">
              {sendingComment ? t("case.posting") : t("case.post_comment")}
            </button>
          </div>}
        </div>
      )}

                    {/* Sub-cases Tab */}
                    {tab.id === "subcases" && (
        <div className="space-y-3">
          {/* Header row with add + bulk-delete */}
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-gray-500">
              {subCases.length === 0
                ? t("case.no_subcases")
                : `${subCases.length} ${subCases.length !== 1 ? t("cd.subcase_plural") : t("cd.subcase_single")}`}
            </p>
            <div className="flex items-center gap-2">
              {canBulkDeleteSubs && subCases.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setSelectedSubIds(prev => prev.size === subCases.length ? new Set() : new Set(subCases.map(s => s.id)))}
                    className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-700 transition-colors">
                    <div className={`w-3.5 h-3.5 rounded border-2 flex items-center justify-center transition-colors ${selectedSubIds.size === subCases.length && subCases.length > 0 ? 'bg-red-500 border-red-500' : selectedSubIds.size > 0 ? 'bg-red-300 border-red-300' : 'border-gray-400'}`}>
                      {selectedSubIds.size > 0 && <Check size={8} className="text-white" />}
                    </div>
                    {selectedSubIds.size > 0 ? `${selectedSubIds.size} selected` : 'Select'}
                  </button>
                  {selectedSubIds.size > 0 && (
                    <button onClick={handleBulkDeleteSubs} disabled={deletingBulkSubs}
                      className="flex items-center gap-1 text-xs font-semibold text-red-600 hover:text-red-800 disabled:opacity-50 transition-colors">
                      {deletingBulkSubs ? <><Spinner size={10} /> Deleting…</> : <><Trash2 size={12} /> Delete {selectedSubIds.size}</>}
                    </button>
                  )}
                  {selectedSubIds.size > 0 && (
                    <button onClick={() => setSelectedSubIds(new Set())} className="text-xs text-gray-400 hover:text-gray-600 transition-colors">Clear</button>
                  )}
                </div>
              )}
              {canAddSubCase && !showSubCaseForm && (
                <button onClick={() => setShowSubCaseForm(true)}
                  className="px-4 py-1.5 bg-blue-600 text-white text-sm font-semibold rounded-xl hover:bg-blue-700">
                  {t("case.new_subcase")}
                </button>
              )}
            </div>
          </div>

          {/* Create sub-case form */}
          {showSubCaseForm && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 space-y-3">
              <h4 className="font-semibold text-gray-900 text-sm">{t("case.new_subcase")}</h4>
              <Input label={t("label.title")} value={subCaseForm.title}
                onChange={e => setSubCaseForm(p => ({ ...p, title: e.target.value }))}
                placeholder={t("cs.ph_subcase_title")} />
              <Textarea label={t("label.description")} value={subCaseForm.description}
                onChange={e => setSubCaseForm(p => ({ ...p, description: e.target.value }))}
                placeholder={t("cs.ph_subcase_desc")} />
              <div className="grid grid-cols-2 gap-3">
                <Select label={t("label.priority")} value={subCaseForm.priority}
                  onChange={e => setSubCaseForm(p => ({ ...p, priority: e.target.value }))}
                  options={["low","medium","high","critical"].map(s => ({ value: s, label: PRIORITY_LABEL_KEYS[s] ? t(PRIORITY_LABEL_KEYS[s]) : cap(s) }))} />
                <Select label={t("label.status")} value={subCaseForm.status}
                  onChange={e => setSubCaseForm(p => ({ ...p, status: e.target.value }))}
                  options={["open","in_progress"].map(s => ({ value: s, label: STATUS_LABEL_KEYS[s] ? t(STATUS_LABEL_KEYS[s]) : cap(fmt(s)) }))} />
              </div>
              <div className="flex justify-end gap-3">
                <button onClick={() => setShowSubCaseForm(false)}
                  className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">{t("action.cancel")}</button>
                <button onClick={handleCreateSubCase} disabled={savingSubCase}
                  className="px-5 py-2 bg-blue-600 text-white text-sm font-semibold rounded-xl hover:bg-blue-700 disabled:opacity-50">
                  {savingSubCase ? t("case.creating_subcase") : t("case.create_subcase")}
                </button>
              </div>
            </div>
          )}

          {/* Sub-case list */}
          <div className="space-y-2">
            {subCases.map(sc => (
              <div key={sc.id}
                className={`border rounded-xl p-4 hover:bg-gray-50 transition-colors ${selectedSubIds.has(sc.id) ? 'border-red-300 bg-red-50' : 'border-gray-100'}`}>
                <div className="flex items-start gap-3">
                  {canBulkDeleteSubs && (
                    <button onClick={e => { e.stopPropagation(); setSelectedSubIds(prev => { const n = new Set(prev); n.has(sc.id) ? n.delete(sc.id) : n.add(sc.id); return n; }); }}
                      className={`flex-shrink-0 mt-0.5 w-3.5 h-3.5 rounded border-2 flex items-center justify-center transition-colors ${selectedSubIds.has(sc.id) ? 'bg-red-500 border-red-500' : 'border-gray-300 hover:border-red-400'}`}>
                      {selectedSubIds.has(sc.id) && <Check size={8} className="text-white" />}
                    </button>
                  )}
                  <div className="flex-1 min-w-0 cursor-pointer" onClick={() => setDrillDownCase(sc)}>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-gray-900 text-sm">{sc.title}</span>
                      <Badge className={STATUS_COLORS[sc.status]}>{STATUS_LABEL_KEYS[sc.status] ? t(STATUS_LABEL_KEYS[sc.status]) : cap(fmt(sc.status))}</Badge>
                      <Badge className={PRIORITY_COLORS[sc.priority]}>{PRIORITY_LABEL_KEYS[sc.priority] ? t(PRIORITY_LABEL_KEYS[sc.priority]) : cap(sc.priority)}</Badge>
                    </div>
                    {sc.description && (
                      <p className="text-xs text-gray-500 mt-1 line-clamp-1">{sc.description}</p>
                    )}
                    <div className="flex gap-3 mt-1.5 text-xs text-gray-400">
                      {sc.due_date && <span>{t("label.due_date")}: {fmtDate(sc.due_date)}</span>}
                      {sc.progress_pct > 0 && <span>{t("label.progress")}: {sc.progress_pct}%</span>}
                    </div>
                  </div>
                  <span className="text-gray-300 text-sm flex-shrink-0">›</span>
                </div>
                {sc.progress_pct > 0 && (
                  <div className="h-1 bg-gray-100 rounded-full mt-3 overflow-hidden">
                    <div className="h-full bg-blue-400 rounded-full"
                      style={{ width: `${sc.progress_pct}%` }} />
                  </div>
                )}
              </div>
            ))}
          </div>

        </div>
      )}

                    {/* Applications Tab */}
                    {tab.id === "applications" && (auth.isAdmin || auth.isManager || auth.isClient) && (
        <ApplicantRankingSection
          caseData={caseData}
          auth={auth}
          applications={applications}
          reviewApplication={handleReviewApplication}
        />
      )}

                    {/* HH Proposals Tab */}
                    {tab.id === "hh_proposals" && caseData.is_head_hunter && (auth.isAdmin || auth.isManager || auth.isClient || auth.isHeadhunter) && (() => {
                    if (auth.isHeadhunter) {
                      const myProposal = hhProposals[0];
                      const statusMeta = { pending: { bg:"bg-amber-50", border:"border-amber-200", text:"text-amber-800", label:"Pending review" }, accepted: { bg:"bg-green-50", border:"border-green-200", text:"text-green-800", label:"Accepted — you are assigned" }, rejected: { bg:"bg-red-50", border:"border-red-200", text:"text-red-800", label:"Not selected" }, withdrawn: { bg:"bg-gray-50", border:"border-gray-200", text:"text-gray-600", label:"Withdrawn" } };
                      const sm = statusMeta[myProposal?.status] ?? statusMeta.pending;
                      if (!myProposal) return <div className="text-center py-12 text-gray-400 text-sm"><Crosshair size={28} className="mx-auto mb-3 text-gray-300" /><p>You have not submitted a proposal for this case yet.</p></div>;
                      return (
                        <div className="space-y-3">
                          <div className={`rounded-xl px-4 py-3 border ${sm.bg} ${sm.border} flex items-center gap-2`}>
                            <Crosshair size={15} className={sm.text} />
                            <span className={`text-sm font-semibold ${sm.text}`}>{sm.label}</span>
                          </div>
                          {myProposal.message && <p className="text-sm text-gray-600 leading-relaxed">{myProposal.message}</p>}
                          <div className="flex gap-4 text-xs text-gray-500">
                            {myProposal.candidate_count_estimate && <span>Estimated candidates: <strong>{myProposal.candidate_count_estimate}</strong></span>}
                            {myProposal.proposed_commission_pct && <span>Commission: <strong>{myProposal.proposed_commission_pct}%</strong></span>}
                            <span>Submitted: <strong>{new Date(myProposal.submitted_at).toLocaleDateString()}</strong></span>
                          </div>
                        </div>
                      );
                    }
                    return (() => {
        const accepted = hhProposals.find(p => p.status === "accepted");
        const pending  = hhProposals.filter(p => p.status === "pending");
        const others   = hhProposals.filter(p => !["pending","accepted"].includes(p.status));
        return (
          <div className="space-y-4">
            {/* Assigned HH banner */}
            {caseData.head_hunter_id ? (
              <div className="bg-violet-50 border border-violet-200 rounded-xl px-4 py-3 flex items-center gap-3">
                <Crosshair size={16} className="text-violet-600 flex-shrink-0" />
                <div>
                  <span className="text-sm font-bold text-violet-800">Headhunter assigned</span>
                  {accepted && <span className="text-sm text-violet-700 ml-2">{accepted.headhunter?.full_name}</span>}
                </div>
              </div>
            ) : (
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-center gap-3">
                <AlertTriangle size={16} className="text-amber-600 flex-shrink-0" />
                <span className="text-sm font-semibold text-amber-800">No headhunter assigned yet. Accept a proposal below to assign one.</span>
              </div>
            )}

            {/* Empty state */}
            {hhProposals.length === 0 && (
              <div className="text-center py-12 bg-gray-50 rounded-xl border border-dashed border-gray-200">
                <Crosshair size={32} className="mx-auto mb-3 text-gray-300" />
                <p className="text-sm font-semibold text-gray-500">No proposals yet</p>
                <p className="text-xs text-gray-400 mt-1">Headhunters can apply to manage this case from the Arena.</p>
              </div>
            )}

            {/* Pending proposals */}
            {pending.length > 0 && (
              <div>
                <div className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">Pending ({pending.length})</div>
                <div className="space-y-3">
                  {pending.map(p => (
                    <div key={p.id} className="border border-gray-200 rounded-xl p-4 bg-white space-y-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-violet-500 to-purple-400 flex items-center justify-center text-white text-xs font-bold flex-shrink-0">
                            {(p.headhunter?.full_name ?? "?").split(" ").map(w => w[0]).join("").slice(0,2).toUpperCase()}
                          </div>
                          <div>
                            <div className="text-sm font-semibold text-gray-900">{p.headhunter?.full_name ?? "Unknown"}</div>
                            <div className="text-xs text-gray-400">{new Date(p.submitted_at).toLocaleDateString()}</div>
                          </div>
                        </div>
                        <div className="flex gap-2">
                          <button disabled={hhProposalsSaving || !!caseData.head_hunter_id}
                            onClick={() => reviewHhProposal(p.id, "rejected")}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
                            Reject
                          </button>
                          <button disabled={hhProposalsSaving || !!caseData.head_hunter_id}
                            onClick={() => reviewHhProposal(p.id, "accepted")}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
                            Accept
                          </button>
                        </div>
                      </div>
                      {p.message && <p className="text-sm text-gray-600 leading-relaxed">{p.message}</p>}
                      <div className="flex gap-4 text-xs text-gray-500">
                        {p.candidate_count_estimate && <span>Estimated candidates: <strong className="text-gray-800">{p.candidate_count_estimate}</strong></span>}
                        {p.proposed_commission_pct  && <span>Commission: <strong className="text-gray-800">{p.proposed_commission_pct}%</strong></span>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Accepted */}
            {accepted && (
              <div>
                <div className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">Accepted</div>
                <div className="border border-green-200 rounded-xl p-4 bg-green-50">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-full bg-gradient-to-br from-green-500 to-emerald-400 flex items-center justify-center text-white text-xs font-bold flex-shrink-0">
                      {(accepted.headhunter?.full_name ?? "?").split(" ").map(w => w[0]).join("").slice(0,2).toUpperCase()}
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-gray-900">{accepted.headhunter?.full_name}</div>
                      <div className="text-xs text-gray-500">Accepted {accepted.reviewed_at ? new Date(accepted.reviewed_at).toLocaleDateString() : ""}</div>
                    </div>
                    <span className="ml-auto px-2 py-0.5 rounded-full text-xs font-bold bg-green-200 text-green-800">Assigned</span>
                  </div>
                  {accepted.message && <p className="text-sm text-gray-600 mt-2 leading-relaxed">{accepted.message}</p>}
                  <div className="flex gap-4 text-xs text-gray-500 mt-2">
                    {accepted.candidate_count_estimate && <span>Estimated candidates: <strong className="text-gray-800">{accepted.candidate_count_estimate}</strong></span>}
                    {accepted.proposed_commission_pct  && <span>Commission: <strong className="text-gray-800">{accepted.proposed_commission_pct}%</strong></span>}
                  </div>
                </div>
              </div>
            )}

            {/* Other (rejected/withdrawn) */}
            {others.length > 0 && (
              <div>
                <div className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">Other</div>
                <div className="space-y-2">
                  {others.map(p => (
                    <div key={p.id} className="flex items-center gap-3 px-4 py-2.5 border border-gray-100 rounded-xl bg-gray-50">
                      <div className="w-6 h-6 rounded-full bg-gray-200 flex items-center justify-center text-gray-500 text-xs font-bold flex-shrink-0">
                        {(p.headhunter?.full_name ?? "?").split(" ").map(w => w[0]).join("").slice(0,2).toUpperCase()}
                      </div>
                      <span className="text-sm text-gray-600 flex-1">{p.headhunter?.full_name}</span>
                      <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${p.status === "rejected" ? "bg-red-100 text-red-600" : "bg-gray-200 text-gray-500"}`}>{p.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {hhProposals.length === 0 && (
              <div className="text-center py-10 text-gray-400">
                <Crosshair size={28} className="mx-auto mb-2 text-gray-300" />
                <div className="text-sm">No headhunter proposals yet</div>
                <div className="text-xs mt-1">Headhunters will submit proposals from the Arena.</div>
              </div>
            )}
          </div>
        );
      })(); })()}

                    {/* V9 Documents Tab */}
                    {tab.id === "documents" && (() => {
        const AI_NAME_PREFIXES = ['SpecA_', 'SpecB_', 'SpecC_', 'FuncSpec_'];
        const isPrototype = d =>
          d.notes?.includes('[Prototype]') || d.file_name?.startsWith('Prototype_');
        const isAiDoc = d =>
          !isPrototype(d) && (
            d.notes?.toLowerCase().includes('auto-generated') ||
            AI_NAME_PREFIXES.some(p => d.file_name?.startsWith(p))
          );
        const isAsBuilt = d => d.file_name?.startsWith('AsBuilt_') || d.notes?.includes('[As-built]');
        const asBuiltDocs = documents.filter(d => isAsBuilt(d));
        const protoDocs = documents.filter(d => !isAsBuilt(d) && isPrototype(d));
        const aiDocs    = documents.filter(d => !isAsBuilt(d) && isAiDoc(d));
        const caseDocs  = documents.filter(d => !isAsBuilt(d) && !isPrototype(d) && !isAiDoc(d));
        return (
          <div className="space-y-6">
            {/* ── Interactive Prototypes ── */}
            {protoDocs.length > 0 && (
              <DocSectionHeader Icon={Monitor} iconClass="text-indigo-500" label="Interactive Prototypes" count={protoDocs.length} accent="border-indigo-100">
                <div className="space-y-2">
                  {protoDocs.map(doc => (
                    <div key={doc.id} className="flex items-center gap-3 p-3 border border-indigo-100 rounded-xl bg-indigo-50 hover:bg-indigo-100">
                      <Monitor className="w-4 h-4 text-indigo-600 dark:text-indigo-400 flex-shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm text-gray-800 truncate">{doc.file_name}</p>
                        <div className="text-xs text-gray-400 mt-0.5">
                          {doc.file_size_kb ? `${doc.file_size_kb} KB · ` : ""}
                          {fmtDate(doc.created_at)}
                        </div>
                      </div>
                      <button onClick={() => openDocInNewTab(doc)}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 text-white text-xs font-semibold rounded-lg hover:bg-indigo-700 flex-shrink-0">
                        <ExternalLink className="w-3 h-3" /> Open Prototype
                      </button>
                      {canDeleteDoc(doc) && (
                        <button onClick={() => { if (window.confirm(t("cd.confirm_delete_doc").replace("{name}", doc.file_name ?? ""))) deleteDocument(doc.id, doc.file_url).catch(e => alert(e.message)); }}
                          className="text-xs text-red-600 dark:text-red-400 hover:text-red-600 px-2 py-1 rounded border border-red-100 hover:bg-red-50 flex-shrink-0">
                          {t("action.remove")}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </DocSectionHeader>
            )}

            {/* ── AI Generated ── */}
            <DocSectionHeader Icon={Sparkles} iconClass="text-violet-600 dark:text-violet-400" label="AI Generated" count={aiDocs.length} accent="border-violet-100">
              {aiDocs.length === 0
                ? <p className="text-xs text-gray-400 py-2 pl-1">No AI-generated documents yet — run the Spec tab to generate them.</p>
                : <div className="space-y-2">
                    {aiDocs.map(doc => (
                      <DocRow
                        key={doc.id}
                        doc={doc}
                        auth={auth}
                        deleteDocument={deleteDocument} canDeleteDoc={canDeleteDoc}
                        openDocInNewTab={openDocInNewTab}
                        t={t}
                        canDownloadPdf={perms.can('export_pdf_docs')}
                        onDownloadPdf={downloadDocAsPdf}
                      />
                    ))}
                  </div>
              }
            </DocSectionHeader>

            {/* ── As-built documentation ── */}
            {asBuiltDocs.length > 0 && (
              <DocSectionHeader Icon={CheckCircle2} iconClass="text-emerald-600 dark:text-emerald-400" label="As-built documentation" count={asBuiltDocs.length} accent="border-emerald-100">
                <div className="space-y-2">
                  {asBuiltDocs.map(doc => (
                    <DocRow key={doc.id} doc={doc} auth={auth} deleteDocument={deleteDocument} canDeleteDoc={canDeleteDoc}
                      openDocInNewTab={openDocInNewTab} t={t}
                      canDownloadPdf={perms.can('export_pdf_docs')} onDownloadPdf={downloadDocAsPdf} />
                  ))}
                </div>
              </DocSectionHeader>
            )}

            {/* ── Case Documents ── */}
            <DocSectionHeader Icon={FolderOpen} iconClass="text-blue-600 dark:text-blue-400" label="Case Documents" count={caseDocs.length} accent="border-blue-100">
              {stageRules.can_upload_docs && (
                <div className="flex justify-end mb-1">
                  <button onClick={() => setShowDocForm(p => !p)}
                    className="px-3 py-1.5 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700">
                    + {t("action.upload")}
                  </button>
                </div>
              )}
              {showDocForm && (
                <div className="bg-gray-50 dark:bg-gray-800/60 rounded-xl p-4 space-y-3 mb-2">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Category</label>
                      <select value={docCategory} onChange={e => setDocCategory(e.target.value)}
                        className="w-full text-sm border border-gray-200 dark:border-gray-600 rounded-lg px-3 py-1.5 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-300">
                        <option value="requirements">Requirements</option>
                        <option value="deliverable">Deliverable</option>
                        <option value="reference">Reference</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t("case.file_label")}</label>
                      <input ref={docFileRef} type="file"
                        onChange={e => setPendingDocFile(e.target.files?.[0] ?? null)}
                        className="block w-full text-sm text-gray-500 file:mr-3 file:py-1 file:px-2 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100" />
                      {pendingDocFile && isVideoFile(pendingDocFile) && (
                        <p className="mt-1 text-[11px] text-blue-700 flex items-start gap-1"><_LFilm className="w-3.5 h-3.5 flex-shrink-0 mt-px" />
                          {LV(`Video (max. ${pol.video.max_mb} MB): after uploading, the AI looks at frames of it and saves a description with timestamps as a document of the case. The audio is not analyzed. Keep this tab open while it runs.`,
                              `Video (máx. ${pol.video.max_mb} MB): al subirlo, la IA revisa fotogramas y guarda una descripción con el minuto de cada paso como documento del caso. El audio no se analiza. Mantenga esta pestaña abierta mientras termina.`)}</p>
                      )}
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t("case.notes_optional")}</label>
                    <textarea
                      value={docNotes}
                      onChange={e => setDocNotes(e.target.value)}
                      placeholder={t("case.notes_doc_ph")}
                      rows={3}
                      className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-3 py-2 text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-300 resize-none" />
                  </div>
                  <div className="flex gap-2 justify-end">
                    <button onClick={() => { setShowDocForm(false); setPendingDocFile(null); setDocNotes(""); setDocCategory("requirements"); }}
                      className="px-3 py-1.5 text-sm text-gray-500">{t("action.cancel")}</button>
                    <button onClick={handleDocUpload} disabled={!pendingDocFile || uploadingDoc}
                      className="px-4 py-1.5 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50">
                      {uploadingDoc ? t("state.saving") : t("action.upload")}
                    </button>
                  </div>
                </div>
              )}
              {caseDocs.length === 0
                ? <p className="text-xs text-gray-400 py-2 pl-1">{t("case.no_docs")}</p>
                : (
                  <div className="space-y-2">
                    {['requirements','deliverable','reference','other'].map(cat => {
                      const label = cat.charAt(0).toUpperCase() + cat.slice(1);
                      const catDocs = caseDocs.filter(d =>
                        cat === 'other'
                          ? !['requirements','deliverable','reference'].some(c => d.notes?.startsWith(`[${c.charAt(0).toUpperCase()+c.slice(1)}]`))
                          : d.notes?.startsWith(`[${label}]`)
                      );
                      if (!catDocs.length) return null;
                      return (
                        <div key={cat}>
                          <div className="text-xs text-gray-400 font-medium mb-1 pl-1">{label}</div>
                          <div className="space-y-1.5">{catDocs.map(doc => <DocRow key={doc.id} doc={doc} auth={auth} deleteDocument={deleteDocument} canDeleteDoc={canDeleteDoc} openDocInNewTab={openDocInNewTab} t={t} videoCtl={videoCtlFor(doc)} />)}</div>
                        </div>
                      );
                    })}
                  </div>
                )
              }
            </DocSectionHeader>

            {/* ── Work Files ── */}
            <DocSectionHeader Icon={Paperclip} iconClass="text-amber-600 dark:text-amber-400" label="Work Files" accent="border-amber-100">
              <CaseFilesPanel caseId={caseData.id} auth={auth} embedded />
            </DocSectionHeader>
          </div>
        );
      })()}

                    {/* ── Activities Tab ── */}
                    {tab.id === "status" && (
                      <CaseStatusTab caseData={caseData} auth={auth} lang={lang} activities={activities} allActivities={allActivities} timeEntries={timeEntries}
                        phases={clientActivityPhases?.length ? clientActivityPhases : DEFAULT_ACTIVITY_PHASES}
                        phaseLabel={p => (p.labelKey ? t(p.labelKey) : p.label)}
                        blueprint={sapBlueprintObjects} transports={caseTransportReqs} testPlan={storedTestPlan(cdSettings, caseData.id)}
                        stageLabel={k => { const key = STATUS_LABEL_KEYS[k] ?? `status.${k}`; const v = t(key); return v !== key ? v : (lifecycleStages.find(s => s.key === k)?.label ?? k); }}
                        milestonePct={milestones.length ? milestonePct : null} settings={ssCtxCD.settings}
                        progressActions={<>
                          {stageRules.can_add_activities && caseSpec?.status === 'approved' && activities.some(a => a.phase === 'design' || a.phase === 'development') && (
                            <button
                              onClick={() => { if (!perms.can('generate_dev_plan')) { alert('Your role cannot generate the development plan.'); return; } setPendingDevPlanIsRegen(true); setShowDevPlanModal(true); }}
                              disabled={generatingDevPlan}
                              className="flex items-center gap-1 text-[10px] font-semibold text-blue-500 hover:text-blue-700 disabled:opacity-50 transition-colors"
                              title={t("spec.regen_tooltip")}>
                              {generatingDevPlan ? <><Spinner size={9} /> {t("case.generating")}</> : <><RotateCcw size={10} /> {t("case.regenerate_plan")}</>}
                            </button>
                          )}
                          {stageRules.can_add_activities && (
                            <select value={caseData.expected_seniority ?? ''}
                              onChange={async e => { try { await onUpdate(caseData.id, { expected_seniority: e.target.value || null }); } catch (err) { alert(err.message); } }}
                              title={lang === 'es' ? 'Seniority esperada del consultor (para la estimación Arena hasta asignar un consultor)' : 'Expected consultant seniority (used for the Arena estimate until a consultant is assigned)'}
                              className="text-[10px] font-semibold border border-gray-200 rounded-md px-1.5 py-0.5 bg-white text-gray-600">
                              <option value="">{lang === 'es' ? 'Seniority: no definida' : 'Seniority: not set'}</option>
                              {SENIORITY_LEVELS.map(l => <option key={l} value={l}>{(SENIORITY_LABEL[lang] ?? SENIORITY_LABEL.en)[l]}</option>)}
                            </select>
                          )}
                          {stageRules.can_add_activities && activities.some(a => a.est_hours_manual != null) && (
                            <button onClick={() => recalcArenaEstimate()} disabled={recalcingEstimate}
                              className="flex items-center gap-1 text-[10px] font-semibold text-emerald-600 hover:text-emerald-800 disabled:opacity-50"
                              title={lang === 'es' ? 'Recalcular la estimación Arena con la seniority actual (consultor asignado o la esperada del caso)' : 'Recalculate the Arena estimate with the current seniority (assigned consultant or the case\'s expected one)'}>
                              {recalcingEstimate ? <Spinner size={9} /> : <RotateCcw size={10} />} {lang === 'es' ? 'Recalcular Arena' : 'Recalculate Arena'}
                            </button>
                          )}
                        </>} />
                    )}
                    {tab.id === "activities" && (() => {
        const canManage = stageRules.can_add_activities;
        const totalActualHoursAll = timeEntries.reduce((s, e) => s + (e.hours ?? 0), 0);

        function statusColor(s) {
          return s === "completed" ? "bg-emerald-100 text-emerald-700"
            : s === "in_progress" ? "bg-blue-100 text-blue-700"
            : s === "blocked"     ? "bg-red-100 text-red-700"
            : "bg-gray-100 text-gray-500";
        }
        function statusLabel(s) {
          return s === "in_progress" ? t("act.in_progress") : s === "completed" ? t("act.completed")
            : s === "blocked" ? t("act.blocked") : t("act.pending");
        }

        const ADHERENCE = {
          complete:  { label: t("act.complete"),  cls: "bg-emerald-100 text-emerald-700" },
          on_track:  { label: t("act.on_track"),  cls: "bg-blue-100 text-blue-700" },
          at_risk:   { label: t("act.at_risk"),   cls: "bg-amber-100 text-amber-700" },
          behind:    { label: t("act.behind"),    cls: "bg-orange-100 text-orange-700" },
          overdue:   { label: t("act.overdue"),   cls: "bg-red-100 text-red-700" },
        };

        async function searchCasesToLink(q) {
          if (!q || q.length < 2) { setCaseSearchResults([]); return; }
          setSearchingCases(true);
          const { data } = await supabase.from("cases")
            .select("id, title, case_ref, status")
            .eq("client_id", caseData.client_id)
            .neq("id", caseData.id)
            .is("parent_case_id", null)
            .ilike("title", `%${q}%`)
            .limit(6);
          setCaseSearchResults(data ?? []);
          setSearchingCases(false);
        }

        function resetActForm() {
          setActForm({ title: "", description: "", detail: "", est_hours: 4, start_date_plan: "", end_date_plan: "", phase: "", predecessor_ids: [] });
          setActType("task");
          setSubCaseMode("create");
          setCaseSearchQuery("");
          setCaseSearchResults([]);
          setSelectedLinkedCase(null);
          setShowActForm(false);
        }

        async function handleAddActivity() {
          setSavingAct(true);
          try {
            if (actType === "task") {
              if (!actForm.title.trim()) { setSavingAct(false); return; }
              await addActivity({ ...actForm, activity_type: "task", est_hours: Number(actForm.est_hours) || 0, phase: actForm.phase || null, predecessor_ids: actForm.predecessor_ids?.length ? actForm.predecessor_ids : null });
            } else {
              // sub_case type
              if (subCaseMode === "link") {
                if (!selectedLinkedCase) { setSavingAct(false); return; }
                // Set parent_case_id on the linked case to formalise the hierarchy
                await supabase.from("cases").update({ parent_case_id: caseData.id }).eq("id", selectedLinkedCase.id);
                await addActivity({
                  title: selectedLinkedCase.title,
                  activity_type: "sub_case",
                  linked_case_id: selectedLinkedCase.id,
                  est_hours: Number(actForm.est_hours) || 0,
                  start_date_plan: actForm.start_date_plan,
                  end_date_plan: actForm.end_date_plan,
                });
              } else {
                // create mode — spin up a new sub-case then link it
                if (!actForm.title.trim()) { setSavingAct(false); return; }
                const newSubCase = await createSubCase({
                  title: actForm.title,
                  description: actForm.description,
                  priority: "medium",
                  status: subCaseInitialStatus,
                  client_id: caseData.client_id,
                  manager_id: caseData.manager_id,
                });
                await addActivity({
                  title: actForm.title,
                  description: actForm.description,
                  activity_type: "sub_case",
                  linked_case_id: newSubCase.id,
                  est_hours: Number(actForm.est_hours) || 0,
                  start_date_plan: actForm.start_date_plan,
                  end_date_plan: actForm.end_date_plan,
                });
              }
            }
            resetActForm();
          } catch (e) { alert(e.message); }
          setSavingAct(false);
        }

        async function handleSaveEdit(id) {
          setSavingAct(true);
          try {
            await updateActivity(id, {
              ...editActForm,
              est_hours: Number(editActForm.est_hours) || 0,
              test_outcome: editActForm.test_outcome ?? null,
              adjustment_notes: editActForm.adjustment_notes ?? null,
              coverage_pct: editActForm.coverage_pct != null ? Number(editActForm.coverage_pct) : null,
            });
            setEditingActId(null);
          } catch (e) { alert(e.message); }
          setSavingAct(false);
        }

        // Resolve phases for this case (customer override → default)
        const resolvedPhases = clientActivityPhases?.length ? clientActivityPhases : DEFAULT_ACTIVITY_PHASES;

        // Per-phase progress
        const phaseStats = resolvedPhases.map(phase => {
          const phaseActs = activities.filter(a => a.phase === phase.key);
          if (!phaseActs.length) return { ...phase, count: 0, pct: 0, done: 0, hours: 0, estHours: 0 };
          const done = phaseActs.filter(a => actEffectivePct(a) === 100).length;
          const pct  = Math.round(phaseActs.reduce((s, a) => s + actEffectivePct(a) * (a.est_hours || 1), 0) / phaseActs.reduce((s, a) => s + (a.est_hours || 1), 0));
          const hours = timeEntries.filter(e => phaseActs.some(a => a.id === e.activity_id)).reduce((s, e) => s + (e.hours ?? 0), 0);
          const estHours = phaseActs.reduce((s, a) => s + (a.est_hours || 0), 0);
          const isLocked = phase.required_status && caseData.status !== phase.required_status;
          return { ...phase, count: phaseActs.length, pct, done, hours, estHours, isLocked };
        });
        const hasPhaseActivities = phaseStats.some(p => p.count > 0);

        // Group activities for list view
        const phaseKeys = resolvedPhases.map(p => p.key);
        const groupedActs = [...resolvedPhases.map(p => ({
          phase: p,
          acts: activities.filter(a => a.phase === p.key),
        })), {
          phase: { key: "__none__", label: t("phase.unassigned"), color: "#9ca3af", required_status: null },
          acts: activities.filter(a => !a.phase || !phaseKeys.includes(a.phase)),
        }].filter(g => g.acts.length > 0 || !hasPhaseActivities);

        // Activity id → node map for flowchart + predecessor lookup
        const actById = new Map(activities.map(a => [a.id, a]));

        return (
          <div className="space-y-5">
            <PlanVersionsCard allActivities={allActivities} timeEntries={timeEntries} es={lang === 'es'} />
            <TestExecutionControl caseData={caseData} canEdit={canManage || auth.isAdmin || auth.isManager} lang={lang} onChanged={() => setActRefreshKey(k => k + 1)} />
            {devPlans.length > 0 && (() => {
              const es = lang === 'es';
              const docOf = p => buildDevPlanHtml(caseData, p.items ?? [], p.markdown ?? '', p.lang || lang);
              return (
                <div className="rounded-xl border border-gray-200 bg-white p-3 space-y-2">
                  {devPlans.map((p, i) => (
                    <div key={p.id} className={`flex flex-wrap items-center gap-3 ${i ? 'pt-2 border-t border-gray-100 opacity-75' : ''}`}>
                      <FileText size={15} className="text-blue-600 flex-shrink-0" />
                      <div className="flex-1 min-w-[14rem]">
                        <p className="text-xs font-semibold text-gray-800">
                          {es ? 'Plan de diseño y desarrollo' : 'Design & development plan'}{p.plan_version ? ` · v${p.plan_version}` : ''}
                          {p.spec_key ? <span className="font-normal text-gray-500"> · {es ? 'desde la spec' : 'from spec'} {p.spec_key.toUpperCase()}</span> : null}
                          {i === 0 && devPlans.length > 1 ? <span className="ml-1 text-[10px] font-semibold text-emerald-600">{es ? 'vigente' : 'current'}</span> : null}
                        </p>
                        <p className="text-[11px] text-gray-500">
                          {new Date(p.created_at).toLocaleDateString(es ? 'es-MX' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric' })}
                          {' · '}{(p.items ?? []).length} {es ? 'actividades' : 'activities'}
                          {p.totals ? <> · {es ? 'Estándar' : 'Standard'} {p.totals.manual}h → <b className="text-emerald-600">Arena {p.totals.arena}h</b></> : null}
                        </p>
                      </div>
                      <button onClick={() => openHtml(docOf(p))}
                        className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50 flex items-center gap-1">
                        <Eye size={12} />{es ? 'Ver' : 'View'}</button>
                      {perms.can('export_pdf_docs') && (
                        <button onClick={() => openHtml(docOf(p), { print: true })}
                          className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50 flex items-center gap-1">
                          <Download size={12} />PDF</button>
                      )}
                    </div>
                  ))}
                </div>
              );
            })()}
            {(() => {
              // The approved spec is a newer version than the plan: offer the plan of the new version (the previous
              // plan is closed when it is confirmed).
              const specV = specVersionOf(caseSpec);
              const planV = Math.max(0, ...activities.map(a => a.plan_version ?? 0));
              if (caseSpec?.status !== 'approved' || !planV || planV >= specV || !perms.can('generate_dev_plan')) return null;
              return (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 flex flex-wrap items-center gap-3">
                  <p className="text-xs text-amber-800 flex-1 min-w-[16rem]">{lang === 'es'
                    ? `La spec aprobada es la v${specV} y el plan de actividades es de la v${planV}. Genera el plan de la v${specV}: al confirmarlo se cierra el plan v${planV} (horas reales y facturables) sin sumarlo al nuevo.`
                    : `The approved spec is v${specV} and the activity plan is from v${planV}. Generate the plan of v${specV}: confirming it closes plan v${planV} (real and billable hours) without adding it to the new one.`}</p>
                  <button onClick={() => { setPendingDevPlanIsRegen(true); setShowDevPlanModal(true); }} disabled={generatingDevPlan}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 flex items-center gap-1">
                    {generatingDevPlan ? <Spinner size={10} /> : <RotateCcw size={11} />}{lang === 'es' ? `Generar plan de la spec v${specV}` : `Generate the plan of spec v${specV}`}</button>
                </div>
              );
            })()}
            {/* Overall progress and progress per phase: Status tab */}

            {/* All-complete banner */}
            {allActivitiesDone && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-center gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-emerald-800">{t("cd.all_acts_complete")}</p>
                  <p className="text-xs text-emerald-600">{t("cd.all_acts_complete_sub")}</p>
                </div>
              </div>
            )}

            {/* Spec approved → generate Design & Development plan */}
            {canManage && caseSpec?.status === 'approved' &&
              !devPlanGenerated &&
              !devPlanPreview &&
              !activities.some(a => a.phase === 'design' || a.phase === 'development') && (
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-blue-100 flex items-center justify-center flex-shrink-0">
                    <Sparkles size={16} className="text-blue-600" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-blue-900">{t("cd.spec_approved_banner")}</p>
                    <p className="text-xs text-blue-600 mt-0.5">
                      {t("cd.spec_approved_desc")}
                    </p>
                    <button
                      onClick={() => { if (!perms.can('generate_dev_plan')) { alert('Your role cannot generate the development plan.'); return; } setPendingDevPlanIsRegen(false); setShowDevPlanModal(true); }}
                      disabled={generatingDevPlan}
                      className="mt-2.5 flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors">
                      {generatingDevPlan
                        ? <><Spinner size={12} /> {t("case.generating")}</>
                        : <><Sparkles size={12} /> {t("case.gen_dev_plan")}</>}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Dev plan preview — shown after generation, before confirm */}
            {closePlan && (
              <ClosePlanModal previous={closePlan} timeEntries={timeEntries} auth={auth} caseId={caseData.id} newVersion={specVersionOf(caseSpec)} es={lang === 'es'}
                onCancel={() => setClosePlan(null)}
                onDone={async () => { setClosePlan(null); await refetchActivities?.(); await refetchTimeEntries?.(); await confirmDevPlan({ skipClose: true }); }} />
            )}
            {devPlanPreview && (
              <div className="border border-blue-200 rounded-xl overflow-hidden">
                <div className="bg-blue-600 px-4 py-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles size={15} className="text-white" />
                    <span className="text-sm font-bold text-white">Review Generated Plan</span>
                    <span className="text-xs text-blue-800 dark:text-blue-200 ml-1">· {devPlanPreview.items.filter(a => a._selected).length} of {devPlanPreview.items.length} items selected</span>
                  </div>
                  <button onClick={() => setDevPlanPreview(null)} className="text-blue-800 dark:text-blue-200 hover:text-white transition-colors">
                    <X size={16} />
                  </button>
                </div>
                <div className="bg-white divide-y divide-gray-100">
                  {devPlanPreview.items.map((item, idx) => (
                    <div key={idx} className={`flex items-start gap-3 px-4 py-3 transition-colors ${item._selected ? '' : 'opacity-50 bg-gray-50'}`}>
                      {/* Checkbox */}
                      <button
                        onClick={() => setDevPlanPreview(p => ({ ...p, items: p.items.map((it, i) => i === idx ? { ...it, _selected: !it._selected } : it) }))}
                        className={`mt-0.5 flex-shrink-0 w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${item._selected ? 'bg-blue-600 border-blue-600' : 'border-gray-300'}`}>
                        {item._selected && <Check size={10} className="text-white" />}
                      </button>
                      {/* Type toggle pill */}
                      <div className="flex-shrink-0 flex rounded-lg border border-gray-200 overflow-hidden text-[10px] font-bold mt-0.5">
                        <button
                          onClick={() => setDevPlanPreview(p => ({ ...p, items: p.items.map((it, i) => i === idx ? { ...it, _type: 'activity' } : it) }))}
                          className={`px-2 py-1 transition-colors ${item._type === 'activity' ? 'bg-indigo-600 text-white' : 'text-gray-500 hover:bg-gray-100'}`}>
                          Activity
                        </button>
                        <button
                          onClick={() => setDevPlanPreview(p => ({ ...p, items: p.items.map((it, i) => i === idx ? { ...it, _type: 'subcase' } : it) }))}
                          className={`px-2 py-1 transition-colors ${item._type === 'subcase' ? 'bg-violet-600 text-white' : 'text-gray-500 hover:bg-gray-100'}`}>
                          Sub-case
                        </button>
                      </div>
                      {/* Phase badge */}
                      <span className={`flex-shrink-0 mt-0.5 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${item.phase === 'design' ? 'bg-amber-100 text-amber-700' : /test/.test(item.phase ?? '') ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-100 text-blue-700'}`}>
                        {item.phase}
                      </span>
                      {/* Editable title */}
                      <input
                        value={item.title}
                        onChange={e => setDevPlanPreview(p => ({ ...p, items: p.items.map((it, i) => i === idx ? { ...it, title: e.target.value } : it) }))}
                        className="flex-1 min-w-0 text-sm text-gray-800 font-medium bg-transparent border-b border-transparent hover:border-gray-300 focus:border-blue-400 focus:outline-none py-0.5 transition-colors"
                      />
                      {/* Editable STANDARD hours (by hand) → Arena hours */}
                      <div className="flex-shrink-0 flex items-center gap-1" title={lang === 'es' ? 'Estimación estándar (manual) → con Arena' : 'Standard estimate (by hand) → with Arena'}>
                        <input
                          type="number" min="0.5" max="40" step="0.5"
                          value={item.est_hours_manual ?? item.est_hours}
                          onChange={e => setDevPlanPreview(p => ({ ...p, items: p.items.map((it, i) => {
                            if (i !== idx) return it;
                            const manual = Math.max(0.5, Math.min(40, Number(e.target.value) || 0.5));
                            const ec = p.estCtx;
                            return { ...it, arena_source: null, est_hours_manual: manual, est_hours: ec ? arenaHours(manual, it.impl_mode, ec.seniority, ec.factors, { liveCheck: ec.liveCheck }) : manual };
                          }) }))}
                          className="w-14 text-xs text-gray-600 text-right bg-gray-100 hover:bg-gray-200 focus:bg-white border border-transparent focus:border-blue-400 rounded px-1.5 py-1 focus:outline-none transition-colors"
                        />
                        <span className="text-[10px] text-gray-400">h →</span>
                        <span className="text-xs font-semibold text-emerald-700">{item.est_hours}h</span>
                        {item.impl_mode && (
                          <span className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded ${item.impl_mode === 'auto' ? 'bg-emerald-100 text-emerald-700' : item.impl_mode === 'semi' ? 'bg-sky-100 text-sky-700' : item.impl_mode === 'design' ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-600'}`}>
                            {(IMPL_MODE_LABEL[lang] ?? IMPL_MODE_LABEL.en)[item.impl_mode] ?? item.impl_mode}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="bg-gray-50 px-4 py-3 flex items-center justify-between border-t border-gray-200">
                  <div className="text-xs text-gray-500">
                    {devPlanPreview.items.filter(a => a._selected && a._type === 'activity').length} activities ·{' '}
                    {devPlanPreview.items.filter(a => a._selected && a._type === 'subcase').length} sub-cases ·{' '}
                    {(() => {
                      const sel = devPlanPreview.items.filter(a => a._selected);
                      const tt = estimateTotals(sel);
                      const ec = devPlanPreview.estCtx;
                      return <>
                        {lang === 'es' ? 'Estándar' : 'Standard'} {tt.manual}h → <b className="text-emerald-700">Arena {tt.arena}h</b> (−{tt.saved}%)
                        {ec && <span className="ml-1 text-gray-400">· {(SENIORITY_LABEL[lang] ?? SENIORITY_LABEL.en)[ec.seniority]}{ec.senioritySource === 'consultant' ? (lang === 'es' ? ' (consultor asignado)' : ' (assigned consultant)') : ec.senioritySource === 'case' ? (lang === 'es' ? ' (del caso)' : ' (case)') : ''}{!ec.arenaAvailable ? (lang === 'es' ? ' · sin implementación automática SAP' : ' · no automatic SAP implementation') : ''}</span>}
                      </>;
                    })()}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => setDevPlanPreview(null)}
                      className="px-3 py-1.5 text-xs font-semibold text-gray-600 border border-gray-300 rounded-lg hover:bg-gray-100 transition-colors">
                      Discard
                    </button>
                    <button onClick={() => confirmDevPlan()} disabled={confirmingDevPlan || !devPlanPreview.items.some(a => a._selected)}
                      className="px-4 py-1.5 text-xs font-semibold bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5 transition-colors">
                      {confirmingDevPlan ? <><Spinner size={10} /> Creating…</> : <><Check size={12} /> Confirm & Create</>}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Phase-completion → generate test plan (all passed) OR adjustment plan (any failed) */}
            {hasPhaseActivities && canManage && (() => {
              const TEST_PHASES = ['technical_test', 'functional_test', 'user_test'];

              // Adjustment needed banners: test phase is 100% done but some need adjustment
              const adjBanners = PHASE_ADJ_TRIGGERS.map(trigger => {
                const testStat = phaseStats.find(p => p.key === trigger.testPhase);
                const adjStat  = phaseStats.find(p => p.key === trigger.adjPhase);
                if (!testStat || testStat.count === 0 || testStat.pct < 100) return null;
                const testActs = activities.filter(a => a.phase === trigger.testPhase);
                const failedActs = testActs.filter(a => a.test_outcome === 'needs_adjustment');
                if (failedActs.length === 0) return null; // all passed — handled below
                if (adjStat && adjStat.count > 0) return null; // adjustment already created
                if (generatedAdjPhases.includes(trigger.adjPhase)) return null;
                if (adjustmentPreview?.adjPhase === trigger.adjPhase) return null; // preview already open
                const isGenerating = generatingAdjustment && adjustmentTarget?.adjPhase === trigger.adjPhase;
                return (
                  <div key={trigger.adjPhase} className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                    <div className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-xl bg-amber-100 flex items-center justify-center flex-shrink-0">
                        <AlertTriangle size={16} className="text-amber-600" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-amber-900">
                          {t(failedActs.length !== 1 ? "cd.test_issues_many" : "cd.test_issues_one").replace("{label}", testStat.label).replace("{n}", failedActs.length)}
                        </p>
                        <p className="text-xs text-amber-700 mt-0.5">
                          {t("cd.test_adj_needed").replace("{n}", failedActs.length).replace("{total}", testStat.count)}
                        </p>
                        <div className="mt-2 space-y-1">
                          {failedActs.slice(0, 3).map(a => (
                            <p key={a.id} className="text-[10px] text-amber-800 flex items-start gap-1.5">
                              <AlertTriangle size={11} className="text-amber-500 flex-shrink-0 mt-0.5" />
                              <span><span className="font-semibold">{a.title}</span>{a.adjustment_notes ? ': ' + a.adjustment_notes : ''}</span>
                            </p>
                          ))}
                          {failedActs.length > 3 && <p className="text-[10px] text-amber-600">{t("label.and_more").replace("{n}", failedActs.length - 3)}</p>}
                        </div>
                        <button
                          onClick={() => generateAdjustmentPlan(trigger.testPhase, failedActs)}
                          disabled={generatingAdjustment || generatingTestPlan}
                          className="mt-2.5 flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 transition-colors">
                          {isGenerating
                            ? <><Spinner size={12} /> {t("cd.genning_plan").replace("{n}", trigger.adjLabel)}</>
                            : <><Wand2 size={12} /> {t("cd.gen_plan").replace("{n}", trigger.adjLabel)}</>}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }).filter(Boolean);

              // Next-test-plan banners: test phase is 100% done AND all passed (no needs_adjustment)
              const testBanners = PHASE_TEST_TRIGGERS.map(trigger => {
                const fromStat = phaseStats.find(p => p.key === trigger.fromPhase);
                const toStat   = phaseStats.find(p => p.key === trigger.toPhase);
                if (!fromStat || fromStat.count === 0 || fromStat.pct < 100) return null;
                if (toStat && toStat.count > 0) return null;
                if (generatedPlanPhases.includes(trigger.toPhase)) return null;
                if (testPlanPreview?.targetPhase === trigger.toPhase) return null; // preview already open
                // If source is a test phase and any activities need adjustment,
                // only suppress if the corresponding adjustment phase isn't done yet
                if (TEST_PHASES.includes(trigger.fromPhase)) {
                  const fromActs = activities.filter(a => a.phase === trigger.fromPhase);
                  const hasFailures = fromActs.some(a => a.test_outcome === 'needs_adjustment');
                  if (hasFailures) {
                    const adjTrigger = PHASE_ADJ_TRIGGERS.find(t => t.testPhase === trigger.fromPhase);
                    const adjStat = adjTrigger && phaseStats.find(p => p.key === adjTrigger.adjPhase);
                    const adjDone = adjStat && adjStat.count > 0 && adjStat.pct === 100;
                    if (!adjDone) return null; // show adj banner instead; come back after adj completes
                  }
                }
                const isGenerating = generatingTestPlan && testPlanTarget?.toPhase === trigger.toPhase;
                const fromPhaseActs = activities.filter(a => a.phase === trigger.fromPhase);
                return (
                  <div key={trigger.toPhase} className="bg-violet-50 border border-violet-200 rounded-xl p-4">
                    <div className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-xl bg-violet-100 flex items-center justify-center flex-shrink-0">
                        <Sparkles size={16} className="text-violet-600" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-violet-900">
                          {t("cd.phase_complete_banner").replace("{phase}", fromStat.label).replace("{plan}", trigger.label)}
                        </p>
                        <p className="text-xs text-violet-600 mt-0.5">
                          {t("cd.phase_passed_banner").replace("{n}", fromStat.count).replace("{phase}", fromStat.label).replace("{plan}", trigger.label)}
                        </p>
                        <button
                          onClick={() => generateTestPlan(trigger.toPhase, fromPhaseActs)}
                          disabled={generatingTestPlan || generatingAdjustment}
                          className="mt-2.5 flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50 transition-colors">
                          {isGenerating
                            ? <><Spinner size={12} /> {t("cd.genning_plan").replace("{n}", trigger.label)}</>
                            : <><Sparkles size={12} /> {t("cd.gen_plan").replace("{n}", trigger.label)}</>}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }).filter(Boolean);

              if (!adjBanners.length && !testBanners.length) return null;
              return <>{adjBanners}{testBanners}</>;
            })()}

            {/* View toggle (only when activities exist) */}
            {activities.length > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-xs text-gray-400">{activities.length} activit{activities.length !== 1 ? "ies" : "y"}</span>
                <div className="flex items-center gap-1 p-0.5 bg-gray-100 rounded-xl">
                  {[["list", t("act.view_list")], ["flow", t("act.view_flow")]].map(([v, l]) => (
                    <button key={v} onClick={() => setActView(v)}
                      className={`px-3 py-1 text-xs font-semibold rounded-lg transition-colors ${actView === v ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Add activity form */}
            {canManage && showActForm && (
              <div className="bg-blue-50 border border-blue-100 rounded-xl p-4 space-y-3">
                {/* Type toggle — only show Sub-case option if this case is not itself a sub-case */}
                {!caseData.parent_case_id && (
                  <div className="flex items-center gap-1 p-0.5 bg-white border border-blue-200 rounded-xl w-fit">
                    <button onClick={() => setActType("task")}
                      className={`px-3 py-1 text-xs font-semibold rounded-lg transition-colors ${actType === "task" ? "bg-blue-600 text-white" : "text-gray-500 hover:text-gray-700"}`}>
                      {t("act.task")}
                    </button>
                    <button onClick={() => setActType("sub_case")}
                      className={`px-3 py-1 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1 ${actType === "sub_case" ? "bg-violet-600 text-white" : "text-gray-500 hover:text-gray-700"}`}>
                      <Link2 size={11} /> {t("act.subcase")}
                    </button>
                  </div>
                )}

                {actType === "task" ? (
                  <>
                    <p className="text-xs font-semibold text-blue-700 uppercase tracking-wide">{t("act.new_task")}</p>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="col-span-2">
                        <Input label={t("case.milestone_title")} value={actForm.title}
                          onChange={e => setActForm(p => ({ ...p, title: e.target.value }))}
                          placeholder={t("cd.ph_milestone_eg")} />
                      </div>
                      <Input label={t("case.milestone_hours")} type="number" min="0" step="0.5" value={actForm.est_hours}
                        onChange={e => setActForm(p => ({ ...p, est_hours: e.target.value }))} />
                      <div />
                      <Input label={t("case.milestone_start")} type="date" value={actForm.start_date_plan}
                        onChange={e => setActForm(p => ({ ...p, start_date_plan: e.target.value }))} />
                      <Input label={t("case.milestone_end")} type="date" value={actForm.end_date_plan}
                        onChange={e => setActForm(p => ({ ...p, end_date_plan: e.target.value }))} />
                      <div className="col-span-2">
                        <Textarea label={t("label.description")} value={actForm.description}
                          onChange={e => setActForm(p => ({ ...p, description: e.target.value }))}
                          placeholder={t("cd.ph_task_summary")} />
                      </div>
                      <div className="col-span-2">
                        <Textarea label={t("case.milestone_criteria")} value={actForm.detail}
                          onChange={e => setActForm(p => ({ ...p, detail: e.target.value }))}
                          placeholder={t("cd.ph_task_detail")} />
                      </div>
                      {/* Phase */}
                      {canEditPhase && stageRules.can_edit_activity_phase && (
                        <div>
                          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1">{t("case.phase_label")}</label>
                          <select value={actForm.phase}
                            onChange={e => setActForm(p => ({ ...p, phase: e.target.value }))}
                            className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                            <option value="">{t("case.no_phase")}</option>
                            {resolvedPhases.map(ph => (
                              <option key={ph.key} value={ph.key}>{ph.label}{ph.required_status ? ` (needs ${ph.required_status.replace(/_/g, " ")})` : ""}</option>
                            ))}
                          </select>
                        </div>
                      )}
                      {/* Predecessors */}
                      {canEditPredecessors && stageRules.can_edit_activity_predecessors && activities.length > 0 && (
                        <div>
                          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1">{t("case.predecessors")}</label>
                          <div className="space-y-1 max-h-28 overflow-y-auto border border-gray-200 rounded-xl p-2 bg-white">
                            {activities.filter(a => a.activity_type !== "sub_case").map(a => (
                              <label key={a.id} className="flex items-center gap-2 cursor-pointer text-xs">
                                <input type="checkbox"
                                  checked={(actForm.predecessor_ids ?? []).includes(a.id)}
                                  onChange={e => setActForm(p => ({
                                    ...p,
                                    predecessor_ids: e.target.checked
                                      ? [...(p.predecessor_ids ?? []), a.id]
                                      : (p.predecessor_ids ?? []).filter(id => id !== a.id),
                                  }))}
                                  className="accent-blue-600" />
                                <span className="text-gray-500">#{a.task_no}</span>
                                <span className="text-gray-800 truncate">{a.title}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-xs font-semibold text-violet-700 uppercase tracking-wide">{t("act.new_subcase_activity")}</p>
                    {/* Create / Link toggle */}
                    <div className="flex gap-2">
                      <button onClick={() => { setSubCaseMode("create"); setSelectedLinkedCase(null); setCaseSearchQuery(""); setCaseSearchResults([]); }}
                        className={`px-3 py-1 text-xs rounded-lg border ${subCaseMode === "create" ? "border-violet-500 bg-violet-50 text-violet-700 font-semibold" : "border-gray-200 text-gray-500"}`}>
                        {t("act.create_subcase")}
                      </button>
                      <button onClick={() => setSubCaseMode("link")}
                        className={`px-3 py-1 text-xs rounded-lg border ${subCaseMode === "link" ? "border-violet-500 bg-violet-50 text-violet-700 font-semibold" : "border-gray-200 text-gray-500"}`}>
                        {t("act.link_case")}
                      </button>
                    </div>

                    {subCaseMode === "create" ? (
                      <div className="grid grid-cols-2 gap-3">
                        <div className="col-span-2">
                          <Input label={t("case.subcase_title")} value={actForm.title}
                            onChange={e => setActForm(p => ({ ...p, title: e.target.value }))}
                            placeholder={t("spec.ph_obj_title_eg")} />
                        </div>
                        <Input label={t("case.milestone_hours")} type="number" min="0" step="0.5" value={actForm.est_hours}
                          onChange={e => setActForm(p => ({ ...p, est_hours: e.target.value }))} />
                        <div />
                        <Input label={t("case.milestone_start")} type="date" value={actForm.start_date_plan}
                          onChange={e => setActForm(p => ({ ...p, start_date_plan: e.target.value }))} />
                        <Input label={t("case.milestone_end")} type="date" value={actForm.end_date_plan}
                          onChange={e => setActForm(p => ({ ...p, end_date_plan: e.target.value }))} />
                        <div className="col-span-2">
                          <Textarea label={t("label.description")} value={actForm.description}
                            onChange={e => setActForm(p => ({ ...p, description: e.target.value }))}
                            placeholder={t("cs.ph_subcase_desc")} />
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {/* Search */}
                        <div className="relative">
                          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1">{t("case.search_cases")}</label>
                          <input
                            value={caseSearchQuery}
                            onChange={e => { setCaseSearchQuery(e.target.value); searchCasesToLink(e.target.value); }}
                            placeholder={t("case.search_cases_ph")}
                            className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400" />
                          {searchingCases && <span className="absolute right-3 top-8 text-xs text-gray-400">{t("state.searching")}</span>}
                          {caseSearchResults.length > 0 && !selectedLinkedCase && (
                            <div className="absolute z-10 mt-1 w-full bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden">
                              {caseSearchResults.map(c => (
                                <button key={c.id}
                                  onClick={() => { setSelectedLinkedCase(c); setCaseSearchQuery(c.title); setCaseSearchResults([]); }}
                                  className="w-full text-left px-4 py-2.5 hover:bg-violet-50 border-b border-gray-100 last:border-0">
                                  <span className="text-sm font-medium text-gray-800">{c.title}</span>
                                  {c.case_ref && <span className="text-xs text-gray-400 ml-2">#{c.case_ref}</span>}
                                  <span className="text-xs text-gray-400 ml-2">{STATUS_LABEL_KEYS[c.status] ? t(STATUS_LABEL_KEYS[c.status]) : cap(fmt(c.status))}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        {selectedLinkedCase && (
                          <div className="flex items-center gap-2 bg-violet-50 border border-violet-200 rounded-xl px-3 py-2">
                            <Link2 size={13} className="text-violet-500 flex-shrink-0" />
                            <span className="text-sm font-medium text-violet-800 flex-1">{selectedLinkedCase.title}</span>
                            <button onClick={() => { setSelectedLinkedCase(null); setCaseSearchQuery(""); }}
                              className="text-violet-600 dark:text-violet-400 hover:text-violet-600"><X size={14} /></button>
                          </div>
                        )}
                        <div className="grid grid-cols-2 gap-3">
                          <Input label={t("case.milestone_hours")} type="number" min="0" step="0.5" value={actForm.est_hours}
                            onChange={e => setActForm(p => ({ ...p, est_hours: e.target.value }))} />
                          <div />
                          <Input label={t("case.milestone_start")} type="date" value={actForm.start_date_plan}
                            onChange={e => setActForm(p => ({ ...p, start_date_plan: e.target.value }))} />
                          <Input label={t("case.milestone_end")} type="date" value={actForm.end_date_plan}
                            onChange={e => setActForm(p => ({ ...p, end_date_plan: e.target.value }))} />
                        </div>
                      </div>
                    )}
                  </>
                )}

                <div className="flex justify-end gap-2 pt-1 border-t border-blue-100">
                  <button onClick={resetActForm} className="text-sm text-gray-500 px-3 py-1.5">{t("action.cancel")}</button>
                  <button onClick={handleAddActivity} disabled={
                    savingAct ||
                    (actType === "task" && !actForm.title.trim()) ||
                    (actType === "sub_case" && subCaseMode === "create" && !actForm.title.trim()) ||
                    (actType === "sub_case" && subCaseMode === "link" && !selectedLinkedCase)
                  }
                    className={`px-4 py-1.5 text-white text-sm font-semibold rounded-xl disabled:opacity-50 ${actType === "sub_case" ? "bg-violet-600 hover:bg-violet-700" : "bg-[#1A4B8C] hover:bg-blue-900"}`}>
                    {savingAct ? t("state.saving") : actType === "sub_case" ? (subCaseMode === "create" ? t("case.create_subcase") : t("act.link_case")) : t("case.add_activity")}
                  </button>
                </div>
              </div>
            )}

            {/* ── Flowchart View ── */}
            {actView === "flow" && activities.length > 0 && (() => {
              const NODE_W = 200, NODE_H = 64, COL_GAP = 56, NODE_GAP = 12, TOP_PAD = 40, LEFT_PAD = 12, BOTTOM_PAD = 20;
              const allPhaseKeys = [...resolvedPhases.map(p => p.key), "__none__"];
              const activePhaseKeys = allPhaseKeys.filter(pk =>
                activities.some(a => pk === "__none__" ? (!a.phase || !phaseKeys.includes(a.phase)) : a.phase === pk)
              );
              const getPhaseActs = pk => pk === "__none__"
                ? activities.filter(a => !a.phase || !phaseKeys.includes(a.phase))
                : activities.filter(a => a.phase === pk);
              const posMap = new Map();
              activePhaseKeys.forEach((pk, ci) => {
                getPhaseActs(pk).forEach((a, ri) => {
                  const x = LEFT_PAD + ci * (NODE_W + COL_GAP);
                  const y = TOP_PAD + ri * (NODE_H + NODE_GAP);
                  posMap.set(a.id, { x, y, cx: x + NODE_W / 2, cy: y + NODE_H / 2 });
                });
              });
              const svgW = LEFT_PAD + activePhaseKeys.length * (NODE_W + COL_GAP) + LEFT_PAD;
              const maxRows = Math.max(...activePhaseKeys.map(pk => getPhaseActs(pk).length));
              const svgH = TOP_PAD + maxRows * (NODE_H + NODE_GAP) + BOTTOM_PAD;

              function nodeColors(a) {
                const pct = actEffectivePct(a);
                if (pct === 100 || a.status === "completed") return { fill: "#d1fae5", stroke: "#059669", text: "#065f46", bar: "#059669" };
                if (a.status === "in_progress") return { fill: "#dbeafe", stroke: "#2563eb", text: "#1e40af", bar: "#2563eb" };
                if (a.status === "blocked") return { fill: "#fee2e2", stroke: "#dc2626", text: "#991b1b", bar: "#dc2626" };
                return { fill: "#f3f4f6", stroke: "#9ca3af", text: "#6b7280", bar: "#9ca3af" };
              }

              return (
                <div className="overflow-x-auto rounded-xl border border-gray-100 bg-white">
                  <svg width={svgW} height={svgH} xmlns="http://www.w3.org/2000/svg">
                    <defs>
                      <marker id="ah" markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto">
                        <path d="M0,0 L7,3.5 L0,7 Z" fill="#93c5fd" />
                      </marker>
                      <marker id="ah-done" markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto">
                        <path d="M0,0 L7,3.5 L0,7 Z" fill="#6ee7b7" />
                      </marker>
                    </defs>

                    {/* Phase column backgrounds + labels */}
                    {activePhaseKeys.map((pk, ci) => {
                      const phaseDef = resolvedPhases.find(p => p.key === pk) ?? { label: t("phase.unassigned"), color: "#9ca3af" };
                      const x = LEFT_PAD + ci * (NODE_W + COL_GAP);
                      const colH = getPhaseActs(pk).length * (NODE_H + NODE_GAP) - NODE_GAP;
                      return (
                        <g key={pk}>
                          <rect x={x - 4} y={TOP_PAD - 4} width={NODE_W + 8} height={colH + 16} rx="10"
                            fill={phaseDef.color + "10"} stroke={phaseDef.color + "30"} strokeWidth="1" />
                          <text x={x + NODE_W / 2} y={22} textAnchor="middle" fontSize="10" fontWeight="800"
                            fill={phaseDef.color} letterSpacing="0.07em" style={{ textTransform: "uppercase" }}>
                            {phaseDef.labelKey ? t(phaseDef.labelKey) : phaseDef.label}
                          </text>
                        </g>
                      );
                    })}

                    {/* Predecessor arrows */}
                    {activities.flatMap(a => {
                      const preds = a.predecessor_ids ?? [];
                      return preds.map(predId => {
                        const src = posMap.get(predId);
                        const tgt = posMap.get(a.id);
                        if (!src || !tgt) return null;
                        const predDone = actEffectivePct(actById.get(predId) ?? {}) === 100;
                        const sx = src.x + NODE_W, sy = src.cy;
                        const tx = tgt.x, ty = tgt.cy;
                        const mx = (sx + tx) / 2;
                        return (
                          <path key={`${predId}→${a.id}`}
                            d={`M${sx},${sy} C${mx},${sy} ${mx},${ty} ${tx},${ty}`}
                            fill="none" stroke={predDone ? "#6ee7b7" : "#93c5fd"} strokeWidth="1.5"
                            markerEnd={predDone ? "url(#ah-done)" : "url(#ah)"} />
                        );
                      }).filter(Boolean);
                    })}

                    {/* Activity nodes */}
                    {activities.map(a => {
                      const pos = posMap.get(a.id);
                      if (!pos) return null;
                      const c = nodeColors(a);
                      const pct = actEffectivePct(a);
                      const phaseDef = resolvedPhases.find(p => p.key === a.phase);
                      const isLocked = phaseDef?.required_status && caseData.status !== phaseDef.required_status;
                      const title = a.title.length > 24 ? a.title.slice(0, 22) + "…" : a.title;
                      const predIds = a.predecessor_ids ?? [];
                      const blockedByIncomplete = predIds.some(pid => actEffectivePct(actById.get(pid) ?? {}) < 100);
                      return (
                        <g key={a.id} onClick={() => { setActView("list"); setExpandedActId(a.id); }}
                          style={{ cursor: "pointer" }}>
                          <rect x={pos.x} y={pos.y} width={NODE_W} height={NODE_H} rx="8"
                            fill={c.fill} stroke={c.stroke} strokeWidth="1.5" />
                          {(isLocked || blockedByIncomplete) && (
                            <rect x={pos.x} y={pos.y} width={NODE_W} height={NODE_H} rx="8"
                              fill="black" fillOpacity="0.06" />
                          )}
                          <text x={pos.x + 8} y={pos.y + 16} fontSize="10" fontWeight="700" fill={c.text}>
                            #{a.task_no} {isLocked ? <Lock size={9} className="inline ml-0.5" /> : blockedByIncomplete ? <Clock size={9} className="inline ml-0.5" /> : ""}
                          </text>
                          <text x={pos.x + 8} y={pos.y + 30} fontSize="11" fontWeight="600" fill={c.text}>{title}</text>
                          {/* mini progress bar */}
                          <rect x={pos.x + 8} y={pos.y + 42} width={NODE_W - 16} height={4} rx="2" fill={c.stroke + "33"} />
                          <rect x={pos.x + 8} y={pos.y + 42} width={Math.max(0, (NODE_W - 16) * pct / 100)} height={4} rx="2" fill={c.bar} />
                          <text x={pos.x + NODE_W - 8} y={pos.y + 57} fontSize="9" textAnchor="end" fill={c.text}>{pct}%</text>
                        </g>
                      );
                    })}
                  </svg>
                  <p className="text-[10px] text-gray-400 text-center pb-2">{t("cd.flow_hint")}</p>
                </div>
              );
            })()}

            {/* ── List View ── */}
            {actView === "list" && (
            <>
            {/* Activity list */}
            {activities.length === 0 ? (
              <div className="text-center py-12 text-gray-400">
                <ListChecks className="w-10 h-10 mx-auto mb-3 text-gray-300" />
                <p className="text-sm font-medium">{t("cd.no_activities")}</p>
                <p className="text-xs mt-1">{t("cd.no_activities_sub")}</p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Bulk-select toolbar */}
                {canBulkDeleteActs && activities.length > 0 && (
                  <div className="flex items-center gap-3 py-2 px-1">
                    <button
                      onClick={() => {
                        const allIds = activities.map(a => a.id);
                        setSelectedActIds(prev => prev.size === allIds.length ? new Set() : new Set(allIds));
                      }}
                      className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-700 transition-colors">
                      <div className={`w-3.5 h-3.5 rounded border-2 flex items-center justify-center transition-colors ${selectedActIds.size === activities.length && activities.length > 0 ? 'bg-red-500 border-red-500' : selectedActIds.size > 0 ? 'bg-red-300 border-red-300' : 'border-gray-400'}`}>
                        {selectedActIds.size > 0 && <Check size={8} className="text-white" />}
                      </div>
                      {selectedActIds.size > 0 ? `${selectedActIds.size} selected` : 'Select all'}
                    </button>
                    {selectedActIds.size > 0 && (
                      <button onClick={handleBulkDeleteActs} disabled={deletingBulkActs}
                        className="flex items-center gap-1 text-xs font-semibold text-red-600 hover:text-red-800 disabled:opacity-50 transition-colors">
                        {deletingBulkActs ? <><Spinner size={10} /> Deleting…</> : <><Trash2 size={12} /> Delete {selectedActIds.size}</>}
                      </button>
                    )}
                    {selectedActIds.size > 0 && (
                      <button onClick={() => setSelectedActIds(new Set())} className="text-xs text-gray-400 hover:text-gray-600 ml-auto transition-colors">
                        Clear
                      </button>
                    )}
                  </div>
                )}
                {groupedActs.map(({ phase, acts }) => {
                  if (acts.length === 0) return null;
                  const isLockedPhase = phase.required_status && caseData.status !== phase.required_status;
                  const phasePct = acts.reduce((s, a) => s + actEffectivePct(a) * (a.est_hours || 1), 0) /
                                   acts.reduce((s, a) => s + (a.est_hours || 1), 0);
                  const roundedPhasePct = Math.round(phasePct || 0);
                  return (
                    <div key={phase.key}>
                      {/* Phase header */}
                      {hasPhaseActivities && (
                        <div className="flex items-center gap-3 mb-2">
                          <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: phase.color }} />
                          <span className="text-xs font-bold uppercase tracking-wide" style={{ color: phase.color }}>{phase.labelKey ? t(phase.labelKey) : phase.label}</span>
                          {isLockedPhase && (
                            <span className="text-[10px] font-semibold text-amber-600 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                              <Lock size={11} className="inline mr-1" />{t("cd.progress_locked").replace("{n}", phase.required_status?.replace(/_/g, " ") ?? "")}
                            </span>
                          )}
                          <div className="flex-1 h-px bg-gray-200" />
                          <span className="text-xs font-semibold text-gray-500">{acts.filter(a => actEffectivePct(a) === 100).length}/{acts.length}</span>
                          <div className="w-20 h-1.5 bg-gray-200 rounded-full overflow-hidden">
                            <div className="h-full rounded-full transition-all" style={{ width: `${roundedPhasePct}%`, background: phase.color }} />
                          </div>
                          <span className="text-xs font-bold" style={{ color: phase.color }}>{roundedPhasePct}%</span>
                        </div>
                      )}
                      <div className="space-y-2">
                      {acts.map(act => {
                  const isEditing  = editingActId === act.id;
                  const isExpanded = expandedActId === act.id;
                  const actEntries = timeEntries.filter(e => e.activity_id === act.id);
                  const actHours   = actEntries.reduce((s, e) => s + (e.hours ?? 0), 0);
                  const dispPct    = act.activity_type !== "sub_case"
                    ? actEffectivePct(act)
                    : (act.sub_progress ?? 0);
                  const adh        = activityAdherence({ ...act, progress_pct: dispPct });
                  const adhInfo    = adh ? ADHERENCE[adh] : null;

                  if (isEditing) return (
                    <div key={act.id} className={`border rounded-xl p-4 space-y-3 ${act.activity_type === "sub_case" ? "bg-violet-50 border-violet-200" : "bg-blue-50 border-blue-200"}`}>
                      <p className={`text-xs font-semibold uppercase tracking-wide ${act.activity_type === "sub_case" ? "text-violet-700" : "text-blue-700"}`}>
                        {t(act.activity_type === "sub_case" ? "cd.edit_subcase_title" : "cd.edit_act_title").replace("{n}", act.task_no)}
                      </p>
                      <div className="grid grid-cols-2 gap-3">
                        {act.activity_type !== "sub_case" && (
                          <div className="col-span-2">
                            <Input label={t("case.milestone_title")} value={editActForm.title ?? ""}
                              onChange={e => setEditActForm(p => ({ ...p, title: e.target.value }))} />
                          </div>
                        )}
                        <Input label={t("case.milestone_hours")} type="number" min="0" step="0.5"
                          value={editActForm.est_hours ?? ""}
                          onChange={e => setEditActForm(p => ({ ...p, est_hours: e.target.value }))} />
                        {act.activity_type !== "sub_case" && (
                          <div>
                            <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1">{t("label.status")}</label>
                            <select value={editActForm.status ?? "pending"}
                              onChange={e => setEditActForm(p => ({ ...p, status: e.target.value }))}
                              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                              <option value="pending">{t("act.pending")}</option>
                              <option value="in_progress">{t("act.in_progress")}</option>
                              <option value="completed">{t("act.completed")}</option>
                              <option value="blocked">{t("act.blocked")}</option>
                            </select>
                          </div>
                        )}
                        <Input label={t("case.milestone_start")} type="date" value={editActForm.start_date_plan ?? ""}
                          onChange={e => setEditActForm(p => ({ ...p, start_date_plan: e.target.value }))} />
                        <Input label={t("case.milestone_end")} type="date" value={editActForm.end_date_plan ?? ""}
                          onChange={e => setEditActForm(p => ({ ...p, end_date_plan: e.target.value }))} />
                        {act.activity_type !== "sub_case" && (
                          <>
                            <div className="col-span-2">
                              <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1">{t("label.progress")} — {editActForm.progress_pct ?? 0}%</label>
                              <input type="range" min="0" max="100" step="5"
                                value={editActForm.progress_pct ?? 0}
                                onChange={e => setEditActForm(p => ({ ...p, progress_pct: Number(e.target.value) }))}
                                className="w-full accent-blue-600" />
                            </div>
                            <div className="col-span-2">
                              <Textarea label={t("label.description")} value={editActForm.description ?? ""}
                                onChange={e => setEditActForm(p => ({ ...p, description: e.target.value }))} />
                            </div>
                            <div className="col-span-2">
                              <Textarea label={t("case.milestone_criteria")} value={editActForm.detail ?? ""}
                                onChange={e => setEditActForm(p => ({ ...p, detail: e.target.value }))} />
                            </div>
                            {/* Phase */}
                            {canEditPhase && (
                            <div>
                              <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1">{t("case.phase_label")}</label>
                              <select value={editActForm.phase ?? ""}
                                onChange={e => setEditActForm(p => ({ ...p, phase: e.target.value || null }))}
                                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                                <option value="">{t("case.no_phase")}</option>
                                {resolvedPhases.map(ph => (
                                  <option key={ph.key} value={ph.key}>{ph.label}{ph.required_status ? ` (needs ${ph.required_status.replace(/_/g, " ")})` : ""}</option>
                                ))}
                              </select>
                            </div>
                            )}
                            {/* Predecessors */}
                            {canEditPredecessors && activities.filter(a => a.id !== act.id && a.activity_type !== "sub_case").length > 0 && (
                              <div>
                                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1">{t("case.predecessors")}</label>
                                <div className="space-y-1 max-h-28 overflow-y-auto border border-gray-200 rounded-xl p-2 bg-white">
                                  {activities.filter(a => a.id !== act.id && a.activity_type !== "sub_case").map(a => (
                                    <label key={a.id} className="flex items-center gap-2 cursor-pointer text-xs">
                                      <input type="checkbox"
                                        checked={(editActForm.predecessor_ids ?? []).includes(a.id)}
                                        onChange={e => setEditActForm(p => ({
                                          ...p,
                                          predecessor_ids: e.target.checked
                                            ? [...(p.predecessor_ids ?? []), a.id]
                                            : (p.predecessor_ids ?? []).filter(id => id !== a.id),
                                        }))}
                                        className="accent-blue-600" />
                                      <span className="text-gray-500">#{a.task_no}</span>
                                      <span className="text-gray-800 truncate">{a.title}</span>
                                    </label>
                                  ))}
                                </div>
                              </div>
                            )}
                            {/* Basis activity: done by the team set for the case (tab Activities → who runs the tests and the Basis activities) */}
                            <label className="col-span-2 flex items-start gap-2 text-xs text-gray-600 cursor-pointer">
                              <input type="checkbox" checked={!!editActForm.basis_task} onChange={e => setEditActForm(p => ({ ...p, basis_task: e.target.checked }))} className="mt-0.5 accent-violet-600" />
                              <span><span className="font-semibold text-gray-800">{lang === 'es' ? 'Actividad Basis' : 'Basis activity'}</span>{' — '}
                                {basisExec === 'team'
                                  ? (lang === 'es' ? 'la hace el equipo del proyecto (facturable), según el responsable Basis del caso.' : 'done by the project team (billable), per the Basis owner of the case.')
                                  : (lang === 'es' ? `la hace el Basis ${basisExec === 'partner' ? 'de terceros' : 'del cliente'}: sin horas, no facturable y fuera de nuestro pendiente; solo registramos su verificación.` : `done by the ${basisExec === 'partner' ? "third-party" : "customer's"} Basis team: no hours, not billable and not part of our pending work; we only record its verification.`)}</span>
                            </label>
                            {/* Test Result — test-phase activities, and the verification of a Basis activity another team does */}
                            {(['technical_test','functional_test','user_test'].includes(editActForm.phase) || (editActForm.basis_task && basisExec !== 'team')) && (
                              <div className="col-span-2 bg-amber-50 border border-amber-100 rounded-xl p-3 space-y-3">
                                <p className="text-xs font-semibold text-amber-700 uppercase tracking-wide">{editActForm.basis_task && !['technical_test','functional_test','user_test'].includes(editActForm.phase) ? (lang === 'es' ? 'Verificación (la hace otro equipo)' : 'Verification (done by another team)') : t("cd.test_result")}</p>
                                <div>
                                  <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1.5">{t("cd.outcome")}</label>
                                  <div className="flex gap-2">
                                    {[
                                      { value: null,                label: t("act.pending"),          cls: "border-gray-200 text-gray-500" },
                                      { value: "passed",            label: <><Check size={11} className="mr-1 inline" />{t("cd.passed")}</>,         cls: "border-emerald-300 text-emerald-700 bg-emerald-50" },
                                      { value: "needs_adjustment",  label: <><AlertTriangle size={11} className="mr-1 inline" />{t("cd.needs_adjustment")}</>, cls: "border-amber-300 text-amber-700 bg-amber-50" },
                                    ].map(opt => (
                                      <button key={String(opt.value)} type="button"
                                        onClick={() => setEditActForm(p => ({ ...p, test_outcome: opt.value, adjustment_notes: opt.value !== 'needs_adjustment' ? '' : p.adjustment_notes }))}
                                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                                          editActForm.test_outcome === opt.value ? opt.cls + ' ring-2 ring-offset-1 ring-current' : 'border-gray-200 text-gray-400 hover:bg-gray-50'
                                        }`}>
                                        {opt.label}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                {editActForm.test_outcome === 'needs_adjustment' && (
                                  <div>
                                    <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1">{t("cd.issue_label")} <span className="text-red-600 dark:text-red-400">*</span></label>
                                    <textarea value={editActForm.adjustment_notes ?? ''} rows={3}
                                      onChange={e => setEditActForm(p => ({ ...p, adjustment_notes: e.target.value }))}
                                      placeholder={t("cd.ph_correction")}
                                      className="w-full text-sm border border-amber-200 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-amber-200 resize-none bg-white" />
                                  </div>
                                )}
                                <div>
                                  <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1">
                                    {t("cd.req_coverage")} — {editActForm.coverage_pct ?? 100}%
                                  </label>
                                  <input type="range" min="0" max="100" step="5"
                                    value={editActForm.coverage_pct ?? 100}
                                    onChange={e => setEditActForm(p => ({ ...p, coverage_pct: Number(e.target.value) }))}
                                    className="w-full accent-blue-600" />
                                  <div className="flex justify-between text-[9px] text-gray-400 mt-0.5">
                                    <span>{t("cd.not_covered")}</span>
                                    <span>{t("cd.fully_covered")}</span>
                                  </div>
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                      <div className="flex items-center justify-between pt-1 border-t border-blue-100">
                        <button onClick={() => { if(window.confirm(act.activity_type === "sub_case" ? t("cd.confirm_remove_subcase") : t("cd.confirm_delete_act"))) deleteActivity(act.id); }}
                          className="text-xs text-red-600 dark:text-red-400 hover:text-red-600">
                          {act.activity_type === "sub_case" ? t("cd.remove_link") : t("cd.delete_act")}
                        </button>
                        <div className="flex gap-2">
                          <button onClick={() => setEditingActId(null)} className="text-sm text-gray-500 px-3 py-1.5">{t("action.cancel")}</button>
                          <button onClick={() => handleSaveEdit(act.id)} disabled={savingAct}
                            className={`px-4 py-1.5 text-white text-sm font-semibold rounded-xl disabled:opacity-50 ${act.activity_type === "sub_case" ? "bg-violet-600 hover:bg-violet-700" : "bg-[#1A4B8C] hover:bg-blue-900"}`}>
                            {savingAct ? t("state.saving") : t("action.save")}
                          </button>
                        </div>
                      </div>
                    </div>
                  );

                  // ── Sub-case activity row ────────────────────────────
                  if (act.activity_type === "sub_case") {
                    const subPct   = act.sub_progress ?? 0;
                    const subHours = act.sub_hours_used ?? 0;
                    const scAdh    = activityAdherence({ ...act, progress_pct: subPct });
                    const scAdhInfo = scAdh ? ADHERENCE[scAdh] : null;
                    return (
                      <div key={act.id} className={`border rounded-xl overflow-hidden transition-colors ${selectedActIds.has(act.id) ? 'border-red-300 bg-red-50' : 'border-violet-200'}`}>
                        <div className="flex items-center gap-3 px-4 py-3 bg-white hover:bg-violet-50">
                          {canBulkDeleteActs && (
                            <button onClick={e => { e.stopPropagation(); setSelectedActIds(prev => { const n = new Set(prev); n.has(act.id) ? n.delete(act.id) : n.add(act.id); return n; }); }}
                              className={`flex-shrink-0 w-3.5 h-3.5 rounded border-2 flex items-center justify-center transition-colors ${selectedActIds.has(act.id) ? 'bg-red-500 border-red-500' : 'border-gray-300 hover:border-red-400'}`}>
                              {selectedActIds.has(act.id) && <Check size={8} className="text-white" />}
                            </button>
                          )}
                          <span className="text-xs font-bold text-gray-400 w-6 flex-shrink-0 text-center">#{act.task_no}</span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full flex-shrink-0 bg-violet-100 text-violet-700 flex items-center gap-1">
                            <Link2 size={9} /> {t("case.badge_subcase")}
                          </span>
                          {/* Title — click to open sub-case */}
                          <div className="flex-1 min-w-0 cursor-pointer"
                            onClick={() => { if (act.linked_case) { setSelectedSubCase(act.linked_case); setActiveTab("subcases"); } }}>
                            <div className="flex items-center gap-1">
                              <p className="text-sm font-semibold text-gray-800 truncate">{act.title}</p>
                              <ExternalLink size={11} className="text-violet-600 dark:text-violet-400 flex-shrink-0" />
                            </div>
                            {act.linked_case?.status && (
                              <p className="text-xs text-gray-400 mt-0.5">
                                {STATUS_LABEL_KEYS[act.linked_case.status] ? t(STATUS_LABEL_KEYS[act.linked_case.status]) : cap(fmt(act.linked_case.status))}
                              </p>
                            )}
                          </div>
                          {/* Progress (derived from linked case) */}
                          <div className="w-28 flex-shrink-0">
                            <div className="flex items-center justify-between text-xs mb-1">
                              <span className="text-violet-600 font-semibold">{subPct}%</span>
                              <span className="text-gray-400 font-mono">{subHours.toFixed(1)}h / {act.est_hours ?? 0}h</span>
                            </div>
                            <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                              <div className={`h-full rounded-full transition-all ${subPct === 100 ? "bg-emerald-500" : "bg-violet-500"}`}
                                style={{ width: `${subPct}%` }} />
                            </div>
                          </div>
                          {act.end_date_plan && (
                            <span className="text-xs text-gray-400 flex-shrink-0 hidden sm:block">
                              {act.start_date_plan ? `${act.start_date_plan} → ` : "→ "}{act.end_date_plan}
                            </span>
                          )}
                          {scAdhInfo && (
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full flex-shrink-0 ${scAdhInfo.cls}`}>
                              {scAdhInfo.label}
                            </span>
                          )}
                          <div className="flex items-center gap-1 flex-shrink-0">
                            {canManage && (
                              <button
                                onClick={() => { setEditingActId(act.id); setEditActForm({ est_hours: act.est_hours, start_date_plan: act.start_date_plan ?? "", end_date_plan: act.end_date_plan ?? "" }); }}
                                className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100"
                                title={t("cd.edit_dates_tooltip")}>
                                <Pencil size={13} />
                              </button>
                            )}
                            <button onClick={() => setExpandedActId(expandedActId === act.id ? null : act.id)}
                              className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100">
                              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            </button>
                          </div>
                        </div>
                        {/* Expanded: sub-case summary */}
                        {isExpanded && (
                          <div className="border-t border-violet-100 bg-violet-50 px-4 py-3 space-y-2">
                            <div className="flex items-center gap-4 text-xs text-gray-500">
                              <span>{t("label.logged_subcase")} <strong className="text-gray-700">{subHours.toFixed(1)}h</strong></span>
                              <span>{t("label.progress_colon")} <strong className="text-violet-700">{subPct}%</strong></span>
                              {act.linked_case?.status && (
                                <span>{t("label.status_colon")} <strong className="text-gray-700">{STATUS_LABEL_KEYS[act.linked_case.status] ? t(STATUS_LABEL_KEYS[act.linked_case.status]) : cap(fmt(act.linked_case.status))}</strong></span>
                              )}
                            </div>
                            <p className="text-[10px] text-violet-600">
                              {t("cd.subcase_readonly")}
                            </p>
                            {canManage && (
                              <button
                                onClick={() => { if(window.confirm(t("cd.confirm_remove_subcase"))) deleteActivity(act.id); }}
                                className="text-xs text-red-600 dark:text-red-400 hover:text-red-600 mt-1">
                                {t("cd.remove_link")}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  }

                  // ── Regular task row ─────────────────────────────────
                  return (
                    <div key={act.id} className={`border rounded-xl overflow-hidden transition-colors ${selectedActIds.has(act.id) ? 'border-red-300 bg-red-50' : 'border-gray-200'}`}>
                      {/* Main row */}
                      <div className="flex items-center gap-3 px-4 py-3 bg-white hover:bg-gray-50">
                        {/* Bulk-select checkbox */}
                        {canManage && (
                          <button onClick={e => { e.stopPropagation(); setSelectedActIds(prev => { const n = new Set(prev); n.has(act.id) ? n.delete(act.id) : n.add(act.id); return n; }); }}
                            className={`flex-shrink-0 w-3.5 h-3.5 rounded border-2 flex items-center justify-center transition-colors ${selectedActIds.has(act.id) ? 'bg-red-500 border-red-500' : 'border-gray-300 hover:border-red-400'}`}>
                            {selectedActIds.has(act.id) && <Check size={8} className="text-white" />}
                          </button>
                        )}
                        {/* Task # */}
                        <span className="text-xs font-bold text-gray-400 w-6 flex-shrink-0 text-center">#{act.task_no}</span>
                        {/* Status chip */}
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full flex-shrink-0 ${statusColor(act.status)}`}>
                          {statusLabel(act.status)}
                        </span>
                        {/* Title */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-sm font-semibold text-gray-800 truncate">{act.title}</p>
                            {/* Predecessor waiting indicator */}
                            {(act.predecessor_ids ?? []).length > 0 && (() => {
                              const blocked = (act.predecessor_ids ?? []).some(pid => actEffectivePct(actById.get(pid) ?? {}) < 100);
                              return blocked ? (
                                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 flex-shrink-0">⏳ {t("cd.pred_waiting")}</span>
                              ) : (
                                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 flex-shrink-0"><Check size={9} className="mr-0.5 inline" />{t("cd.pred_ready")}</span>
                              );
                            })()}
                            {/* Phase lock */}
                            {(() => {
                              const phaseDef = resolvedPhases.find(p => p.key === act.phase);
                              return phaseDef?.required_status && caseData.status !== phaseDef.required_status ? (
                                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-600 border border-amber-200 flex-shrink-0"><Lock size={9} className="mr-0.5 inline" />{phaseDef.labelKey ? t(phaseDef.labelKey) : phaseDef.label}</span>
                              ) : null;
                            })()}
                            {/* Test run by the customer: no hours, only its result */}
                            {act.basis_task && (
                              <span title={act.customer_run
                                  ? (lang === 'es' ? 'Actividad Basis que hace otro equipo: no facturable, sin horas y fuera de nuestro pendiente; solo la verificamos y registramos el resultado' : 'Basis activity done by another team: not billable, no hours and not part of our pending work; we only verify it and record the result')
                                  : (lang === 'es' ? 'Actividad Basis que hace el equipo del proyecto (facturable)' : 'Basis activity done by the project team (billable)')}
                                className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full flex-shrink-0 border ${act.customer_run ? 'bg-violet-50 text-violet-700 border-violet-200' : 'bg-gray-50 text-gray-600 border-gray-200'}`}>
                                {act.customer_run
                                  ? (lang === 'es' ? `Basis ${basisExec === 'partner' ? 'de terceros' : 'del cliente'} · solo verificamos · sin horas` : `${basisExec === 'partner' ? "Third-party" : "Customer's"} Basis · we only verify · no hours`)
                                  : 'Basis'}
                              </span>
                            )}
                            {act.customer_run && !act.basis_task && (
                              <span title={lang === 'es' ? 'La ejecuta el cliente: sin horas, solo se registra el resultado' : 'Run by the customer: no hours, only its result is recorded'}
                                className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 flex-shrink-0">{lang === 'es' ? 'Prueba del cliente · sin horas' : 'Customer test · no hours'}</span>
                            )}
                            {/* Test outcome badge */}
                            {act.test_outcome === 'passed' && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 flex-shrink-0"><Check size={9} className="mr-0.5 inline" />{act.basis_task ? (lang === 'es' ? 'Verificada' : 'Verified') : t("cd.passed")}</span>
                            )}
                            {act.test_outcome === 'needs_adjustment' && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 flex-shrink-0"><AlertTriangle size={9} className="mr-0.5 inline" />{t("cd.needs_adj_short")}</span>
                            )}
                          </div>
                          {act.description && <p className="text-xs text-gray-400 truncate mt-0.5">{act.description}</p>}
                          {/* Predecessor chips */}
                          {(act.predecessor_ids ?? []).length > 0 && (
                            <div className="flex gap-1 flex-wrap mt-0.5">
                              {(act.predecessor_ids ?? []).map(pid => {
                                const pred = actById.get(pid);
                                if (!pred) return null;
                                const done = actEffectivePct(pred) === 100;
                                return (
                                  <span key={pid} className={`text-[9px] px-1.5 py-0.5 rounded-full font-semibold ${done ? "bg-emerald-50 text-emerald-600" : "bg-blue-50 text-blue-600"}`}>
                                    ← #{pred.task_no}
                                  </span>
                                );
                              }).filter(Boolean)}
                            </div>
                          )}
                        </div>
                        {/* Progress bar */}
                        <div className="w-28 flex-shrink-0">
                          <div className="flex items-center justify-between text-xs mb-1">
                            <span className="text-gray-500">{dispPct}%</span>
                            {act.customer_run
                              ? <span className="text-sky-600 font-mono">{act.test_outcome ? '' : (lang === 'es' ? 'sin horas' : 'no hours')}</span>
                              : <span className="text-gray-400 font-mono">{actHours.toFixed(1)}h / {act.est_hours ?? 0}h</span>}
                          </div>
                          {act.est_hours_manual != null && Number(act.est_hours_manual) !== Number(act.est_hours) && (
                            <div className="text-[10px] text-gray-400 mb-1 text-right" title={lang === 'es' ? 'Estimación estándar (manual) → con Arena' : 'Standard estimate (by hand) → with Arena'}>
                              <span className="line-through">{act.est_hours_manual}h</span> → <span className="text-emerald-600 font-semibold">{act.est_hours}h</span>{act.impl_mode ? ` · ${(IMPL_MODE_LABEL[lang] ?? IMPL_MODE_LABEL.en)[act.impl_mode] ?? act.impl_mode}` : ''}
                            </div>
                          )}
                          <div className="h-1.5 bg-gray-200 rounded-full overflow-hidden">
                            <div className={`h-full rounded-full transition-all ${dispPct === 100 ? "bg-emerald-500" : act.status === "blocked" ? "bg-red-400" : "bg-blue-500"}`}
                              style={{ width: `${dispPct}%` }} />
                          </div>
                        </div>
                        {/* Dates */}
                        {act.end_date_plan && (
                          <span className="text-xs text-gray-400 flex-shrink-0 hidden sm:block">
                            {act.start_date_plan ? `${act.start_date_plan} → ` : "→ "}{act.end_date_plan}
                          </span>
                        )}
                        {/* Adherence badge */}
                        {adhInfo && (
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full flex-shrink-0 ${adhInfo.cls}`}>
                            {adhInfo.label}
                          </span>
                        )}
                        {/* Actions */}
                        <div className="flex items-center gap-1 flex-shrink-0">
                          {canManage && (
                            <button onClick={() => { setEditingActId(act.id); setEditActForm({ test_outcome: null, adjustment_notes: null, coverage_pct: null, ...act }); }}
                              className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100">
                              <Pencil size={13} />
                            </button>
                          )}
                          <button onClick={() => setExpandedActId(expandedActId === act.id ? null : act.id)}
                            className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100">
                            {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          </button>
                        </div>
                      </div>
                      {/* Expanded: time ledger + detail */}
                      {isExpanded && (
                        <div className="border-t border-gray-100 bg-gray-50 px-4 py-3 space-y-3">
                          {act.detail && (
                            <p className="text-xs text-gray-600 whitespace-pre-line">{act.detail}</p>
                          )}
                          {/* Test result detail (if test phase) */}
                          {act.test_outcome && (
                            <div className={`rounded-xl p-3 space-y-1.5 text-xs ${act.test_outcome === 'passed' ? 'bg-emerald-50 border border-emerald-100' : 'bg-amber-50 border border-amber-100'}`}>
                              <p className={`font-semibold ${act.test_outcome === 'passed' ? 'text-emerald-700' : 'text-amber-700'}`}>
                                {act.test_outcome === 'passed' ? <><Check size={11} className="inline mr-1" />{t("cd.test_passed")}</> : <><AlertTriangle size={11} className="inline mr-1" />{t("cd.needs_adj")}</>}
                              </p>
                              {act.adjustment_notes && <p className="text-amber-800">{act.adjustment_notes}</p>}
                              {act.coverage_pct != null && (
                                <p className="text-gray-500">{t("cd.req_coverage")}: <span className="font-semibold text-gray-700">{act.coverage_pct}%</span></p>
                              )}
                            </div>
                          )}
                          <div>
                            <div className="flex items-center justify-between mb-2">
                              <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide">
                                Time Logged ({actHours.toFixed(1)}h{act.est_hours ? ` / ${act.est_hours}h est.` : ''})
                              </p>
                              {stageRules.can_log_time && !act.customer_run && logTimeActId !== act.id && (() => {
                                const phaseDef = resolvedPhases.find(p => p.key === act.phase);
                                const phaseIsLocked = phaseDef?.required_status && caseData.status !== phaseDef.required_status;
                                return phaseIsLocked ? (
                                  <span className="text-[9px] font-semibold text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                                    <Lock size={11} className="inline mr-1" />{t("cd.phase_locked").replace("{n}", phaseDef.required_status.replace(/_/g, " "))}
                                  </span>
                                ) : (
                                  <button
                                    onClick={() => { setLogTimeActId(act.id); setTimeForm({ date: new Date().toISOString().slice(0,10), hours: 1, description: '', is_billable: true, activity_id: act.id }); }}
                                    className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-blue-600 border border-blue-200 rounded-lg hover:bg-blue-50">
                                    <Clock size={10} /> {t("time.log")}
                                  </button>
                                );
                              })()}
                            </div>

                            {/* Inline time-log form */}
                            {logTimeActId === act.id && (
                              <div className="bg-white border border-blue-200 rounded-xl p-3 space-y-2 mb-2">
                                <div className="flex gap-2">
                                  <div className="flex-1">
                                    <label className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide block mb-1">{t("label.date")}</label>
                                    <input type="date" value={timeForm.date}
                                      onChange={e => setTimeForm(p => ({ ...p, date: e.target.value }))}
                                      className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400" />
                                  </div>
                                  <div className="w-20">
                                    <label className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide block mb-1">{t("label.hours")}</label>
                                    <input type="number" min="0.25" step="0.25" value={timeForm.hours}
                                      onChange={e => setTimeForm(p => ({ ...p, hours: e.target.value }))}
                                      className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400" />
                                  </div>
                                </div>
                                <TimeRangeFields small lang={lang} start={timeForm.start_time} end={timeForm.end_time}
                                  onChange={r => setTimeForm(p => ({ ...p, start_time: r.start_time, end_time: r.end_time, ...(r.hours ? { hours: r.hours } : {}) }))} />
                                <div>
                                  <label className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide block mb-1">{t("label.description")} *</label>
                                  <input type="text" value={timeForm.description} placeholder={t("cd.ph_work_done")}
                                    onChange={e => setTimeForm(p => ({ ...p, description: e.target.value }))}
                                    className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400" />
                                </div>
                                <div className="flex items-center justify-between">
                                  <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer">
                                    <input type="checkbox" checked={timeForm.is_billable}
                                      onChange={e => setTimeForm(p => ({ ...p, is_billable: e.target.checked }))}
                                      className="accent-blue-600" />
                                    {t("label.billable")}
                                  </label>
                                  <div className="flex gap-2">
                                    <button onClick={() => setLogTimeActId(null)}
                                      className="px-2.5 py-1 text-xs border border-gray-200 text-gray-500 rounded-lg hover:bg-gray-50">
                                      {t("action.cancel")}
                                    </button>
                                    <button
                                      disabled={savingTime || !timeForm.hours || !timeForm.description.trim()}
                                      onClick={async () => {
                                        setSavingTime(true);
                                        try {
                                          await addTimeEntry({ ...timeForm, case_id: caseData.id, hours: Number(timeForm.hours), start_time: timeForm.start_time || null, end_time: timeForm.end_time || null });
                                          if (act.status === 'pending') await updateActivity(act.id, { status: 'in_progress' });
                                          setLogTimeActId(null);
                                        } catch (e) { alert(e.message); }
                                        setSavingTime(false);
                                      }}
                                      className="px-2.5 py-1 text-xs bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-40">
                                      {savingTime ? t("state.saving") : t("action.save")}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )}

                            {actEntries.length === 0 ? (
                              <p className="text-xs text-gray-400 italic">{t("cd.no_act_time")}</p>
                            ) : (
                              <div className="space-y-1">
                                {actEntries.map(e => (
                                  <div key={e.id} className="flex items-center gap-3 text-xs">
                                    <span className="text-gray-400 w-20 flex-shrink-0">{fmtDate(e.date)}</span>
                                    <span className="font-medium text-gray-700">{e.consultant?.full_name ?? "—"}</span>
                                    <span className="text-blue-700 font-semibold">{e.hours}h</span>
                                    {e.is_billable && <span className="text-green-600 text-[10px] font-bold">{t("label.billable")}</span>}
                                    <span className="text-gray-500 truncate flex-1">{e.description}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                </div>
              </div>
              );
            })}
              </div>
            )}
            </>
            )}

            {/* Add / Import buttons */}
            {canManage && !showActForm && !showImportAct && (
              <div className="flex gap-2">
                <button onClick={() => setShowActForm(true)}
                  className="flex-1 py-3 border-2 border-dashed border-gray-200 rounded-xl text-sm text-gray-400 hover:border-blue-300 hover:text-blue-600 transition-colors flex items-center justify-center gap-2">
                  <ListChecks size={14} /> {t("case.add_activity")}
                </button>
                <button onClick={() => { setShowImportAct(true); setExtractedActs([]); setImportDocId(null); setImportDocFile(null); }}
                  className="flex-1 py-3 border-2 border-dashed border-violet-200 rounded-xl text-sm text-violet-600 dark:text-violet-400 hover:border-violet-400 hover:text-violet-600 transition-colors flex items-center justify-center gap-2">
                  <Upload size={14} /> {t("case.import_from_doc")}
                </button>
              </div>
            )}

            {/* Import from document panel */}
            {canManage && showImportAct && (() => {
              const resetImport = () => { setShowImportAct(false); setExtractedActs([]); setImportDocId(null); setImportDocFile(null); setImportResult(null); setImportStep('select'); };
              return (
                <div className="bg-violet-50 border border-violet-200 rounded-xl p-4 space-y-4">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-violet-700 uppercase tracking-wide">{t("case.import_title")}</p>
                    <button onClick={resetImport} className="text-gray-400 hover:text-gray-600"><X size={13} /></button>
                  </div>

                  {/* Step: select document */}
                  {importStep === 'select' && !extractingActs && (
                    <div className="space-y-3">
                      {documents.length > 0 && (
                        <div>
                          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1.5">{t("case.select_doc")}</label>
                          <div className="space-y-1 max-h-40 overflow-y-auto">
                            {documents.map(doc => (
                              <label key={doc.id} className={`flex items-center gap-2.5 px-3 py-2 rounded-lg cursor-pointer border transition-colors ${importDocId === doc.id ? 'border-violet-400 bg-violet-100' : 'border-gray-200 bg-white hover:border-violet-200'}`}>
                                <input type="radio" name="importDoc" className="accent-violet-600"
                                  checked={importDocId === doc.id}
                                  onChange={() => { setImportDocId(doc.id); setImportDocFile(null); }} />
                                <Paperclip size={12} className="text-gray-400 flex-shrink-0" />
                                <span className="text-sm text-gray-700 truncate">{doc.file_name}</span>
                                <span className="text-xs text-gray-400 flex-shrink-0">{doc.file_size_kb}kb</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      )}
                      {documents.length > 0 && (
                        <div className="flex items-center gap-2 text-xs text-gray-400">
                          <div className="flex-1 border-t border-gray-200" />{t("case.upload_new")}<div className="flex-1 border-t border-gray-200" />
                        </div>
                      )}
                      <div>
                        {!importDocFile ? (
                          <button onClick={() => importActFileRef.current?.click()}
                            className="w-full py-3 border-2 border-dashed border-violet-200 rounded-xl text-sm text-violet-500 hover:border-violet-400 hover:bg-violet-50 transition-colors flex items-center justify-center gap-2">
                            <Upload size={14} /> {t("case.upload_types")}
                          </button>
                        ) : (
                          <div className="flex items-center gap-2 px-3 py-2 bg-white border border-violet-300 rounded-xl">
                            <Paperclip size={13} className="text-violet-500 flex-shrink-0" />
                            <span className="text-sm text-gray-700 truncate flex-1">{importDocFile.name}</span>
                            <button onClick={() => setImportDocFile(null)} className="text-gray-400 hover:text-red-500 text-xs"><X size={13} /></button>
                          </div>
                        )}
                        <input type="file" ref={importActFileRef} className="hidden"
                          accept=".pdf,.txt,.md,.csv"
                          onChange={e => { const f = e.target.files?.[0]; if (f) { setImportDocFile(f); setImportDocId(null); } e.target.value = ''; }} />
                      </div>
                      <button onClick={extractActivitiesFromDoc}
                        disabled={!importDocId && !importDocFile}
                        className="w-full py-2.5 bg-violet-600 text-white text-sm font-semibold rounded-xl hover:bg-violet-700 disabled:opacity-40 flex items-center justify-center gap-2">
                        <Sparkles size={14} /> {t("case.extract_ai")}
                      </button>
                    </div>
                  )}

                  {/* Step: extracting */}
                  {extractingActs && (
                    <div className="flex items-center justify-center py-8 gap-2 text-violet-500">
                      <Spinner /><span className="text-sm">{t("case.extracting")}</span>
                    </div>
                  )}

                  {/* Step: preview extracted list */}
                  {importStep === 'preview' && extractedActs.length > 0 && !extractingActs && !importingActs && !importResult && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-semibold text-gray-700">
                          {t(extractedActs.length === 1 ? "case.found_act_one" : "case.found_acts_many").replace("{n}", extractedActs.length).replace("{selected}", extractedActs.filter(a => a._selected).length)}
                        </p>
                        <div className="flex gap-2">
                          <button onClick={() => setExtractedActs(p => p.map(a => ({ ...a, _selected: true })))} className="text-xs text-violet-600 underline">{t("case.import_all")}</button>
                          <button onClick={() => setExtractedActs(p => p.map(a => ({ ...a, _selected: false })))} className="text-xs text-gray-400 underline">{t("case.import_none")}</button>
                        </div>
                      </div>
                      <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                        {extractedActs.map((a, i) => (
                          <label key={a._id} className={`flex items-start gap-2.5 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors ${a._selected ? 'border-violet-300 bg-violet-50' : 'border-gray-200 bg-white opacity-60'}`}>
                            <input type="checkbox" className="accent-violet-600 mt-0.5 flex-shrink-0"
                              checked={a._selected}
                              onChange={e => setExtractedActs(p => p.map((x, j) => j === i ? { ...x, _selected: e.target.checked } : x))} />
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium text-gray-800">{a.title}</p>
                              {a.description && <p className="text-xs text-gray-500 mt-0.5 truncate">{a.description}</p>}
                              <div className="flex gap-3 mt-1 text-[10px] text-gray-400">
                                {a.est_hours ? <span>{a.est_hours}h</span> : null}
                                {a.start_date_plan && <span>{t("label.from_date")} {a.start_date_plan}</span>}
                                {a.end_date_plan && <span>{t("label.to")} {a.end_date_plan}</span>}
                              </div>
                            </div>
                          </label>
                        ))}
                      </div>
                      <div className="flex gap-2 pt-1">
                        <button onClick={() => { setExtractedActs([]); setImportStep('select'); }}
                          className="px-4 py-2 text-sm border border-gray-200 text-gray-500 rounded-xl hover:bg-gray-50">
                          {t("action.back")}
                        </button>
                        <button onClick={importSelectedActivities}
                          disabled={extractedActs.filter(a => a._selected).length === 0}
                          className="flex-1 py-2 bg-violet-600 text-white text-sm font-semibold rounded-xl hover:bg-violet-700 disabled:opacity-40 flex items-center justify-center gap-2">
                          {(n => t(n === 1 ? "action.import_one" : "action.import_many").replace("{n}", n))(extractedActs.filter(a => a._selected).length)}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Importing spinner */}
                  {importingActs && (
                    <div className="flex items-center justify-center py-8 gap-2 text-violet-500">
                      <Spinner /><span className="text-sm">{t("case.adding_activities")}</span>
                    </div>
                  )}

                  {/* Step: result */}
                  {importStep === 'done' && importResult && !importingActs && (
                    <div className="space-y-3">
                      {importResult.error ? (
                        <div className="bg-red-50 border border-red-200 rounded-xl p-4">
                          <p className="text-sm font-semibold text-red-700 mb-1">{t("case.import_failed")}</p>
                          <p className="text-xs text-red-600 font-mono break-all">{importResult.error}</p>
                        </div>
                      ) : (
                        <div className="bg-green-50 border border-green-200 rounded-xl p-4 text-center">
                          <p className="text-sm font-semibold text-green-700">
                            <><Check size={13} className="mr-1 inline" />{t(importResult.count === 1 ? "case.import_act_added" : "case.import_acts_added").replace("{n}", importResult.count)}</>
                          </p>
                          <p className="text-xs text-green-600 mt-1">{t("case.import_scroll_hint")}</p>
                        </div>
                      )}
                      <div className="flex gap-2">
                        {importResult?.error && (
                          <button onClick={() => { setImportResult(null); setImportStep('preview'); }}
                            className="flex-1 py-2 text-sm border border-violet-200 text-violet-600 rounded-xl hover:bg-violet-50">
                            {t("case.try_again")}
                          </button>
                        )}
                        <button onClick={resetImport}
                          className="flex-1 py-2 text-sm bg-gray-100 text-gray-600 rounded-xl hover:bg-gray-200">
                          {importResult?.error ? t("action.cancel") : t("action.close")}
                        </button>
                        {!importResult?.error && (
                          <button onClick={() => { setImportResult(null); setExtractedActs([]); setImportStep('select'); setImportDocId(null); setImportDocFile(null); }}
                            className="flex-1 py-2 text-sm bg-violet-600 text-white font-semibold rounded-xl hover:bg-violet-700">
                            {t("case.import_more")}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        );
      })()}

                    {/* Time tab — the case's time_entries (the same hours the counter and the progress use) */}
                    {tab.id === "time" && (
        <TimeLogPanel caseId={caseData.id} auth={auth} entries={timeEntries} activities={allActivities ?? []}
          onAdd={addTimeEntry} onChanged={refetchTimeEntries} />
      )}
                    {tab.id === "costs" && perms.can("view_case_costs") && (
        <CaseCostsTab caseData={caseData} activities={activities} settings={cdSettings} lang={lang} auth={auth} />
      )}

                    {/* Lifecycle Tab */}
                    {/* Spec Tab */}
                    {tab.id === "spec" && (
        <SpecificationTab caseData={caseData} auth={auth} documents={documents} addDocument={addDocument} deleteDocument={deleteDocument} refetchDocuments={refetchDocuments} onUpdate={onUpdate} stageCommits={!!currentStage?.rules?.commits_service} commitConfigured={(lifecycleStages ?? []).some(st => st.rules?.commits_service)} />
      )}

                    {tab.id === "process" && canSeeImplTab && !auth.isClient && (
        <ProcessBlueprintTab caseData={caseData} auth={auth} lang={lang} model={analysisModel} />
      )}

                    {tab.id === "implementation" && canSeeImplTab && (
        <SapImplementationTab caseData={caseData} auth={auth} activities={activities} updateActivity={updateActivity} />
      )}

                    {tab.id === "transport" && canSeeTransportTab && (
        <TransportTab caseData={caseData} auth={auth} />
      )}

                    {tab.id === "lifecycle" && perms.can("view_lifecycle") && (() => {
        if (!lcResolved) return <div className="flex justify-center py-10"><Spinner /></div>;
        const noDefault = !caseData.case_lifecycle && !parentCaseLifecycle?.preset && !projectLifecycle?.preset && !clientLifecycle?.preset && !ssCtxCD.settings?.["default_lifecycle_config"]?.case?.preset;
        if (noDefault) return (
          <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800">
            <AlertTriangle size={18} className="shrink-0 mt-0.5 text-amber-500" />
            <div>
              <p className="font-semibold">{t("case.lifecycle_no_default_title") || "Default lifecycle not configured"}</p>
              <p className="text-amber-700 mt-0.5">{t("case.lifecycle_no_default_msg") || "No default lifecycle has been set. Go to System Settings → Lifecycle to configure a default."}</p>
            </div>
          </div>
        );
        const sysLcDefault = ssCtxCD.settings?.["default_lifecycle_config"];
        const sysCaseDefault = sysLcDefault?.case?.preset;
        const caseOverrideAllowed = !caseData.client_id ? true : (clientLifecycle?.allow_case_override ?? sysLcDefault?.case?.allow_override ?? true);
        const tmplList = lifecycleChoices(caseLcTemplates, lcMode);
        const inheritedPreset = caseData.case_lifecycle?.preset ?? parentCaseLifecycle?.preset ?? projectLifecycle?.preset ?? clientLifecycle?.preset ?? sysCaseDefault;
        const previewStages = getCaseTmplStages(lcMode, sysCaseDefault);
        const previewActive = previewStages.filter(s => !s.is_terminal);
        const previewTerminal = previewStages.filter(s => s.is_terminal);
        const inheritedStages = getCaseTmplStages(inheritedPreset);
        return (
          <div className="space-y-5">
            <div className="flex items-center flex-wrap gap-2 text-xs text-gray-500">
              <span className="font-semibold text-gray-700">{t("case.lifecycle_source")}</span>
              {caseData.case_lifecycle
                ? <span className="px-2 py-0.5 bg-blue-100 text-blue-700 rounded-full font-semibold">{t("case.lc_this_case")}</span>
                : parentCaseLifecycle
                ? <span className="px-2 py-0.5 bg-sky-100 text-sky-700 rounded-full font-semibold">{t("case.lc_parent")}</span>
                : projectLifecycle
                ? <span className="px-2 py-0.5 bg-indigo-100 text-indigo-700 rounded-full font-semibold">{t("case.lc_project")}</span>
                : clientLifecycle
                ? <span className="px-2 py-0.5 bg-violet-100 text-violet-700 rounded-full font-semibold">{t("case.lc_company")}</span>
                : <span className="px-2 py-0.5 bg-gray-100 text-gray-500 rounded-full font-semibold">{t("case.lc_default")}</span>}
              {!caseOverrideAllowed && !auth.isAdmin && (
                <span className="px-2 py-0.5 bg-amber-100 text-amber-700 rounded-full font-semibold"><Lock size={10} className="mr-0.5 inline" />{t("case.override_locked")}</span>
              )}
            </div>

            {perms.can("edit_lifecycle") && !caseOverrideAllowed && !auth.isAdmin && (
              <div className="bg-amber-50 border border-amber-100 rounded-xl p-4 text-sm text-amber-700">
                {t("case.lifecycle_lock_msg")}
              </div>
            )}

            {perms.can("edit_lifecycle") && (caseOverrideAllowed || auth.isAdmin) && (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {tmplList.map(tmpl => {
                    const isSelected = lcMode === tmpl.key;
                    const active = tmpl.stages.filter(s => !s.is_terminal);
                    const isBuiltin = ["short","standard","full"].includes(tmpl.key);
                    return (
                      <button key={tmpl.key} onClick={() => setLcMode(tmpl.key)}
                        className={`text-left p-3 rounded-xl border-2 transition-all ${
                          isSelected ? "border-[#1A4B8C] bg-blue-50" : "border-gray-200 bg-white hover:border-blue-200"}`}>
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-semibold text-sm text-gray-900">{isBuiltin ? t(`lc.preset_${tmpl.key}_name`) : tmpl.name}</span>
                          {tmpl.is_active === false && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-red-100 text-red-700">{lang === "es" ? "Desactivado" : "Deactivated"}</span>}
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-500">{isBuiltin ? t(`lc.preset_${tmpl.key}_subtitle`) : (tmpl.subtitle ?? "")}</span>
                        </div>
                        <div className="flex flex-wrap gap-1 mt-2">
                          {active.map((s, i) => (
                            <span key={s.key} className="flex items-center gap-1">
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full"
                                style={{ backgroundColor: s.color + "22", color: s.color }}>{s.label}</span>
                              {i < active.length - 1 && <span className="text-gray-300 text-[10px]">›</span>}
                            </span>
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {lcMode !== (caseData.case_lifecycle?.preset ?? parentCaseLifecycle?.preset ?? projectLifecycle?.preset ?? clientLifecycle?.preset ?? sysCaseDefault) && (
                  <LifecycleFlowDiagram stages={previewStages} currentStatus={null} />
                )}

                <div className="bg-white rounded-xl border border-gray-100 p-4 space-y-2">
                  <p className="text-sm font-semibold text-gray-700">{t("case.reopen_target_label")}</p>
                  <p className="text-xs text-gray-400">{t("case.reopen_target_desc")}</p>
                  <select value={reopenTo} onChange={e => setReopenTo(e.target.value)}
                    className="w-full text-sm border border-gray-200 rounded-xl px-3 py-2 bg-white focus:outline-none focus:border-blue-400">
                    {previewActive.map(s => (
                      <option key={s.key} value={s.key}>{s.label}</option>
                    ))}
                  </select>
                </div>

                <div className="flex justify-end pt-2 border-t border-gray-100">
                  <button onClick={handleSaveCaseLc} disabled={savingLc}
                    className="px-4 py-2 bg-[#1A4B8C] text-white text-sm font-semibold rounded-xl hover:bg-blue-900 disabled:opacity-50">
                    {savingLc ? t("state.saving") : t("case.save_lifecycle")}
                  </button>
                </div>
              </>
            )}

            {!perms.can("edit_lifecycle") && (
              <LifecycleFlowDiagram stages={inheritedStages} currentStatus={caseData.status} />
            )}
          </div>
        );
      })()}

                    {tab.id === "audit_log" && perms.can("view_audit_log") && (
                      <CaseAuditLog caseId={caseData.id} />
                    )}
                        </div>
                      ) : (
                        <div style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center' }}>
                          <Spinner />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Footer pill bar */}
            <div style={{ marginTop:10, background:'var(--t-pill-bar)', borderRadius:12, border:'1px solid var(--t-border)', padding:'10px 14px', display:'flex', gap:6, overflowX:'auto', scrollbarWidth:'none' }}>
              {tabs.map((tab, i) => {
                const Icon = tab.icon;
                const isActive = tab.id === activeTab;
                const st = tabStatus[tab.id];
                return (
                  <button key={tab.id} onClick={() => scrollTo(i)}
                    style={{ flexShrink:0, display:'flex', alignItems:'center', gap:4, padding:'5px 10px', borderRadius:99, border:`1.5px solid ${isActive?'var(--t-pill-act-border)': st==="complete"?'var(--t-done-border)':'var(--t-pill-inactive-bdr)'}`, background:isActive?'var(--t-pill-act-bg)': st==="complete"?'var(--t-done-bg)':'var(--t-pill-inactive-bg)', color:isActive?'var(--t-pill-act-color)': st==="complete"?'var(--t-done-color)':'var(--t-text2)', fontSize:12, fontWeight:600, cursor:'pointer', whiteSpace:'nowrap', transition:'all .15s' }}>
                    {st === "complete" && !isActive
                      ? <div style={{width:13,height:13,borderRadius:'50%',background:'#22C55E',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}><Check size={8} color="white" strokeWidth={3}/></div>
                      : <Icon size={11}/>
                    }
                    <span>{tab.label}</span>
                    {tab.count !== null && <span style={{fontSize:10,padding:'1px 5px',borderRadius:99,background:isActive?'rgba(255,255,255,.2)': st==="complete"?'var(--t-done-bg)':'var(--t-badge-inact-bg)',color:isActive?'rgba(255,255,255,.7)': st==="complete"?'var(--t-done-color)':'var(--t-badge-inact-color)'}}>{tab.count}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}

      {showEditWizard && (
        <div className="fixed top-0 bottom-0 right-0 left-0 md:left-64 z-50 overflow-y-auto p-6" style={{background:'var(--ad-bg,#EAF4FD)'}}>
          <CreateCaseWizard
            auth={auth}
            initialData={caseData}
            onSave={async (payload) => { await onUpdate(caseData.id, payload); }}
            onComplete={() => setShowEditWizard(false)}
            onCancel={() => setShowEditWizard(false)}
          />
        </div>
      )}
      {showDevPlanModal && (
        <GenerationProfileModal
          title={t("gen.modal_title")}
          outputMode={devPlanOutputMode}
          onOutputModeChange={setDevPlanOutputMode}
          onConfirm={(profileKey, resolvedProfile, om) => { setShowDevPlanModal(false); generateDevelopmentPlan(resolvedProfile, om ?? devPlanOutputMode); }}
          onClose={() => setShowDevPlanModal(false)}
        />
      )}
      {ratingModal && (
        <RatingModal
          caseId={ratingModal.caseId}
          caseTitle={ratingModal.caseTitle}
          rateeId={ratingModal.rateeId}
          rateeName={ratingModal.rateeName}
          rateeRole={ratingModal.rateeRole}
          raterRole={ratingModal.raterRole}
          onClose={() => setRatingModal(null)}
          onSubmitted={() => setRatingModal(null)}
        />
      )}
      {clientRatingModal && (
        <ClientRatingModal
          isOpen={true}
          caseId={clientRatingModal.caseId}
          caseTitle={clientRatingModal.caseTitle}
          clientId={clientRatingModal.clientId}
          clientName={clientRatingModal.clientName}
          onClose={() => setClientRatingModal(null)}
        />
      )}

      {/* Transition Gate Modal */}
      {gateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md">
            {/* Header */}
            <div className="flex items-center gap-3 px-6 py-4 border-b border-gray-100">
              <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
                style={{ backgroundColor: (gateModal.toColor ?? "#6366f1") + "20" }}>
                <Lock size={16} style={{ color: gateModal.toColor ?? "#6366f1" }} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-gray-900">
                  Moving to <span style={{ color: gateModal.toColor ?? "#6366f1" }}>{gateModal.toLabel}</span>
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {gateModal.blockers.length > 0
                    ? "Some requirements must be completed before this transition."
                    : "Some items are recommended before this transition."}
                </p>
              </div>
            </div>

            <div className="px-6 py-4 space-y-4 max-h-80 overflow-y-auto">
              {/* Blockers */}
              {gateModal.blockers.length > 0 && (
                <div>
                  <p className="text-[10px] font-bold text-red-600 uppercase tracking-wide mb-2">
                    Required — must complete before proceeding
                  </p>
                  <div className="space-y-2">
                    {gateModal.blockers.map(b => (
                      <div key={b.key} className="flex items-start gap-2.5 p-3 bg-red-50 border border-red-100 rounded-xl">
                        <XCircle size={14} className="text-red-500 flex-shrink-0 mt-0.5" />
                        <div>
                          <p className="text-xs font-semibold text-red-800">{b.label}</p>
                          <p className="text-[10px] text-red-600 mt-0.5">{b.fixHint}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Warnings */}
              {gateModal.warnings.length > 0 && (
                <div>
                  <p className="text-[10px] font-bold text-orange-600 uppercase tracking-wide mb-2">
                    Recommended — you can still proceed
                  </p>
                  <div className="space-y-2">
                    {gateModal.warnings.map(w => (
                      <div key={w.key} className="flex items-start gap-2.5 p-3 bg-orange-50 border border-orange-100 rounded-xl">
                        <AlertTriangle size={14} className="text-orange-500 flex-shrink-0 mt-0.5" />
                        <div>
                          <p className="text-xs font-semibold text-orange-800">{w.label}</p>
                          <p className="text-[10px] text-orange-600 mt-0.5">{w.fixHint}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-gray-100">
              <button onClick={() => setGateModal(null)}
                className="px-4 py-2 text-sm font-semibold text-gray-600 hover:text-gray-800 rounded-xl hover:bg-gray-100 transition-colors">
                Cancel
              </button>
              {gateModal.blockers.length === 0 && (
                <button
                  onClick={() => {
                    const { caseId, toStatus, extra } = gateModal;
                    setGateModal(null);
                    onStatusChange(caseId, toStatus, extra);
                  }}
                  className="px-4 py-2 text-sm font-semibold text-white rounded-xl transition-colors"
                  style={{ backgroundColor: gateModal.toColor ?? "#6366f1" }}>
                  Proceed anyway
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {showSaveAsTemplate && (
        <SaveCaseAsTemplateModal caseData={caseData} onClose={() => setShowSaveAsTemplate(false)} />
      )}

      {/* ── Approval Gate Modal ── */}
      {approvalModal && (
        <div className="fixed inset-0 bg-black/60 z-[200] flex items-center justify-center p-4"
          onClick={e => e.target === e.currentTarget && !generatingClosure && setApprovalModal(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg">
            {/* Header */}
            <div className="flex items-start gap-3 p-6 border-b border-gray-100">
              <div className="w-10 h-10 rounded-xl bg-green-100 flex items-center justify-center flex-shrink-0">
                <BadgeCheck size={20} className="text-green-600" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="font-bold text-gray-900 text-base">{t("case.approve_modal_title")}</h3>
                <p className="text-sm text-gray-500 mt-0.5">
                  {t("case.approve_modal_body")}
                </p>
              </div>
              {!generatingClosure && (
                <button onClick={() => setApprovalModal(false)} className="text-gray-400 hover:text-gray-600">
                  <X size={18} />
                </button>
              )}
            </div>

            {/* Completion check */}
            <div className="p-6 space-y-4">
              {(() => {
                const incomplete = activities.filter(a => actEffectivePct(a) < 100);
                const allDone = incomplete.length === 0;
                const canBypass = auth.isAdmin || auth.isManager;
                return (
                  <>
                    {allDone ? (
                      <div className="flex items-center gap-3 bg-emerald-50 border border-emerald-200 rounded-xl p-4">
                        <CheckCircle2 size={18} className="text-emerald-600 flex-shrink-0" />
                        <div>
                          <p className="text-sm font-semibold text-emerald-800">{t("cd.approve_all_done").replace("{n}", activities.length)}</p>
                          <p className="text-xs text-emerald-600">{t("cd.approve_ready")}</p>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="flex items-center gap-3 bg-amber-50 border border-amber-200 rounded-xl p-4">
                          <AlertTriangle size={18} className="text-amber-600 flex-shrink-0" />
                          <div>
                            <p className="text-sm font-semibold text-amber-800">{incomplete.length} activit{incomplete.length !== 1 ? 'ies' : 'y'} not at 100%</p>
                            <p className="text-xs text-amber-600">
                              {canBypass ? t("cd.approve_bypass_can") : t("cd.approve_must_complete")}
                            </p>
                          </div>
                        </div>
                        {/* List of incomplete activities */}
                        <div className="max-h-40 overflow-y-auto space-y-1 rounded-xl border border-gray-100 p-3">
                          {incomplete.slice(0, 12).map(a => {
                            const phaseDef = DEFAULT_ACTIVITY_PHASES.find(p => p.key === a.phase);
                            return (
                              <div key={a.id} className="flex items-center gap-2 text-xs">
                                <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: phaseDef?.color ?? '#9ca3af' }} />
                                <span className="text-gray-500 flex-shrink-0 font-medium">{phaseDef ? (phaseDef.labelKey ? t(phaseDef.labelKey) : phaseDef.label) : t("phase.unassigned")}</span>
                                <span className="text-gray-700 truncate">{a.title}</span>
                                <span className="ml-auto font-semibold text-amber-600 flex-shrink-0">{actEffectivePct(a)}%</span>
                              </div>
                            );
                          })}
                          {incomplete.length > 12 && <p className="text-xs text-gray-400 text-center">{t("label.and_more").replace("{n}", incomplete.length - 12)}</p>}
                        </div>
                        {/* Bypass — managers/admins only */}
                        {canBypass && (
                          <div className="space-y-1.5">
                            <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block">
                              {t("case.bypass_reason")}
                            </label>
                            <textarea value={approvalBypass} onChange={e => setApprovalBypass(e.target.value)}
                              rows={2} placeholder={t("case.bypass_ph")}
                              className="w-full text-sm border border-amber-200 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-amber-100 resize-none" />
                          </div>
                        )}
                        {!canBypass && (
                          <p className="text-xs text-gray-500 text-center">{t("cd.approve_contact_mgr")}</p>
                        )}
                      </div>
                    )}

                    {/* Report sections preview */}
                    <div className="bg-gray-50 rounded-xl p-3 space-y-1.5">
                      <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-2">{t("case.closure_includes")}</p>
                      {['1. Initial Request','2. Functional Specification','3. Development Scope',
                        '4. Quality Assurance — Test Results','5. Adjustments Made',
                        '6. Final Delivered Scope','7. User Manual (AI-generated)'].map(s => (
                        <div key={s} className="flex items-center gap-2 text-xs text-gray-600">
                          <CheckCircle2 size={11} className="text-green-500 flex-shrink-0" />
                          {s}
                        </div>
                      ))}
                    </div>

                    <div className="flex justify-between gap-3 border-t border-gray-100 pt-4">
                      <button onClick={() => setApprovalModal(false)} disabled={generatingClosure}
                        className="px-4 py-2 text-sm font-semibold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 disabled:opacity-40">
                        {t("action.cancel")}
                      </button>
                      <button
                        onClick={() => {
                          const bypass = !allDone;
                          if (bypass && !approvalBypass.trim()) return;
                          generateClosureReport(bypass, approvalBypass.trim());
                        }}
                        disabled={generatingClosure || (!allDone && !(auth.isAdmin || auth.isManager)) || (!allDone && (auth.isAdmin || auth.isManager) && !approvalBypass.trim())}
                        className="flex items-center gap-2 px-6 py-2 text-sm font-semibold text-white bg-green-600 hover:bg-green-700 rounded-xl disabled:opacity-40 transition-colors">
                        {generatingClosure
                          ? <><Spinner size={13} /> {t("case.generating_report")}</>
                          : <><BadgeCheck size={14} /> {t("case.approve_report")}</>}
                      </button>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ── Adjustment Plan Preview Modal ── */}
      {adjustmentPreview && (
        <div className="fixed inset-0 bg-black/60 z-[200] flex items-center justify-center p-4"
          onClick={e => e.target === e.currentTarget && !confirmingAdjustment && setAdjustmentPreview(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl flex flex-col max-h-[90vh]">
            <div className="flex items-start gap-3 p-6 border-b border-gray-100 flex-shrink-0">
              <div className="w-10 h-10 rounded-xl bg-amber-100 flex items-center justify-center flex-shrink-0">
                <Wand2 size={18} className="text-amber-600" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="font-bold text-gray-900 text-base">{adjustmentPreview.adjLabel} {t("cd.plan_review_suffix")}</h3>
                <p className="text-sm text-gray-500 mt-0.5">
                  {t("cd.adj_plan_hint")}
                </p>
              </div>
              {!confirmingAdjustment && (
                <button onClick={() => setAdjustmentPreview(null)} className="text-gray-400 hover:text-gray-600 flex-shrink-0">
                  <X size={18} />
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-2">
              {adjustmentPreview.activities.map((act, i) => (
                <label key={i}
                  className={`flex items-start gap-3 px-4 py-3 rounded-xl border cursor-pointer transition-colors select-none ${
                    act._selected ? "border-amber-200 bg-amber-50" : "border-gray-100 bg-gray-50 opacity-60"
                  }`}>
                  <input type="checkbox" checked={act._selected}
                    onChange={() => setAdjustmentPreview(prev => ({
                      ...prev,
                      activities: prev.activities.map((a, j) => j === i ? { ...a, _selected: !a._selected } : a),
                    }))}
                    className="mt-0.5 accent-amber-600 flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold text-amber-500 bg-amber-100 px-1.5 py-0.5 rounded">#{i + 1}</span>
                      <p className="text-sm font-semibold text-gray-900 leading-snug">{act.title}</p>
                    </div>
                    {act.description && <p className="text-xs text-gray-500 mt-1 leading-relaxed">{act.description}</p>}
                    <div className="flex items-center gap-3 mt-1.5">
                      <span className="text-[10px] text-gray-400 font-medium">{act.est_hours}h estimated</span>
                      {i > 0 && <span className="text-[10px] text-amber-400">→ depends on #{i}</span>}
                    </div>
                  </div>
                  <input type="number" min="0.5" max="40" step="0.5"
                    value={act.est_hours}
                    onClick={e => e.stopPropagation()}
                    onChange={e => setAdjustmentPreview(prev => ({
                      ...prev,
                      activities: prev.activities.map((a, j) => j === i ? { ...a, est_hours: Number(e.target.value) || 1 } : a),
                    }))}
                    className="w-16 text-xs text-center border border-gray-200 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-amber-200 flex-shrink-0" />
                </label>
              ))}
              <p className="text-xs text-gray-400 text-center pt-2">
                {t("cd.acts_n_of_m_seq").replace("{n}", adjustmentPreview.activities.filter(a => a._selected).length).replace("{total}", adjustmentPreview.activities.length)}
              </p>
            </div>
            <div className="flex justify-between items-center gap-3 border-t border-gray-100 p-5 flex-shrink-0">
              <button onClick={() => setAdjustmentPreview(null)} disabled={confirmingAdjustment}
                className="px-4 py-2 text-sm font-semibold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 disabled:opacity-40">
                {t("cd.discard_activities")}
              </button>
              <button onClick={confirmAdjustmentActivities}
                disabled={confirmingAdjustment || adjustmentPreview.activities.filter(a => a._selected).length === 0}
                className="flex items-center gap-2 px-6 py-2 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-xl disabled:opacity-40 transition-colors">
                {confirmingAdjustment
                  ? <><Spinner size={13} /> {t("cd.adding_acts_short")}</>
                  : <>{(() => { const n = adjustmentPreview.activities.filter(a => a._selected).length; return t(n === 1 ? "cd.add_act_to_case" : "cd.add_acts_to_case").replace("{n}", n); })()}</>}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Dev Plan Preview Modal (Phase Bands) ── */}

      {testPlanPreview && (
        <div className="fixed inset-0 bg-black/60 z-[200] flex items-center justify-center p-4"
          onClick={e => e.target === e.currentTarget && !confirmingTestPlan && setTestPlanPreview(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl flex flex-col max-h-[90vh]">
            {/* Header */}
            <div className="flex items-start gap-3 p-6 border-b border-gray-100 flex-shrink-0">
              <div className="w-10 h-10 rounded-xl bg-violet-100 flex items-center justify-center flex-shrink-0">
                <Sparkles size={18} className="text-violet-600" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="font-bold text-gray-900 text-base">{testPlanPreview.targetLabel} {t("cd.plan_review_suffix")}</h3>
                <p className="text-sm text-gray-500 mt-0.5">
                  {t("cd.test_plan_hint")}
                </p>
              </div>
              {!confirmingTestPlan && (
                <button onClick={() => setTestPlanPreview(null)} className="text-gray-400 hover:text-gray-600 flex-shrink-0">
                  <X size={18} />
                </button>
              )}
            </div>

            {/* Activity list */}
            <div className="flex-1 overflow-y-auto p-6 space-y-2">
              {testPlanPreview.activities.map((act, i) => (
                <label key={i}
                  className={`flex items-start gap-3 px-4 py-3 rounded-xl border cursor-pointer transition-colors select-none ${
                    act._selected ? "border-violet-200 bg-violet-50" : "border-gray-100 bg-gray-50 opacity-60"
                  }`}>
                  <input type="checkbox" checked={act._selected}
                    onChange={() => setTestPlanPreview(prev => ({
                      ...prev,
                      activities: prev.activities.map((a, j) => j === i ? { ...a, _selected: !a._selected } : a),
                    }))}
                    className="mt-0.5 accent-violet-600 flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold text-violet-500 bg-violet-100 px-1.5 py-0.5 rounded">#{i + 1}</span>
                      <p className="text-sm font-semibold text-gray-900 leading-snug">{act.title}</p>
                    </div>
                    {act.description && <p className="text-xs text-gray-500 mt-1 leading-relaxed">{act.description}</p>}
                    {act.acceptance_criteria && (
                      <p className="text-xs text-emerald-700 mt-1 font-medium"><Check size={10} className="mr-1 inline text-emerald-600" />{act.acceptance_criteria}</p>
                    )}
                    <div className="flex items-center gap-3 mt-1.5">
                      <span className="text-[10px] text-gray-400 font-medium">{act.est_hours}h estimated</span>
                      {i > 0 && <span className="text-[10px] text-violet-400">→ depends on #{i}</span>}
                    </div>
                  </div>
                  <div className="flex-shrink-0">
                    <input type="number" min="0.5" max="40" step="0.5"
                      value={act.est_hours}
                      onClick={e => e.stopPropagation()}
                      onChange={e => setTestPlanPreview(prev => ({
                        ...prev,
                        activities: prev.activities.map((a, j) => j === i ? { ...a, est_hours: Number(e.target.value) || 1 } : a),
                      }))}
                      className="w-16 text-xs text-center border border-gray-200 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-violet-200" />
                  </div>
                </label>
              ))}
              <p className="text-xs text-gray-400 text-center pt-2">
                {t("cd.acts_n_of_m_seq_auto").replace("{n}", testPlanPreview.activities.filter(a => a._selected).length).replace("{total}", testPlanPreview.activities.length)}
              </p>
            </div>

            {/* Footer */}
            <div className="flex justify-between items-center gap-3 border-t border-gray-100 p-5 flex-shrink-0">
              <button onClick={() => setTestPlanPreview(null)} disabled={confirmingTestPlan}
                className="px-4 py-2 text-sm font-semibold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 disabled:opacity-40">
                {t("cd.discard_activities")}
              </button>
              <button onClick={confirmTestPlanActivities}
                disabled={confirmingTestPlan || testPlanPreview.activities.filter(a => a._selected).length === 0}
                className="flex items-center gap-2 px-6 py-2 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-xl disabled:opacity-40 transition-colors">
                {confirmingTestPlan
                  ? <><Spinner size={13} /> {t("cd.adding_acts_short")}</>
                  : <>{(() => { const n = testPlanPreview.activities.filter(a => a._selected).length; return t(n === 1 ? "cd.add_act_to_case" : "cd.add_acts_to_case").replace("{n}", n); })()}</>}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Standby Modal ── */}
      {standbyModal && (
        <div className="fixed inset-0 bg-black/50 z-[200] flex items-center justify-center p-4"
          onClick={e => e.target === e.currentTarget && setStandbyModal(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full bg-yellow-100 flex items-center justify-center flex-shrink-0 mt-0.5">
                <_LPauseCircle size={18} className="text-yellow-600" />
              </div>
              <div>
                <h3 className="font-bold text-gray-900 text-base">{t("cd.standby_title")}</h3>
                <p className="text-sm text-gray-500 mt-0.5">{t("cd.standby_subtitle")}</p>
              </div>
            </div>

            <div className="space-y-1.5">
              {STANDBY_REASONS.map(r => (
                <label key={r}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors select-none ${
                    standbyReason === r ? "border-yellow-300 bg-yellow-50" : "border-gray-100 hover:bg-gray-50"
                  }`}>
                  <input type="radio" name="sbReason" value={r}
                    checked={standbyReason === r}
                    onChange={() => setStandbyReason(r)}
                    className="accent-yellow-500 flex-shrink-0" />
                  <span className={`text-sm ${standbyReason === r ? "font-semibold text-yellow-800" : "text-gray-700"}`}>{r}</span>
                </label>
              ))}
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                {t("cd.standby_detail_label")} {standbyReason === t("cd.cancel_reason_other") && <span className="text-red-400">*</span>}
              </p>
              <textarea value={standbyNotes} onChange={e => setStandbyNotes(e.target.value)}
                rows={3} placeholder={t("case.ph_standby_eg")}
                className="w-full text-sm border border-gray-200 rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-yellow-100 resize-none text-gray-800 placeholder:text-gray-400 bg-white" />
            </div>

            <div className="flex justify-end gap-3 border-t border-gray-100 pt-4">
              <button onClick={() => setStandbyModal(false)}
                className="px-4 py-2 text-sm font-semibold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50">
                {t("action.cancel")}
              </button>
              <button onClick={confirmStandby}
                disabled={!standbyReason || (standbyReason === t("cd.cancel_reason_other") && !standbyNotes.trim())}
                className="px-5 py-2 text-sm font-semibold text-white bg-yellow-500 hover:bg-yellow-600 rounded-xl disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                {t("cd.standby_confirm")}
              </button>
            </div>
          </div>
        </div>
      )}

      <InvoiceModal
        isOpen={showInvoiceModal}
        onClose={() => setShowInvoiceModal(false)}
        caseData={caseData}
        auth={auth}
      />

      {/* Cancel case modal */}
      {cancelModal && (
        <div className="fixed inset-0 bg-black/50 z-[200] flex items-center justify-center p-4"
          onClick={e => e.target === e.currentTarget && setCancelModal(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0 mt-0.5">
                <X size={16} className="text-red-500" />
              </div>
              <div>
                <h3 className="font-bold text-gray-900 text-base">{t("cd.cancel_title")}</h3>
                <p className="text-sm text-gray-500 mt-0.5">{t("cd.cancel_subtitle")}</p>
              </div>
            </div>
            <div className="space-y-1.5">
              {CANCEL_REASONS.map(r => (
                <label key={r}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors select-none ${
                    cancelReason === r ? "border-red-300 bg-red-50" : "border-gray-100 hover:bg-gray-50"
                  }`}>
                  <input type="radio" name="cxReason" value={r}
                    checked={cancelReason === r}
                    onChange={() => setCancelReason(r)}
                    className="accent-red-500 flex-shrink-0" />
                  <span className={`text-sm ${cancelReason === r ? "font-semibold text-red-700" : "text-gray-700"}`}>{r}</span>
                </label>
              ))}
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                {t("cd.cancel_explanation_label")} <span className="text-red-600 dark:text-red-400">*</span>
              </p>
              <textarea value={cancelNotes} onChange={e => setCancelNotes(e.target.value)}
                rows={3} placeholder={t("case.ph_cancel_reason")}
                className="w-full text-sm border border-gray-200 rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-red-100 resize-none text-gray-800 placeholder:text-gray-400 bg-white" />
            </div>
            <div className="flex justify-end gap-3 border-t border-gray-100 pt-4">
              <button onClick={() => setCancelModal(null)}
                className="px-4 py-2 text-sm font-semibold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50">
                {t("cd.cancel_keep")}
              </button>
              <button onClick={confirmCancellation} disabled={!cancelReason || !cancelNotes.trim()}
                className="px-5 py-2 text-sm font-semibold text-white bg-red-500 hover:bg-red-600 rounded-xl disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                {t("cd.cancel_confirm")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Invite client card (shown inside case detail for consultant / admin / manager)
function CaseInviteCard({ caseData, auth }) {
  const { settings: cdSettings } = useSystemSettings();
  const [invites, setInvites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [email, setEmail]     = useState("");
  const [name, setName]       = useState("");
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState(null); // { type: "success"|"error", msg }
  const [linkedClient, setLinkedClient] = useState(null); // { full_name, email } of accepted client
  // Existing-user lookup
  const [lookup, setLookup]   = useState(null);  // null | "searching" | { found, user, alreadyLinked }
  const debounceRef           = useRef(null);

  useEffect(() => {
    if (!caseData?.id) return;
    (async () => {
      // Load all invitations for this case
      const { data: rows } = await supabase.from("case_invitations")
        .select("id, invited_email, invited_name, status, created_at, expires_at, token")
        .eq("case_id", caseData.id)
        .order("created_at", { ascending: false });
      const invRows = rows ?? [];

      // If the case already has a linked client, auto-accept any pending invitation for that email
      if (caseData.client_id) {
        const { data: clientUser } = await supabase.from("users")
          .select("email, full_name").eq("id", caseData.client_id).maybeSingle();
        if (clientUser?.email) {
          const clientEmail = clientUser.email.toLowerCase();
          setLinkedClient({ full_name: clientUser.full_name || null, email: clientEmail });
          const toAccept = invRows.filter(
            i => i.status === "pending" && i.invited_email?.toLowerCase() === clientEmail
          );
          if (toAccept.length) {
            await supabase.from("case_invitations")
              .update({ status: "accepted" })
              .in("id", toAccept.map(i => i.id));
            toAccept.forEach(i => { i.status = "accepted"; });
          }
        }
      }

      setInvites(invRows);
      setLoading(false);
    })();
  }, [caseData?.id, caseData?.client_id]);

  // Debounced email lookup — checks users table when a valid email is typed
  function handleEmailChange(val) {
    setEmail(val);
    setLookup(null);
    clearTimeout(debounceRef.current);
    const clean = val.trim().toLowerCase();
    if (!clean.includes("@") || !clean.includes(".")) return;
    debounceRef.current = setTimeout(async () => {
      setLookup("searching");
      const { data: existingUser } = await supabase
        .from("users")
        .select("id, full_name, email, role, verification_status")
        .eq("email", clean)
        .maybeSingle();
      if (!existingUser) { setLookup({ found: false }); return; }
      // Check if this user is already linked to this case as the client
      const alreadyLinked = caseData.client_id === existingUser.id;
      // Pre-fill name if found and field is empty
      if (existingUser.full_name && !name) setName(existingUser.full_name);
      setLookup({ found: true, user: existingUser, alreadyLinked });
    }, 500);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFeedback(null);
    setSending(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      if (lookup?.found && lookup.user) {
        // User already exists — link them directly, no new account needed
        await linkExistingUser(lookup.user, cleanEmail);
      } else {
        // New user — create invitation link
        await sendNewInvite(cleanEmail);
      }
    } catch (err) {
      setFeedback({ type: "error", msg: err.message });
    }
    setSending(false);
  }

  async function sendNewInvite(cleanEmail) {
    const { data, error } = await supabase.from("case_invitations").insert({
      case_id:       caseData.id,
      invited_email: cleanEmail,
      invited_name:  name.trim() || null,
      invited_by:    auth.user?.id,
    }).select().single();
    if (error) throw error;
    setInvites(prev => [data, ...prev]);
    const joinUrl = `${window.location.origin}/join/${data.token}`;
    await deliverInvite({ email: cleanEmail, recipientName: name.trim() || null, joinUrl });
    setEmail(""); setName(""); setLookup(null);
  }

  async function linkExistingUser(existingUser, cleanEmail) {
    if (lookup.alreadyLinked) return;
    // Update case to point to this client
    const { error: caseErr } = await supabase
      .from("cases")
      .update({ client_id: existingUser.id })
      .eq("id", caseData.id);
    if (caseErr) throw caseErr;
    // Record as accepted invitation so history is visible
    const { data: inv } = await supabase.from("case_invitations").insert({
      case_id:       caseData.id,
      invited_email: cleanEmail,
      invited_name:  existingUser.full_name || name.trim() || null,
      invited_by:    auth.user?.id,
      status:        "accepted",
    }).select().single();
    if (inv) setInvites(prev => [inv, ...prev]);
    const roleLabel = existingUser.role === "invited_client" ? "limited access" : "full client access";
    setFeedback({
      type: "success",
      msg: `${existingUser.full_name ?? cleanEmail} already has an account (${roleLabel}) and has been linked to this case.`,
    });
    setEmail(""); setName(""); setLookup(null);
  }

  async function resendInvite(invite) {
    if (invite.status === "accepted") return;
    const { data, error } = await supabase.from("case_invitations").update({
      token:      crypto.randomUUID(),
      status:     "pending",
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    }).eq("id", invite.id).select().single();
    if (!error && data) {
      setInvites(prev => prev.map(i => i.id === data.id ? data : i));
      const joinUrl = `${window.location.origin}/join/${data.token}`;
      await deliverInvite({ email: invite.invited_email, recipientName: invite.invited_name, joinUrl, isResend: true });
      setTimeout(() => setFeedback(null), 4000);
    }
  }

  async function deliverInvite({ email, recipientName, joinUrl, isResend = false }) {
    const invCfg    = cdSettings["invitation_config"] ?? {};
    const autoEmail = invCfg.delivery === "email";

    if (autoEmail) {
      const platformName = cdSettings["platform_name"] || "Arena Solutions Platform";
      const subject = invCfg.subject?.trim() ||
        `You've been invited to collaborate on a case via ${platformName}`;
      const intro = invCfg.intro?.trim() ||
        `Your consultant has invited you to review your case on ${platformName}. Click the button below to create your account and get started.`;
      const greeting = recipientName
        ? `<p style="margin:0 0 12px;color:#cbd5e1">Hi ${recipientName},</p>`
        : "";
      try {
        await supabase.functions.invoke("send-email", {
          body: {
            to:      email,
            subject,
            title:   isResend ? "Your case invitation" : "You've been invited",
            bodyHtml: `${greeting}
              <p style="margin:0 0 12px;color:#94a3b8">${intro}</p>
              <p style="margin:0;font-size:13px;color:#475569">Or copy this link: <a href="${joinUrl}" style="color:#4F6EF7">${joinUrl}</a></p>
              <p style="margin:8px 0 0;font-size:12px;color:#334155">This link expires in 7 days.</p>`,
            ctaText: isResend ? "View My Case" : "Join & View My Case",
            ctaUrl:  joinUrl,
            footerNote: "If you weren't expecting this invitation, you can safely ignore this email.",
          },
        });
        setFeedback({ type: "success", msg: `Invite emailed to ${email}!` });
        return;
      } catch {
        // fall through to clipboard
      }
    }

    try { await navigator.clipboard.writeText(joinUrl); } catch {}
    setFeedback({
      type: "success",
      msg: isResend ? "New invite link copied to clipboard!" : "Invite link copied to clipboard! Share it with the client.",
    });
  }

  const caseIsActive = !["closed","completed","cancelled"].includes(caseData?.status);
  const hasAccepted  = invites.some(i => i.status === "accepted");
  const isAlreadyLinked = lookup?.found && lookup.alreadyLinked;
  const isExistingUser  = lookup?.found && !lookup.alreadyLinked && lookup.user;

  return (
    <div className="border border-gray-100 rounded-xl p-4">
      <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3 flex items-center gap-1.5">
        <UserPlus size={12} className="text-blue-600 dark:text-blue-400" /> Invite Client
      </p>

      {/* Form — hidden once a client invitation has been accepted */}
      {caseIsActive && !hasAccepted && (
        <form onSubmit={handleSubmit} className="space-y-2 mb-4">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="flex-1 relative">
              <input
                type="email"
                required
                value={email}
                onChange={e => handleEmailChange(e.target.value)}
                placeholder="client@company.com"
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              {lookup === "searching" && (
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-400">checking…</span>
              )}
            </div>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Name (optional)"
              className="w-36 border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Existing-user banner */}
          {isAlreadyLinked && (
            <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-700 flex items-center gap-2">
              <CheckCircle2 size={14} className="flex-shrink-0" />
              <span><strong>{lookup.user.full_name}</strong> is already linked to this case.</span>
            </div>
          )}
          {isExistingUser && (
            <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-xl text-sm text-blue-700 flex items-start gap-2">
              <Users size={14} className="flex-shrink-0 mt-0.5" />
              <div>
                <span className="font-medium">{lookup.user.full_name ?? email}</span>
                <span className="text-blue-500"> already has an account</span>
                {lookup.user.role === "invited_client" && <span className="text-blue-500"> (limited access)</span>}
                {lookup.user.role === "client"         && <span className="text-blue-500"> (full client)</span>}
                <p className="text-xs text-blue-500 mt-0.5">Clicking "Link to case" will give them access without sending a new invitation.</p>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={sending || isAlreadyLinked}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-colors disabled:opacity-40 flex items-center gap-1.5"
          >
            {sending ? "Working…" : isExistingUser ? <><Users size={13} /> Link to case</> : <><Send size={13} /> Send Invite</>}
          </button>
        </form>
      )}

      {feedback && (
        <div className={`mb-3 p-2.5 rounded-xl text-sm flex items-start gap-2 ${
          feedback.type === "success"
            ? "bg-emerald-50 border border-emerald-200 text-emerald-700"
            : "bg-red-50 border border-red-200 text-red-700"
        }`}>
          {feedback.type === "success" ? <CheckCircle2 size={14} className="flex-shrink-0 mt-0.5" /> : <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />}
          {feedback.msg}
        </div>
      )}

      {/* Existing invitations */}
      {!loading && invites.length > 0 && (
        <div className="space-y-2">
          {invites.map(inv => {
            const isExpired = inv.status === "expired" || new Date(inv.expires_at) < new Date();
            const statusColors = {
              accepted: "text-emerald-600 bg-emerald-50",
              expired:  "text-gray-400 bg-gray-50",
              pending:  isExpired ? "text-gray-400 bg-gray-50" : "text-amber-600 bg-amber-50",
            };
            const displayStatus = inv.status === "pending" && isExpired ? "expired" : inv.status;
            return (
              <div key={inv.id} className="flex items-center justify-between gap-2 text-sm py-1.5 border-t border-gray-50">
                <div className="min-w-0 flex-1">
                  {inv.status === "accepted" ? (
                    <>
                      <span className="font-medium text-gray-800 truncate block">
                        {linkedClient?.full_name || inv.invited_name || inv.invited_email}
                      </span>
                      {(linkedClient?.full_name || inv.invited_name) && (
                        <span className="text-xs text-gray-400">{linkedClient?.email || inv.invited_email}</span>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="font-medium text-gray-800 truncate block">{inv.invited_name || inv.invited_email}</span>
                      {inv.invited_name && <span className="text-xs text-gray-400">{inv.invited_email}</span>}
                    </>
                  )}
                </div>
                <span className={`text-xs font-semibold px-2 py-0.5 rounded-full capitalize ${statusColors[displayStatus]}`}>
                  {displayStatus}
                </span>
                {inv.status !== "accepted" && caseIsActive && (
                  <button
                    onClick={() => resendInvite(inv)}
                    className="text-xs text-blue-600 hover:text-blue-800 font-medium flex items-center gap-1 whitespace-nowrap"
                    title="Regenerate invite link and copy to clipboard"
                  >
                    <RefreshCw size={11} /> Resend
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!loading && invites.length === 0 && (
        <p className="text-xs text-gray-400 italic">No invitations sent yet.</p>
      )}
    </div>
  );
}

const AUDIT_EVENT_COLORS_CD = {
  'case.created':              'bg-blue-100 text-blue-700',
  'case.status_changed':       'bg-amber-100 text-amber-700',
  'case.cancelled':            'bg-red-100 text-red-700',
  'case.updated':              'bg-gray-100 text-gray-600',
  'case.status_bulk_changed':  'bg-amber-100 text-amber-700',
  'case.deleted_bulk':         'bg-red-100 text-red-700',
  'spec.generated':            'bg-purple-100 text-purple-700',
  'spec.approved':             'bg-green-100 text-green-700',
  'devplan.confirmed':         'bg-indigo-100 text-indigo-700',
  'time.logged':               'bg-sky-100 text-sky-700',
  'invoice.created':           'bg-teal-100 text-teal-700',
  'case.rated':                'bg-pink-100 text-pink-700',
  'rating.submitted':          'bg-pink-100 text-pink-700',
  'case.reopened':             'bg-green-100 text-green-700',
};
const AUDIT_EVENT_LABELS_CD = {
  'case.created':              'Created',
  'case.status_changed':       'Status changed',
  'case.cancelled':            'Cancelled',
  'case.updated':              'Updated',
  'case.status_bulk_changed':  'Status changed (bulk)',
  'case.deleted_bulk':         'Deleted (bulk)',
  'spec.generated':            'Spec generated',
  'spec.approved':             'Spec approved',
  'devplan.confirmed':         'Dev plan confirmed',
  'time.logged':               'Time logged',
  'invoice.created':           'Invoice created',
  'case.rated':                'Rated',
  'rating.submitted':          'Rating submitted',
  'case.reopened':             'Reopened',
};

function CaseAuditLog({ caseId }) {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState("");

  useEffect(() => {
    async function load() {
      setLoading(true);
      const { data } = await supabase
        .from('audit_logs')
        .select('*')
        .eq('entity_type', 'case')
        .eq('entity_id', String(caseId))
        .order('created_at', { ascending: false })
        .limit(200);
      setLogs(data ?? []);
      setLoading(false);
    }
    load();
  }, [caseId]);

  const eventTypes = [...new Set(logs.map(l => l.event_type))].sort();
  const visible = filterType ? logs.filter(l => l.event_type === filterType) : logs;

  if (loading) return <div className="flex justify-center py-10"><Spinner /></div>;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <select value={filterType} onChange={e => setFilterType(e.target.value)}
          className="text-sm border border-gray-200 rounded-xl px-3 py-1.5 bg-white focus:outline-none focus:border-blue-400">
          <option value="">All event types</option>
          {eventTypes.map(k => (
            <option key={k} value={k}>{AUDIT_EVENT_LABELS_CD[k] ?? k}</option>
          ))}
        </select>
        {filterType && (
          <button onClick={() => setFilterType("")}
            className="text-xs text-gray-400 hover:text-gray-600 px-2 py-1 border border-gray-200 rounded-lg">
            Clear
          </button>
        )}
        <span className="text-xs text-gray-400 ml-auto">{visible.length} event{visible.length !== 1 ? "s" : ""}</span>
      </div>

      {visible.length === 0 ? (
        <div className="py-12 text-center text-sm text-gray-400">No audit events recorded for this case yet.</div>
      ) : (
        <div className="space-y-1">
          {visible.map(log => {
            const ov = log.old_value?.status, nv = log.new_value?.status;
            const meta = log.metadata;
            return (
              <div key={log.id} className="flex items-start gap-3 px-4 py-3 rounded-xl hover:bg-gray-50 border border-transparent hover:border-gray-100 transition-colors">
                <span className={`mt-0.5 shrink-0 inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${AUDIT_EVENT_COLORS_CD[log.event_type] ?? 'bg-gray-100 text-gray-600'}`}>
                  {AUDIT_EVENT_LABELS_CD[log.event_type] ?? log.event_type}
                </span>
                <div className="flex-1 min-w-0">
                  {ov && nv && (
                    <span className="flex items-center gap-1.5 text-xs text-gray-500">
                      <span className="px-1.5 py-0.5 bg-gray-100 text-gray-600 rounded">{ov}</span>
                      <span className="text-gray-400">→</span>
                      <span className="px-1.5 py-0.5 bg-blue-100 text-blue-700 rounded">{nv}</span>
                    </span>
                  )}
                  {meta?.reason && <p className="text-xs text-gray-500 mt-0.5">Reason: {meta.reason}</p>}
                  {meta?.hours != null && <p className="text-xs text-gray-500 mt-0.5">{meta.hours}h — {meta.description ?? ''}</p>}
                </div>
                <div className="text-right text-xs text-gray-400 shrink-0">
                  <p className="font-medium text-gray-600">{log.user_name ?? log.user_email ?? 'system'}</p>
                  <p>{new Date(log.created_at).toLocaleString()}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export { CaseDetail };
