import { lazy, Suspense, useEffect, useState } from "react";
import { phoneLink } from "./sync/phoneLink";
import Dashboard from "./pages/Dashboard";
import Home from "./pages/Home";
import Simple from "./pages/Simple";

const Advanced = lazy(() => import("./pages/Advanced")); // the full tool set, only loaded when opened

type Route = "home" | "dash" | "phone";

/**
 * Where each device lands:
 *  - phone (mobile browser)  -> the tracker app
 *  - laptop                  -> the homepage, from which "Open dashboard" leads to the live dashboard
 * Explicit links: #home, #dashboard (also #monitor / ?mode=monitor) and #phone (also ?mode=phone).
 */
const detectRoute = (): Route => {
  const params = new URLSearchParams(window.location.search), h = window.location.hash.replace("#", "");
  if (h === "phone" || params.get("mode") === "phone") return "phone";
  if (h === "dashboard" || h === "monitor" || params.get("mode") === "monitor") return "dash";
  if (h === "home") return "home";
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ? "phone" : "home";
};

export default function App() {
  const [route, setRoute] = useState<Route>(detectRoute);
  useEffect(() => {
    const sync = () => { setRoute(detectRoute()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  useEffect(() => { if (route === "phone") phoneLink.start(); }, [route]);
  if (route === "home") return <Home />;
  if (route === "dash") return <Dashboard />;
  return <Simple advanced={(start) => <Suspense fallback={<p className="note">Loading…</p>}><Advanced start={start} /></Suspense>} />;
}
