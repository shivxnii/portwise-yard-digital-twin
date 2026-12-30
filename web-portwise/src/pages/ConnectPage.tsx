import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Check, ChevronDown, Copy, Crosshair, Minus } from "lucide-react";
import { Term } from "@/components/hud/Hint";
import { BAY_PITCH, BLOCKS, ROW_PITCH, parseSlot, slotCenter, type MappingCrane } from "@shared";
import { cn } from "@/lib/utils";
import { Card, SidePanel, Tabs, Toggle, btnGhost } from "@/components/yard/layout";
import { StatusChip } from "@/components/hud/primitives";
import { BlockPlan } from "@/components/connect/BlockPlan";
import { Calibrate } from "@/components/connect/Calibrate";
import { useMapping, mapping } from "@/yard/mapping";
import { useSensors } from "@/yard/useSensors";
import { view } from "@/yard/view";

const KINDS = ["heartbeat", "encoder", "imu", "uwb", "hoist", "spreader"] as const;
const KIND_WORD: Record<(typeof KINDS)[number], string> = { heartbeat: "board", encoder: "wheels", imu: "swing", uwb: "radio", hoist: "height", spreader: "grip" };
const f = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? "–" : v.toFixed(d));

function Copyable({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-start gap-2 rounded-lg bg-ink px-3 py-2 font-mono text-[12px] leading-relaxed text-paper">
      <code className="min-w-0 flex-1 whitespace-pre-wrap break-all">{text}</code>
      <button type="button" aria-label="Copy" className="shrink-0 rounded-md p-1 text-paper/70 hover:bg-white/10 hover:text-paper" onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1400); }); }}>
        {done ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
      </button>
    </div>
  );
}

function Step({ ok, title, children }: { ok: boolean | null; title: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3 py-2.5">
      <span className={cn("mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full", ok === true ? "bg-moss text-white" : ok === false ? "bg-sand text-slate" : "bg-sand text-slate")}>{ok === true ? <Check className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}</span>
      <div className="min-w-0 flex-1"><p className="text-[13.5px] font-semibold text-ink">{title}</p>{children ? <div className="mt-1 text-[12.5px] leading-snug text-slate">{children}</div> : null}</div>
    </li>
  );
}

const QUALITY: Record<MappingCrane["quality"], { tone: "moss" | "amber" | "brick" | "slate"; label: string }> = {
  good: { tone: "moss", label: "Position looks right" },
  check: { tone: "amber", label: "Slightly off" },
  bad: { tone: "brick", label: "Position is wrong" },
  unknown: { tone: "slate", label: "Waiting for data" },
};

function verdict(c: MappingCrane): string {
  const bias = Math.hypot(c.bias.x, c.bias.y);
  if (c.quality === "unknown") return "Waiting for fresh readings from this crane. Check in step 1 that its wheel counters and position radio are both reporting.";
  if (c.quality === "good") return `The crane's two ways of measuring its position agree to within ${f(bias)} m. You can trust where it appears in the 3D yard.`;
  const dir = `${Math.abs(c.bias.x) >= 0.05 ? `${f(Math.abs(c.bias.x))} m ${c.bias.x > 0 ? "east" : "west"}` : ""}${Math.abs(c.bias.x) >= 0.05 && Math.abs(c.bias.y) >= 0.05 ? " and " : ""}${Math.abs(c.bias.y) >= 0.05 ? `${f(Math.abs(c.bias.y))} m ${c.bias.y > 0 ? "north" : "south"}` : ""}`;
  return `The two ways of measuring this crane's position disagree by about ${dir}, so the twin is pulling one towards the other. Most often the crane's wheel counters need to be re-calibrated: use "3 · Fix position". If you know the wheel counters are right, check where the radio anchors are mounted instead.`;
}

