import { PauseCircle as _LPauseCircle } from "lucide-react";
import { useState } from "react";
import {
  Activity, AlertTriangle, BadgeCheck, Bookmark, BookmarkCheck, Check,
  CheckCircle2, Crosshair, Plane, Sparkles, Star, User, UserCheck, Wand2,
  X,
} from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { useT } from "../i18n/index.jsx";
import { useAuth } from "../hooks/useAuth.jsx";
import { usePlanConfig, useSystemSettings, useVisibilitySettings } from "../hooks/useSystemSettings.jsx";
import { logEvent } from "../lib/utils.js";
import { Badge, Spinner, TrustBadge } from "../components/ProfileComponents.jsx";
import { ConsultantProfileView } from "../components/ConsultantProfileView.jsx";
import { EmptyState, Input, Modal, Textarea } from "../components/ui.jsx";
import { fmtDate, fmt, cap, AVAIL_LABEL_KEYS, EXPERTISE_LABEL_KEYS, WORK_MODE_LABEL_KEYS } from "../lib/uiUtils.jsx";
import { DEFAULT_ACTIVITY_PHASES, INDUSTRY_AREAS, ROLE_COLORS, SAP_AREAS } from "../lib/businessConstants.js";
import { stars } from "../components/FeedComponents.jsx";
import { InviteConsultantDrawer } from "../components/InviteConsultantDrawer.jsx";
import { InvoiceModal } from "../components/InvoiceModal.jsx";
import { useCases, useRatings } from "../hooks/useCaseHooks.js";
import { useLeaderboard } from "../hooks/useNotificationHooks.js";
import { useConsultantProfile } from "../hooks/useProfileHooks.js";
import { ConsultantProfilePanel, useConsultantShortlist } from "./ArenaView.jsx";
import { PersonAvatar } from "./Projects.jsx";

