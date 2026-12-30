import { useState } from "react";
import Diagnostics from "./Diagnostics";
import CameraPage from "./CameraPage";
import ModeSelector from "../components/ModeSelector";
import MotionCheck from "../components/MotionCheck";

/** Extras only. Everything needed to track and measure is on the main screen. */
export default function Advanced({ start = "diag" }: { start?: "diag" | "cam" }) {
  const [tab, setTab] = useState<"diag" | "cam">(start);
  return (
    <div className="adv-body">
      <nav role="tablist">
        <button role="tab" aria-selected={tab === "diag"} className={tab === "diag" ? "" : "alt"} onClick={() => setTab("diag")}>Sensors</button>
        <button role="tab" aria-selected={tab === "cam"} className={tab === "cam" ? "" : "alt"} onClick={() => setTab("cam")}>Camera</button>
      </nav>
      {tab === "diag" ? <><MotionCheck /><Diagnostics /></> : <><ModeSelector /><CameraPage /></>}
    </div>
  );
}
