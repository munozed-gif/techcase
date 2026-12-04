// Look shared by the public pages sent to the customer (technical tests report, questions for the customer):
// they follow the viewer's appearance (system / browser) and are written with dark classes that LIGHT_CSS remaps
// inside .tr-light, except in the side bar (.tr-dark), which keeps the platform's dark look.
import { useEffect, useState } from "react";

export const BG = { minHeight: "100dvh", background: "#0B0F1A", color: "#e5e7eb" };
export const BG_LIGHT = { minHeight: "100dvh", background: "#f1f5f9", color: "#0f172a" };
export const SIDEBAR_BG = {
  background: "#0B0F1A",
  backgroundImage: "radial-gradient(circle at 50% -10%,rgba(79,110,247,.22) 0%,transparent 65%),linear-gradient(rgba(79,110,247,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(79,110,247,.07) 1px,transparent 1px)",
  backgroundSize: "100% 100%,48px 48px,48px 48px",
};
const LIGHT_RULES = [
  [".text-slate-100", "color:#0f172a"], [".text-slate-200", "color:#1e293b"], [".text-slate-300", "color:#334155"], [".text-slate-400", "color:#475569"],
  [".text-slate-500", "color:#64748b"], [".text-green-300", "color:#15803d"], [".text-red-300", "color:#b91c1c"], [".text-amber-300", "color:#b45309"],
  [".text-blue-300", "color:#1d4ed8"], [".text-green-400", "color:#16a34a"], [".text-red-400", "color:#dc2626"], [".text-amber-400", "color:#d97706"],
  [".bg-slate-900", "background-color:#ffffff"], [".bg-slate-800\\/60", "background-color:#e2e8f0"], [".bg-slate-700\\/40", "background-color:#ffffff;box-shadow:0 1px 3px rgba(15,23,42,.08)"],
  [".bg-slate-500\\/20", "background-color:rgba(100,116,139,.14)"], [".bg-\\[\\#111827\\]", "background-color:#ffffff"],
  [".bg-\\[\\#0B0F1A\\]\\/95", "background-color:rgba(255,255,255,.96)"], [".border-white\\/10", "border-color:rgba(15,23,42,.12)"],
  [".border-white\\/15", "border-color:rgba(15,23,42,.18)"], [".border-slate-500", "border-color:#94a3b8"],
  [".hover\\:bg-white\\/5:hover", "background-color:rgba(15,23,42,.05)"], [".hover\\:text-blue-200:hover", "color:#1e40af"],
  [".hover\\:text-slate-100:hover", "color:#0f172a"], ["input::placeholder, .tr-light textarea::placeholder", "color:#94a3b8"],
];
export const LIGHT_CSS = LIGHT_RULES.map(([sel, decl]) => sel.split(", ").map(x => x.startsWith(".tr-light") ? x : `.tr-light ${x}:not(.tr-dark *)`).join(", ") + `{${decl}}`).join("\n");

// Dark / light from the viewer's appearance (and its changes while the page is open). While the page is open,
// <html> follows it (the platform's theme class would override the page's colours); the signed-in user's theme
// comes back on leaving. manage=false (page embedded in the app): only reads the app's current theme.
export function usePublicTheme(manage = true) {
  const [dark, setDark] = useState(() => {
    if (typeof window === "undefined") return true;
    if (!manage) return document.documentElement.classList.contains("arena-dark");
    return !window.matchMedia || window.matchMedia("(prefers-color-scheme: dark)").matches;
  });
  useEffect(() => {
    if (!manage || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = e => setDark(e.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, [manage]);
  useEffect(() => {
    if (!manage) return;
    const el = document.documentElement;
    const apply = () => { if (el.classList.contains("arena-dark") !== dark) el.classList.toggle("arena-dark", dark); };
    apply();
    const t = setTimeout(apply, 0);
    const mo = new MutationObserver(apply);
    mo.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => {
      clearTimeout(t); mo.disconnect();
      let userDark = true;
      try { userDark = (localStorage.getItem("ui_theme") ?? "dark") === "dark"; } catch { /* default dark */ }
      el.classList.toggle("arena-dark", userDark);
    };
  }, [dark, manage]);
  return dark;
}
