import { useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { BLOCK_BY_ID, BLOCK_D, BOX, CRANE, TRUCK_DECK_Z, type Container } from "@shared";
import { live, yardStore, useYard } from "@/yard/store";
import { Glow, LIGHT } from "./nightLights";
import { LooseBox, useLiveValue } from "./Containers";
import { PALETTE, mat, unitBox, unitCyl } from "./mat";
import { view } from "@/yard/view";

const dummy = new THREE.Object3D();

/** Extrapolated, smoothed value so 10 Hz poses look continuous at 60 fps. */
function lead(): number {
  return Math.min(0.25, (performance.now() - live.receivedAt) / 1000) * live.speed;
}

function Beam({ a, b, w = 0.5, m }: { a: [number, number, number]; b: [number, number, number]; w?: number; m: THREE.Material }) {
  const { pos, quat, len } = useMemo(() => {
    const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
    const d = vb.clone().sub(va);
    const len = d.length();
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
    return { pos: va.add(vb).multiplyScalar(0.5), quat, len };
  }, [a, b]);
  return <mesh position={pos} quaternion={quat} scale={[w, len, w]} geometry={unitBox} material={m} castShadow />;
}

/**
 * Rubber-tyred gantry crane of one block. The frame follows gantryX, the trolley follows trolleyY, and the ropes run from the
 * trolley to the *measured* spreader position, so sensor-detected swing is visible as slanted ropes.
 */
export function Rtg({ craneId }: { craneId: string }) {
  const block = BLOCK_BY_ID[craneId.replace("RTG-", "")];
  const frame = useRef<THREE.Group>(null);
  const trolley = useRef<THREE.Group>(null);
  const spreader = useRef<THREE.Group>(null);
  const ropes = useRef<THREE.InstancedMesh>(null);
  const cur = useRef({ gx: 0, ty: 0, sx: 0, sy: 0, sz: CRANE.clearZ as number, init: false });

  const y0 = block.y0 - 1.3, y1 = block.y0 + BLOCK_D + 1.3, yMin = block.y0 - CRANE.spanBelow - 0.6, yMax = block.y0 + BLOCK_D + 2.2;
  const H = CRANE.trolleyZ + 1.2;
  const steel = mat(PALETTE.crane, { rough: 0.6, metal: 0.2 }), dark = mat(PALETTE.steel, { rough: 0.7, metal: 0.3 }), wheel = mat("#15181d", { rough: 0.9 });
  const rope = mat("#20242b", { rough: 0.6 });

  useFrame((_, dt) => {
    const c = live.cranes.get(craneId);
    if (!c || !frame.current || !trolley.current || !spreader.current || !ropes.current) return;
    const k = 1 - Math.exp(-dt * 14);
    const l = lead();
    const s = cur.current;
    const tx = c.pos.x + c.velocity.x * l, ty = c.trolleyY + c.velocity.y * l, tz = c.pos.z + c.velocity.z * l;
    const tgx = c.gantryX + c.velocity.x * l;
    if (!s.init) { s.gx = tgx; s.ty = ty; s.sx = tx; s.sy = c.pos.y; s.sz = tz; s.init = true; }
    s.gx += (tgx - s.gx) * k; s.ty += (ty - s.ty) * k; s.sx += (tx - s.sx) * k; s.sy += (c.pos.y + c.velocity.y * l - s.sy) * k; s.sz += (tz - s.sz) * k;

    frame.current.position.set(s.gx, 0, 0);
    trolley.current.position.set(0, CRANE.trolleyZ + 0.35, -s.ty);
    spreader.current.position.set(s.sx - s.gx, s.sz, -s.sy);

    // four ropes from trolley corners to spreader corners
    const mesh = ropes.current;
    let n = 0;
    for (const dx of [-1.1, 1.1]) for (const dz of [-0.9, 0.9]) {
      const a = new THREE.Vector3(dx * 0.6, CRANE.trolleyZ + 0.35, -s.ty + dz * 0.6);
      const b = new THREE.Vector3(s.sx - s.gx + dx, s.sz + 0.45, -s.sy + dz);
      const d = b.clone().sub(a), len = d.length();
      dummy.position.copy(a.add(b).multiplyScalar(0.5));
      dummy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      dummy.scale.set(0.05, len, 0.05);
      dummy.updateMatrix();
      mesh.setMatrixAt(n++, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  const carrying = useLiveValue(() => live.cranes.get(craneId)?.carrying ?? null, 120);
  const carried = useYard((s) => (carrying ? s.containers.get(carrying) : undefined));
  const online = useLiveValue(() => live.cranes.get(craneId)?.health !== "offline", 500);
  const selected = useLiveValue(() => view.get().followCrane === craneId, 300);

  return (
    <group ref={frame}>
      {/* four legs with tyre bogies */}
      {[-7.4, 7.4].flatMap((x) => [y0, y1].map((y) => (
        <group key={`${x}${y}`} position={[x, 0, -y]}>
          <mesh position={[0, H / 2, 0]} scale={[0.7, H, 0.7]} geometry={unitBox} material={steel} castShadow />
          <mesh position={[0, 0.55, 0]} scale={[1.1, 1.1, 2.2]} geometry={unitBox} material={wheel} castShadow />
        </group>
      )))}
      {/* end portal cross beams (along Y at each end) and tie beams (along X) */}
      {[-7.4, 7.4].map((x) => (
        <mesh key={x} position={[x, H, -(y0 + y1) / 2]} scale={[0.8, 0.8, y1 - y0 + 0.8]} geometry={unitBox} material={steel} castShadow />
      ))}
      {[y0, y1].map((y) => (
        <mesh key={y} position={[0, H - 0.2, -y]} scale={[15.2, 0.6, 0.6]} geometry={unitBox} material={steel} castShadow />
      ))}
      {/* main girders: long, reaching out over the truck lane */}
      {[-2.2, 2.2].map((x) => (
        <mesh key={x} position={[x, CRANE.trolleyZ - 0.1, -(yMin + yMax) / 2]} scale={[0.7, 1.0, yMax - yMin]} geometry={unitBox} material={steel} castShadow />
      ))}
      <mesh position={[0, CRANE.trolleyZ + 0.5, -(yMin + yMax) / 2]} scale={[0.35, 0.35, yMax - yMin]} geometry={unitBox} material={dark} />
      {/* cab */}
      <mesh position={[-7.4, H - 3.2, -y0 - 0.2]} scale={[1.8, 1.9, 1.8]} geometry={unitBox} material={mat("#e9ecef")} castShadow />
      <mesh position={[-7.4, H - 3.0, -y0 - 1.15]} scale={[1.5, 1.1, 0.06]} geometry={unitBox} material={mat("#1b2a3a", { rough: 0.2, metal: 0.4, emissive: "#ffc56a", glow: 0.25 })} />

      <group ref={trolley}>
        <mesh scale={[3.4, 0.7, 2.6]} geometry={unitBox} material={dark} castShadow />
      </group>
      <instancedMesh ref={ropes} args={[unitCyl, rope, 4]} frustumCulled={false} />

      <group ref={spreader}>
        <mesh position={[0, 0.3, 0]} scale={[BOX.L40 * 0.6, 0.4, BOX.W * 0.92]} geometry={unitBox} material={dark} castShadow />
        <mesh position={[0, 0.55, 0]} scale={[2.6, 0.5, 1.7]} geometry={unitBox} material={steel} />
        <Glow position={[0, 1.1, 0]} color={online ? LIGHT.green : LIGHT.red} size={1.1} base={selected ? 1.6 : 0.9} blink={online ? 0 : 1} />
        {carried && <CarriedBox container={carried} />}
      </group>
      <pointLight position={[0, CRANE.trolleyZ - 2, -(yMin + y1) / 2]} intensity={0} />
    </group>
  );
}

function CarriedBox({ container }: { container: Container }) {
  return (
    <group position={[0, -BOX.H / 2, 0]}>
      <LooseBox container={container} />
    </group>
  );
}

/** Tractor + chassis driving to where the live pose says; the box on its deck comes from the inventory. */
export function Trucks() {
  const ids = useLiveValue(() => [...live.trucks.keys()].sort().join(","), 250);
  return <>{ids ? ids.split(",").map((id) => <Truck key={id} id={id} />) : null}</>;
}

function Truck({ id }: { id: string }) {
  const g = useRef<THREE.Group>(null);
  const s = useRef({ x: 0, y: 0, h: 0, init: false });
  const carrying = useLiveValue(() => live.trucks.get(id)?.carrying ?? null, 150);
  const c = useYard((st) => (carrying ? st.containers.get(carrying) : undefined));
  const deck = mat("#30353d"), cab = mat(["#d9d6cc", "#cc5b2a", "#2c6fb0", "#e0b54a"][Math.abs(hash(id)) % 4]), tyre = mat("#111317", { rough: 0.95 });

  useFrame((_, dt) => {
    const t = live.trucks.get(id);
    if (!t || !g.current) return;
    const k = 1 - Math.exp(-dt * 12), l = lead();
    const x = t.pos.x + Math.cos(t.heading) * t.speed * l, y = t.pos.y + Math.sin(t.heading) * t.speed * l;
    const q = s.current;
    if (!q.init) { q.x = x; q.y = y; q.h = t.heading; q.init = true; }
    q.x += (x - q.x) * k; q.y += (y - q.y) * k;
    let dh = t.heading - q.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); q.h += dh * k;
    g.current.position.set(q.x, 0, -q.y);
    g.current.rotation.y = q.h;
  });

  return (
    <group ref={g}>
      <mesh position={[0, TRUCK_DECK_Z - 0.35, 0]} scale={[13.4, 0.5, 2.5]} geometry={unitBox} material={deck} castShadow />
      <mesh position={[8.6, 1.6, 0]} scale={[3.0, 2.8, 2.4]} geometry={unitBox} material={cab} castShadow />
      <mesh position={[9.5, 2.5, 0]} scale={[1.2, 1.0, 2.0]} geometry={unitBox} material={mat("#1b2a3a", { rough: 0.2, metal: 0.4 })} />
      {[-5.6, -4.3, -3.0, 6.6, 9.4].map((x) => [-1.15, 1.15].map((z) => (
        <mesh key={`${x}${z}`} position={[x, 0.5, z]} rotation={[Math.PI / 2, 0, 0]} scale={[1, 0.4, 1]} geometry={unitCyl} material={tyre} />
      )))}
      <Glow position={[10.2, 0.9, 0.8]} color={LIGHT.warm} size={1.8} base={0.9} />
      <Glow position={[10.2, 0.9, -0.8]} color={LIGHT.warm} size={1.8} base={0.9} />
      <Glow position={[-6.8, 1.0, 0]} color={LIGHT.red} size={0.9} base={0.7} />
      {c && (
        <group position={[0, TRUCK_DECK_Z - 0.1 + BOX.H / 2, 0]}>
          <LooseBox container={c} />
        </group>
      )}
    </group>
  );
}

const hash = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
void yardStore;
