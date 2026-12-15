import { useState, useEffect } from "react";
import { X, Zap, Key, CreditCard } from "lucide-react";

export function AiLimitModal() {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState({ used: null, limit: null });

  useEffect(() => {
    function onLimitReached(e) {
      setDetail(e.detail ?? {});
      setOpen(true);
    }
    window.addEventListener("ai-limit-reached", onLimitReached);
    return () => window.removeEventListener("ai-limit-reached", onLimitReached);
  }, []);

  if (!open) return null;

  function goToProfile() {
    setOpen(false);
    window.dispatchEvent(new CustomEvent("nav-to-profile-ai"));
  }

  const used  = detail.used  ?? "—";
  const limit = detail.limit ?? "—";
  const noCredit = detail.code === "ai_no_credit";
  const title = noCredit ? "IA sin saldo" : detail.code === "ai_no_key" ? "IA no disponible" : "Límite de IA alcanzado";

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-sm p-6 relative">
        <button onClick={() => setOpen(false)}
          className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300">
          <X size={16} />
        </button>

        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center flex-shrink-0">
            <Zap size={18} className="text-amber-500" />
          </div>
          <div>
            <h2 className="font-bold text-gray-900 dark:text-white text-base">{title}</h2>
            {used !== "—" && limit !== "—" && (
              <p className="text-xs text-gray-500 dark:text-gray-400">{used} de {limit} generaciones de tu plan usadas este mes</p>
            )}
          </div>
        </div>

        <p className="text-sm text-gray-600 dark:text-gray-300 mb-5 leading-relaxed">
          {detail.message || "Usaste las generaciones de IA de tu plan este mes. Agrega tu API key de Anthropic en Perfil → IA o pide al administrador el plan Pro."}
        </p>

        <div className="space-y-2">
          <button onClick={goToProfile}
            className="w-full flex items-center justify-center gap-2 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-colors">
            <Key size={14} />
            Ver mis llaves de IA
          </button>
          {noCredit && (
            <a href="https://console.anthropic.com/settings/billing" target="_blank" rel="noreferrer"
              className="w-full flex items-center justify-center gap-2 py-2.5 border border-blue-200 text-blue-700 text-sm font-semibold rounded-xl hover:bg-blue-50">
              <CreditCard size={14} /> Recargar saldo en Anthropic
            </a>
          )}
          <button onClick={() => setOpen(false)}
            className="w-full py-2.5 border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 text-sm font-medium rounded-xl hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
            Cerrar
          </button>
        </div>

        <p className="text-xs text-gray-400 dark:text-gray-500 text-center mt-4">
          Las llaves se configuran en <strong>Perfil → IA</strong> (consultores externos) o en <strong>Partner → IA</strong>
        </p>
      </div>
    </div>
  );
}