export default function ConnectPage() {
  const { report } = useSensors(1500);
  const cranes = useMapping((s) => s.cranes);
  const sel = useMapping((s) => s.selected);
  const markers = useMapping((s) => s.markers);
  const err = useMapping((s) => s.error);
  const [tab, setTab] = useState<"live" | "map" | "cal">("live");
  const [expect, setExpect] = useState("");
  const [nums, setNums] = useState(false);
  useEffect(() => mapping.start(400), []);
  const crane = cranes.find((c) => c.craneId === sel);
  const live = report?.mode === "live";
  const host = typeof location === "undefined" ? "" : location.hostname;
  const ip = host === "localhost" || host === "127.0.0.1" ? "<this-computer-IP>" : host;

  const bySensor = useMemo(() => {
    const m = new Map<string, Map<string, "ok" | "degraded" | "offline" | "none">>();
    for (const s of report?.sensors ?? []) {
      if (!s.craneId) continue;
      const row = m.get(s.craneId) ?? new Map();
      row.set(s.kind, s.seen ? s.health : "none");
      m.set(s.craneId, row);
    }
    return m;
  }, [report]);
  const fullCranes = [...bySensor.entries()].filter(([, r]) => KINDS.every((k) => r.get(k) === "ok")).map(([id]) => id);
  const gatesOk = (report?.sensors ?? []).filter((s) => s.kind === "rfid" && s.seen && s.health === "ok").length;
  const goodMap = cranes.filter((c) => c.quality === "good").length;

  let expectCheck: ReactNode = null;
  if (crane && expect.trim()) {
    const a = parseSlot(expect.trim().toUpperCase());
    if (!a) expectCheck = <span className="text-brick">Not a valid slot address (example A-05-03-1).</span>;
    else {
      // odd bay numbers are 20 ft slots, even ones 40 ft; compare the spreader with the centre of that slot
      const size = a.bay % 2 ? 20 : 40;
      const c = slotCenter(a, size);
      const dx = crane.fused.x - c.x, dy = crane.fused.y - c.y;
      const hit = Math.abs(dx) <= (size === 40 ? 2 : 1) * BAY_PITCH / 2 && Math.abs(dy) <= ROW_PITCH / 2;
      const where = `${f(Math.abs(dx))} m ${dx >= 0 ? "east" : "west"} and ${f(Math.abs(dy))} m ${dy >= 0 ? "north" : "south"} of the slot centre`;
      expectCheck = hit
        ? <span className="font-semibold text-moss">Match: the twin puts the spreader inside that slot, {where}.</span>
        : <span className="font-semibold text-brick">No match: the twin puts the spreader {where}, outside the slot. Calibrate in step 3.</span>;
    }
  }

  return (
    <SidePanel wide>
      <Card>
        <h1 className="mb-1 text-[18px] font-extrabold text-ink">Connect real equipment</h1>
        <p className="mb-3 text-[12.5px] leading-snug text-slate">{live ? "Real equipment mode is on: only real sensors move the 3D yard." : "Right now the yard runs in practice mode, driven by a built-in simulator. Follow these three steps to switch to real equipment, then check that every crane appears in the right place."}</p>
        <Tabs<"live" | "map" | "cal"> value={tab} onChange={setTab} tabs={[{ id: "live", label: "1 · Connect" }, { id: "map", label: "2 · Check position" }, { id: "cal", label: "3 · Fix position" }]} />

        {tab === "live" ? (
          <ul className="mt-2 divide-y divide-hairline/70">
            <Step ok={live} title="Switch the server to real-equipment mode">
              {live ? "Done. The simulator is off and the yard starts empty; containers appear when the gate reader sees them." : <>
                <p className="mb-1.5">Stop the app and start it again with:</p>
                <Copyable text="npm run dev:live" />
                <p className="mt-1.5">The yard starts empty. For a ready-made demo yard with real sensors, set <span className="font-mono">YARD_SEED=400</span> first.</p>
              </>}
            </Step>
            <Step ok={null} title="Tell each crane board where to send its data">
              <p className="mb-1.5">Each board and this computer must be on the same Wi-Fi. Boards cannot use the word “localhost”; give them this computer's network address (IP address, found with <span className="font-mono">ipconfig</span> on Windows or <span className="font-mono">ifconfig</span> on Mac/Linux). If the address below still shows <span className="font-mono">&lt;this-computer-IP&gt;</span>, replace that part with it.</p>
              <Copyable text={`ws://${ip}:8787/ingest`} />
              <p className="mt-1.5">Or send JSON over HTTP to <span className="font-mono">http://{ip}:8787/api/ingest</span>. Message formats: <span className="font-mono">docs/sensor-protocol.md</span>. Reference sketches are in <span className="font-mono">firmware/esp32/</span>.</p>
            </Step>
            <Step ok={fullCranes.length > 0} title={report ? `Check that the sensors are reporting (${fullCranes.length} of ${BLOCKS.length} cranes fully online)` : "Checking the sensors…"}>
              <div className="mt-1 overflow-x-auto"><table className="w-full text-[11.5px]">
                <thead><tr className="text-left text-slate"><th className="pb-1 font-semibold">Crane</th>{KINDS.map((k) => <th key={k} className="pb-1 text-center font-semibold">{KIND_WORD[k]}</th>)}</tr></thead>
                <tbody>{BLOCKS.map((b) => (
                  <tr key={b.craneId} className="border-t border-hairline/70">
                    <td className="py-1 font-semibold text-ink">Crane {b.id}</td>
                    {KINDS.map((k) => { const st = bySensor.get(b.craneId)?.get(k) ?? "none"; return <td key={k} className="py-1 text-center"><span className={cn("inline-block h-2.5 w-2.5 rounded-full", st === "ok" ? "bg-moss" : st === "degraded" ? "bg-amber" : st === "offline" ? "bg-brick" : "bg-hairline")} title={st === "none" ? "no data yet" : st} /></td>; })}
                  </tr>
                ))}</tbody>
              </table></div>
              <p className="mt-1">Green = reporting, grey = nothing received yet. Columns: <Term k="esp32">board</Term> (the controller), <Term k="encoder">wheels</Term> (distance moved), <Term k="imu">swing</Term>, <Term k="uwb">radio</Term> (position), <Term k="hoist">height</Term>, and <Term k="twistlock">grip</Term> (container lock).</p>
            </Step>
            <Step ok={gatesOk > 0} title={`Check the gate readers (${gatesOk} online)`}>A gate reader should be named like <span className="font-mono">gate-in-1</span> and send an “I am alive” message (<Term k="heartbeat">heartbeat</Term>) every 5 seconds.</Step>
            <Step ok={goodMap > 0} title="Check that the cranes appear in the right place">Open “2 · Check position”. If a crane is not green, fix it in step 3.</Step>
          </ul>
        ) : null}

        {tab === "map" || tab === "cal" ? (
          <div className="mt-3">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Crane">
              {BLOCKS.map((b) => {
                const c = cranes.find((x) => x.craneId === b.craneId);
                return (
                  <button key={b.craneId} type="button" role="tab" aria-selected={sel === b.craneId} onClick={() => mapping.select(b.craneId)} className={cn("flex h-9 items-center gap-2 rounded-[10px] border px-3 text-[13px] font-semibold", sel === b.craneId ? "border-ink bg-ink text-paper" : "border-hairline bg-paper text-ink hover:bg-sand")}>
                    <span className={cn("h-2 w-2 rounded-full", c?.quality === "good" ? "bg-moss" : c?.quality === "check" ? "bg-amber" : c?.quality === "bad" ? "bg-brick" : "bg-slate/50")} />Crane {b.id}
                  </button>
                );
              })}
            </div>
            {err && !crane ? <p className="mt-3 rounded-lg bg-brick-soft px-3 py-2 text-[12.5px] font-semibold text-brick">Cannot reach the server.</p> : null}
            {!crane && !err ? <p className="mt-3 text-[13px] text-slate">Loading…</p> : null}
          </div>
        ) : null}

        {tab === "map" && crane ? (
          <div className="mt-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <StatusChip tone={QUALITY[crane.quality].tone}>{QUALITY[crane.quality].label}</StatusChip>
              <button type="button" onClick={() => view.fly("crane", crane.craneId)} className={cn(btnGhost, "h-8 px-2.5 text-[12px]")}><Crosshair className="h-3.5 w-3.5" />Follow in 3D</button>
            </div>
            <p className="text-[12.5px] leading-snug text-ink/80">{verdict(crane)}</p>
            <BlockPlan crane={crane} />
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-slate">
              <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-harbor align-middle" />from wheel counters</span>
              <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-[#FFC400] align-middle" />from radio position</span>
              <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full border-2 border-[#E3262E] align-middle" />shown in the 3D yard</span>
            </div>
            <Toggle label="Show the markers in the 3D view" hint="A blue and a yellow ball show where each measurement puts the crane. The crane in the 3D yard should sit right on top of both." checked={markers} onChange={mapping.setMarkers} />
            <button type="button" aria-expanded={nums} onClick={() => setNums((v) => !v)} className="inline-flex items-center gap-1 text-[12px] font-semibold text-signal"><ChevronDown className={cn("h-3.5 w-3.5 transition-transform", nums && "rotate-180")} />{nums ? "Hide the numbers" : "Show the numbers (for engineers)"}</button>
            {nums ? <table className="w-full text-[12.5px]">
              <tbody className="[&_td]:py-1.5 [&_tr]:border-t [&_tr]:border-hairline/70">
                <tr><td className="text-slate">Raw encoder counts</td><td className="text-right font-mono tnum">{crane.raw ? `${crane.raw.gantry} / ${crane.raw.trolley} / ${crane.raw.hoist}` : "–"}</td></tr>
                <tr><td className="text-slate">Encoder position x, y, height</td><td className="text-right font-mono tnum">{crane.encoder ? `${f(crane.encoder.x)} / ${f(crane.encoder.y)} / ${f(crane.encoder.z)}` : "–"}</td></tr>
                <tr><td className="text-slate">UWB position x, y (signal)</td><td className="text-right font-mono tnum">{crane.uwb ? `${f(crane.uwb.x)} / ${f(crane.uwb.y)} (${Math.round(crane.uwb.quality * 100)}%)` : "–"}</td></tr>
                <tr><td className="text-slate">Hoist sensor height</td><td className="text-right font-mono tnum">{f(crane.hoistZ)}</td></tr>
                <tr><td className="text-slate">Fused position x, y, height</td><td className="text-right font-mono font-semibold tnum">{f(crane.fused.x)} / {f(crane.fused.y)} / {f(crane.fused.z)}</td></tr>
                <tr><td className="text-slate">Correction added to encoders</td><td className="text-right font-mono tnum">{f(crane.bias.x)} / {f(crane.bias.y)}</td></tr>
                <tr><td className="text-slate">UWB readings accepted / rejected</td><td className="text-right font-mono tnum">{crane.uwbStats.accepted} / {crane.uwbStats.rejected}</td></tr>
                <tr><td className="text-slate">Over slot</td><td className="text-right font-mono font-semibold tnum">{crane.slot ? crane.slot.addr : "not over a slot"}</td></tr>
              </tbody>
            </table> : null}
            <div>
              <label className="text-[12.5px] font-semibold text-ink" htmlFor="expect">Quick test: park the crane over a storage spot you can see, type its name, and compare</label>
              <input id="expect" value={expect} onChange={(e) => setExpect(e.target.value)} placeholder="A-05-03-1" spellCheck={false} className="mt-1 h-9 w-full rounded-lg border border-hairline bg-paper px-2.5 font-mono text-[13px] text-ink outline-none focus:border-signal" />
              {expectCheck ? <p className="mt-1.5 text-[12.5px] leading-snug">{expectCheck}</p> : null}
            </div>
          </div>
        ) : null}

        {tab === "cal" && crane ? <div className="mt-3"><Calibrate key={crane.craneId} crane={crane} /></div> : null}
      </Card>
    </SidePanel>
  );
}
