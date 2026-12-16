// Customer directory: the people of a customer (name + e-mail) with or without an account, available wherever the
// platform sends e-mail, so nobody types them again. See supabase/migrations/20270131_customer_contacts.sql.
import { supabase } from './supabase.js';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** The customer of a case (its own, else its project's), or null. */
export async function caseCustomerId(caseId) {
  if (!caseId) return null;
  const { data } = await supabase.rpc('case_customer_id', { p_case: caseId });
  return data ?? null;
}

/**
 * People of a customer: [{ email, full_name, role, user_id, has_account, has_access, invite_status, invited_at, contact_id, source }].
 * caseId: read from a case (its consultants can read the people of the case's customer).
 */
export async function loadCustomerDirectory(customerId, caseId = null, projectId = null) {
  const cid = customerId ?? await caseCustomerId(caseId);
  if (!cid) return { customerId: null, people: [] };
  // From a case or a project: only the people assigned to that project (and the customer's admins).
  const { data, error } = await supabase.rpc('customer_directory', { p_customer: cid, p_case: caseId, p_project: projectId });
  if (error) return { customerId: cid, people: [], error };
  return { customerId: cid, people: data ?? [] };
}

/** Keep these people in the customer's directory (people: [{ name, email, role? }]). Platform staff are skipped. */
export async function saveCustomerContacts(customerId, people, caseId = null) {
  const list = (people ?? []).filter(p => EMAIL_RE.test(String(p?.email ?? '').trim()))
    .map(p => ({ name: String(p.name ?? '').trim(), email: String(p.email).trim(), role: p.role && p.role !== 'manual' ? p.role : 'key_user' }));
  if (!customerId || !list.length) return 0;
  const { data, error } = await supabase.rpc('customer_contacts_save', { p_customer: customerId, p_people: list, p_case: caseId });
  if (error) throw error;
  return data ?? 0;
}

/** Status of a person, for the badges: account and invitation. */
export function personStatus(p) {
  const account = p?.has_access ? 'access' : p?.has_account ? 'account' : 'none';
  const invite = p?.has_access ? null : p?.invite_status === 'pending' ? 'pending' : p?.invite_status === 'revoked' ? 'revoked' : 'not_invited';
  return { account, invite };
}
