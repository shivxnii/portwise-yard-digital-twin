import { useMapping } from "@/yard/mapping";

/** While the Connect page is open: a blue marker where the encoders alone put the spreader and a yellow one for UWB alone. The real crane shows the fused position, so all three should coincide. */
export function MappingMarkers() {
  const on = useMapping((s) => s.active && s.markers);
  const crane = useMapping((s) => s.cranes.find((c) => c.craneId === s.selected));
  if (!on || !crane) return null;
  const items: Array<{ key: string; color: string; x: number; y: number; z: number }> = [];
  if (crane.encoder && Number.isFinite(crane.encoder.z)) items.push({ key: "enc", color: "#2C6FB0", x: crane.encoder.x, y: crane.encoder.y, z: Math.max(0.3, crane.encoder.z) });
  if (crane.uwb) items.push({ key: "uwb", color: "#FFC400", x: crane.uwb.x, y: crane.uwb.y, z: Math.max(0.3, crane.fused.z) + 0.6 });
  return (
    <group>
      {items.map((m) => (
        <group key={m.key} position={[m.x, 0, -m.y]}>
          <mesh position={[0, m.z / 2, 0]} renderOrder={20}>
            <cylinderGeometry args={[0.06, 0.06, m.z, 6]} />
            <meshBasicMaterial color={m.color} transparent opacity={0.8} depthTest={false} />
          </mesh>
          <mesh position={[0, m.z, 0]} renderOrder={21}>
            <sphereGeometry args={[0.7, 20, 14]} />
            <meshBasicMaterial color={m.color} transparent opacity={0.95} depthTest={false} />
          </mesh>
          <mesh position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={20}>
            <ringGeometry args={[0.8, 1.1, 24]} />
            <meshBasicMaterial color={m.color} transparent opacity={0.9} depthTest={false} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
