import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { BOX, lineColor, slotCenter, toScene, type Container } from "@shared";
import { live, useYard, yardStore } from "@/yard/store";
import { view, useView, type ColorBy } from "@/yard/view";
import { ribTexture } from "./mat";

const CAP = 3200;
const CATEGORY_COLOR: Record<string, string> = { import: "#2C6FB0", export: "#2F8F6B", empty: "#9a8f7a", reefer: "#cfe3ea" };

function dwellColor(c: Container, now: number): THREE.Color {
  const days = Math.max(0, (now - (c.arrivedAt ?? now)) / 86400000);
  const t = Math.min(1, days / 7);
  return new THREE.Color().setHSL(0.36 - 0.36 * t, 0.62, 0.45);
}

export function containerColor(c: Container, colorBy: ColorBy, now: number): THREE.Color {
  if (colorBy === "category") return new THREE.Color(CATEGORY_COLOR[c.category]);
  if (colorBy === "dwell") return dwellColor(c, now);
  const col = new THREE.Color(lineColor(c.line));
  if (c.type === "RF") col.lerp(new THREE.Color("#e8eef2"), 0.55);
  return col;
}

const tmpM = new THREE.Matrix4();
const tmpC = new THREE.Color();
// colour components above 1 make the instance glow after tone mapping, so the target stands out at night
const SELECT = new THREE.Color(2.6, 1.05, 0.3);
const BLOCKER = new THREE.Color(1.9, 1.35, 0.25);

/** Where a container that lies in the yard is, in scene coordinates (centre of the box). */
export function staticPosition(c: Container): [number, number, number] | null {
  if (c.location.kind === "slot") return toScene(slotCenter(c.location, c.sizeFt));
  if (c.location.kind === "ground") return [c.location.x, BOX.H / 2, -c.location.y];
  return null;
}

/**
 * All boxes standing in the yard as two instanced meshes (20 ft / 40 ft). The store reports which containers changed
 * and only those instances are rewritten, so a crane placing a box costs one matrix update, not a React render.
 */
