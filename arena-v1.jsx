// ============================================================
// ARENA v9 — Invoices, Kanban, Documents & Time Tracking
// ============================================================
// New in v9 (over v8):
//   - Invoice & Billing Management
//   - Case Document Attachments (Supabase Storage bucket: case-documents)
//   - Time Entries with manager approval workflow
//   - Kanban Board View (visual case pipeline)
//   - Enhanced Reports (hours, revenue, conversion)
//
// New DB tables needed:
//   invoices (id, case_id, client_id, consultant_id, invoice_number,
//             amount, status[draft/sent/paid/overdue], issue_date,
//             due_date, notes, created_at)
//   time_entries (id, case_id, consultant_id, date, hours,
//                 description, is_billable, is_approved,
//                 approved_by, created_at)
//   case_documents (id, case_id, uploaded_by, file_name, file_url,
//                   file_type, file_size_kb, notes, created_at)
// ============================================================


import { useState, useEffect, useCallback, useRef, useMemo, Fragment, createContext, useContext, Component } from "react";
import DOMPurify from "dompurify";
import {
  LayoutDashboard, FolderOpen, LayoutGrid, Target, Receipt, Clock,
  Users, UserCheck, UserCog, Settings, Database, Handshake, BarChart2, User,
  Building2, Bell, FileText, DollarSign, Flag, CheckCircle2, PenLine,
  Briefcase, Globe, Rocket, Zap, Phone, SlidersHorizontal, Check,
  Activity, Inbox, ClipboardList,
  Mail, TrendingUp, Link, Plane, Heart, Star, Trash2, Paperclip,
  FileImage, Trophy, Layers,
  MapPin, UsersRound, GraduationCap, MessageSquare, X,
  Play, Pause, PauseCircle, RotateCcw, Archive, Search,
  BadgeCheck, XCircle,
  Wand2, Download, Sparkles, Loader2,
  ListChecks, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, AlertTriangle, CircleSlash,
  GripVertical, Pencil, Timer, Link2, ExternalLink, Upload, Code2, Lock, Camera,
  Plus, Tag, RefreshCw, Shield,
  LayoutTemplate, Copy,
  Bookmark, BookmarkCheck, Send, Crosshair,
  FileEdit, AlertCircle,
  Calendar, CalendarDays, CalendarRange, FolderKanban,
  CreditCard, Eye, UserPlus, FileCode2, Palette,
} from "lucide-react";
import { supabase } from "./src/lib/supabase.js";
import { ROLE_PERMISSIONS_DEFAULTS, GENERATION_CONTEXT_DEFAULTS, GENERATION_PROFILE_DEFAULTS, GEN_DOCS } from "./src/lib/constants.js";
import { TRANSLATIONS } from "./src/i18n/translations.js";
import { LanguageContext, LanguageProvider, useT } from "./src/i18n/index.jsx";

// ============================================================
// HOOKS
// ============================================================

import {
  useMilestones, useCaseComments, useSlaConfig, useDbConnections,
  useProjectDbConnections, useSubCases, useClientTeamMembers, useInvoices,
  useProjects, useTimeEntries, useCaseActivities, useProjectTemplates, useCaseDocuments,
} from "./src/hooks/useCoreHooks.js";


import { useAuth } from "./src/hooks/useAuth.jsx";


import { useCases, useApplications, useRatings } from "./src/hooks/useCaseHooks.js";

// ============================================================
// APPLICANT RANKING ENGINE
// ============================================================
import { computeApplicantScore, useApplicantRanking } from "./src/hooks/useRankingHooks.js";


import { CaseFeedbackModal, RANKING_CRITERIA, ApplicantRankingSection } from "./src/components/RankingComponents.jsx";


import { useFavorites, useFollowedClients, useConsultantProfile } from "./src/hooks/useProfileHooks.js";


import { notify, notifyManagers, notifyCaseParticipants, callClaude, logEvent } from "./src/lib/utils.js";


// ─────────────────────────────────────────────────────────────

// ── Case Specification hook ──────────────────────────────────
import { useCaseSpecification, useUnreadCount, useNotifications, useLeaderboard } from "./src/hooks/useNotificationHooks.js";


import {
  ROLE_COLORS, DEFAULT_PLAN_CONFIG, PLAN_BADGE, ROLE_TO_PLAN_TYPE,
  PROJECT_TYPES, SAP_AREAS, INDUSTRY_AREAS, STATUS_COLORS,
  CASE_CARD_COLORS, PRIORITY_COLORS, STATUS_CARD_ICONS,
  DEFAULT_ACTIVITY_PHASES, ARENA_LOGO_URI, APP_STATUS_COLORS,
  LIFECYCLE_PRESETS, getLifecycleStages, DEFAULT_PLAN_PRICES,
} from "./src/lib/businessConstants.js";


import { useLifecycleTemplates, runStartDateMonitor, useStartDateMonitor, runDueDateMonitor } from "./src/hooks/useLifecycleHooks.js";
import { IdleGuard } from "./src/components/IdleGuard.jsx";

import { SLA_PRIORITIES, SLA_DEFAULT_TYPES, makeDefaultMatrix, SLA_UNIT_LABELS, SlaMatrixEditor, INVOICE_STATUS_COLORS, fmt, cap, STATUS_LABEL_KEYS, AVAIL_LABEL_KEYS, PRIORITY_LABEL_KEYS, INV_STATUS_LABEL_KEYS, WORK_MODE_LABEL_KEYS, EXPERTISE_LABEL_KEYS, ROLE_LABEL_KEYS, SLA_TIER_LABEL_KEYS, fmtDate, timeAgo } from "./src/lib/uiUtils.jsx";


import { useActivityFeed, useFeedPrefs, useGlobalActivity } from "./src/hooks/useActivityHooks.js";


import { FEED_TYPE_STYLES, FeedCard, FeedPreferencesModal, stars } from "./src/components/FeedComponents.jsx";


// ============================================================
// UI PRIMITIVES
// ============================================================
import {
  Badge, Spinner, ErrorBoundary, PendingApprovalScreen, ConsultantProjectsHierarchy,
  RESUME_SECTIONS, ResumeImporter, ProfileOnboardingScreen,
  ROLE_LABELS, ProfileCompleteWizard,
  TrustBadge, TierProgressBar, VouchingPanel, PlanUsageCard,
} from "./src/components/ProfileComponents.jsx";


import { ConsultantProfileView } from "./src/components/ConsultantProfileView.jsx";
import { HeadhunterDashboard, HeadhunterCandidates, HeadhunterPipeline, HeadhunterPlacements } from "./src/views/HeadhunterViews.jsx";
import DispatchView from "./src/views/DispatchView.jsx";
import AreaLeaderView from "./src/views/AreaLeaderView.jsx";
import SpecReviewView from "./src/views/SpecReviewView.jsx";
import { MigrationWorkspace } from "./src/views/MigrationWorkspace.jsx";


import { NotificationBell } from "./src/components/NotificationBell.jsx";


import { EmptyState, Modal, Input, Textarea, Select } from "./src/components/ui.jsx";


