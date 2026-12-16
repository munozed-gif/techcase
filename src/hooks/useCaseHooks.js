import { useState, useEffect, useCallback } from "react";
import { supabase } from "../lib/supabase.js";
import { logEvent, notify, notifyCaseParticipants, notifyManagers, buildEmailHtml, sendEmail, sendEmailToUser, sendEmailToManagers } from "../lib/utils.js";

// useCases, useApplications, useRatings

function useCases(filters = {}) {
  const [cases, setCases]         = useState([]);
  const [loading, setLoading]     = useState(true);
  const [error, setError]         = useState(null);
  const [totalCount, setTotalCount] = useState(0);
  const pageSize = filters.page_size || 20;
  const [limit, setLimit]         = useState(pageSize);
  const filterKey = JSON.stringify(filters);

  // Reset to first page whenever filters change
  useEffect(() => { setLimit(pageSize); }, [filterKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchCases = useCallback(async () => {
    setLoading(true);

    // For key users, resolve their case IDs first via a simple lookup
    let caseIdFilter = null;
    if (filters.key_user_id) {
      const { data: kuRows } = await supabase
        .from('case_key_users')
        .select('case_id')
        .eq('user_id', filters.key_user_id);
      caseIdFilter = (kuRows ?? []).map(r => r.case_id);
      if (caseIdFilter.length === 0) {
        setCases([]); setTotalCount(0); setLoading(false); return;
      }
    }

    const SELECT = `
        *, created_by,
        client:client_id(id, full_name, email, avatar_url, client_profiles(company_name)),
        manager:manager_id(id, full_name, email, avatar_url),
        case_assignments(consultant_id, time_commitment, is_active, released_at,
          users:consultant_id(id, full_name, email, avatar_url)),
        case_key_users(user_id, area, users:user_id(full_name, email, role)),
        applications(consultant_id, submitted_at, consultant:consultant_id(full_name, avatar_url)),
        project:project_id(id, name, avatar_url, client:client_id(id, avatar_url))
      `;
    let query = supabase
      .from("cases")
      .select(SELECT, { count: "exact" })
      .order("created_at", { ascending: false })
      .limit(limit);

    if (filters.status)    query = query.eq("status", filters.status);
    if (filters.priority)  query = query.eq("priority", filters.priority);
    if (filters.search)    query = query.ilike("title", `%${filters.search}%`);
    if (filters.client_id) query = query.eq("client_id", filters.client_id);
    if (caseIdFilter)      query = query.in("id", caseIdFilter);

    // The consultant's own active cases always come, even when they are not among the newest page (the page is
    // filtered on the client by visibility, so an older assigned case could otherwise never show).
    const mine = filters.assigned_to
      ? supabase.from("case_assignments").select("case_id").eq("consultant_id", filters.assigned_to).eq("is_active", true)
          .then(({ data: rows }) => {
            const ids = (rows ?? []).map(r => r.case_id);
            if (!ids.length) return [];
            let q = supabase.from("cases").select(SELECT).in("id", ids);
            if (filters.status) q = q.eq("status", filters.status);
            if (filters.priority) q = q.eq("priority", filters.priority);
            if (filters.search) q = q.ilike("title", `%${filters.search}%`);
            return q.then(({ data: own }) => own ?? []);
          })
      : Promise.resolve([]);
    const [{ data, error, count }, own] = await Promise.all([query, mine]);
    if (error) { console.error('useCases fetchCases:', error.message); setError(error.message); }
    else {
      const seen = new Set((data ?? []).map(c => c.id));
      const extra = own.filter(c => !seen.has(c.id));
      setCases([...(data ?? []), ...extra].sort((x, y) => String(y.created_at ?? "").localeCompare(String(x.created_at ?? ""))));
      setTotalCount((count ?? 0));
    }
    setLoading(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, limit]);

  useEffect(() => { fetchCases(); }, [fetchCases]);

  useEffect(() => {
    const channel = supabase.channel("cases-rt")
      .on("postgres_changes", { event: "*", schema: "public", table: "cases" }, fetchCases)
      .subscribe();
    return () => supabase.removeChannel(channel);
  }, [fetchCases]);

  async function createCase(data, { autoAssignCreator = false } = {}) {
    // No lifecycle on the case: inherit it — parent case → project → customer (client profile)
    // → system default — the same chain the case screen uses.
    let payload = data;
    if (!data.case_lifecycle) {
      try {
        let inherited = null;
        if (data.parent_case_id) {
          const { data: pc } = await supabase.from("cases").select("case_lifecycle").eq("id", data.parent_case_id).maybeSingle();
          inherited = pc?.case_lifecycle?.preset ? pc.case_lifecycle : null;
        }
        if (!inherited && data.project_id) {
          const { data: pr } = await supabase.from("projects").select("case_lifecycle, client_id").eq("id", data.project_id).maybeSingle();
          inherited = pr?.case_lifecycle?.preset ? pr.case_lifecycle : null;
          const clientId = data.client_id ?? pr?.client_id ?? null;
          if (!inherited && clientId) {
            const { data: cp } = await supabase.from("client_profiles").select("case_lifecycle").eq("id", clientId).maybeSingle();
            inherited = cp?.case_lifecycle?.preset ? cp.case_lifecycle : null;
          }
        }
        if (!inherited) {
          const { data: s } = await supabase.from("system_settings").select("value").eq("key", "default_lifecycle_config").maybeSingle();
          inherited = s?.value?.case?.preset ? s.value.case : null;
        }
        if (inherited?.preset) payload = { ...data, case_lifecycle: { preset: inherited.preset, reopen_to: inherited.reopen_to ?? "open" } };
      } catch (_) {}
    }
    const { data: row, error } = await supabase.from("cases").insert(payload).select().single();
    if (error) throw error;
    logEvent('case.created', { entityType: 'case', entityId: row.id, entityName: row.title });

    // Auto-assign area leader if the client has leader_auto_assign_enabled and the case has a SAP area
    if (row.area_sap && row.client_id) {
      try {
        const { data: clientProfile } = await supabase
          .from("client_profiles")
          .select("assignment_settings")
          .eq("user_id", row.client_id)
          .maybeSingle();
        if (clientProfile?.assignment_settings?.leader_auto_assign_enabled) {
          const { data: areaLeaders } = await supabase
            .from("area_leader_areas")
            .select("user_id")
            .eq("area_sap", row.area_sap);
          if (areaLeaders?.length) {
            const leaderIds = areaLeaders.map(r => r.user_id);
            const { data: activeCases } = await supabase
              .from("cases")
              .select("area_leader_id")
              .in("area_leader_id", leaderIds)
              .not("status", "in", "(completed,cancelled)");
            const loadMap = {};
            (activeCases ?? []).forEach(c => {
              loadMap[c.area_leader_id] = (loadMap[c.area_leader_id] ?? 0) + 1;
            });
            const bestLeaderId = leaderIds.sort((a, b) => (loadMap[a] ?? 0) - (loadMap[b] ?? 0))[0];
            if (bestLeaderId) {
              await supabase.from("cases").update({ area_leader_id: bestLeaderId }).eq("id", row.id);
              row.area_leader_id = bestLeaderId;
            }
          }
        }
      } catch (_) { /* auto-assign failure is non-fatal */ }
    }

    // Auto-assign the creating consultant BEFORE fetchCases so RLS allows the row to appear
    if (autoAssignCreator && row.created_by) {
      try {
        await supabase.from("case_assignments").upsert(
          { case_id: row.id, consultant_id: row.created_by, time_commitment: 100 },
          { onConflict: 'case_id,consultant_id', ignoreDuplicates: true }
        );
      } catch (_) { /* non-fatal */ }
    }

    await fetchCases();
    notifyManagers("New case created", `Case "${row.title}" has been submitted and needs review.`);
    return row;
  }

  async function updateCase(id, updates) {
    let _oldStatus = null;
    if (updates.status) {
      const { data: _old } = await supabase.from('cases').select('status').eq('id', id).single();
      _oldStatus = _old?.status ?? null;
    }
    const { data: rows, error } = await supabase.from("cases").update(updates).eq("id", id).select();
    const row = rows?.[0] ?? null;
    if (error) throw error;
    await fetchCases();
    if (updates.status) {
      const { data: { user } } = await supabase.auth.getUser();
      const STATUS_LABELS = {
        open: "Open", in_progress: "In Progress", on_hold: "On Hold",
        technical_test: "Technical Test", functional_test: "Functional Test",
        user_test: "User Test (UAT)", completed: "Completed", cancelled: "Cancelled",
        estimated: "Estimated", assigned: "Assigned",
      };
      const label = STATUS_LABELS[updates.status] ?? updates.status.replace(/_/g, " ");
      const TEST_MSG = {
        technical_test:  "The case has moved to Technical Testing — verify code correctness and edge cases.",
        functional_test: "The case has moved to Functional Testing — validate against the functional specification.",
        user_test:       "The case is ready for User Acceptance Testing (UAT) — business sign-off required.",
      };
      const body = TEST_MSG[updates.status] ?? `Case status changed to "${label}".`;
      notifyCaseParticipants(id, user?.id, `Status → ${label}`, body, { case_id: id, event_type: "status_change" });
      logEvent('case.status_changed', { userId: user.id, userEmail: user.email, entityType: 'case', entityId: id, entityName: rows?.[0]?.title, oldValue: { status: _oldStatus }, newValue: { status: updates.status } });
    }
    return row;
  }

  async function deleteCase(id) {
    const { error } = await supabase.from("cases").delete().eq("id", id);
    if (error) throw error;
    await fetchCases();
  }

  const hasMoreCases = cases.length < totalCount;
  function loadMoreCases() { setLimit(l => l + 20); }

  return { cases, loading, error, totalCount, hasMore: hasMoreCases, loadMore: loadMoreCases, createCase, updateCase, deleteCase, refetch: fetchCases };
}

function useApplications(caseId = null) {
  const [applications, setApplications] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchApps = useCallback(async () => {
    setLoading(true);
    let query = supabase
      .from("applications")
      .select(`
        *,
        consultant:consultant_id(id, full_name, email, avatar_url, headhunter_id,
          consultant_profiles(headline, skills, hourly_rate, years_experience,
            external_occupancy_pct, travel_available)),
        case:case_id(id, title, status, project:project_id(id, name, avatar_url, client:client_id(id, avatar_url)), client:client_id(id, avatar_url, client_profiles(company_name)))
      `)
      .order("submitted_at", { ascending: false });
    if (caseId) query = query.eq("case_id", caseId);
    const { data, error } = await query;
    if (error) console.error("useApplications fetchApps:", error.message, error.details);
    setApplications(data ?? []);
    setLoading(false);
  }, [caseId]);

  useEffect(() => { fetchApps(); }, [fetchApps]);

  async function apply({ caseId: cId, coverLetter, proposedRate, timeCommitment }) {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase.from("applications").insert({
      case_id: cId, consultant_id: user.id,
      cover_letter: coverLetter, proposed_rate: proposedRate,
      time_commitment: timeCommitment,
    }).select().single();
    if (error) throw error;
    await fetchApps();
    notifyManagers("New application received", `A consultant applied to a case. Review in the applications section.`);
    sendEmailToManagers("New Application Received", buildEmailHtml({
      title: "New Application Received",
      preheader: "A consultant has applied to a case",
      bodyHtml: `<p>A consultant has submitted an application to a case on your platform.</p><p>Log in to review the application and assign the case.</p>`,
      ctaText: "Review Applications",
      ctaUrl: window.location.origin,
    }));
    return data;
  }

  async function reviewApplication(appId, status, notes) {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase.from("applications")
      .update({ status, notes, reviewed_at: new Date().toISOString(), reviewed_by: user.id })
      .eq("id", appId).select().single();
    if (error) throw error;
    if (status === "accepted") {
      const app = applications.find(a => a.id === appId);
      if (app) {
        // A team application assigns every member named in its role assignments, not only the applicant.
        const members = [...new Set([app.consultant_id, ...((app.role_assignments ?? []).map(r => r.consultant_id).filter(Boolean))])];
        const { data: existing } = await supabase.from("case_assignments").select("consultant_id")
          .eq("case_id", app.case_id).in("consultant_id", members);
        const have = new Set((existing ?? []).map(e => e.consultant_id));
        const toAdd = members.filter(id => !have.has(id))
          .map(id => ({ case_id: app.case_id, consultant_id: id, time_commitment: app.time_commitment }));
        if (toAdd.length) await supabase.from("case_assignments").insert(toAdd);
        // (The database also does this — trigger applications_assign_team — and notifies the members.)
        notify(app.consultant_id, "Application accepted", "Your application has been accepted. You are now assigned to the case.", 'case_assignment');
        sendEmailToUser(app.consultant_id, "Your Application Was Accepted", buildEmailHtml({
          title: "Application Accepted",
          preheader: "Great news — you have been assigned to a case",
          bodyHtml: `<p>Hi ${app.consultant.full_name ?? 'there'},</p><p>Your application has been accepted and you have been assigned to the case. Log in to get started.</p>`,
          ctaText: "View My Case",
          ctaUrl: window.location.origin,
        }), 'case_assignment');
        // Credit goes only to the headhunter who proposed this application (none if the consultant applied alone).
        const { data: hhId0 } = await supabase.rpc("hh_application_headhunter", { p_application: appId });
        const consultantName = app.consultant?.full_name ?? "A candidate";
        const caseTitle = app.case?.title ?? "a case";
        for (const hhId of (hhId0 ? [hhId0] : [])) {
          // The in-app notice with the fee amount comes from the database (hh_commission_on_accept).
          sendEmailToUser(hhId, `Candidate Placed — ${caseTitle}`, `${consultantName} was accepted on "${caseTitle}". Your placement fee is in My Placements → Commissions.`, 'headhunter');
        }
      }
    } else if (status === "rejected") {
      const app = applications.find(a => a.id === appId);
      if (app) {
        notify(app.consultant_id, "Application not selected", "Your application was reviewed but was not selected for this case.", 'case_assignment');
        sendEmailToUser(app.consultant_id, "Application Update", buildEmailHtml({
          title: "Application Status Update",
          preheader: "An update on your recent application",
          bodyHtml: `<p>Hi ${app.consultant.full_name ?? 'there'},</p><p>Thank you for applying. After careful review, your application was not selected for this case. We encourage you to apply to other open cases on the platform.</p>`,
          ctaText: "Browse Open Cases",
          ctaUrl: window.location.origin,
        }), 'case_assignment');
      }
    }
    await fetchApps();
    return data;
  }

  async function withdraw(appId) {
    const { error } = await supabase.from("applications")
      .update({ status: "withdrawn" }).eq("id", appId);
    if (error) throw error;
    await fetchApps();
  }

  return { applications, loading, apply, reviewApplication, withdraw, refetch: fetchApps };
}

function useRatings(consultantId = null) {
  const [ratings, setRatings]     = useState([]);
  const [avgRating, setAvgRating] = useState(null);
  const [loading, setLoading]     = useState(true);

  useEffect(() => {
    if (!consultantId) return;
    (async () => {
      setLoading(true);
      const { data } = await supabase.from("case_ratings")
        .select("id, case_id, scores, comment, created_at, rater:rater_id(full_name, avatar_url), case:case_id(title)")
        .eq("ratee_id", consultantId)
        .eq("ratee_role", "consultant")
        .order("created_at", { ascending: false });
      const mapped = (data ?? []).map(r => {
        const vals = Object.values(r.scores ?? {});
        const score = vals.length > 0
          ? parseFloat((vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(2))
          : 0;
        return { ...r, score };
      });
      setRatings(mapped);
      const positiveScores = mapped.map(r => r.score).filter(s => s > 0);
      setAvgRating(
        positiveScores.length > 0
          ? parseFloat((positiveScores.reduce((a, b) => a + b, 0) / positiveScores.length).toFixed(2))
          : null
      );
      setLoading(false);
    })();
  }, [consultantId]);

  async function submitRating({ caseId, score, comment }) {
    const { data: { user } } = await supabase.auth.getUser();
    const scores = { overall: score };
    const { data, error } = await supabase.from("case_ratings").insert({
      case_id: caseId ?? null,
      rater_id: user.id,
      ratee_id: consultantId,
      rater_role: "client",
      ratee_role: "consultant",
      scores,
      comment: comment || null,
    }).select().single();
    if (error) throw error;
    const newEntry = { ...data, score, rater: { full_name: null } };
    const newRatings = [...ratings, newEntry];
    setRatings(newRatings);
    const sum = newRatings.reduce((a, r) => a + r.score, 0);
    setAvgRating(parseFloat((sum / newRatings.length).toFixed(2)));
    return data;
  }

  return { ratings, avgRating, loading, submitRating };
}


export { useCases, useApplications, useRatings };
