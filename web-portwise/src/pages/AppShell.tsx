import { Suspense, lazy, useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { BootScreen } from "@/components/BootScreen";
import { TopBar } from "@/components/yard/TopBar";
import { SimBar } from "@/components/yard/SimBar";
import { Toasts } from "@/components/yard/Toasts";
import { WelcomeTour } from "@/components/WelcomeTour";
import { view } from "@/yard/view";
import { useBootRevealed, boot } from "@/state/boot";
import { startYardClient, useYard } from "@/yard/store";

const YardScene = lazy(() => import("@/three/YardScene"));

/** Persistent 3D scene + top bar; routes render floating panels into the Outlet. */
export default function AppShell() {
  const isRevealed = useBootRevealed();
  const everConnected = useYard((s) => s.everConnected);
  const path = useLocation().pathname;
  const onHome = path === "/";
  const covered = onHome || path === "/phone"; // these pages hide the 3D scene
  useEffect(() => { startYardClient(); boot.mark("engine"); }, []);
  // H hides / shows the side panels; Esc brings them back
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() === "h") view.togglePanels();
      else if (e.key === "Escape") view.showPanels();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="pw-app relative w-full overflow-hidden bg-canvas">
      <div className="absolute inset-x-0 bottom-0 top-[var(--hud-top)]">
        <Suspense fallback={null}>
          <YardScene paused={covered && isRevealed} />
        </Suspense>
      </div>
      <TopBar />
      {isRevealed ? (
        <>
          <Outlet />
          {covered ? null : <SimBar />}
          <Toasts />
          <WelcomeTour />
          {!everConnected && !covered ? (
            <div className="panel pointer-events-none absolute left-1/2 top-24 z-20 -translate-x-1/2 px-4 py-2 text-[13px] text-slate">Connecting to the yard server…</div>
          ) : null}
        </>
      ) : null}
      <BootScreen />
    </div>
  );
}
