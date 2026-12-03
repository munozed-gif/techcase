// Pages opened from a link sent outside the platform (reports, proposals, spec reviews, questions, invitations…)
// follow the appearance of the viewer's device or browser (light / dark), not the theme of a signed-in user.
// The pages are designed dark; in light mode the page is shown as its light counterpart (colours inverted with the
// hues kept), while images, videos and elements marked data-keep-colors (the Arena logo) keep their colours.
import { useEffect, useState } from "react";

export function useDeviceDark() {
  const [dark, setDark] = useState(() => typeof window === "undefined" || !window.matchMedia || window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = e => setDark(e.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return dark;
}

// Keeps the classes of <html> as the page needs them while it is open (the platform's theme provider would
// set them from the signed-in user's setting) and puts the user's theme back when the page closes.
export function useHtmlAppearance({ dark, light = "invert" }) {
  useEffect(() => {
    const el = document.documentElement;
    const wantDark = dark || light === "invert";
    const wantInvert = !dark && light === "invert";
    const apply = () => {
      if (el.classList.contains("arena-dark") !== wantDark) el.classList.toggle("arena-dark", wantDark);
      if (el.classList.contains("dev-light") !== wantInvert) el.classList.toggle("dev-light", wantInvert);
    };
    apply();
    const t = setTimeout(apply, 0);
    const mo = new MutationObserver(apply);
    mo.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => {
      clearTimeout(t); mo.disconnect();
      let userDark = true;
      try { userDark = (localStorage.getItem("ui_theme") ?? "dark") === "dark"; } catch { /* default dark */ }
      el.classList.toggle("arena-dark", userDark);
      el.classList.remove("dev-light");
    };
  }, [dark, light]);
}

export function DeviceAppearance({ children }) {
  const dark = useDeviceDark();
  useHtmlAppearance({ dark, light: "invert" });
  return children;
}
