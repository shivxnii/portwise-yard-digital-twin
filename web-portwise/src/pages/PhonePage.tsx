import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocateFixed, Smartphone } from "lucide-react";
import { btnGhost, Tabs } from "@/components/yard/layout";
import { cn } from "@/lib/utils";

interface Phone { id: string; name: string; sharing: boolean; lastSeenAt: number; last: { lat: number; lon: number; accuracy: number }; trail: Array<[number, number]> }
interface Link { url: string; qr: string; trackerUrl: string; trackerQr: string }

const COLORS = ["#0B3FA8", "#E3262E", "#2F8F6B", "#9A6A08"];
const STALE_MS = 20_000;

async function get<T>(path: string): Promise<T> {
  const r = await fetch(path);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? "The yard server is not reachable. Is it running?");
  return body as T;
}

function GpsTracking() {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const centred = useRef(false);
  const [phones, setPhones] = useState<Phone[]>([]);
  const [now, setNow] = useState(0);
  const [links, setLinks] = useState<Link[]>([]);
  const [pick, setPick] = useState(0);
  const [follow, setFollow] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const m = L.map(box.current!).setView([22, 79], 4); // country view until a phone reports
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    m.on("dragstart", () => setFollow(null));
    map.current = m;
    return () => { m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    let alive = true;
    get<{ links: Link[] }>("/api/phones/link").then((r) => alive && setLinks(r.links)).catch((e) => alive && setError(e.message));
    const poll = () => get<{ now: number; phones: Phone[] }>("/api/phones")
      .then((r) => { if (alive) { setPhones(r.phones); setNow(r.now); setError(null); } })
      .catch((e) => alive && setError(e.message));
    poll();
    const id = setInterval(poll, 1500);
    return () => { alive = false; clearInterval(id); };
  }, []);

  useEffect(() => {
    const m = map.current, g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    phones.forEach((p, i) => {
      const color = COLORS[i % COLORS.length];
      const at: [number, number] = [p.last.lat, p.last.lon];
      const liveNow = p.sharing && now - p.lastSeenAt < STALE_MS;
      if (p.trail.length > 1) L.polyline(p.trail, { color, weight: 4, opacity: 0.7 }).addTo(g);
      L.circle(at, { radius: p.last.accuracy, color, weight: 1, fillOpacity: 0.08 }).addTo(g);
      const tip = document.createElement("span");
      tip.textContent = p.name; // the name comes from the phone, so it is never treated as HTML
      L.circleMarker(at, { radius: 8, color: "#fff", weight: 3, fillColor: liveNow ? color : "#8A94A8", fillOpacity: 1 }).bindTooltip(tip, { permanent: true, direction: "top", offset: [0, -8] }).addTo(g);
    });
    const target = phones.find((p) => p.id === follow) ?? (centred.current ? undefined : phones[0]);
    if (target) {
      m.setView([target.last.lat, target.last.lon], centred.current ? m.getZoom() : 17);
      if (!centred.current) { centred.current = true; setFollow(target.id); }
    }
  }, [phones, now, follow]);

  const link = links[pick] ?? links[0];
  const clear = () => { void fetch("/api/phones", { method: "DELETE", headers: { "x-yard-ui": "1" } }).then(() => { setPhones([]); setFollow(null); centred.current = false; }); };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
      <aside className="scroll-thin shrink-0 space-y-6 border-hairline bg-paper p-5 md:w-[340px] md:overflow-y-auto md:border-r">
        <div>
          <h1 className="text-[20px] font-extrabold text-ink">Outdoor tracking</h1>
          <p className="mt-1 text-[13.5px] text-slate">Your phone and this computer need to be on the same Wi-Fi or hotspot.</p>
        </div>
        {error ? <p role="alert" className="rounded-xl bg-brick-soft px-3 py-2.5 text-[13px] font-semibold text-brick">{error}</p> : null}
        {link ? (
          <div>
            <img src={link.qr} alt="QR code that opens the sharing page on your phone" width={200} height={200} className="rounded-xl border border-hairline" />
            <ol className="mt-3 list-decimal space-y-1 pl-5 text-[13.5px] text-ink">
              <li>Scan the code with your phone camera.</li>
              <li>The browser warns about the certificate, because this computer made it. Choose Advanced, then Proceed.</li>
              <li>Tap Start sharing and allow location.</li>
            </ol>
            <p className="mt-2 break-all font-mono text-[11.5px] text-slate">{link.url}</p>
            {links.length > 1 ? (
              <button type="button" className={cn(btnGhost, "mt-2")} onClick={() => setPick((n) => (n + 1) % links.length)}>Try another address ({(pick % links.length) + 1} of {links.length})</button>
            ) : null}
          </div>
        ) : !error ? <p className="text-[13px] text-slate">No network found. Connect this computer to Wi-Fi and restart the server.</p> : null}
        <div>
          <h2 className="text-[14px] font-bold text-ink">Phones</h2>
          {phones.length === 0 ? <p className="mt-1 text-[13px] text-slate">None yet. A phone appears here as soon as it sends its position.</p> : (
            <ul className="mt-1 divide-y divide-hairline">
              {phones.map((p, i) => {
                const age = Math.max(0, Math.round((now - p.lastSeenAt) / 1000));
                return (
                  <li key={p.id}>
                    <button type="button" aria-pressed={follow === p.id} onClick={() => setFollow(p.id)} className="flex w-full items-center gap-2.5 py-2.5 text-left">
                      <span aria-hidden className="h-3 w-3 shrink-0 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-semibold text-ink">{p.name}</span>
                        <span className="block text-[12px] text-slate">{!p.sharing ? "Stopped sharing" : age * 1000 >= STALE_MS ? `No signal for ${age} s` : `Live, accurate to about ${Math.round(p.last.accuracy)} m`}</span>
                      </span>
                      <LocateFixed className={cn("h-4 w-4", follow === p.id ? "text-signal" : "text-slate/50")} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {phones.length ? <button type="button" className={cn(btnGhost, "mt-2")} onClick={clear}>Clear paths</button> : null}
        </div>
        <p className="flex gap-2 text-[12px] text-slate"><Smartphone className="h-4 w-4 shrink-0" />GPS is good to a few metres outdoors and much weaker indoors. Keep the phone screen on while sharing.</p>
      </aside>
      <div ref={box} className="isolate min-h-[60vh] flex-1 md:min-h-0" aria-label="Map of phone positions" />
    </div>
  );
}

/** Motion-sensor tracking over a floor: pairing on the left, the tracker's own live dashboard on the right. */
function IndoorTracking() {
  const [links, setLinks] = useState<Link[]>([]);
  const [pick, setPick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { get<{ links: Link[] }>("/api/phones/link").then((r) => setLinks(r.links)).catch((e) => setError(e.message)); }, []);
  const link = links[pick % (links.length || 1)];
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
      <aside className="scroll-thin shrink-0 space-y-4 border-hairline bg-paper p-5 md:w-[280px] md:overflow-y-auto md:border-r">
        <div>
          <h1 className="text-[20px] font-extrabold text-ink">Indoor tracking</h1>
          <p className="mt-1 text-[13px] text-slate">Uses the phone’s motion sensors. Phone and computer need the same Wi-Fi.</p>
        </div>
        {error ? <p role="alert" className="rounded-xl bg-brick-soft px-3 py-2.5 text-[13px] font-semibold text-brick">{error}</p> : null}
        {link ? (
          <div>
            <img src={link.trackerQr} alt="QR code that opens the indoor tracker on your phone" width={200} height={200} className="rounded-xl border border-hairline" />
            <ol className="mt-3 list-decimal space-y-1 pl-5 text-[13px] text-ink">
              <li>Scan with your phone camera.</li>
              <li>On the certificate warning choose Advanced, then Proceed.</li>
              <li>Tap Start tracking, mark the 4 corners, then carry the phone.</li>
            </ol>
            <p className="mt-2 break-all font-mono text-[11px] text-slate">{link.trackerUrl}</p>
            {links.length > 1 ? <button type="button" className={cn(btnGhost, "mt-2")} onClick={() => setPick((n) => n + 1)}>Try another address</button> : null}
          </div>
        ) : !error ? <p className="text-[13px] text-slate">No network found. Connect this computer to Wi-Fi and restart the server.</p> : null}
        <a href="/tracker/#dashboard" target="_blank" rel="noreferrer" className={btnGhost}>Open dashboard full screen</a>
      </aside>
      <iframe title="Indoor tracker live dashboard" src="/tracker/#dashboard" className="min-h-[80vh] w-full flex-1 border-0 md:min-h-0" />
    </div>
  );
}

type Method = "indoor" | "outdoor";

export default function PhonePage() {
  const hash = useLocation().hash;
  const nav = useNavigate();
  const method: Method = hash === "#outdoor" ? "outdoor" : "indoor";
  return (
    <div className="absolute inset-x-0 bottom-0 z-20 flex flex-col bg-canvas" style={{ top: "var(--hud-top)" }}>
      <div className="border-b border-hairline bg-paper px-3 py-2">
        <Tabs<Method> className="max-w-[420px]" value={method} onChange={(m) => nav(`#${m}`, { replace: true })} tabs={[{ id: "indoor", label: "Indoor (motion sensors)" }, { id: "outdoor", label: "Outdoor (GPS map)" }]} />
      </div>
      {method === "indoor" ? <IndoorTracking /> : <GpsTracking />}
    </div>
  );
}
