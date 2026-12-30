import { useEffect, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, Boxes, Cog, Plug, Search, ShieldCheck, X, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const KEY = "pw-tour-v1";
let open = false;
const subs = new Set<() => void>();
const set = (v: boolean) => { open = v; subs.forEach((f) => f()); };
const seen = (): boolean => { try { return localStorage.getItem(KEY) === "1"; } catch { return true; } };
const markSeen = () => { try { localStorage.setItem(KEY, "1"); } catch { /* private mode */ } };

export const tour = { open: () => set(true), close: () => { markSeen(); set(false); } };
const useOpen = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => open, () => false);

interface Step { icon: LucideIcon; color: string; title: string; text: string; points?: string[]; go?: { label: string; to: string } }
const STEPS: Step[] = [
  { icon: Boxes, color: "bg-pri-blue text-white", title: "Welcome to Portwise Yard", text: "This is a 3D copy of your container yard. When a truck arrives or a crane lifts a box, you see it happen here too.", points: ["Drag to look around, scroll to zoom.", "Press H to hide the side panels for a clear view."] },
  { icon: Search, color: "bg-pri-yellow text-pri-deep", title: "Find any container", text: "Type a container number, its tag or a storage spot into the search box at the top. The camera flies to it and shows where it is and everywhere it has been.", points: ["Press / to jump to the search box.", "Example: A-05-03-2 means block A, bay 5, row 3, layer 2."] },
  { icon: Cog, color: "bg-pri-red text-white", title: "Watch the cranes work", text: "The Cranes page shows what each crane is doing in one sentence. Press Follow to ride along with a crane in 3D.", go: { label: "Open Cranes", to: "/cranes" } },
  { icon: ShieldCheck, color: "bg-pri-blue text-white", title: "Know that everything works", text: "The coloured banner on the Overview page tells you in plain words whether all is well. The Home page has a button to test every sensor.", points: ["Green: running normally.", "Yellow: something needs a look.", "Red: the yard server is not reachable."], go: { label: "Open Home", to: "/" } },
  { icon: Plug, color: "bg-pri-yellow text-pri-deep", title: "Connect your equipment", text: "The yard starts empty and shows only what your own equipment sends. The Connect page guides you step by step and checks that every crane shows up in the right place.", go: { label: "Open Connect", to: "/connect" } },
];

/** First-visit walkthrough in plain language. Reopen it any time from the ? button in the top bar. */
export function WelcomeTour() {
  const isOpen = useOpen();
  const nav = useNavigate();
  const [i, setI] = useState(0);
  useEffect(() => { if (!seen()) { const id = setTimeout(() => set(true), 11000); return () => clearTimeout(id); } }, []);
  useEffect(() => { if (isOpen) setI(0); }, [isOpen]);
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") tour.close();
      else if (e.key === "ArrowRight") setI((n) => Math.min(STEPS.length - 1, n + 1));
      else if (e.key === "ArrowLeft") setI((n) => Math.max(0, n - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen]);
  if (!isOpen) return null;
  const s = STEPS[i], last = i === STEPS.length - 1;
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-pri-deep/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Quick tour" onClick={(e) => { if (e.target === e.currentTarget) tour.close(); }}>
      <div key={i} className="pw-rise relative w-full max-w-[460px] overflow-hidden rounded-3xl bg-white shadow-[0_40px_90px_-20px_rgba(2,12,40,0.6)]">
        <div className="flex h-1.5"><span className="flex-1 bg-pri-red" /><span className="flex-1 bg-pri-yellow" /><span className="flex-[2] bg-pri-blue" /></div>
        <button type="button" aria-label="Close the tour" onClick={tour.close} className="absolute right-3 top-4 grid h-9 w-9 place-items-center rounded-full text-slate hover:bg-sand"><X className="h-5 w-5" /></button>
        <div className="px-7 pb-6 pt-7">
          <span className={cn("grid h-14 w-14 place-items-center rounded-2xl", s.color)}><s.icon className="h-7 w-7" /></span>
          <p className="mt-5 text-[11.5px] font-bold uppercase tracking-[0.14em] text-pri-red">Step {i + 1} of {STEPS.length}</p>
          <h2 className="mt-1 text-[24px] font-extrabold leading-tight text-pri-deep">{s.title}</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-slate">{s.text}</p>
          {s.points ? <ul className="mt-3 space-y-1.5">{s.points.map((p) => <li key={p} className="flex gap-2 text-[14px] text-ink"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-pri-yellow" />{p}</li>)}</ul> : null}
          {s.go ? <button type="button" onClick={() => { tour.close(); nav(s.go!.to); }} className="mt-4 inline-flex items-center gap-1.5 text-[14px] font-bold text-pri-blue hover:underline">{s.go.label} <ArrowRight className="h-4 w-4" /></button> : null}
        </div>
        <div className="flex items-center justify-between border-t border-hairline bg-canvas px-5 py-3.5">
          <div className="flex gap-1.5" aria-hidden>{STEPS.map((_, k) => <span key={k} className={cn("h-2 rounded-full transition-all", k === i ? "w-6 bg-pri-blue" : "w-2 bg-hairline")} />)}</div>
          <div className="flex items-center gap-2">
            {i > 0 ? <button type="button" onClick={() => setI(i - 1)} className="inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-[14px] font-semibold text-slate hover:bg-sand"><ArrowLeft className="h-4 w-4" />Back</button> : <button type="button" onClick={tour.close} className="h-10 rounded-xl px-3 text-[14px] font-semibold text-slate hover:bg-sand">Skip</button>}
            <button type="button" onClick={() => (last ? tour.close() : setI(i + 1))} className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-pri-blue px-5 text-[14px] font-bold text-white hover:brightness-110">{last ? "Start exploring" : "Next"}{last ? null : <ArrowRight className="h-4 w-4" />}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
