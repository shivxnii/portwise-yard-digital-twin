import { BAYS, BAY_PITCH, BLOCK_D, BLOCK_W, ROWS, ROW_PITCH, blockOfCrane } from "@shared";
import type { MappingCrane } from "@shared";

const S = 4.1; // px per metre
const PAD_X = 5, LANE = 11, PAD_B = 4;

/** Top view of one block with the three position estimates of its crane: encoders (blue), UWB (yellow) and the fused result used by the twin (red). */
export function BlockPlan({ crane }: { crane: MappingCrane }) {
  const b = blockOfCrane(crane.craneId);
  const xMin = b.x0 - PAD_X, xMax = b.x0 + BLOCK_W + PAD_X;
  const yMin = b.y0 - LANE, yMax = b.y0 + BLOCK_D + PAD_B;
  const W = (xMax - xMin) * S, H = (yMax - yMin) * S;
  const px = (x: number) => (x - xMin) * S;
  const py = (y: number) => (yMax - y) * S; // north is up
  const fused = crane.fused;
  const cellI = Math.floor((fused.x - b.x0) / BAY_PITCH), cellR = Math.floor((fused.y - b.y0) / ROW_PITCH);
  const inBlock = cellI >= 0 && cellI < BAYS && cellR >= 0 && cellR < ROWS;
  const dot = (p: { x: number; y: number } | null, fill: string, key: string, r = 4.5) => (p ? <circle key={key} cx={px(p.x)} cy={py(p.y)} r={r} fill={fill} stroke="#fff" strokeWidth={1.5} /> : null);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-xl border border-hairline bg-[#F7F9FD]" role="img" aria-label={`Top view of block ${b.id} with the crane position from encoders, UWB and the fused result`}>
      <rect x={px(b.x0 - 2)} y={py(b.y0)} width={(BLOCK_W + 4) * S} height={LANE * S} fill="#E6EAF2" />
      <text x={px(b.x0) + 4} y={py(b.y0) + 14} fontSize={9.5} fill="#6B7280" fontFamily="inherit">truck lane · bay numbers along the bottom edge of the slots</text>
      {Array.from({ length: ROWS }, (_, r) => Array.from({ length: BAYS }, (_, i) => {
        const hit = inBlock && i === cellI && r === cellR;
        return <rect key={`${r}-${i}`} x={px(b.x0 + i * BAY_PITCH)} y={py(b.y0 + (r + 1) * ROW_PITCH)} width={BAY_PITCH * S} height={ROW_PITCH * S} fill={hit ? "#FFC400" : "#fff"} stroke="#CBD5E8" strokeWidth={0.8} />;
      }))}
      {[0, 3, 7, 11, 15].map((i) => <text key={i} x={px(b.x0 + (i + 0.5) * BAY_PITCH)} y={py(b.y0 + BLOCK_D) - 3} textAnchor="middle" fontSize={8.5} fill="#6B7280" fontFamily="inherit">{2 * i + 1}</text>)}
      {crane.uwb && crane.encoder ? <line x1={px(crane.encoder.x)} y1={py(crane.encoder.y)} x2={px(crane.uwb.x)} y2={py(crane.uwb.y)} stroke="#E3262E" strokeWidth={1.5} strokeDasharray="3 2" /> : null}
      {dot(crane.encoder, "#2C6FB0", "enc")}
      {dot(crane.uwb, "#FFC400", "uwb")}
      <g>
        <circle cx={px(fused.x)} cy={py(fused.y)} r={8} fill="none" stroke="#E3262E" strokeWidth={2} />
        <line x1={px(fused.x) - 11} x2={px(fused.x) + 11} y1={py(fused.y)} y2={py(fused.y)} stroke="#E3262E" strokeWidth={1.5} />
        <line y1={py(fused.y) - 11} y2={py(fused.y) + 11} x1={px(fused.x)} x2={px(fused.x)} stroke="#E3262E" strokeWidth={1.5} />
      </g>
    </svg>
  );
}
