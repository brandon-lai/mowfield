/** A semicircle gauge filling toward the next tier. */
export function Gauge({ value, label, size = 88 }: { value: number; label: string; size?: number }) {
  const v = Math.max(0, Math.min(1, value));
  const r = 34;
  const len = Math.PI * r;
  return (
    <div className="relative" style={{ width: size, height: size * 0.6 }}>
      <svg viewBox="0 0 88 52" width={size} height={size * 0.6} aria-hidden>
        <path d="M10 46 A34 34 0 0 1 78 46" fill="none" stroke="var(--muted)" strokeWidth="9" strokeLinecap="round" />
        <path
          d="M10 46 A34 34 0 0 1 78 46"
          fill="none"
          stroke="var(--gauge)"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${len * v} ${len}`}
          className="transition-[stroke-dasharray] duration-300 ease-out"
        />
        <path
          d="M10 46 A34 34 0 0 1 78 46"
          fill="none"
          stroke="var(--foreground)"
          strokeOpacity="0.35"
          strokeWidth="1"
          strokeDasharray="2.5 2.5"
        />
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center text-sm font-bold leading-none tabular-nums" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} aria-label={label}>
        {Math.round(v * 100)}%
      </div>
    </div>
  );
}