// ============================================================
// AUTH SCREEN
// ============================================================
import { AuthScreen } from "./src/views/AuthScreen.jsx";
import { LandingView, NovaLandingMark } from "./src/views/LandingView.jsx";
import { trackLinkVisit } from "./src/lib/landingTrack.js";
import ProjectShareView from "./src/views/ProjectShareView.jsx";
import ApprovalView from "./src/views/ApprovalView.jsx";
import CustomerSpecReviewView from "./src/views/CustomerSpecReviewView.jsx";
import HHInviteView from "./src/views/HHInviteView.jsx";
import ProspectInviteView from "./src/views/ProspectInviteView.jsx";
import CustomerWelcomeView from "./src/views/CustomerWelcomeView.jsx";
import TechReportView from "./src/views/TechReportView.jsx";
import CleanCoreReportView from "./src/views/CleanCoreReportView.jsx";
import ProjectStatusView from "./src/views/ProjectStatusView.jsx";
import CaseHoursReportView from "./src/views/CaseHoursReportView.jsx";
import { DeviceAppearance } from "./src/components/DeviceAppearance.jsx";
import ProposalReviewView, { ProposalPreviewPage } from "./src/views/ProposalReviewView.jsx";
import { LegalPage, LegalGate, LegalFooter } from "./src/components/Legal.jsx";
import DocViewerPage from "./src/views/DocViewerPage.jsx";
import { Tm } from "./src/components/BrandMark.jsx";
// Customer link pages: © and links to the terms under the page.
const withLegal = node => <div style={{ background: "#0B0F1A" }}>{node}<LegalFooter /></div>;
// Links sent outside the platform follow the appearance (light / dark) of the viewer's device.
const devA = node => <DeviceAppearance>{node}</DeviceAppearance>;
import CustomerQuestionsView from "./src/views/CustomerQuestionsView.jsx";
import MyReviewsView from "./src/views/MyReviewsView.jsx";


// ============================================================
// SIDEBAR NAV
// ============================================================
import { Sidebar } from "./src/components/Sidebar.jsx";


// ============================================================
// DASHBOARD
// ============================================================
import { Dashboard } from "./src/views/Dashboard.jsx";


import {
  BUILT_IN_PROJECT_TEMPLATES, SAP_TEMPLATES,
  CaseTemplatePickerModal, SaveCaseAsTemplateModal,
  CaseTemplatesView, ProjectTemplatesSection,
  ApplyTemplateModal, SaveTemplateModal,
} from "./src/views/CaseTemplates.jsx";


// ============================================================
// CREATE CASE WIZARD
// ============================================================

import { daysFromNow, SLA_PRESETS, EXPRESS_STEP_IDS, CatalogMultiSelect, CreateCaseWizard } from "./src/components/CreateCaseWizard.jsx";


// ============================================================
// APPLY WIZARD
// ============================================================

import { ApplyWizard } from "./src/views/ApplyWizard.jsx";


// ============================================================
// PROJECTS FEATURE
// ============================================================

import {
  PROJECT_STATUS_COLORS, PROJECT_LIFECYCLE_STAGES, PROJECT_NEXT_META,
  AVATAR_PALETTE, UserAvatar, PersonAvatar, ProjectAvatar,
  CreateProjectWizard, ProjectConnectionsTab, ProjectDetail, ProjectsView,
} from "./src/views/Projects.jsx";


// ============================================================
// CASES VIEW
// ============================================================
import { CasesView } from "./src/views/CasesView.jsx";
import { PartnerView } from "./src/views/PartnerView.jsx";
import { SalesView } from "./src/views/SalesView.jsx";
import { InvitationsView } from "./src/views/InvitationsView.jsx";
import { MyLinksView } from "./src/components/SharedLinks.jsx";


import {
  ProjectFieldEditor,
  STAGE_ICON_MAP, getStageIcon,
  CaseLifecycleTrack, LifecycleFlowDiagram,
  renderMarkdown, buildContextString,
  buildSectionConstraint, buildGenSuffix,
  GenerationProfileModal, openHtmlInNewTab,
  SpecificationTab,
} from "./src/components/CaseSubPanels.jsx";


// ============================================================
// TIME LOG PANEL  (time_logs table — simple per-case log)
// ============================================================
import { TimeLogPanel } from "./src/components/TimeLogPanel.jsx";


// ============================================================
// CASE FILES PANEL  (case_files table + case-files storage bucket)
// ============================================================
import { CF_ALLOWED_EXTS, CF_MAX_BYTES, cfFileIcon, cfFmtSize, CaseFilesPanel } from "./src/components/CaseFilesPanel.jsx";


// ============================================================
// INVOICE MODAL — print-to-PDF invoice generation
// ============================================================
import { InvoiceModal } from "./src/components/InvoiceModal.jsx";


import { InviteConsultantDrawer } from "./src/components/InviteConsultantDrawer.jsx";


import { CaseDetail } from "./src/views/CaseDetail.jsx";


// ============================================================
// SHORTLIST HOOK (localStorage-persisted)
// ============================================================
import { useConsultantShortlist, ConsultantProfilePanel, ArenaView } from "./src/views/ArenaView.jsx";


// ============================================================
// CONSULTANT PROFILE VIEW
// ============================================================
import { ProfileView } from "./src/views/ProfileView.jsx";
import { AiLimitModal } from "./src/components/AiLimitModal.jsx";
import { AiKeyAlertBanner } from "./src/components/AiKeysPanel.jsx";


// ============================================================
// CONSULTANTS DIRECTORY (Manager / Client View)
// ============================================================
import { ConsultantsView, ConsultantDetailModal } from "./src/views/ConsultantsView.jsx";


// ============================================================
// NOTIFICATIONS VIEW
// ============================================================
import {
  NotificationsView, UsersView, ReportsView,
  SlaClientView, SlaClientDetail,
  DbConnectionsView, SapProfileFields, SapProfileBadges, DbConnectionsList,
  ClientTeamView, ClientTeamList,
} from "./src/views/OperationsViews.jsx";
import { SlaView } from "./src/views/SlaView.jsx";
import { SlaMonitor } from "./src/components/SlaPanels.jsx";


// ============================================================
// ============================================================
// LIFECYCLE SETTINGS VIEW (admin/manager global page)
// ============================================================
import {
  LifecycleSettingsView,
  CASE_DEFAULTS_EMPTY, CaseDefaultsPanel,
  AS_DEFAULTS, AssignmentSettingsPanel,
} from "./src/views/SettingsSubViews.jsx";


import {
  useClientProfile,
  ABAP_STANDARDS_DEFAULTS, resolveAbapStandards, buildAbapStandardsPrompt,
  sapObjectPath,
  SAP_ENV_TYPE_META, SapIntegrationPanel, ProjectSapEnvPanel,
  AbapStandardsPanel, AbapTemplatesSection,
  SAP_OBJECT_TYPES, SapImplementationTab,
} from "./src/components/SapPanels.jsx";


import { ClientProfileView } from "./src/views/ClientProfileView.jsx";


// ============================================================
// V9: INVOICES VIEW
// ============================================================
import { InvoicesView } from "./src/views/InvoicesView.jsx";


// ============================================================
// V9: KANBAN CARD  (hoisted so React never remounts on re-render)
// ============================================================
import { PRIORITY_DOT, KanbanCard, KanbanView } from "./src/views/KanbanView.jsx";


// ============================================================
// V9: TIME ENTRIES VIEW
// ============================================================
import { TimeEntriesView } from "./src/views/TimeEntriesView.jsx";
import { RealTimeView } from "./src/views/RealTimeView.jsx";
import { ReuseView } from "./src/views/ReuseView.jsx";


// ============================================================
// CONSULTANT ONBOARDING WIZARD
// ============================================================

import {
  ONBOARDING_STEPS, OnboardingRoadmap, ConsultantOnboardingView,
  ONBOARDING_STEPS_CLIENT, ClientOnboardingView,
  ManagerAdminWelcomeView, InvitedClientOnboardingView, CustomerMemberWelcomeView,
} from "./src/views/OnboardingViews.jsx";
import { JoinScreen } from "./src/views/JoinScreen.jsx";


