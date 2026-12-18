// /i/:token           — a prospect opens their personal invitation: who invites them and as what,
//                       then goes to sign-up with the e-mail, name and role already filled in.
// /unsubscribe/:token — the prospect asks not to receive more invitations (confirmed with a button,
//                       so link scanners in mail servers do not unsubscribe people by themselves).
import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { INVITE_ROLES, PENDING_INVITE_KEY } from "../lib/prospectInvites.js";
import { NovaLandingMark } from "./LandingView.jsx";

const BG = { minHeight: "100dvh", background: "#0B0F1A", backgroundImage: "radial-gradient(circle at 70% -10%,rgba(79,110,247,.22) 0%,transparent 65%)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 };
const box = { background: "rgba(255,255,255,.04)", border: "1px solid rgba(255,255,255,.1)", maxWidth: 480, width: "100%" };

export default function ProspectInviteView({ token, unsubscribe = false }) {
  const [info, setInfo] = useState(undefined); // undefined = loading, null = not found
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState(null);
  const browserEs = (navigator.language ?? "es").toLowerCase().startsWith("es");

  useEffect(() => {
    if (unsubscribe) { setInfo({}); return; }
    supabase.rpc("prospect_invite_info", { p_token: token }).then(({ data, error: e }) => {
      if (e) setError(e.message);
      setInfo(data ?? null);
    });
  }, [token, unsubscribe]);

  const es = info?.lang ? info.lang !== "en" : browserEs;
  const L = (en, sp) => (es ? sp : en);
  const r = INVITE_ROLES.find(x => x.id === info?.role);

  async function doUnsubscribe() {
    setBusy(true); setError(null);
    const { data, error: e } = await supabase.rpc("prospect_invite_unsubscribe", { p_token: token });
    setBusy(false);
    if (e) { setError(e.message); return; }
    if (!data?.ok) { setInfo(null); return; }
    setDone(true);
  }

  function goSignup() {
    try {
      localStorage.setItem(PENDING_INVITE_KEY, JSON.stringify({ token, role: info.role, email: info.email, lang: info.lang ?? "es",
        first_name: info.first_name ?? "", last_name: info.last_name ?? "", company: info.company ?? "", account_exists: !!info.account_exists }));
      localStorage.setItem("arena_returning", "1");
      // The sign-up screen opens in the language of the invitation.
      if (info.lang === "en" || info.lang === "es") localStorage.setItem("tc_lang", info.lang);
    } catch { /* storage blocked: the sign-up screen just opens without the data */ }
    window.location.replace("/");
  }
  // The invitation link goes straight to the sign-up (or sign-in, when the address already has an account)
  // with the e-mail, name, company and role filled in; this page only stays for an invalid link.
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (unsubscribe || !info || !info.email || leaving) return;
    setLeaving(true);
    goSignup();
  }, [info, unsubscribe]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={BG}>
      <div className="rounded-2xl p-7 text-center text-white" style={box}>
        <div className="inline-flex mb-3" style={{ position: "relative", zIndex: 0, isolation: "isolate" }}><NovaLandingMark size={96} /></div>
        {leaving ? (
          <p className="text-sm text-gray-300 flex items-center justify-center gap-2"><Loader2 size={16} className="animate-spin" />{L("Opening your sign-up…", "Abriendo tu registro…")}</p>
        ) : info === undefined ? <Loader2 className="animate-spin mx-auto text-gray-400" /> : info === null ? (
          <p className="text-sm text-gray-300 flex items-center justify-center gap-2"><AlertCircle size={16} className="text-amber-400" />{L("This link is not valid.", "Este enlace no es válido.")}</p>
        ) : unsubscribe ? (
          done ? (
            <p className="text-sm text-gray-200 flex items-center justify-center gap-2"><CheckCircle2 size={16} className="text-green-400" />{L("Done. You will not receive invitations again.", "Listo. No volverás a recibir invitaciones.")}</p>
          ) : (<>
            <h1 className="text-lg font-bold mb-2">{L("Stop receiving invitations", "Dejar de recibir invitaciones")}</h1>
            <p className="text-sm text-gray-400 mb-5">{L("Confirm and we will not send invitations to this address again.", "Confirma y no volveremos a enviar invitaciones a esta dirección.")}</p>
            <button type="button" disabled={busy} onClick={doUnsubscribe} className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-sm font-semibold disabled:opacity-50">
              {busy ? <Loader2 size={14} className="animate-spin inline" /> : L("Confirm", "Confirmar")}</button>
          </>)
        ) : (<>
          <h1 className="text-xl font-bold mb-1">{info.first_name ? L(`Hello ${info.first_name}`, `Hola ${info.first_name}`) : L("Hello", "Hola")}</h1>
          <p className="text-sm text-gray-300 mb-1">
            {info.sender ? L(`${String(info.sender).split("\n")[0]} invites you to Arena Solutions Platform™`, `${String(info.sender).split("\n")[0]} te invita a Arena Solutions Platform™`) : L("You are invited to Arena Solutions Platform™", "Te invitamos a Arena Solutions Platform™")}
            {r && <> {L("as", "como")} <span className="font-semibold text-white">{(es ? r.es : r.en).replace(/ \(.*\)$/, "")}</span></>}.
          </p>
          {r && <p className="text-xs text-gray-400 mb-5">{L("Next step", "Siguiente paso")}: {es ? r.goalEs : r.goalEn}.</p>}
          {info.status === "registered" || info.account_exists ? (<>
            <p className="text-sm text-gray-300 mb-4">{L("This address already has an account.", "Esta dirección ya tiene una cuenta.")}</p>
            <button type="button" onClick={goSignup} className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-sm font-semibold">{L("Sign in", "Iniciar sesión")}</button>
          </>) : (
            <button type="button" onClick={goSignup} className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-sm font-semibold">
              {info.cta_text || (r ? (es ? r.ctaEs : r.ctaEn) : L("Create my account", "Crear mi cuenta"))}</button>
          )}
          <p className="text-[11px] text-gray-500 mt-4">{info.email}</p>
        </>)}
        {error && <p className="text-xs text-red-400 mt-3">{error}</p>}
      </div>
    </div>
  );
}
