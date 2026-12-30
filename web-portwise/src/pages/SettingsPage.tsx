import { useState } from "react";
import { Copy, Download } from "lucide-react";
import { BAYS, BLOCKS, ROWS, TIERS, YARD } from "@shared";
import { cn } from "@/lib/utils";
import { Card, Segmented, SidePanel, Tabs, Toggle, btnGhost } from "@/components/yard/layout";
import { SimControls } from "@/components/yard/SimControls";
import { useYard } from "@/yard/store";
import { useView, view } from "@/yard/view";
import { StatusChip } from "@/components/hud/primitives";

type Section = "display" | "sim" | "alerts" | "data" | "connect";

function CopyRow({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center justify-between gap-3 border-b border-hairline/70 py-2 last:border-0">
      <div className="min-w-0">
        <p className="text-[12px] text-slate">{label}</p>
        <p className="truncate font-mono text-[12.5px] font-semibold text-ink">{value}</p>
      </div>
      <button type="button" aria-label={`Copy ${label}`} className={cn(btnGhost, "h-8 shrink-0 px-2.5")} onClick={() => { void navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }); }}>
        <Copy className="h-3.5 w-3.5" />{done ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function DownloadRow({ title, text, href }: { title: string; text: string; href: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="text-[13.5px] font-semibold text-ink">{title}</p>
        <p className="text-[12px] leading-snug text-slate">{text}</p>
      </div>
      <a href={href} download className={cn(btnGhost, "shrink-0")}><Download className="h-4 w-4" />CSV</a>
    </div>
  );
}

export default function SettingsPage() {
  const [tab, setTab] = useState<Section>("display");
  const v = useView((s) => s);
  const connected = useYard((s) => s.connected);
  const mode = useYard((s) => s.mode);
  const count = useYard((s) => s.containers.size);
  const host = typeof location === "undefined" ? "localhost:8787" : location.host;
  const wsBase = `${location.protocol === "https:" ? "wss" : "ws"}://${host}`;

  return (
    <SidePanel wide>
      <Card>
        <h1 className="mb-3 text-[18px] font-extrabold text-ink">Settings</h1>
        <Tabs<Section> value={tab} onChange={setTab} tabs={[{ id: "display", label: "Display" }, { id: "sim", label: "Practice" }, { id: "alerts", label: "Alerts" }, { id: "data", label: "Data" }, { id: "connect", label: "Connect" }]} />

        <div className="mt-2 divide-y divide-hairline/70">
          {tab === "display" ? (
            <>
              <Segmented label="Colour containers by" hint="Choose what the colours of the boxes mean: the shipping line, the kind of cargo, or how long a box has been waiting (green = new, red = a week or more)." value={v.colorBy} options={[{ id: "line", label: "Shipping line" }, { id: "category", label: "Box type" }, { id: "dwell", label: "Days in yard" }]} onChange={view.setColorBy} />
              <Segmented label="Day or night view" value={v.night ? "night" : "day"} options={[{ id: "night", label: "Night" }, { id: "day", label: "Day" }]} onChange={(x) => view.setNight(x === "night")} />
              <Segmented label="Graphics quality" hint="Lower it if the 3D view is slow. It reloads the 3D view." value={v.quality} options={[{ id: "low", label: "Low" }, { id: "medium", label: "Medium" }, { id: "high", label: "High" }]} onChange={view.setQuality} />
              <Toggle label="Block labels" hint="Name tags above each block in the 3D view." checked={v.labels} onChange={view.setLabels} />
              <Toggle label="Show trucks" hint="Hides trucks and the boxes riding on them." checked={v.showTrucks} onChange={view.setShowTrucks} />
              <div className="pt-3"><button type="button" className={btnGhost} onClick={view.resetPrefs}>Reset display and alert settings</button></div>
            </>
          ) : null}

          {tab === "sim" ? <SimControls /> : null}

          {tab === "alerts" ? (
            <>
              <Segmented label="Pop-up alerts" hint="Small messages that appear in the corner when something needs attention." value={v.toasts} options={[{ id: "off", label: "Off" }, { id: "important", label: "Important only" }, { id: "all", label: "All" }]} onChange={view.setToasts} />
              <Segmented label="Bell badge" hint="The red dot on the bell shows when recent alerts reach this level." value={v.badgeLevel} options={[{ id: "info", label: "Any" }, { id: "warn", label: "Warnings" }, { id: "critical", label: "Critical" }]} onChange={view.setBadgeLevel} />
              <p className="pt-3 text-[12px] leading-snug text-slate">Important = warnings and critical problems (a box put in the wrong place, an unknown tag, a box leaving that is not on a truck, the yard being full). All also shows routine notes. Every alert stays listed under the bell.</p>
            </>
          ) : null}

          {tab === "data" ? (
            <>
              <DownloadRow title="Container inventory" text={`All ${count} containers: ID, RFID tag, size, type, line, location, dwell dates.`} href="/api/export/containers.csv" />
              <DownloadRow title="Movement history" text="Every gate scan, lift, placement and correction with the sensed position and confidence." href="/api/export/events.csv" />
              <p className="pt-3 text-[12px] leading-snug text-slate">Files open in Excel or Google Sheets. The raw event log lives on the server in <span className="font-mono">server/data/events.jsonl</span>; delete it while the server is stopped to start from a fresh generated yard.</p>
            </>
          ) : null}

          {tab === "connect" ? (
            <>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[13.5px] font-semibold text-ink">Server</span>
                <StatusChip tone={connected ? "moss" : "brick"}>{connected ? (mode === "sim" ? "Connected · practice mode" : "Connected · real equipment") : "Not connected"}</StatusChip>
              </div>
              <p className="pt-3 text-[11px] font-bold uppercase tracking-wider text-slate">For engineers: data addresses</p>
              <div>
                <CopyRow label="Device socket (ESP32 / gate readers)" value={`${wsBase}/ingest`} />
                <CopyRow label="HTTP ingest (batches of sensor JSON)" value={`${location.protocol}//${host}/api/ingest`} />
                <CopyRow label="Gate scan (for gate software)" value={`${location.protocol}//${host}/api/gate/scan`} />
              </div>
              <div className="py-3 text-[12.5px] leading-relaxed text-slate">
                <p className="mb-1 font-semibold text-ink">Yard layout</p>
                <p>{BLOCKS.length} blocks, each {BAYS} bays × {ROWS} rows × {TIERS} tiers, one RTG per block. Yard {YARD.W} × {YARD.D} m, gate at the south end. To change the layout edit <span className="font-mono">shared/src/layout.ts</span>.</p>
                <p className="mt-2">Message formats, crane calibration and wiring are in <span className="font-mono">docs/sensor-protocol.md</span> and <span className="font-mono">docs/hardware-integration.md</span>.</p>
              </div>
            </>
          ) : null}
        </div>
      </Card>
    </SidePanel>
  );
}