import {
  SystemSettingsContext, usePlatformBranding, usePlanConfig,
  useVisibilitySettings, filterCasesByVisibility,
  SystemSettingsProvider, useSystemSettings, usePermissions,
} from "./src/hooks/useSystemSettings.jsx";

import { ThemeProvider } from "./src/context/ThemeContext.jsx";
import { setAutorun } from "./src/lib/analysisAutorun.js";

import {
  UpgradeModal,
  SettingsUsersTab, SettingsPhasesTab, SettingsCatalogTab,
  SettingsPlatformTab, SettingsRolesTab, SettingsGenerationTab,
  UserApprovalQueue, ApprovalHistory,
  ClientRatingModal, RatingModal,
  AUDIT_EVENT_COLORS, AUDIT_EVENT_LABELS, AUDIT_ENTITY_ICONS,
  auditNavTarget, auditRenderDetail,
  AuditEntityPanel, AuditLogDashboard,
  SettingsTrustTab, SettingsInvoiceTab, SettingsPeopleTab,
  SettingsPlansTab, SettingsPricingTab, SettingsWorkflowTab,
  SettingsSignupFlowTab, AutoApproveDomainsSection,
  SettingsSMTPTab, SettingsPlatformCombinedTab,
  SystemSettingsView,
} from "./src/views/SystemSettingsView.jsx";


