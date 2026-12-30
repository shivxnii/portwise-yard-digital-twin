import { formatContainerId, slotString, type Container, type ContainerEvent, type Location } from "@shared";
import type { Tone } from "@/components/hud/primitives";

export const fmtId = formatContainerId;
export const nf = new Intl.NumberFormat("en-US");

export function locText(l: Location | undefined): string {
  if (!l) return "-";
  switch (l.kind) {
    case "slot": return slotString(l);
    case "truck": return `Truck ${l.truckId}`;
    case "crane": return `Crane ${l.craneId}`;
    case "gate": return "Gate";
    case "ground": return "Set down outside slots";
    case "out": return "Left the yard";
    default: return "Expected";
  }
}

export const STATUS_LABEL: Record<Container["status"], string> = { expected: "Expected", at_gate: "At gate", on_truck: "On truck", in_yard: "In yard", on_crane: "On crane", departed: "Departed" };
export const STATUS_TONE: Record<Container["status"], Tone> = { expected: "slate", at_gate: "amber", on_truck: "harbor", in_yard: "moss", on_crane: "signal", departed: "slate" };

export const EVENT_LABEL: Record<ContainerEvent["type"], string> = {
  registered: "Pre-advice received", gate_in: "Entered via RFID gate", assigned: "Slot assigned", picked: "Lifted by crane", placed: "Placed", gate_out: "Left via exit gate", alert: "Alert", corrected: "Location corrected",
};

export const fmtClock = (ms: number, seconds = true): string => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}${seconds ? ":" + p(d.getSeconds()) : ""}`;
};
export const fmtDateTime = (ms: number): string => {
  const d = new Date(ms);
  return `${d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} ${fmtClock(ms)}`;
};
export const fmtAgo = (ms: number, now: number): string => {
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 90) return `${Math.round(s)} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${(s / 3600).toFixed(1)} h ago`;
  return `${(s / 86400).toFixed(1)} d ago`;
};
export const fmtDuration = (ms: number): string => {
  const s = Math.max(0, ms / 1000);
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 172800) return `${(s / 3600).toFixed(1)} h`;
  return `${(s / 86400).toFixed(1)} days`;
};

export const CATEGORY_LABEL = { import: "Import", export: "Export", empty: "Empty", reefer: "Reefer" } as const;
export const PHASE_LABEL: Record<string, string> = {
  offline: "Offline", idle: "Idle", travelling: "Travelling", lowering: "Lowering", locked: "Locked on", lifting: "Lifting", transporting: "Transporting", landing: "Landing", releasing: "Releasing",
};
