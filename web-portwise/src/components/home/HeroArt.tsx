const RED = "#E3262E", YEL = "#FFC400", WHT = "#FFFFFF", SKY = "#4F83F0", INK = "#0B1B3F";

function Box({ x, y, c, w = 68 }: { x: number; y: number; c: string; w?: number }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={32} rx={2} fill={c} />
      <rect x={x} y={y} width={w} height={32} rx={2} fill="url(#corr)" />
      <rect x={x} y={y + 29} width={w} height={3} fill="#000" opacity={0.14} />
      <rect x={x + w - 4} y={y + 3} width={1.5} height={26} fill="#000" opacity={0.22} />
    </g>
  );
}

function Pill({ x, y, label, dot, anchor }: { x: number; y: number; label: string; dot: string; anchor?: [number, number] }) {
  const w = 14 + label.length * 6.6 + 14;
  return (
    <g>
      {anchor ? <line x1={x + 10} y1={y + 11} x2={anchor[0]} y2={anchor[1]} stroke="#fff" strokeOpacity={0.7} strokeWidth={1.2} strokeDasharray="3 3" /> : null}
      <rect x={x} y={y} width={w} height={22} rx={11} fill="#fff" />
      <circle cx={x + 11} cy={y + 11} r={4} fill={dot} />
      <text x={x + 21} y={y + 15} fontSize={11} fontWeight={700} fill={INK} fontFamily="'Be Vietnam Pro', system-ui, sans-serif">{label}</text>
    </g>
  );
}

/** Flat illustration of the yard: an RTG crane over stacked containers, an RFID gate and the sensors that watch them. */
export function HeroArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 600 400" className={className} role="img" aria-label="Illustration of a container yard: a crane stacking containers next to an RFID gate">
      <defs>
        <pattern id="corr" width="6" height="32" patternUnits="userSpaceOnUse"><rect width="2" height="32" fill="#000" opacity="0.14" /></pattern>
        <linearGradient id="gfade" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset="0.12" stopColor="#fff" stopOpacity="0.14" /><stop offset="0.88" stopColor="#fff" stopOpacity="0.14" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
        <linearGradient id="lfade" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset="0.15" stopColor="#fff" stopOpacity="0.6" /><stop offset="0.85" stopColor="#fff" stopOpacity="0.6" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
        <clipPath id="below-girder"><rect x="0" y="116" width="600" height="300" /></clipPath>
      </defs>
      <circle cx="300" cy="200" r="175" fill="#fff" opacity="0.06" />
      <circle cx="300" cy="200" r="120" fill="#fff" opacity="0.05" />

      {/* ground */}
      <rect x="0" y="350" width="600" height="50" fill="url(#gfade)" />
      <rect x="0" y="350" width="600" height="3" fill="url(#lfade)" />
      {Array.from({ length: 9 }, (_, i) => <rect key={i} x={20 + i * 70} y={372} width={36} height={4} rx={2} fill="#fff" opacity="0.35" />)}

      {/* stacks */}
      {[[150, [RED, WHT, SKY]], [222, [YEL, RED]], [294, [SKY, YEL, WHT]], [366, [WHT]]].map(([x, cols]) =>
        (cols as string[]).map((c, i) => <Box key={`${x}-${i}`} x={x as number} y={318 - i * 33} c={c} />),
      )}
      
      {/* RTG crane */}
      <g>
        <rect x="104" y="108" width="16" height="242" fill={RED} />
        <rect x="452" y="108" width="16" height="242" fill={RED} />
        <rect x="120" y="128" width="332" height="6" fill={RED} opacity="0.55" />
        <line x1="120" y1="134" x2="136" y2="350" stroke={RED} strokeWidth="3" opacity="0.5" />
        <line x1="452" y1="134" x2="436" y2="350" stroke={RED} strokeWidth="3" opacity="0.5" />
        <rect x="96" y="92" width="380" height="20" rx="3" fill={RED} />
        <rect x="96" y="92" width="380" height="5" rx="2" fill="#fff" opacity="0.25" />
        <rect x="92" y="336" width="32" height="14" rx="3" fill={INK} />
        <rect x="448" y="336" width="32" height="14" rx="3" fill={INK} />
        <circle cx="102" cy="346" r="5" fill="#fff" opacity="0.9" />
        <circle cx="470" cy="346" r="5" fill="#fff" opacity="0.9" />
        {/* trolley */}
        <rect x="372" y="78" width="46" height="18" rx="3" fill={YEL} />
        <rect x="376" y="96" width="38" height="6" fill={INK} />
        <circle cx="384" cy="104" r="4" fill={INK} /><circle cx="406" cy="104" r="4" fill={INK} />
      </g>

      {/* hoist: ropes, spreader and the box it carries move together */}
      <g clipPath="url(#below-girder)">
        <g className="pw-hoist">
          <line x1="382" y1="-60" x2="374" y2="170" stroke={INK} strokeWidth="2" />
          <line x1="408" y1="-60" x2="416" y2="170" stroke={INK} strokeWidth="2" />
          <rect x="364" y="168" width="60" height="9" rx="2" fill={INK} />
          <rect x="368" y="176" width="6" height="6" fill={INK} /><rect x="414" y="176" width="6" height="6" fill={INK} />
          <Box x={366} y={181} c={YEL} w={56} />
          <circle cx="394" cy="172" r="9" fill="none" stroke={YEL} strokeWidth="2" className="pw-ping" />
          <circle cx="394" cy="172" r="4" fill={YEL} />
        </g>
      </g>

      {/* RFID gate */}
      <g>
        <rect x="510" y="262" width="8" height="88" fill={YEL} />
        <rect x="574" y="262" width="8" height="88" fill={YEL} />
        <rect x="504" y="254" width="84" height="14" rx="3" fill={YEL} />
        <rect x="504" y="254" width="84" height="4" rx="2" fill="#fff" opacity="0.5" />
        <circle cx="546" cy="290" r="14" fill="none" stroke="#fff" strokeWidth="2" className="pw-ping" />
        <circle cx="546" cy="290" r="14" fill="none" stroke="#fff" strokeWidth="2" className="pw-ping" style={{ animationDelay: "1.2s" }} />
        <path d="M536 292 q10 -12 20 0" stroke="#fff" strokeWidth="2.5" fill="none" strokeLinecap="round" />
        <path d="M530 298 q16 -20 32 0" stroke="#fff" strokeWidth="2.5" fill="none" strokeLinecap="round" opacity="0.7" />
      </g>

      {/* labels */}
      <Pill x={452} y={152} label="UWB position" dot={YEL} anchor={[404, 170]} />
      <Pill x={262} y={150} label="IMU swing" dot={RED} anchor={[366, 188]} />
      <Pill x={40} y={300} label="Encoders" dot={SKY} anchor={[100, 344]} />
      <Pill x={256} y={46} label="Hoist + load" dot={YEL} anchor={[376, 86]} />
      <Pill x={494} y={222} label="RFID gate" dot={RED} anchor={[546, 254]} />
    </svg>
  );
}
