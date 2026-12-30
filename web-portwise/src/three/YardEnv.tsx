import { useMemo, type ReactElement } from "react";
import * as THREE from "three";
import { BAYS, BAY_PITCH, BLOCKS, BLOCK_D, BLOCK_W, GATE, ROWS, ROW_PITCH, SPINE_X, YARD, laneY } from "@shared";
import { Chip3D } from "./Chip3D";
import { Glow, LIGHT, LightCone, Pool, litMat } from "./nightLights";
import { PALETTE, mat, unitBox } from "./mat";

function asphaltTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = "#808080"; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2600; i++) {
    const v = 110 + Math.random() * 40;
    g.fillStyle = `rgba(${v},${v},${v},0.5)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(70, 40);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const flat = (w: number, d: number, x: number, y: number, z: number, m: THREE.Material, key: string) => (
  <mesh key={key} position={[x, z, -y]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
    <planeGeometry args={[w, d]} />
    <primitive object={m} attach="material" />
  </mesh>
);

/** Slot grid: one thin line per bay boundary and per row boundary of every block, and a cell tick mark per bay. */
function GridLines() {
  const geo = useMemo(() => {
    const pts: number[] = [];
    const y = 0.03;
    for (const b of BLOCKS) {
      for (let i = 0; i <= BAYS; i++) { const x = b.x0 + i * BAY_PITCH; pts.push(x, y, -b.y0, x, y, -(b.y0 + BLOCK_D)); }
      for (let r = 0; r <= ROWS; r++) { const yy = b.y0 + r * ROW_PITCH; pts.push(b.x0, y, -yy, b.x0 + BLOCK_W, y, -yy); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, []);
  return <lineSegments geometry={geo}><lineBasicMaterial color="#c9c4b4" transparent opacity={0.42} /></lineSegments>;
}

function RoadMarks() {
  const dash = mat("#d9d2b8", { rough: 1 });
  const items: ReactElement[] = [];
  // dashed centre line on the spine road, from the gate to the north end
  for (let y = 6; y < YARD.D - 6; y += 8) items.push(<mesh key={`s${y}`} position={[SPINE_X, 0.04, -y]} rotation={[-Math.PI / 2, 0, 0]} scale={[0.35, 3.5, 1]} material={dash}><planeGeometry /></mesh>);
  for (const b of BLOCKS) for (let x = b.x0 + 4; x < b.x0 + BLOCK_W - 4; x += 8) items.push(<mesh key={`l${b.id}${x}`} position={[x, 0.04, -laneY(b)]} rotation={[-Math.PI / 2, 0, 0]} scale={[3.5, 0.3, 1]} material={dash}><planeGeometry /></mesh>);
  return <>{items}</>;
}

function Gate() {
  const steel = mat(PALETTE.steel, { rough: 0.6, metal: 0.3 }), stripe = mat(PALETTE.amber), white = mat(PALETTE.white);
  return (
    <group position={[GATE.x, 0, -GATE.y]}>
      {/* two lanes: in (east, x+) and out (west) is modelled as one wide road with a central island */}
      <mesh position={[0, 0.15, -9]} scale={[1.2, 0.3, 14]} geometry={unitBox} material={mat("#6b6f76")} receiveShadow />
      {[-8, 8].map((x) => (
        <group key={x} position={[x, 0, -3]}>
          <mesh position={[0, 3.6, 0]} scale={[0.7, 7.2, 0.7]} geometry={unitBox} material={steel} castShadow />
          <mesh position={[0, 0.2, 0]} scale={[1.6, 0.4, 1.6]} geometry={unitBox} material={steel} />
        </group>
      ))}
      <mesh position={[0, 7, -3]} scale={[17, 0.9, 1.1]} geometry={unitBox} material={steel} castShadow />
      <mesh position={[0, 7, -2.4]} scale={[16.4, 0.55, 0.06]} geometry={unitBox} material={litMat("#2b3442", LIGHT.green, 1.2)} />
      {/* antennas of the RFID portal */}
      {[-6, -2, 2, 6].map((x) => <mesh key={x} position={[x, 6.2, -3]} scale={[0.9, 0.5, 0.25]} geometry={unitBox} material={white} />)}
      {[-8, 8].map((x) => <mesh key={`a${x}`} position={[x * 0.88, 3, -3.5]} scale={[0.35, 1.6, 0.25]} geometry={unitBox} material={white} />)}
      <Glow position={[0, 6.2, -2.2]} color={LIGHT.green} size={3.2} base={1.1} />
      <Chip3D position={[0, 9.2, -3]} tone="moss">RFID gate</Chip3D>
      {/* barrier arms */}
      {[-4, 4].map((x) => (
        <group key={x} position={[x, 1.1, 1.5]}>
          <mesh scale={[0.4, 1.1, 0.4]} geometry={unitBox} material={stripe} />
          <mesh position={[x < 0 ? 1.8 : -1.8, 0.3, 0]} scale={[3.6, 0.18, 0.18]} geometry={unitBox} material={stripe} />
        </group>
      ))}
      {/* gate house */}
      <mesh position={[0, 1.7, 6]} scale={[3.2, 3.4, 3.2]} geometry={unitBox} material={mat("#d8d4c8")} castShadow />
      <mesh position={[0, 2.2, 4.38]} scale={[2.4, 1.2, 0.05]} geometry={unitBox} material={litMat("#1b2a3a", LIGHT.window, 1.4)} />
      <Pool position={[0, 0.06, -3]} radius={9} color={LIGHT.sodium} base={0.5} />
    </group>
  );
}

function Fence() {
  const m = mat("#59606b", { rough: 0.7, metal: 0.4 });
  const W = YARD.W, D = YARD.D, gap = 14;
  const wall = (w: number, d: number, x: number, y: number, k: string) => <mesh key={k} position={[x, 1.1, -y]} scale={[w, 2.2, d]} geometry={unitBox} material={m} castShadow />;
  return (
    <group>
      {wall(W / 2 - gap / 2 - 2, 0.25, (W / 2 - gap / 2 - 2) / 2 - 2, -1, "s1")}
      {wall(W / 2 - gap / 2 - 2, 0.25, W - (W / 2 - gap / 2 - 2) / 2 + 2, -1, "s2")}
      {wall(W + 4, 0.25, W / 2, D + 3, "n")}
      {wall(0.25, D + 4, -2, D / 2, "w")}
      {wall(0.25, D + 4, W + 2, D / 2, "e")}
    </group>
  );
}

function Masts() {
  const out: ReactElement[] = [];
  const xs = [10, 74, 138, 148, 212, 276], ys = [24, 62, 106, 150];
  const steel = mat(PALETTE.steel, { rough: 0.6, metal: 0.3 });
  for (const x of xs) for (const y of ys) {
    out.push(
      <group key={`${x}-${y}`} position={[x, 0, -y]}>
        <mesh position={[0, 9, 0]} scale={[0.4, 18, 0.4]} geometry={unitBox} material={steel} castShadow />
        <mesh position={[0, 18.2, 0]} scale={[2.6, 0.5, 1]} geometry={unitBox} material={litMat("#eee", LIGHT.white, 2.2)} />
        <Glow position={[0, 18.3, 0]} color={LIGHT.white} size={5} base={0.9} />
        <Pool position={[0, 0.07, 0]} radius={26} color={LIGHT.sodium} base={0.34} />
        <LightCone position={[0, 18, 0]} height={18} radius={9} color={LIGHT.warm} base={0.06} />
      </group>,
    );
  }
  return <>{out}</>;
}

function BlockLabels({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <>
      {BLOCKS.map((b) => (
        <Chip3D key={b.id} position={[b.x0 + 4, 1.2, -(b.y0 + BLOCK_D + 3.4)]} tone="ink">
          Block {b.id} · {b.category}
        </Chip3D>
      ))}
    </>
  );
}

export function YardEnv({ labels }: { labels: boolean }) {
  const tex = useMemo(asphaltTexture, []);
  const ground = useMemo(() => new THREE.MeshStandardMaterial({ map: tex, color: "#5d636c", roughness: 1 }), [tex]);
  const outside = useMemo(() => new THREE.MeshStandardMaterial({ color: "#2e3a33", roughness: 1 }), []);
  const pad = useMemo(() => new THREE.MeshStandardMaterial({ color: "#8d9096", roughness: 0.95 }), []);
  const lane = useMemo(() => new THREE.MeshStandardMaterial({ color: "#454a52", roughness: 1 }), []);
  return (
    <group>
      {flat(900, 700, YARD.W / 2, YARD.D / 2, -0.12, outside, "outside")}
      {flat(YARD.W + 4, YARD.D + 4, YARD.W / 2, YARD.D / 2, -0.04, ground, "ground")}
      {BLOCKS.map((b) => flat(BLOCK_W + 2, BLOCK_D + 2, b.x0 + BLOCK_W / 2, b.y0 + BLOCK_D / 2, 0.01, pad, `pad${b.id}`))}
      {BLOCKS.map((b) => flat(BLOCK_W + 4, 7, b.x0 + BLOCK_W / 2, laneY(b), 0.015, lane, `lane${b.id}`))}
      {flat(11, YARD.D, SPINE_X, YARD.D / 2, 0.02, lane, "spine")}
      <GridLines />
      <RoadMarks />
      <Gate />
      <Fence />
      <Masts />
      <BlockLabels show={labels} />
    </group>
  );
}
