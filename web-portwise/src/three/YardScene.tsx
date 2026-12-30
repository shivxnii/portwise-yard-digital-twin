import { Suspense, useEffect, useRef, type ElementRef } from "react";
import { MappingMarkers } from "./MappingMarkers";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { BLOCKS, BLOCK_BY_ID, BLOCK_D, BLOCK_W, GATE, YARD, slotCenter, toScene } from "@shared";
import { nightFx } from "@/state/nightMode";
import { boot } from "@/state/boot";
import { live, useContainer, yardStore } from "@/yard/store";
import { view, useView } from "@/yard/view";
import { fmtId, locText } from "@/yard/format";
import { Chip3D } from "./Chip3D";
import { YardContainers, staticPosition } from "./Containers";
import { Rtg, Trucks } from "./Vehicles";
import { YardEnv } from "./YardEnv";
import { SceneReady } from "./SceneReady";
import { updateNight } from "./nightLights";

const DAY_SKY = new THREE.Color("#cfe0ea"), NIGHT_SKY = new THREE.Color("#0c121b");

const SHADOW_MAP = { low: 512, medium: 1024, high: 2048 } as const;

function Atmosphere() {
  const quality = useView((v) => v.quality);
  const scene = useThree((s) => s.scene);
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const t = useRef(0);
  useEffect(() => { scene.fog = new THREE.Fog(NIGHT_SKY.clone(), 260, 620); scene.background = NIGHT_SKY.clone(); nightFx.mix = view.get().night ? 1 : 0; }, [scene]);
  useFrame((st, dt) => {
    const target = view.get().night ? 1 : 0;
    nightFx.mix += (target - nightFx.mix) * (1 - Math.exp(-dt * 3));
    const m = nightFx.mix;
    t.current += dt;
    updateNight(m, t.current);
    const sky = DAY_SKY.clone().lerp(NIGHT_SKY, m);
    (scene.background as THREE.Color).copy(sky);
    (scene.fog as THREE.Fog).color.copy(sky);
    if (sun.current) { sun.current.intensity = 2.3 * (1 - m) + 0.55 * m; sun.current.color.set(m > 0.5 ? "#9db6ff" : "#fff2dc"); }
    if (hemi.current) hemi.current.intensity = 0.95 * (1 - m) + 0.85 * m;
    void st;
  });
  return (
    <>
      <hemisphereLight ref={hemi} args={["#dfe9f2", "#4a4f55", 0.6]} />
      <directionalLight
        ref={sun}
        position={[260, 190, 80]}
        target-position={[143, 0, -80]}
        castShadow={quality !== "low"}
        shadow-mapSize={[SHADOW_MAP[quality], SHADOW_MAP[quality]]}
        shadow-camera-left={-190} shadow-camera-right={190} shadow-camera-top={120} shadow-camera-bottom={-120}
        shadow-camera-near={10} shadow-camera-far={600} shadow-bias={-0.0004}
      />
    </>
  );
}

/** Beacon above the selected container (even while a crane or truck is carrying it), with its slot label. */
function Selection() {
  const id = useView((v) => v.selectedId);
  const c = useContainer(id ?? undefined);
  const g = useRef<THREE.Group>(null);
  const ring = useRef<THREE.Mesh>(null);
  const beam = useRef<THREE.Mesh>(null);
  useFrame((st) => {
    if (!g.current || !c) return;
    let p: [number, number, number] | null = staticPosition(c);
    if (!p && c.location.kind === "crane") { const cr = live.cranes.get(c.location.craneId); if (cr) p = [cr.pos.x, cr.pos.z - 1.3, -cr.pos.y]; }
    if (!p && c.location.kind === "truck") { const tr = live.trucks.get(c.location.truckId); if (tr) p = [tr.pos.x, 3.7, -tr.pos.y]; }
    if (!p && c.location.kind === "gate") p = [GATE.x, 1.3, -GATE.y - 3];
    g.current.visible = !!p;
    if (p) g.current.position.set(p[0], p[1], p[2]);
    // ring lies on the ground under a box in the yard, and stays at the box when it is in the air
    if (ring.current) ring.current.position.y = c.location.kind === "slot" || c.location.kind === "ground" ? 0.15 - (p ? p[1] : 0) : -1.4;
    const k = 1 + 0.12 * Math.sin(st.clock.elapsedTime * 4);
    ring.current?.scale.setScalar(k * 6);
    if (beam.current) (beam.current.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.15 * Math.sin(st.clock.elapsedTime * 3);
  });
  if (!c) return null;
  const len = c.sizeFt === 40 ? 12.2 : 6.1;
  return (
    <group ref={g} visible={false}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.2, 0]} ref={ring}>
        <ringGeometry args={[0.9, 1, 48]} />
        <meshBasicMaterial color="#FF7A3D" transparent opacity={0.9} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={beam} position={[0, 30, 0]}>
        <cylinderGeometry args={[0.35, 0.35, 60, 8, 1, true]} />
        <meshBasicMaterial color="#FF7A3D" transparent opacity={0.4} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
      <lineSegments renderOrder={20}>
        <edgesGeometry args={[new THREE.BoxGeometry(len + 0.2, 2.8, 2.65)]} />
        <lineBasicMaterial color="#FFE2D0" toneMapped={false} depthTest={false} transparent />
      </lineSegments>
      <Chip3D position={[0, 5.5, 0]} tone="signal" active pulse>
        {fmtId(c.id)} · {locText(c.location)}
      </Chip3D>
    </group>
  );
}

