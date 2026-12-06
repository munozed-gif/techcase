// Badges of a person of the customer directory: has an account (with access to the customer or not) and whether
// they were invited. Used in the customer's Users list and in every recipients list that offers the directory.
import { personStatus } from "../lib/customerDirectory.js";

const pill = "inline-flex items-center rounded-full px-1.5 py-px text-[10px] font-semibold whitespace-nowrap";

export function CustomerPersonBadges({ p, L }) {
  const t = L ?? ((en) => en);
  const { account, invite } = personStatus(p);
  const date = p?.invited_at ? new Date(p.invited_at).toLocaleDateString() : null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {account === 'access' && <span className={`${pill} bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300`}>{t('Has account', 'Con cuenta')}</span>}
      {account === 'account' && <span className={`${pill} bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300`} title={t('Has a platform account but no access to this customer yet', 'Tiene cuenta en la plataforma pero aún no acceso a este cliente')}>{t('Account, no access', 'Cuenta sin acceso')}</span>}
      {account === 'none' && <span className={`${pill} bg-gray-100 text-gray-500 dark:bg-white/10 dark:text-white/50`}>{t('No account', 'Sin cuenta')}</span>}
      {invite === 'pending' && <span className={`${pill} bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300`}>{t('Invited', 'Invitado')}{date ? ` ${date}` : ''}</span>}
      {invite === 'not_invited' && <span className={`${pill} bg-gray-50 text-gray-400 dark:bg-white/5 dark:text-white/40`}>{t('Not invited', 'Sin invitar')}</span>}
      {invite === 'revoked' && <span className={`${pill} bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-300`}>{t('Invitation revoked', 'Invitación revocada')}</span>}
    </span>
  );
}
export default CustomerPersonBadges;
