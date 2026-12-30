export type Mode = "imu" | "camera" | "hybrid" | "ar";

export const MODE_LABEL: Record<Mode, string> = {
  imu: "Sensors only (no camera)",
  camera: "Live Camera Tracking",
  hybrid: "Hybrid Tracking (Camera + IMU)",
  ar: "ARCore Tracking (WebXR visual-inertial)"
};

// Use a new key so an old saved Hybrid selection cannot silently override
// the safer first-run IMU mode after the tracking fixes are installed.
const KEY = "imu-tracker.mode.v3"; // v3: an old saved Camera/Hybrid choice must not hide the sensors-only default

let mode: Mode = (() => {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "imu" || saved === "camera" || saved === "hybrid" || saved === "ar") return saved;
  } catch {
    // Storage can be disabled in private/restricted browser contexts.
  }
  return "imu";
})();

const subs = new Set<() => void>();

export const modeStore = {
  subscribe: (listener: () => void) => {
    subs.add(listener);
    return () => subs.delete(listener);
  },
  getSnapshot: () => mode,
  set(next: Mode) {
    mode = next;
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // The in-memory selection still works without persistent storage.
    }
    subs.forEach((listener) => listener());
  }
};
