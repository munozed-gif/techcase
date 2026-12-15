// Effective role inside a case ("rol efectivo por caso").
//
// Inside a case of a partner, the lifecycle (Workflow: visible tabs, editable, transitions) and the role
// permission matrix are evaluated with the person's role IN THAT PARTNER instead of their platform role —
// only for that case, never anywhere else, and never above what the database lets them do (RLS still rules).
// Platform staff (admin / manager) always keep their own role.
import { useMemo } from "react";
import { usePartnerContext } from "./usePartnerContext.js";

// Partner team role → the Arena role its permissions follow inside the partner's cases.
export const PARTNER_ROLE_TO_ARENA = {
  owner: "project_manager",
  admin: "project_manager",
  area_leader: "area_leader",
  project_manager: "project_manager",
  consultant: "consultant",
  viewer: "final_user",
};
const STAFF = ["admin", "manager"];

export function authWithRole(auth, role, extra = {}) {
  return {
    ...auth,
    ...extra,
    role,
    profile: auth.profile ? { ...auth.profile, role } : auth.profile,
    isAdmin:         role === "admin",
    isManager:       role === "manager",
    isConsultant:    role === "consultant",
    isClient:        role === "client",
    isInvitedClient: role === "invited_client",
    isKeyUser:       ["key_user", "internal_consultant", "project_manager"].includes(role),
    isHeadhunter:    role === "headhunter",
    isFinalUser:     role === "final_user",
    isDispatch:      role === "dispatch",
    isAreaLeader:    role === "area_leader",
  };
}

export function useCaseEffectiveAuth(auth, caseData) {
  const ctx = usePartnerContext(auth?.user?.id);
  return useMemo(() => {
    const platformRole = auth?.profile?.role ?? null;
    const base = { ...auth, platformRole, caseRoleSource: "platform", casePartnerRole: null, casePartnerName: null };
    if (!auth || !caseData?.partner_id || STAFF.includes(platformRole)) return base;
    const p = (ctx.partners ?? []).find(x => x.id === caseData.partner_id && x.status === "approved");
    const mapped = p && PARTNER_ROLE_TO_ARENA[p.role];
    if (!mapped) return base;
    return authWithRole(auth, mapped, { platformRole, caseRoleSource: "partner", casePartnerRole: p.role, casePartnerName: p.name });
  }, [auth, caseData?.partner_id, ctx.partners]);
}
