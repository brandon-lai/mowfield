import { cn } from "@/lib/utils";

/**
 * The stitched logo label: a dark green embroidered tape with a merrowed edge,
 * a running stitch, and a round emblem holding a two-tone striped lawn.
 * Drawn here, not traced from anything.
 */
export function Logo({ className, compact = false }: { className?: string; compact?: boolean }) {
  const w = compact ? 56 : 208;
  return (
    <svg
      viewBox={`0 0 ${w} 56`}
      width={w}
      height={56}
      role="img"
      aria-label="Mowfield"
      className={cn("drop-shadow-[0_3px_6px_var(--card-shadow)]", className)}
    >
      <defs>
        <pattern id="twill" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(30)">
          <rect width="4" height="4" fill="var(--badge)" />
          <rect width="1.2" height="4" fill="var(--badge-edge)" opacity="0.35" />
        </pattern>
        <clipPath id="emblem">
          <circle cx="28" cy="28" r="17" />
        </clipPath>
      </defs>
      <rect x="1" y="1" width={w - 2} height="54" rx="27" fill="var(--badge-edge)" />
      <rect x="4" y="4" width={w - 8} height="48" rx="24" fill="url(#twill)" />
      <rect
        x="8"
        y="8"
        width={w - 16}
        height="40"
        rx="20"
        fill="none"
        stroke="var(--badge-thread)"
        strokeWidth="1.6"
        strokeDasharray="4 3"
        opacity="0.9"
      />
      <g clipPath="url(#emblem)">
        <rect x="11" y="11" width="34" height="34" fill="var(--lawn-tall)" />
        {[0, 1, 2, 3, 4].map((i) => (
          <rect key={i} x={11 + i * 7} y="11" width="3.5" height="34" fill="var(--lawn-mowed)" />
        ))}
        <path d="M11 40 Q28 34 45 40 L45 45 L11 45Z" fill="var(--lawn-deep)" />
      </g>
      <circle cx="28" cy="28" r="17" fill="none" stroke="var(--badge-thread)" strokeWidth="2.2" />
      <circle cx="28" cy="28" r="14" fill="none" stroke="var(--badge-thread)" strokeWidth="1" strokeDasharray="2.4 2" />
      {!compact && (
        <text
          x="54"
          y="37"
          fill="var(--badge-thread)"
          style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 27 }}
        >
          MOWFIELD
        </text>
      )}
    </svg>
  );
}