function ConsultantsView({ auth, onNavigate }) {
  const { t } = useT();
  const [search, setSearch]           = useState("");
  const [profileView, setProfileView] = useState(null);
  const [matchCaseId, setMatchCaseId] = useState('');
  const [showShortlist, setShowShortlist] = useState(false);
  const { leaderboard, loading }      = useLeaderboard();
  const { cases: allCases }           = useCases({});
  const { shortlist, toggle: toggleShortlist, isShortlisted } = useConsultantShortlist();
  const visCfg = useVisibilitySettings();
  const authCtx = useAuth();

  const openCases = allCases.filter(c => c.status === 'estimated' || c.status === 'open');
  const matchCase = openCases.find(c => c.id === matchCaseId) ?? null;

  function matchScore(c) {
    if (!matchCase) return null;
    const caseSkills = matchCase.skills_required ?? [];
    const consultSkills = c.skills ?? [];
    const skillScore = caseSkills.length
      ? Math.min(consultSkills.filter(s => caseSkills.includes(s)).length / caseSkills.length, 1) * 50
      : 25;
    const minExp = matchCase.min_years_experience ?? 0;
    const expScore = minExp
      ? Math.min((c.years_experience ?? 0) / minExp, 1) * 35
      : 35;
    const ratingScore = c.avgRating ? (c.avgRating / 5) * 15 : 7.5;
    return Math.round(skillScore + expScore + ratingScore);
  }

  const isAdminOrManager = authCtx.isAdmin || authCtx.isManager;
  let filtered = leaderboard.filter(c =>
    (isAdminOrManager || visCfg.getCompanyVisibility(c.id) !== 'internal') &&
    (!search || c.user?.full_name?.toLowerCase().includes(search.toLowerCase()) ||
    c.skills?.some(s => s.toLowerCase().includes(search.toLowerCase())))
  );
  if (showShortlist) filtered = filtered.filter(c => isShortlisted(c.id));
  if (matchCase) filtered = [...filtered].sort((a, b) => (matchScore(b) ?? 0) - (matchScore(a) ?? 0));

  if (loading) return <Spinner />;

  return (
    <div>
      <div className="mb-4 flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t("nav.consultants")}</h1>
          <p className="text-gray-500 text-sm mt-1">{filtered.length} consultant{filtered.length !== 1 ? 's' : ''}</p>
        </div>
        <button onClick={() => setShowShortlist(p => !p)}
          className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold rounded-xl border transition-colors ${
            showShortlist
              ? "bg-amber-500 text-white border-amber-500"
              : "border-gray-300 text-gray-600 hover:border-amber-400 hover:text-amber-500"
          }`}>
          {showShortlist ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
          Shortlist {showShortlist && shortlist.size > 0 ? `(${shortlist.size})` : ''}
        </button>
      </div>

      {/* Toolbar: search + match case */}
      <div className="flex gap-3 mb-6 flex-wrap">
        <input value={search} onChange={e => setSearch(e.target.value)}
          placeholder={t("consultant.search_ph")}
          className="flex-1 min-w-[180px] border border-gray-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
        {openCases.length > 0 && (
          <div className="relative">
            <Crosshair size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
            <select value={matchCaseId} onChange={e => setMatchCaseId(e.target.value)}
              className="pl-8 pr-4 py-2 border border-gray-200 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 min-w-[190px]">
              <option value="">Match score: select case…</option>
              {openCases.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map(c => {
          const winRate = c.totalApps > 0 ? Math.round((c.acceptedCases / c.totalApps) * 100) : 0;
          const score   = matchScore(c);
          const pinned  = isShortlisted(c.id);
          return (
            <div key={c.id} onClick={() => setProfileView(c.id)}
              className={`bg-white rounded-2xl border shadow-sm p-5 cursor-pointer hover:shadow-md transition-all ${
                pinned ? "border-amber-300 ring-1 ring-amber-200" : "border-gray-100 hover:border-blue-200"
              }`}>
              {/* Header */}
              <div className="flex items-start gap-3 mb-3">
                <PersonAvatar name={c.user?.full_name} avatarUrl={c.user?.avatar_url} size={48} className="rounded-2xl" />
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-gray-900 truncate">{c.user?.full_name}</div>
                  <div className="text-xs text-gray-500 truncate">{c.headline ?? `${c.years_experience ?? 0}y exp`}</div>
                  {c.avgRating > 0 && (
                    <div className="flex items-center gap-1 mt-1">
                      <span className="text-yellow-400 text-xs">{stars(c.avgRating)}</span>
                      <span className="text-xs text-gray-500 font-semibold">{c.avgRating}</span>
                      <span className="text-xs text-gray-400">({c.ratingCount})</span>
                    </div>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                  <button
                    onClick={e => { e.stopPropagation(); toggleShortlist(c.id); }}
                    className={`transition-colors ${pinned ? "text-amber-500" : "text-gray-300 hover:text-amber-400"}`}>
                    {pinned ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
                  </button>
                  {score != null && (
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-lg ${
                      score >= 80 ? "bg-green-100 text-green-700"
                      : score >= 55 ? "bg-yellow-100 text-yellow-700"
                      : "bg-red-100 text-red-500"
                    }`}>{score}% match</span>
                  )}
                </div>
              </div>

              {/* Badges */}
              <div className="flex flex-wrap gap-1 mb-3">
                {c.expertise_level && (
                  <Badge className="bg-violet-100 text-violet-700">{EXPERTISE_LABEL_KEYS[c.expertise_level] ? t(EXPERTISE_LABEL_KEYS[c.expertise_level]) : cap(c.expertise_level)}</Badge>
                )}
                {c.availability_type && (
                  <Badge className="bg-teal-100 text-teal-700">{AVAIL_LABEL_KEYS[c.availability_type] ? t(AVAIL_LABEL_KEYS[c.availability_type]) : cap(fmt(c.availability_type))}</Badge>
                )}
                {c.hourly_rate != null && (
                  <Badge className="bg-green-100 text-green-700">${c.hourly_rate}/h</Badge>
                )}
              </div>

              {/* Win rate bar */}
              {c.totalApps > 0 && (
                <div className="mb-3">
                  <div className="flex items-center justify-between mb-1 text-xs">
                    <span className="text-gray-400">Win rate</span>
                    <span className="font-semibold text-gray-700">{winRate}% · {c.acceptedCases} won</span>
                  </div>
                  <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                    <div className="h-full bg-blue-500 rounded-full" style={{ width: `${winRate}%` }} />
                  </div>
                </div>
              )}

              {/* Skills */}
              {c.skills?.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {c.skills.slice(0, 4).map(s => {
                    const matched = matchCase?.skills_required?.includes(s);
                    return (
                      <span key={s} className={`px-2 py-0.5 rounded text-xs ${matched ? "bg-green-100 text-green-700 font-semibold" : "bg-blue-50 text-blue-600"}`}>{s}</span>
                    );
                  })}
                  {c.skills.length > 4 && (
                    <span className="px-2 py-0.5 bg-gray-50 text-gray-400 rounded text-xs">+{c.skills.length - 4}</span>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="col-span-full">
            <EmptyState Icon={UserCheck} title={showShortlist ? "No shortlisted consultants" : t("consultant.none_found")}
              subtitle={showShortlist ? "Bookmark consultants to build your shortlist" : t("consultant.try_search")} />
          </div>
        )}
      </div>

      {/* Consultant profile drawer */}
      {profileView && (
        <div className="fixed inset-0 z-50 flex">
          <div className="flex-1 bg-black/40" onClick={() => setProfileView(null)} />
          <ConsultantProfilePanel
            consultantId={profileView}
            onClose={() => setProfileView(null)}
            auth={auth}
            isShortlisted={isShortlisted(profileView)}
            onToggleShortlist={() => toggleShortlist(profileView)}
            openCases={openCases}
            onOpenClientProfile={onNavigate ? (clientId) => { setProfileView(null); onNavigate({ view: 'client-profile', clientId }); } : null}
          />
        </div>
      )}
    </div>
  );
}

