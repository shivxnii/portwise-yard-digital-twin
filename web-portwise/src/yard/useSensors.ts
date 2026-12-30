import { useCallback, useEffect, useRef, useState } from "react";
import type { SensorReport } from "@shared";
import { api } from "./api";

export type SensorsNow = SensorReport & { mode: "sim" | "live" };

/** Polls the server for sensor status every `everyMs`; `refresh()` fetches right now. */
export function useSensors(everyMs = 2000): { report: SensorsNow | null; error: boolean; refresh: () => Promise<SensorsNow | null> } {
  const [report, setReport] = useState<SensorsNow | null>(null);
  const [error, setError] = useState(false);
  const alive = useRef(true);
  const refresh = useCallback(async () => {
    try {
      const r = await api.sensors();
      if (alive.current) { setReport(r); setError(false); }
      return r;
    } catch {
      if (alive.current) setError(true);
      return null;
    }
  }, []);
  useEffect(() => {
    alive.current = true;
    void refresh();
    const id = setInterval(() => void refresh(), everyMs);
    return () => { alive.current = false; clearInterval(id); };
  }, [refresh, everyMs]);
  return { report, error, refresh };
}