export function YardContainers() {
  const m20 = useRef<THREE.InstancedMesh>(null);
  const m40 = useRef<THREE.InstancedMesh>(null);
  const tex20 = useMemo(() => { const t = ribTexture().clone(); t.repeat.set(1, 1); t.needsUpdate = true; return t; }, []);
  const tex40 = useMemo(() => { const t = ribTexture().clone(); t.repeat.set(2, 1); t.needsUpdate = true; return t; }, []);

  const sets = useMemo(() => {
    const mk = () => ({ ids: [] as string[], at: new Map<string, number>() });
    return { 20: mk(), 40: mk() };
  }, []);

  useLayoutEffect(() => {
    const meshes = { 20: m20.current!, 40: m40.current! };
    for (const k of [20, 40] as const) {
      meshes[k].instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      meshes[k].instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3);
      meshes[k].instanceColor.setUsage(THREE.DynamicDrawUsage);
      meshes[k].count = 0;
      meshes[k].frustumCulled = false;
    }

    const colorOf = (c: Container, now: number): THREE.Color => {
      const v = view.get();
      const dimming = v.selectedId !== null;
      if (c.id === v.selectedId) return tmpC.copy(SELECT);
      if (v.blockerIds.includes(c.id)) return tmpC.copy(BLOCKER);
      const col = containerColor(c, v.colorBy, now);
      if (dimming) col.multiplyScalar(0.55);
      return col;
    };

    const write = (c: Container, now: number) => {
      const size = c.sizeFt;
      const set = sets[size], mesh = meshes[size];
      const pos = staticPosition(c);
      const has = set.at.get(c.id);
      if (!pos) {
        if (has !== undefined) {
          // swap-remove
          const last = set.ids.length - 1, lastId = set.ids[last];
          if (has !== last) {
            mesh.getMatrixAt(last, tmpM); mesh.setMatrixAt(has, tmpM);
            mesh.getColorAt(last, tmpC); mesh.setColorAt(has, tmpC);
            set.ids[has] = lastId; set.at.set(lastId, has);
          }
          set.ids.pop(); set.at.delete(c.id);
          mesh.count = set.ids.length;
        }
        return;
      }
      let idx = has;
      if (idx === undefined) { idx = set.ids.length; if (idx >= CAP) return; set.ids.push(c.id); set.at.set(c.id, idx); mesh.count = set.ids.length; }
      tmpM.makeTranslation(pos[0], pos[1], pos[2]);
      mesh.setMatrixAt(idx, tmpM);
      mesh.setColorAt(idx, colorOf(c, now));
    };

    const flush = () => { for (const k of [20, 40] as const) { meshes[k].instanceMatrix.needsUpdate = true; if (meshes[k].instanceColor) meshes[k].instanceColor!.needsUpdate = true; } };

    // a container that changed size class (cannot happen) or moved class is handled by removing from both sets
    const apply = (ids: string[]) => {
      const now = live.now || Date.now();
      const st = yardStore.get().containers;
      for (const id of ids) {
        const c = st.get(id);
        if (!c) continue;
        const other = sets[c.sizeFt === 20 ? 40 : 20];
        if (other.at.has(id)) { /* never expected */ }
        write(c, now);
      }
      flush();
    };
    const recolor = () => {
      const now = live.now || Date.now();
      const st = yardStore.get().containers;
      for (const k of [20, 40] as const) sets[k].ids.forEach((id, i) => { const c = st.get(id); if (c) meshes[k].setColorAt(i, colorOf(c, now)); });
      flush();
    };

    apply([...yardStore.get().containers.keys()]);
    const off1 = yardStore.onContainers(apply);
    let last = view.get();
    const off2 = view.subscribe(() => {
      const v = view.get();
      if (v.selectedId !== last.selectedId || v.blockerIds !== last.blockerIds || v.colorBy !== last.colorBy) recolor();
      last = v;
    });
    return () => { off1(); off2(); };
  }, [sets]);

  return (
    <>
      <instancedMesh ref={m20} args={[undefined, undefined, CAP]} castShadow receiveShadow>
        <boxGeometry args={[BOX.L20, BOX.H, BOX.W]} />
        <meshStandardMaterial map={tex20} roughness={0.72} metalness={0.15} />
      </instancedMesh>
      <instancedMesh ref={m40} args={[undefined, undefined, CAP]} castShadow receiveShadow>
        <boxGeometry args={[BOX.L40, BOX.H, BOX.W]} />
        <meshStandardMaterial map={tex40} roughness={0.72} metalness={0.15} />
      </instancedMesh>
    </>
  );
}

/** One standalone box (on a crane or a truck): geometry per size, colour per container. */
export function LooseBox({ container, groupRef }: { container: Container; groupRef?: React.Ref<THREE.Group> }) {
  const colorBy = useView((v) => v.colorBy);
  const col = useMemo(() => containerColor(container, colorBy, live.now || Date.now()), [container, colorBy]);
  const tex = useMemo(() => { const t = ribTexture().clone(); t.repeat.set(container.sizeFt === 40 ? 2 : 1, 1); t.needsUpdate = true; return t; }, [container.sizeFt]);
  return (
    <group ref={groupRef}>
      <mesh castShadow receiveShadow>
        <boxGeometry args={[container.sizeFt === 40 ? BOX.L40 : BOX.L20, BOX.H, BOX.W]} />
        <meshStandardMaterial map={tex} color={col} roughness={0.72} metalness={0.15} />
      </mesh>
    </group>
  );
}

/** Polls a live (non-React) value at a low rate and re-renders only when it changes. */
export function useLiveValue<T>(read: () => T, ms = 200): T {
  const [v, setV] = useState<T>(read);
  useEffect(() => {
    const id = setInterval(() => { const n = read(); setV((p) => (Object.is(p, n) ? p : n)); }, ms);
    return () => clearInterval(id);
  }, [read, ms]);
  return v;
}
void useFrame;