// ============================================================
// GLOBAL SEARCH
// ============================================================
function GlobalSearch({ auth, onNavigate, onClose }) {
  const { t } = useT();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState({ cases: [], projects: [], users: [] });
  const [searching, setSearching] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  useEffect(() => {
    if (query.length < 2) {
      setResults({ cases: [], projects: [], users: [] });
      return;
    }
    const q = query;
    const timer = setTimeout(async () => {
      setSearching(true);
      const [casesRes, projectsRes, usersRes] = await Promise.all([
        supabase.from('cases')
          .select('id, title, status, client_id')
          .or(`title.ilike.%${q}%,description.ilike.%${q}%`)
          .limit(5),
        supabase.from('projects')
          .select('id, name, status')
          .ilike('name', `%${q}%`)
          .limit(5),
        supabase.from('users')
          .select('id, full_name, email, role, trust_level')
          .or(`full_name.ilike.%${q}%,email.ilike.%${q}%`)
          .limit(5),
      ]);
      setResults({
        cases:    casesRes.data    ?? [],
        projects: projectsRes.data ?? [],
        users:    usersRes.data    ?? [],
      });
      setSearching(false);
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  const allResults = [
    ...results.cases.map(c    => ({ type: 'case',    item: c })),
    ...results.projects.map(p => ({ type: 'project', item: p })),
    ...results.users.map(u    => ({ type: 'user',    item: u })),
  ];
  const casesOffset    = 0;
  const projectsOffset = results.cases.length;
  const usersOffset    = results.cases.length + results.projects.length;

  function handleSelect({ type, item }) {
    if (type === 'case') {
      logEvent('search.navigate', { metadata: { query, resultType: 'case',    resultId: item.id } });
      onNavigate({ view: 'cases',    caseId:    item.id });
    } else if (type === 'project') {
      logEvent('search.navigate', { metadata: { query, resultType: 'project', resultId: item.id } });
      onNavigate({ view: 'projects', projectId: item.id });
    } else if (type === 'user') {
      logEvent('search.navigate', { metadata: { query, resultType: 'user',    resultId: item.id } });
      onNavigate({ view: 'profile',  userId:    item.id });
    }
  }

  function handleKeyDown(e) {
    if (e.key === 'Escape') { onClose(); return; }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setFocusedIndex(i => Math.min(i + 1, allResults.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFocusedIndex(i => Math.max(i - 1, -1));
    } else if (e.key === 'Enter' && focusedIndex >= 0) {
      handleSelect(allResults[focusedIndex]);
    }
  }

  const searched      = query.length >= 2;
  const totalResults  = results.cases.length + results.projects.length + results.users.length;

  const sectionHeader = (label) => (
    <div className="px-4 py-1.5 text-[11px] font-semibold text-gray-400 uppercase tracking-wider bg-gray-50 border-b border-gray-100">
      {label}
    </div>
  );

  const resultRow = (globalIdx, icon, title, badge, onClick) => (
    <button
      key={globalIdx}
      className={`w-full flex items-center justify-between px-4 py-2.5 text-left transition-colors text-sm border-b border-gray-50 last:border-0 ${focusedIndex === globalIdx ? 'bg-blue-50' : 'hover:bg-gray-50'}`}
      onClick={onClick}
      onMouseEnter={() => setFocusedIndex(globalIdx)}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {icon}
        <span className="font-medium text-gray-800 truncate">{title}</span>
        {badge && <span className="text-[11px] text-gray-500 capitalize bg-gray-100 px-1.5 py-0.5 rounded flex-shrink-0">{badge}</span>}
      </div>
      <span className="text-xs text-blue-500 flex-shrink-0 ml-3">{t('search.view')} →</span>
    </button>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] bg-black/40"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-xl mx-4 overflow-hidden flex flex-col"
        style={{ maxHeight: '70vh' }}
        onKeyDown={handleKeyDown}
      >
        {/* Input row */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-200 flex-shrink-0">
          {searching
            ? <div className="w-4 h-4 border-2 border-blue-200 border-t-blue-600 rounded-full animate-spin flex-shrink-0" />
            : <Search className="w-4 h-4 text-gray-400 flex-shrink-0" />
          }
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => { setQuery(e.target.value); setFocusedIndex(-1); }}
            onKeyDown={handleKeyDown}
            placeholder={t('search.placeholder')}
            className="flex-1 outline-none text-gray-800 text-sm bg-transparent placeholder:text-gray-400"
          />
          {query
            ? <button onClick={() => { setQuery(''); setFocusedIndex(-1); inputRef.current?.focus(); }}
                className="text-gray-400 hover:text-gray-600 transition-colors">
                <X className="w-4 h-4" />
              </button>
            : null
          }
          <kbd className="text-xs text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded font-mono select-none">Esc</kbd>
        </div>

        {/* Results */}
        <div className="overflow-y-auto">
          {!searched && (
            <div className="px-4 py-10 text-center text-sm text-gray-400">{t('search.empty')}</div>
          )}
          {searched && !searching && totalResults === 0 && (
            <div className="px-4 py-10 text-center text-sm text-gray-400">
              {t('search.no_results')} &ldquo;{query}&rdquo;
            </div>
          )}

          {searched && results.cases.length > 0 && (
            <div>
              {sectionHeader(t('search.cases'))}
              {results.cases.map((c, i) =>
                resultRow(
                  casesOffset + i,
                  <FolderOpen className="w-4 h-4 text-blue-400 flex-shrink-0" />,
                  c.title,
                  c.status?.replace(/_/g, ' '),
                  () => handleSelect({ type: 'case', item: c })
                )
              )}
            </div>
          )}

          {searched && results.projects.length > 0 && (
            <div>
              {sectionHeader(t('search.projects'))}
              {results.projects.map((p, i) =>
                resultRow(
                  projectsOffset + i,
                  <Layers className="w-4 h-4 text-purple-400 flex-shrink-0" />,
                  p.name,
                  p.status?.replace(/_/g, ' '),
                  () => handleSelect({ type: 'project', item: p })
                )
              )}
            </div>
          )}

          {searched && results.users.length > 0 && (
            <div>
              {sectionHeader(t('search.people'))}
              {results.users.map((u, i) =>
                resultRow(
                  usersOffset + i,
                  <Users className="w-4 h-4 text-green-500 flex-shrink-0" />,
                  u.full_name || u.email,
                  u.role,
                  () => handleSelect({ type: 'user', item: u })
                )
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================
// ROOT APP
// ============================================================
function StartDateMonitor({ auth }) {
  const [monitorCases, setMonitorCases] = useState([]);
  useEffect(() => {
    if (!auth?.user?.id) return;
    supabase.from("cases")
      .select("id, title, status, start_date, client_id, case_assignments(consultant_id)")
      .eq("status", "assigned")
      .not("start_date", "is", null)
      .then(({ data }) => setMonitorCases(data ?? []));
  }, [auth?.user?.id]);
  useStartDateMonitor(auth, monitorCases);
  return null;
}

// Shown while a logged-in user's profile is still loading. Without it the app fell
// through to the main layout with no profile/role — a dark, empty screen (especially on
// mobile, where the sidebar is hidden) until the user refreshed.
function ProfileLoadingScreen({ onRetry, onSignOut }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="arena-dark min-h-screen flex flex-col items-center justify-center gap-4 bg-gray-50 p-6 text-center">
      <div className="w-10 h-10 border-4 border-blue-200 border-t-blue-600 rounded-full animate-spin" />
      {slow && (
        <div className="space-y-3">
          <p className="text-sm text-gray-500">Your profile is taking longer than usual to load.</p>
          <div className="flex gap-2 justify-center">
            <button onClick={onRetry} className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-xl hover:bg-blue-700">Retry</button>
            <button onClick={onSignOut} className="px-4 py-2 text-sm text-gray-500 border border-gray-200 rounded-xl hover:bg-gray-50">Sign out</button>
          </div>
        </div>
      )}
    </div>
  );
}

function SetNewPasswordScreen({ onDone }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm]   = useState('');
  const [saving, setSaving]     = useState(false);
  const [error, setError]       = useState('');
  const [done, setDone]         = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    if (password.length < 6) { setError('Password must be at least 6 characters.'); return; }
    if (password !== confirm) { setError("Passwords don't match."); return; }
    setSaving(true); setError('');
    const { error: err } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (err) { setError(err.message); return; }
    setDone(true);
    setTimeout(() => onDone(), 1500);
  }

  const NAV_CSS = `
    @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@600;700;800&display=swap');
    .snp-nav{position:sticky;top:0;z-index:10;height:60px;padding:0 24px;
      background:rgba(11,15,26,.95);backdrop-filter:blur(12px);
      border-bottom:1px solid rgba(255,255,255,.07);
      display:flex;align-items:center;}
    .snp-nav-arena{font-family:'Plus Jakarta Sans',sans-serif;font-size:1.45rem;font-weight:800;color:#4F6EF7;letter-spacing:-.04em;}
    .snp-nav-rest{font-family:'Plus Jakarta Sans',sans-serif;font-size:.85rem;font-weight:600;color:rgba(255,255,255,.55);margin-left:6px;}
    .snp-input{width:100%;background:#1a2437;border:1px solid rgba(79,110,247,.2);border-radius:10px;padding:11px 14px;font-size:14px;color:#f1f5f9;outline:none;box-sizing:border-box;font-family:'Plus Jakarta Sans',Arial,sans-serif;}
    .snp-input:focus{border-color:rgba(79,110,247,.6);box-shadow:0 0 0 3px rgba(79,110,247,.12);}
    .snp-input::placeholder{color:#475569;}
  `;

  return (
    <div style={{
      minHeight: "100vh", background: "#0B0F1A",
      backgroundImage: "radial-gradient(circle at 70% -10%,rgba(79,110,247,.22) 0%,transparent 65%),linear-gradient(rgba(79,110,247,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(79,110,247,.07) 1px,transparent 1px)",
      backgroundSize: "100% 100%,48px 48px,48px 48px",
    }}>
      <style>{NAV_CSS}</style>

      {/* Nav bar — matches AuthScreen */}
      <nav className="snp-nav">
        <NovaLandingMark size={32} />
        <span className="snp-nav-arena">Arena</span>
        <span className="snp-nav-rest">Solutions Platform<Tm /></span>
      </nav>

      {/* Centered content */}
      <div style={{ display:"flex", alignItems:"center", justifyContent:"center", padding:"16px", minHeight:"calc(100vh - 60px)" }}>
        <div style={{ width:"100%", maxWidth:448 }}>

          {/* Logo block — matches AuthScreen */}
          <div style={{ textAlign:"center", marginBottom:32 }}>
            <div style={{ display:"inline-flex", alignItems:"center", justifyContent:"center", marginBottom:16 }}>
              <NovaLandingMark size={176} />
            </div>
            <h1 style={{ margin:"0 0 4px", fontSize:24, fontWeight:800, color:"#f1f5f9", letterSpacing:"-0.02em" }}>
              <span style={{ color:"#4F6EF7" }}>Arena</span> Solutions Platform<Tm />
            </h1>
            <p style={{ margin:0, color:"#4F6EF7", fontSize:14 }}>Consultant Case Management</p>
          </div>

          {/* Card — matches AuthScreen rounded-2xl shadow-xl p-8 */}
          <div style={{ background:"#131c2e", borderRadius:16, padding:32, boxShadow:"0 25px 50px rgba(0,0,0,.35)" }}>

            {/* Tab row — matches AuthScreen tabs, display-only */}
            <div style={{ display:"flex", borderRadius:12, padding:4, background:"#0d1424", marginBottom:24 }}>
              <span style={{ flex:1, textAlign:"center", padding:"8px 0", borderRadius:8, background:"#1a2642", color:"#f1f5f9", fontWeight:600, fontSize:14, fontFamily:"'Plus Jakarta Sans',sans-serif" }}>
                Sign in to Arena
              </span>
              <span style={{ flex:1, textAlign:"center", padding:"8px 0", color:"#475569", fontSize:14 }}>
                Create Account
              </span>
            </div>

            {done ? (
              <div style={{ textAlign:"center", padding:"16px 0" }}>
                <div style={{ fontSize:40, marginBottom:12, color:"#10b981" }}>✓</div>
                <p style={{ fontWeight:700, color:"#f1f5f9", margin:"0 0 6px", fontSize:16 }}>Password updated!</p>
                <p style={{ fontSize:13, color:"#94a3b8", margin:0 }}>Signing you in…</p>
              </div>
            ) : (
              <form onSubmit={handleSubmit}>
                <p style={{ margin:"0 0 20px", fontSize:14, color:"#94a3b8" }}>Enter your new password below.</p>
                {error && (
                  <div style={{ background:"rgba(239,68,68,.1)", border:"1px solid rgba(239,68,68,.25)", borderRadius:10, padding:"10px 14px", marginBottom:16, fontSize:13, color:"#fca5a5" }}>
                    {error}
                  </div>
                )}
                <div style={{ marginBottom:16 }}>
                  <label style={{ display:"block", fontSize:13, fontWeight:600, color:"#94a3b8", marginBottom:6 }}>New password</label>
                  <input className="snp-input" type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Min 6 characters" required autoFocus />
                </div>
                <div style={{ marginBottom:24 }}>
                  <label style={{ display:"block", fontSize:13, fontWeight:600, color:"#94a3b8", marginBottom:6 }}>Confirm password</label>
                  <input className="snp-input" type="password" value={confirm} onChange={e => setConfirm(e.target.value)} placeholder="Repeat password" required />
                </div>
                <button type="submit" disabled={saving}
                  style={{ width:"100%", background:"#4F6EF7", color:"#fff", fontWeight:700, fontSize:15, border:"none", borderRadius:12, padding:"13px", cursor:saving?"not-allowed":"pointer", opacity:saving?0.6:1, transition:"opacity .15s", fontFamily:"'Plus Jakarta Sans',sans-serif" }}>
                  {saving ? 'Saving…' : 'Update Password'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// Intercept /join/:token before any auth flow
const _joinMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/join\/([^/?#]+)/);
// Intercept /share/:token — public read-only project view, no auth required
const _shareMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/share\/([^/?#]+)/);
// Intercept /approve/:token — tokenized blueprint review view, no auth required
const _approveMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/approve\/([^/?#]+)/);
// Intercept /review/:token — customer-facing spec review link, no auth required
const _reviewMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/review\/([^/?#]+)/);
// Intercept /questions/:token — customer answers the open questions of a case, no auth required
const _questionsMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/questions\/([^/?#]+)/);
// Intercept /proposal/:token — customer proposal review link, no auth required
const _proposalMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/proposal\/([^/?#]+)/);
const _proposalPreviewMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/proposal-preview\/([^/?#]+)/);
// /terminos (/terms) and /privacidad (/privacy) — public legal pages
const _docMatch = typeof window !== 'undefined' && window.location.pathname === '/doc';
const _legalMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/(terminos|terms|privacidad|privacy)\/?$/);
// Intercept /hh-invite/:token and /hh/:code — headhunter candidate invitation / personal link
const _hhInviteMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/hh-invite\/([^/?#]+)/);
const _hhRefMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/hh\/([^/?#]+)/);
// Intercept /i/:token and /unsubscribe/:token — prospect invitation link / stop invitations
const _prospectInviteMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/i\/([a-f0-9]+)\/?$/);
const _unsubscribeMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/unsubscribe\/([a-f0-9]+)\/?$/);
// Intercept /tech-report/:token — technical tests report for the customer (decision on the alternatives)
const _techReportMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/tech-report\/([0-9a-f-]{36})\/?$/);
// Intercept /clean-core/:token — Clean Core report of the request for the customer (accept, ask for estimates)
const _cleanCoreMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/clean-core\/([0-9a-f-]{36})\/?$/);
// Intercept /project-status/:token — status of the selected cases of a project for the customer (live, no login)
const _projectStatusMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/project-status\/([0-9a-f-]{36})\/?$/);
// Intercept /customer-status/:token — status of the selected cases of all the projects of a customer (live, no login)
const _customerStatusMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/customer-status\/([0-9a-f-]{36})\/?$/);
// Intercept /case-hours/:token — hours report of a case for the customer (live hours, no login)
const _caseHoursMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/case-hours\/([0-9a-f-]{36})\/?$/);
// /landing and /video — always the public landing (also for visitors who signed in before on this browser, who get
// the login at /); /video scrolls to the promotional video and plays it. Linked from the invitation e-mails.
const _landingMatch = typeof window !== 'undefined' && window.location.pathname.match(/^\/(landing|video)\/?$/);
// /welcome — presentation page of a customer-user invitation (link of the invitation e-mail)
const _welcomeMatch = typeof window !== 'undefined' && /^\/welcome\/?$/.test(window.location.pathname);
// Visits to the pages of the links sent by e-mail (Settings → Visits → "Links sent").
{
  const _linkKind = _reviewMatch ? 'review' : _approveMatch ? 'approve' : _questionsMatch ? 'questions' : _proposalMatch ? 'proposal'
    : _techReportMatch ? 'tech_report' : _projectStatusMatch ? 'project_status' : _customerStatusMatch ? 'customer_status' : _caseHoursMatch ? 'case_hours' : _prospectInviteMatch ? 'invite' : null;
  if (_linkKind) trackLinkVisit(_linkKind);
}

// Renders children only when the role permission matrix allows `cap` (inside the settings provider).
function PermGate({ auth, cap, fallback = null, children }) {
  const { can } = usePermissions(auth);
  return can(cap) ? children : fallback;
}

export default function App() {
  const auth = useAuth();
  const [activeView, setActiveView]       = useState("dashboard");
  const [authed, setAuthed]               = useState(false);
  const [signupResumed, setSignupResumed] = useState(false);
  const [showAuth, setShowAuth]           = useState(() => {
    // A customer-user invitation link (/?signup=<email>) opens the sign-up directly.
    try { return new URLSearchParams(window.location.search).has('signup') || !!localStorage.getItem('arena_returning'); } catch { return false; }
  });
  const [onboardingRole, setOnboarding]   = useState(null); // role string or null
  const unreadCount                       = useUnreadCount();
  const [searchOpen, setSearchOpen]       = useState(false);
  const [sidebarOpen, setSidebarOpen]     = useState(false);
  const [pendingCaseId, setPendingCaseId] = useState(null);
  const [pendingProjectId, setPendingProjectId] = useState(null);
  // Where "Back" from a project opened elsewhere returns (e.g. Partner → Projects); null = the projects list.
  const [projectReturnTo, setProjectReturnTo] = useState(null);
  const [pendingUserId, setPendingUserId] = useState(null);
  const [pendingUserBackView, setPendingUserBackView] = useState("settings");
  const [pendingClientId, setPendingClientId] = useState(null);
  const [stripeBanner, setStripeBanner] = useState(null); // null | 'success' | 'cancel'
  const [profileInitialTab, setProfileInitialTab] = useState(null);

  // Navigate to Profile → AI tab when AiLimitModal "Add my key" is clicked
  useEffect(() => {
    function onNavToProfileAi() {
      setProfileInitialTab("ai");
      setActiveView("profile");
    }
    window.addEventListener("nav-to-profile-ai", onNavToProfileAi);
    return () => window.removeEventListener("nav-to-profile-ai", onNavToProfileAi);
  }, []);

  // Navigate to a consultant's full profile from ConsultantProfilePanel
  useEffect(() => {
    function onNavToConsultantProfile(e) {
      const userId = e.detail?.userId;
      if (!userId) return;
      if (e.detail?.projectId) setPendingProjectId(e.detail.projectId);   // "Back" reopens that project
      setPendingUserId(userId);
      setPendingUserBackView(activeView ?? "settings");
      setActiveView("profile");
    }
    window.addEventListener("nav-to-consultant-profile", onNavToConsultantProfile);
    return () => window.removeEventListener("nav-to-consultant-profile", onNavToConsultantProfile);
  }, [activeView]);   // "Back" returns to the view the profile was opened from

  // Navigate from notification bell click
  useEffect(() => {
    function onNavFromNotification(e) {
      const { view, tab, caseId } = e.detail ?? {};
      if (!view) return;
      if (view === "profile") {
        setProfileInitialTab(tab ?? null);
        setPendingUserId(null);
        setActiveView("profile");
      } else if (view === "cases" && caseId) {
        setPendingCaseId(caseId);
        setActiveView("cases");
      } else {
        setActiveView(view);
      }
    }
    window.addEventListener("nav-from-notification", onNavFromNotification);
    return () => window.removeEventListener("nav-from-notification", onNavFromNotification);
  }, []);

  // Sync authed state with auth session.
  // A session found when the app loads (refresh, magic-link/OAuth redirect) logs the user
  // in directly. While the sign-in/sign-up screen is open, it calls onAuth itself when it
  // is finished — don't jump ahead of it: entering the sign-up verification code creates
  // the session before the role/profile step, and switching to the app at that moment
  // skipped that step and showed the main layout before any profile existed.
  const initialAuthSynced = useRef(false);
  useEffect(() => {
    if (auth.loading) return;
    if (!auth.user) { setAuthed(false); initialAuthSynced.current = true; return; }
    if (!initialAuthSynced.current || !showAuth) setAuthed(true);
    initialAuthSynced.current = true;
    try { localStorage.setItem('arena_returning', '1'); } catch {}
  }, [auth.loading, auth.user, showAuth]);

  // Deep link from emails: ?case=<id> opens that case once signed in.
  useEffect(() => {
    if (!auth.user?.id) return;
    const params = new URLSearchParams(window.location.search);
    const cid = params.get('case');
    if (!cid || !/^[0-9a-f-]{36}$/i.test(cid)) return;
    // Queued analysis run by the analysis runner: the case runs "Run all analysis" when it opens.
    const job = params.get('autorun');
    if (job) { setAutorun(job, cid, params.get('autorun_kind') || 'analysis_all'); params.delete('autorun'); params.delete('autorun_kind'); }
    setPendingCaseId(cid);
    setActiveView('cases');
    params.delete('case');
    const rest = params.toString();
    window.history.replaceState(null, '', rest ? `?${rest}` : window.location.pathname);
  }, [auth.user?.id]);

  // Handle Stripe return URL (?stripe=success|cancel)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const stripeParam = params.get('stripe');
    if (stripeParam === 'success' || stripeParam === 'cancel') {
      setStripeBanner(stripeParam);
      params.delete('stripe');
      params.delete('plan');
      const newSearch = params.toString();
      window.history.replaceState(null, '', newSearch ? `?${newSearch}` : window.location.pathname);
      if (stripeParam === 'success') setTimeout(() => setStripeBanner(null), 8000);
      else setTimeout(() => setStripeBanner(null), 5000);
    }
  }, []);

  // Global Cmd+K / Ctrl+K shortcut
  useEffect(() => {
    const handler = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // /share/:token — public read-only project view, no login needed
  if (_shareMatch) {
    return devA(
      <LanguageProvider>
        <ProjectShareView token={_shareMatch[1]} />
      </LanguageProvider>
    );
  }

  // /approve/:token — tokenized blueprint review, no login needed
  if (_approveMatch) {
    return devA(<ApprovalView token={_approveMatch[1]} />);
  }

  // /review/:token — customer-facing spec review link, no login needed
  if (_reviewMatch) {
    return devA(withLegal(<CustomerSpecReviewView token={_reviewMatch[1]} />));
  }

  // /questions/:token — customer answers the case's open questions, no login needed
  if (_questionsMatch) {
    return withLegal(<CustomerQuestionsView token={_questionsMatch[1]} />);   // own light / dark, like the tech report
  }
  // /proposal/:token — customer proposal (accept / ask for changes / reject), no login needed
  if (_proposalMatch) {
    return devA(withLegal(<ProposalReviewView token={_proposalMatch[1]} />));
  }
  // /proposal-preview/:id — consultant previews the customer page before sending (data from localStorage)
  if (_proposalPreviewMatch) {
    return devA(<ProposalPreviewPage id={_proposalPreviewMatch[1]} />);
  }
  if (_docMatch) return devA(<DocViewerPage />);
  if (_legalMatch) {
    return <LegalPage kind={["terminos", "terms"].includes(_legalMatch[1]) ? "terms" : "privacy"} />;
  }

  // /hh-invite/:token, /hh/:code — consultant accepts a headhunter's representation
  if (_hhInviteMatch) return devA(<HHInviteView token={_hhInviteMatch[1]} />);
  if (_hhRefMatch) return devA(<HHInviteView code={_hhRefMatch[1]} />);
  // /i/:token, /unsubscribe/:token — prospect invitation e-mails
  if (_prospectInviteMatch) return devA(withLegal(<ProspectInviteView token={_prospectInviteMatch[1]} />));
  if (_unsubscribeMatch) return devA(withLegal(<ProspectInviteView token={_unsubscribeMatch[1]} unsubscribe />));
  if (_techReportMatch) return withLegal(<TechReportView token={_techReportMatch[1]} />);
  if (_cleanCoreMatch) return withLegal(<CleanCoreReportView token={_cleanCoreMatch[1]} />);
  if (_projectStatusMatch) return withLegal(<ProjectStatusView token={_projectStatusMatch[1]} />);
  if (_customerStatusMatch) return withLegal(<ProjectStatusView token={_customerStatusMatch[1]} scope="customer" />);
  if (_caseHoursMatch) return withLegal(<CaseHoursReportView token={_caseHoursMatch[1]} />);
  if (_welcomeMatch) return withLegal(<CustomerWelcomeView />);
  if (_landingMatch) return (
    <SystemSettingsProvider>
      <LandingView focusVideo={_landingMatch[1] === 'video'} onSignIn={() => {
        try { localStorage.setItem('arena_returning', '1'); } catch {}
        window.location.href = '/';
      }} />
    </SystemSettingsProvider>
  );

  // /join/:token — show branded join screen before any auth check
  if (_joinMatch) {
    return devA(
      <LanguageProvider userId={null}>
        <SystemSettingsProvider>
          <JoinScreen
            token={_joinMatch[1]}
            onJoined={() => {
              // After successful signup, clear the /join path and reload into the app
              window.history.replaceState(null, "", "/");
              window.location.reload();
            }}
          />
        </SystemSettingsProvider>
      </LanguageProvider>
    );
  }

  if (auth.loading) {
    return (
      <div className="arena-dark min-h-screen flex items-center justify-center bg-gray-50">
        <div className="w-10 h-10 border-4 border-blue-200 border-t-blue-600 rounded-full animate-spin" />
      </div>
    );
  }

  if (auth.isPasswordRecovery) {
    return <SetNewPasswordScreen onDone={() => { auth.clearPasswordRecovery(); setAuthed(true); setShowAuth(false); }} />;
  }

  if (!authed || !auth.user) {
    if (!showAuth) {
      return (
        <SystemSettingsProvider>
          <LandingView onSignIn={() => {
            try { localStorage.setItem('arena_returning', '1'); } catch {}
            setShowAuth(true);
          }} />
        </SystemSettingsProvider>
      );
    }
    return (
      <SystemSettingsProvider>
        <LanguageProvider userId={null}>
          <AuthScreen
            onBack={() => setShowAuth(false)}
            onAuth={(newRole = null) => {
              try { localStorage.setItem('arena_returning', '1'); } catch {}
              // The sign-up profile step saved name/role/approval after the session (and a
              // first profile fetch) existed — reload it so the app doesn't act on stale data.
              auth.refreshProfile();
              setAuthed(true);
              setShowAuth(false);
              if (newRole) setOnboarding(newRole);
            }} />
        </LanguageProvider>
      </SystemSettingsProvider>
    );
  }

  // Signed in, but the sign-up profile step was never finished (e.g. Supabase confirmed the
  // email right away and the page was reloaded): let them finish it instead of showing
  // "Account under review" with no role / partner choice saved.
  if (auth.profile && auth.profile.verification_status === 'pending' && !auth.profile.approved_at
      && !auth.user?.user_metadata?.role && !signupResumed) {
    return (
      <SystemSettingsProvider>
        <LanguageProvider userId={null}>
          <AuthScreen
            resumeUser={auth.user}
            onBack={() => {}}
            onSignOut={async () => { await auth.signOut(); setAuthed(false); setShowAuth(true); }}
            onAuth={(newRole = null) => {
              setSignupResumed(true);
              auth.refreshProfile();
              if (newRole) setOnboarding(newRole);
            }} />
        </LanguageProvider>
      </SystemSettingsProvider>
    );
  }

  // Logged in but the profile hasn't loaded yet: never render the app without it.
  if (!auth.profile) {
    return (
      <ProfileLoadingScreen
        onRetry={() => auth.refreshProfile()}
        onSignOut={async () => { await auth.signOut(); setAuthed(false); setShowAuth(true); }}
      />
    );
  }

  function completeOnboarding(view = "dashboard") {
    setOnboarding(null);
    setActiveView(view);
  }

  // Show role-specific onboarding wizard for new signups — full-screen, no sidebar
  if (onboardingRole && auth.user) {
    const bg = "arena-dark min-h-screen bg-[#EAF4FD] p-6";
    let inner;
    if (onboardingRole === "customer_member") {
      inner = <CustomerMemberWelcomeView auth={auth} onComplete={view => completeOnboarding(view)} />;
    } else if (onboardingRole === "consultant") {
      inner = <ConsultantOnboardingView auth={auth} onComplete={() => completeOnboarding("profile")} />;
    } else if (onboardingRole === "client") {
      inner = <ClientOnboardingView auth={auth} onComplete={() => completeOnboarding("client-profile")} />;
    } else if (onboardingRole === "invited_client") {
      inner = <InvitedClientOnboardingView auth={auth} onComplete={() => completeOnboarding("my-cases")} />;
    } else if (onboardingRole === "key_user" || onboardingRole === "internal_consultant" || onboardingRole === "project_manager") {
      inner = <ConsultantOnboardingView auth={auth} onComplete={() => completeOnboarding("cases")} />;
    } else if (onboardingRole === "area_leader") {
      inner = <ManagerAdminWelcomeView auth={auth} onComplete={() => completeOnboarding("leader-cases")} />;
    } else if (onboardingRole === "dispatch") {
      inner = <ManagerAdminWelcomeView auth={auth} onComplete={() => completeOnboarding("dispatch-queue")} />;
    } else if (onboardingRole === "headhunter") {
      inner = <ManagerAdminWelcomeView auth={auth} onComplete={() => completeOnboarding("hh-pipeline")} />;
    } else if (onboardingRole === "final_user") {
      inner = <ClientOnboardingView auth={auth} onComplete={() => completeOnboarding("my-cases")} />;
    } else {
      inner = <ManagerAdminWelcomeView auth={auth} onComplete={() => completeOnboarding("dashboard")} />;
    }
    return (
      <SystemSettingsProvider>
        <LanguageProvider userId={auth.user?.id} initialLang={auth.profile?.language_pref}>
          <div className={bg}>{inner}</div>
        </LanguageProvider>
      </SystemSettingsProvider>
    );
  }

  async function handleSignOut(reason) {
    await auth.signOut(typeof reason === "string" ? reason : "signed_out");
    setAuthed(false);
    setOnboarding(null);
    setActiveView("dashboard");
    setShowAuth(true);
  }

  function renderView() {
    // Invited clients are locked to dashboard + their cases only
    if (auth.isInvitedClient && !["dashboard","my-cases","notifications","client-profile"].includes(activeView)) {
      return <CasesView auth={auth} initialCaseId={pendingCaseId} />;
    }

    switch (activeView) {
      case "dashboard":      return auth.isHeadhunter
                               ? <HeadhunterDashboard auth={auth} onNavigate={setActiveView} />
                               : <Dashboard auth={auth} onNavigate={setActiveView} />;
      case "hh-candidates":  return auth.isHeadhunter ? <HeadhunterCandidates auth={auth} /> : <Dashboard auth={auth} />;
      case "hh-pipeline":    return auth.isHeadhunter ? <HeadhunterPipeline auth={auth} /> : <Dashboard auth={auth} />;
      case "hh-placements":  return auth.isHeadhunter ? <HeadhunterPlacements auth={auth} /> : <Dashboard auth={auth} />;
      case "projects":       return <ProjectsView auth={auth} initialProjectId={pendingProjectId} returnTo={projectReturnTo}
                                onNavigate={(view) => { setProjectReturnTo(null); setPendingProjectId(null); setActiveView(view); }} />;
      case "invitations":    return <InvitationsView auth={auth} />;
      case "my-links":       return <MyLinksView />;
      case "sales":          return <SalesView auth={auth} onNavigate={(view, opts) => { if (view === "projects") { setPendingProjectId(opts?.projectId ?? null); setProjectReturnTo(null); } setActiveView(view); }} />;
      case "partner":        return <PartnerView auth={auth} onNavigate={(view, opts) => { if (view === "projects") { setPendingProjectId(opts?.projectId ?? null); setProjectReturnTo(opts?.projectId ? "partner" : null); } setActiveView(view); }} />;
      case "cases":          return <CasesView auth={auth} initialCaseId={pendingCaseId} />;
      case "my-cases":       return <CasesView auth={auth} initialCaseId={pendingCaseId} />;
      case "arena":          return <ArenaView auth={auth} onNavigate={({ view, clientId }) => { setPendingClientId(clientId ?? null); setActiveView(view); }} />;
      case "profile":        return pendingUserId
                               ? <ConsultantProfileView userId={pendingUserId} onBack={() => { setActiveView(pendingUserBackView ?? "settings"); setPendingUserId(null); }} />
                               : <ProfileView auth={auth} initialTab={profileInitialTab} key={profileInitialTab} />;
      case "consultants":    return <ConsultantsView auth={auth} onNavigate={({ view, clientId }) => { setPendingClientId(clientId ?? null); setActiveView(view); }} />;
      case "users":          return auth.isAdmin ? <UsersView /> : <Dashboard auth={auth} />;
      case "reports":        return <PermGate auth={auth} cap="view_reports" fallback={<Dashboard auth={auth} />}><ReportsView /></PermGate>;
      case "sla":            return (auth.isAdmin || auth.isManager) ? <SlaMonitor onOpenCase={id => { setPendingCaseId(id); setActiveView("cases"); }} /> : <Dashboard auth={auth} />;
      case "db-connections": return <DbConnectionsView auth={auth} />;
      case "team-members":   return <ClientTeamView auth={auth} />;
      case "client-profile": return (auth.isClient || auth.isInvitedClient || ((auth.isAdmin || auth.isManager) && pendingClientId))
        ? <ClientProfileView auth={auth} clientId={pendingClientId ?? auth.user?.id} onBack={pendingClientId ? () => { setPendingClientId(null); setActiveView("settings"); } : null} />
        : <Dashboard auth={auth} />;
      case "lifecycle":      return (auth.isAdmin || auth.isManager) ? <LifecycleSettingsView auth={auth} /> : <Dashboard auth={auth} />;
      case "settings":       return (auth.isAdmin || auth.isManager) ? <SystemSettingsView auth={auth} onNavigate={({ view, userId, clientId }) => { setPendingUserId(userId ?? null); setPendingUserBackView("settings"); setPendingClientId(clientId ?? null); setActiveView(view); }} /> : <Dashboard auth={auth} />;
      case "audit_log":      return <PermGate auth={auth} cap="view_audit_log" fallback={<Dashboard auth={auth} />}>
          <AuditLogDashboard onNavigate={({ view, caseId, projectId, userId }) => {
            setPendingCaseId(caseId ?? null);
            setPendingProjectId(projectId ?? null); setProjectReturnTo(null);
            setPendingUserId(userId ?? null);
            setPendingUserBackView("audit_log");
            setActiveView(view);
          }} />
        </PermGate>;
      case "approvals":      return (auth.isAdmin || auth.isManager) ? <UserApprovalQueue /> : <Dashboard auth={auth} />;
      case "templates":      return (auth.isAdmin || auth.isManager) ? <CaseTemplatesView auth={auth} /> : <Dashboard auth={auth} />;
      case "notifications":  return <NotificationsView />;
      case "my-reviews":    return <MyReviewsView auth={auth} />;
      case "invoices":       return <InvoicesView auth={auth} />;
      case "kanban":         return <KanbanView auth={auth} />;
      case "time":           return <TimeEntriesView auth={auth} />;
      case "real-time":      return auth.isAdmin ? <RealTimeView auth={auth} /> : <Dashboard auth={auth} />;
      case "reuse":          return auth.isAdmin ? <ReuseView /> : <Dashboard auth={auth} />;
      case "dispatch-queue": return (auth.role === 'dispatch' || auth.isAdmin || auth.isManager) ? <DispatchView auth={auth} /> : <Dashboard auth={auth} />;
      case "leader-cases":   return <AreaLeaderView auth={auth} onNavigate={({ view, caseId }) => { setPendingCaseId(caseId ?? null); setActiveView(view); }} />;
      case "spec-review":    return <SpecReviewView auth={auth} onNavigate={({ view, caseId }) => { setPendingCaseId(caseId ?? null); setActiveView(view); }} />;
      // SAP migration: one entry with tabs; the old view ids open the matching tab.
      case "migration":      return (auth.isAdmin || auth.isManager) ? <MigrationWorkspace auth={auth} initialTab="projects" /> : <Dashboard auth={auth} />;
      case "transport":      return (auth.isAdmin || auth.isManager) ? <MigrationWorkspace auth={auth} initialTab="transport" /> : <Dashboard auth={auth} />;
      case "fitgap":         return (auth.isAdmin || auth.isManager) ? <MigrationWorkspace auth={auth} initialTab="fitgap" /> : <Dashboard auth={auth} />;
      case "testing":        return (auth.isAdmin || auth.isManager) ? <MigrationWorkspace auth={auth} initialTab="testing" /> : <Dashboard auth={auth} />;
      default:               return <Dashboard auth={auth} />;
    }
  }

  if (auth.profile && auth.profile.verification_status !== 'approved') {
    return (
      <SystemSettingsProvider>
        <LanguageProvider userId={auth.user?.id} initialLang={auth.profile?.language_pref}>
          <PendingApprovalScreen auth={auth} />
        </LanguageProvider>
      </SystemSettingsProvider>
    );
  }

  {/* Profile gate: consultant needs headline, client needs company_name */}
  if (auth.profile?.verification_status === 'approved') {
    const _role = auth.profile.role;
    const _cpC  = Array.isArray(auth.profile.consultant_profiles) ? auth.profile.consultant_profiles[0] : auth.profile.consultant_profiles;
    const _cpCl = Array.isArray(auth.profile.client_profiles)    ? auth.profile.client_profiles[0]    : auth.profile.client_profiles;
    const _done = (_role === "consultant"     && !!_cpC?.headline) ||
                  (_role === "client"         && !!_cpCl?.company_name) ||
                  (_role === "invited_client" && !!_cpCl?.company_name) ||
                  (_role !== "consultant" && _role !== "client" && _role !== "invited_client");
    if (!_done) {
      if (_role === "invited_client") {
        return (
          <SystemSettingsProvider>
            <LanguageProvider userId={auth.user?.id} initialLang={auth.profile?.language_pref}>
              <div className="arena-dark min-h-screen bg-[#EAF4FD] p-6">
                <InvitedClientOnboardingView auth={auth} onComplete={() => auth.refreshProfile()} />
              </div>
            </LanguageProvider>
          </SystemSettingsProvider>
        );
      }
      return (
        <LanguageProvider userId={auth.user?.id} initialLang={auth.profile?.language_pref}>
          <ProfileOnboardingScreen auth={auth} />
        </LanguageProvider>
      );
    }
  }

  return (
    <ThemeProvider initialTheme={auth.profile?.ui_theme} userId={auth.user?.id}>
    <SystemSettingsProvider>
      <LanguageProvider userId={auth.user?.id} initialLang={auth.profile?.language_pref}>
        <StartDateMonitor auth={auth} />
        <IdleGuard role={auth.role} onSignOut={handleSignOut} />
        {/* Terms of use: blocks the app until the current published version is accepted */}
        <LegalGate auth={auth}>{null}</LegalGate>
        <div className="min-h-screen bg-[#EAF4FD]">
          <Sidebar
            role={auth.role}
            activeView={activeView}
            onNav={v => {
              if (v === 'profile') setPendingUserId(null);
              if (v === 'cases' || v === 'my-cases') setPendingCaseId(null);
              if (v === 'projects') { setPendingProjectId(null); setProjectReturnTo(null); }
              setActiveView(v);
              setSidebarOpen(false);
            }}
            onSignOut={handleSignOut}
            profile={auth.profile}
            unreadCount={unreadCount}
            auth={auth}
            onSearchOpen={() => setSearchOpen(true)}
            mobileOpen={sidebarOpen}
            onMobileClose={() => setSidebarOpen(false)}
          />
          {searchOpen && (
            <GlobalSearch
              auth={auth}
              onNavigate={({ view, caseId, projectId, userId }) => {
                setPendingCaseId(caseId ?? null);
                setPendingProjectId(projectId ?? null); setProjectReturnTo(null);
                setPendingUserId(userId ?? null);
                setActiveView(view);
                setSearchOpen(false);
              }}
              onClose={() => setSearchOpen(false)}
            />
          )}
          {/* Stripe return banner */}
          {stripeBanner && (
            <div className={`fixed top-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-5 py-3 rounded-2xl shadow-xl text-sm font-semibold transition-all ${
              stripeBanner === 'success'
                ? 'bg-green-600 text-white'
                : 'bg-gray-700 text-gray-200'
            }`}>
              {stripeBanner === 'success' ? '✓ Subscription activated — welcome to your new plan!' : 'Checkout cancelled. You have not been charged.'}
              <button onClick={() => setStripeBanner(null)} className="ml-2 opacity-70 hover:opacity-100">✕</button>
            </div>
          )}

          <main className="md:ml-64 p-4 md:p-8 min-h-screen">
            {/* Mobile hamburger */}
            <button onClick={() => setSidebarOpen(true)}
              className="md:hidden fixed top-4 left-4 z-20 w-10 h-10 flex items-center justify-center rounded-xl bg-[#0B0F1A] text-white shadow-lg"
              aria-label="Open menu">
              <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
                <rect y="3" width="20" height="2" rx="1"/><rect y="9" width="20" height="2" rx="1"/><rect y="15" width="20" height="2" rx="1"/>
              </svg>
            </button>
            <div className="max-w-5xl mx-auto pt-12 md:pt-0">
              <AiKeyAlertBanner userId={auth?.user?.id} />
              <ErrorBoundary key={activeView}>
                {renderView()}
              </ErrorBoundary>
            </div>
          </main>
        </div>
      </LanguageProvider>
      <AiLimitModal />
    </SystemSettingsProvider>
    </ThemeProvider>
  );
}