/** Orbit controls plus one-shot fly-to commands and crane follow mode. */
function CameraRig() {
  const controls = useRef<ElementRef<typeof OrbitControls>>(null);
  const camera = useThree((s) => s.camera);
  const goal = useRef<{ pos: THREE.Vector3; target: THREE.Vector3; until: number } | null>(null);
  const cmd = useView((v) => v.cameraCmd);

  useEffect(() => {
    camera.position.set(143, 215, 105);
    controls.current?.target.set(143, 0, -78);
    controls.current?.update();
  }, [camera]);

  useEffect(() => {
    if (!cmd) return;
    const tgt = new THREE.Vector3(), pos = new THREE.Vector3();
    const st = yardStore.get();
    if (cmd.kind === "overview") { tgt.set(143, 0, -78); pos.set(143, 215, 105); }
    else if (cmd.kind === "gate") { tgt.set(GATE.x, 0, -GATE.y - 4); pos.set(GATE.x + 30, 22, 36); }
    else if (cmd.kind === "block" && cmd.ref && BLOCK_BY_ID[cmd.ref]) {
      const b = BLOCK_BY_ID[cmd.ref]; tgt.set(b.x0 + BLOCK_W / 2, 0, -(b.y0 + BLOCK_D / 2)); pos.set(tgt.x + 20, 70, tgt.z + 62);
    } else if (cmd.kind === "container" && cmd.ref) {
      const c = st.containers.get(cmd.ref);
      let p = c ? staticPosition(c) : null;
      if (c && !p && c.location.kind === "crane") { const cr = live.cranes.get(c.location.craneId); if (cr) p = [cr.pos.x, cr.pos.z, -cr.pos.y]; }
      if (c && !p && c.location.kind === "truck") { const tr = live.trucks.get(c.location.truckId); if (tr) p = [tr.pos.x, 3, -tr.pos.y]; }
      if (c && !p && c.location.kind === "gate") p = [GATE.x, 1, -GATE.y - 3];
      if (!p) return;
      tgt.set(p[0], p[1], p[2]); pos.set(p[0] + 26, p[1] + 52, p[2] + 46);
    } else if (cmd.kind === "crane" && cmd.ref) {
      const cr = live.cranes.get(cmd.ref); if (!cr) return;
      tgt.set(cr.pos.x, 5, -cr.pos.y); pos.set(cr.pos.x + 38, 30, -cr.pos.y + 46);
    } else return;
    goal.current = { pos, target: tgt, until: performance.now() + 1600 };
  }, [cmd]);

  useFrame((_, dt) => {
    const ctl = controls.current;
    if (!ctl) return;
    const k = 1 - Math.exp(-dt * 4);
    const g = goal.current;
    if (g) {
      camera.position.lerp(g.pos, k); ctl.target.lerp(g.target, k);
      if (performance.now() > g.until || camera.position.distanceTo(g.pos) < 0.3) goal.current = null;
    }
    const f = view.get().followCrane;
    if (f && !g) {
      const cr = live.cranes.get(f);
      if (cr) {
        const dx = cr.pos.x - ctl.target.x, dz = -cr.pos.y - ctl.target.z;
        ctl.target.x += dx * k; ctl.target.z += dz * k; camera.position.x += dx * k; camera.position.z += dz * k;
      }
    }
    ctl.update();
  });

  return <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.1} maxPolarAngle={Math.PI / 2.05} minDistance={8} maxDistance={420} onStart={() => { goal.current = null; if (view.get().followCrane) { /* keep following; user can still orbit */ } }} />;
}

/** `paused` stops drawing (used while an opaque page such as Home covers the 3D view). */
export default function YardScene({ paused = false }: { paused?: boolean }) {
  const labels = useView((v) => v.labels);
  const quality = useView((v) => v.quality);
  const showTrucks = useView((v) => v.showTrucks);
  return (
    <Canvas
      key={quality} // changing quality rebuilds the renderer: shadow maps cannot be resized in place
      frameloop={paused ? "never" : "always"}
      shadows={quality !== "low"}
      dpr={quality === "low" ? [1, 1] : quality === "medium" ? [1, 1.4] : [1, 1.75]}
      camera={{ fov: 42, near: 0.5, far: 1500, position: [143, 215, 105] }}
      gl={{ antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: true }}
      onCreated={() => boot.mark("engine")}
      onPointerMissed={() => { /* clicking empty space keeps the current selection */ }}
    >
      <Suspense fallback={null}>
        <Atmosphere />
        <YardEnv labels={labels} />
        <YardContainers />
        {BLOCKS.map((b) => <Rtg key={b.craneId} craneId={b.craneId} />)}
        {showTrucks ? <Trucks /> : null}
        <MappingMarkers />
        <Selection />
        <CameraRig />
        <SceneReady />
      </Suspense>
    </Canvas>
  );
}
void YARD; void slotCenter; void toScene;
