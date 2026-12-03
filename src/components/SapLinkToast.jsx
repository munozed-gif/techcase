// State of the live SAP connection of the running step (CaseSubPanels requireSap / callSap): connecting,
// reconnecting after a drop, connected, or stopped because SAP did not answer.
import { useEffect } from "react";
import { Loader2, CheckCircle2, XCircle, RefreshCw, X } from "lucide-react";

export default function SapLinkToast({ link, onClose, L }) {
  useEffect(() => {
    if (link?.state !== 'ok') return undefined;
    const t = setTimeout(onClose, 4000);
    return () => clearTimeout(t);
  }, [link?.state, link?.at]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!link) return null;
  const cls = link.state === 'failed' ? 'border-red-300 bg-red-50 text-red-800 dark:bg-red-900/40 dark:text-red-200 dark:border-red-700'
    : link.state === 'ok' ? 'border-green-300 bg-green-50 text-green-800 dark:bg-green-900/40 dark:text-green-200 dark:border-green-700'
    : 'border-amber-300 bg-amber-50 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200 dark:border-amber-700';
  const Icon = link.state === 'failed' ? XCircle : link.state === 'ok' ? CheckCircle2 : link.state === 'reconnecting' ? RefreshCw : Loader2;
  const text = link.state === 'connecting' ? L('Connecting to SAP…', 'Conectando a SAP…')
    : link.state === 'reconnecting' ? L(`SAP connection lost — reconnecting (attempt ${link.attempt} of ${link.of})…`, `Se perdió la conexión con SAP — reconectando (intento ${link.attempt} de ${link.of})…`)
    : link.state === 'ok' ? L(`Connected to SAP${link.env ? ` (${link.env})` : ''}`, `Conectado a SAP${link.env ? ` (${link.env})` : ''}`)
    : L('Stopped: SAP is not answering', 'Detenido: SAP no responde');
  return (
    <div role="status" className={`fixed bottom-4 right-4 z-50 max-w-sm rounded-xl border shadow-lg px-3 py-2 text-xs ${cls}`}>
      <div className="flex items-start gap-2">
        <Icon size={14} className={`mt-0.5 flex-shrink-0 ${link.state === 'connecting' || link.state === 'reconnecting' ? 'animate-spin' : ''}`} />
        <div className="flex-1 min-w-0">
          <div className="font-semibold">{link.step}</div>
          <div>{text}</div>
          {link.state === 'failed' && link.message && <div className="mt-0.5 opacity-80 break-words">{link.message}</div>}
        </div>
        {(link.state === 'failed' || link.state === 'ok') && <button onClick={onClose} className="opacity-60 hover:opacity-100"><X size={12} /></button>}
      </div>
    </div>
  );
}