function ConsultantDetailModal({ consultantId, auth }) {
  const { t } = useT();
  const { profile, availability, loading } = useConsultantProfile(consultantId);
  const { ratings, avgRating }             = useRatings(consultantId);
  const [ratingForm, setRatingForm]        = useState({ score: 5, comment: "" });
  const [ratingModal, setRatingModal]      = useState(false);
  const { submitRating }                   = useRatings(consultantId);

  if (loading) return <Spinner />;

  async function handleRate() {
    try {
      await submitRating({ score: ratingForm.score, comment: ratingForm.comment });
      setRatingModal(false);
    } catch(e) { alert(e.message); }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <div className="w-16 h-16 rounded-2xl bg-blue-100 text-blue-600 flex items-center justify-center text-2xl font-bold">
          {profile?.user?.full_name?.[0]}
        </div>
        <div>
          <h2 className="text-lg font-bold text-gray-900">{profile?.user?.full_name}</h2>
          <p className="text-gray-500 text-sm">{profile?.headline}</p>
          {avgRating && (
            <div className="flex items-center gap-1 mt-1">{stars(avgRating)}
              <span className="text-sm text-gray-600 ml-1">{avgRating} ({ratings.length})</span>
            </div>
          )}
        </div>
        {(auth.isAdmin || auth.isManager || auth.isClient) && (
          <button onClick={() => setRatingModal(true)}
            className="ml-auto px-4 py-2 text-sm bg-yellow-50 border border-yellow-200 text-yellow-700 rounded-xl hover:bg-yellow-100">
            <Star size={13} className="mr-1 inline" />{t("action.rate")}
          </button>
        )}
      </div>

      {profile?.bio && <p className="text-sm text-gray-600">{profile.bio}</p>}

      <div className="grid grid-cols-2 gap-3 text-sm">
        {profile?.hourly_rate && <div><span className="text-gray-400">{t("label.rate")} </span><strong>${profile.hourly_rate}/hr</strong></div>}
        {profile?.years_experience && <div><span className="text-gray-400">{t("label.experience")} </span><strong>{profile.years_experience}y</strong></div>}
        <div><span className="text-gray-400">{t("label.avail")} </span><strong className={availability > 30 ? "text-green-600" : "text-orange-500"}>{availability}{t("profile.free_pct")}</strong></div>
        {profile?.travel_available && <div className="flex items-center gap-1"><Plane className="w-3 h-3 inline-block mr-0.5" /> {t("label.travel")}</div>}
        {profile?.expertise_level && (
          <div><span className="text-gray-400">{t("label.level")} </span>
            <Badge className="bg-violet-100 text-violet-700 ml-1">{EXPERTISE_LABEL_KEYS[profile.expertise_level] ? t(EXPERTISE_LABEL_KEYS[profile.expertise_level]) : cap(profile.expertise_level)}</Badge>
          </div>
        )}
        {profile?.availability_type && (
          <div><span className="text-gray-400">{t("label.type")}: </span>
            <Badge className="bg-teal-100 text-teal-700 ml-1">{AVAIL_LABEL_KEYS[profile.availability_type] ? t(AVAIL_LABEL_KEYS[profile.availability_type]) : cap(fmt(profile.availability_type))}</Badge>
          </div>
        )}
      </div>

      {profile?.skills?.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {profile.skills.map(s => (
            <span key={s} className="px-2 py-1 bg-blue-50 text-blue-700 rounded-lg text-xs">{s}</span>
          ))}
        </div>
      )}

      {ratingModal && (
        <div className="border border-yellow-200 rounded-xl p-4 bg-yellow-50">
          <h4 className="font-semibold text-gray-900 mb-3">{t("action.submit_rating")}</h4>
          <div className="flex gap-2 mb-3">
            {[1,2,3,4,5].map(n => (
              <button key={n} onClick={() => setRatingForm(p => ({ ...p, score: n }))}
                className={`text-2xl ${n <= ratingForm.score ? "text-yellow-400" : "text-gray-300"}`}><Star size={22} fill={n <= ratingForm.score ? "currentColor" : "none"} /></button>
            ))}
          </div>
          <Textarea label={t("label.comment")} value={ratingForm.comment}
            onChange={e => setRatingForm(p => ({ ...p, comment: e.target.value }))}
            placeholder={t("feedback.ph_comment")} />
          <div className="flex gap-2">
            <button onClick={handleRate}
              className="px-4 py-2 bg-yellow-500 text-white text-sm font-semibold rounded-xl hover:bg-yellow-600">
              {t("action.submit_rating")}
            </button>
            <button onClick={() => setRatingModal(false)}
              className="px-4 py-2 text-sm text-gray-500 hover:text-gray-700">{t("action.cancel")}</button>
          </div>
        </div>
      )}

    </div>
  );
}

export { ConsultantsView, ConsultantDetailModal };
