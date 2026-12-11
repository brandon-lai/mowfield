import { RING_RADII, ringName } from "@mowfield/sim";

const TINTS = [0, 1, 2, 3, 4, 5].map((k) => `var(--ring-${k})`);

/**
 * Round minimap. It shows the rings around you on a square-root scale, so the
 * Backyard stays visible while the outer rings still read as bigger.
 */
export function Minimap({ x, y, ring, size = 112 }: { x: number; y: number; ring: number; size?: number }) {
  const outer = RING_RADII[Math.min(5, ring + 1)] || RING_RADII[5] * 1.6;
  const max = Math.sqrt(Math.max(outer, 600) * 1.15);
  const R = size / 2 - 6;
  const s = (d: number) => (Math.sqrt(Math.max(0, d)) / max) * R;
  const d = Math.hypot(x, y);
  const a = Math.atan2(y, x);
  const px = Math.cos(a) * s(d);
  const py = Math.sin(a) * s(d);
  const rings = RING_RADII.map((_, k) => ({ k, r: s(RING_RADII[k + 1] ?? max * max) })).reverse();
  return (
    <div className="card-float grid place-items-center rounded-full p-1.5" style={{ width: size, height: size }}>
      <svg viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`} width={size - 12} height={size - 12} role="img" aria-label={`Map: you are in the ${ringName(ring)} ring`}>
        <clipPath id="mm">
          <circle r={R} />
        </clipPath>
        <g clipPath="url(#mm)">
          <circle r={R} fill={TINTS[5]} />
          {rings.map(({ k, r }) => (
            <circle key={k} r={Math.min(r, R * 2)} fill={TINTS[k]} stroke="var(--card)" strokeOpacity="0.55" strokeWidth="1" strokeDasharray={k === ring ? "0" : "3 2"} />
          ))}
          <circle cx={px} cy={py} r="4.5" fill="var(--threat)" stroke="var(--card)" strokeWidth="2" />
        </g>
        <circle r={R} fill="none" stroke="var(--foreground)" strokeOpacity="0.25" />
      </svg>
      <span className="sr-only">{ringName(ring)}</span>
    </div>
  );
}
