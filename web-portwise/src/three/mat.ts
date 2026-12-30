import * as THREE from "three";

export const unitBox = new THREE.BoxGeometry(1, 1, 1);
export const unitCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 14);

const cache = new Map<string, THREE.MeshStandardMaterial>();
/** Cached standard material by colour and surface options. */
export function mat(color: string, opts?: { rough?: number; metal?: number; emissive?: string; glow?: number }): THREE.MeshStandardMaterial {
  const key = `${color}|${opts?.rough ?? 0.85}|${opts?.metal ?? 0}|${opts?.emissive ?? ""}|${opts?.glow ?? 0}`;
  let m = cache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: opts?.rough ?? 0.85, metalness: opts?.metal ?? 0 });
    if (opts?.emissive) { m.emissive = new THREE.Color(opts.emissive); m.emissiveIntensity = opts.glow ?? 1; }
    cache.set(key, m);
  }
  return m;
}

export const PALETTE = {
  asphalt: "#4b5058",
  lane: "#3f444c",
  pad: "#8a8d93",
  steel: "#2B3442",
  steelLight: "#566173",
  crane: "#F2622E",
  craneDark: "#B8441A",
  white: "#F4F1EA",
  amber: "#E8A317",
  signal: "#F2622E",
  moss: "#2F8F6B",
  brick: "#C8423B",
  harbor: "#2C6FB0",
} as const;

/** Shared tileable corrugation texture: light/dark vertical ribs, multiplied by the per-instance colour. */
let ribTex: THREE.CanvasTexture | null = null;
export function ribTexture(): THREE.CanvasTexture {
  if (ribTex) return ribTex;
  const c = document.createElement("canvas");
  c.width = 128; c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = "#e9e9e9"; g.fillRect(0, 0, 128, 64);
  for (let i = 0; i < 16; i++) {
    g.fillStyle = "rgba(0,0,0,0.20)"; g.fillRect(i * 8, 0, 3, 64);
    g.fillStyle = "rgba(255,255,255,0.35)"; g.fillRect(i * 8 + 4, 0, 2, 64);
  }
  g.fillStyle = "rgba(0,0,0,0.22)"; g.fillRect(0, 0, 128, 3); g.fillRect(0, 61, 128, 3);
  ribTex = new THREE.CanvasTexture(c);
  ribTex.wrapS = ribTex.wrapT = THREE.RepeatWrapping;
  ribTex.colorSpace = THREE.SRGBColorSpace;
  ribTex.anisotropy = 4;
  return ribTex;
}
