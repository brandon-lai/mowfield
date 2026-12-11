// Hand-drawn corner icons: chunky ink strokes with slightly uneven lines and
// warm flat fills, drawn for Mowfield. Strokes follow currentColor.
type P = React.SVGProps<SVGSVGElement>;

function Svg({ children, ...p }: P) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-6" {...p}>
      {children}
    </svg>
  );
}

const speaker = "M4.1 9.3 7.7 9.1 12.1 5.3c.6-.5 1.2-.2 1.2.5l-.1 12.6c0 .7-.6.9-1.1.5L7.6 15.1l-3.5-.1c-.5 0-.8-.4-.8-.9l.1-4c0-.5.3-.8.7-.8Z";

export function SoundOnIcon(p: P) {
  return (
    <Svg {...p}>
      <path d={speaker} fill="var(--cream-200)" />
      <path d="M16.3 9.2c1.1 1.1 1.2 4.5.1 5.7" />
      <path d="M18.7 6.9c2.3 2.5 2.4 7.8.2 10.4" />
    </Svg>
  );
}

export function SoundOffIcon(p: P) {
  return (
    <Svg {...p}>
      <path d={speaker} fill="var(--cream-200)" />
      <path d="M16.5 9.7l4.4 4.7M20.8 9.5l-4.2 5" />
    </Svg>
  );
}

export function SunIcon(p: P) {
  return (
    <Svg {...p}>
      <path d="M12.1 7.6c2.5-.1 4.4 1.9 4.3 4.4 0 2.5-2 4.4-4.5 4.4-2.4-.1-4.3-2-4.2-4.5.1-2.4 2-4.2 4.4-4.3Z" fill="var(--marigold)" />
      <path d="M12 2.6v2M12.1 19.4v2M2.7 12.1h2M19.3 11.9h2M5.4 5.5l1.4 1.4M17.2 17.3l1.4 1.3M5.5 18.5l1.4-1.4M17.3 6.8l1.3-1.4" />
    </Svg>
  );
}

export function MoonIcon(p: P) {
  return (
    <Svg {...p}>
      <path d="M15.6 3.7c-4.8.4-8.1 4.3-7.8 8.9.3 4.5 4.2 7.9 8.7 7.6 1.6-.1 3-.6 4.2-1.6-4.4-.3-7.6-4-7.4-8.4.1-2.6 1.2-4.9 3-6.4-.3-.1-.5-.1-.7-.1Z" fill="var(--gold)" />
      <path d="M5.2 5.4l.2 1.6M4.5 6.3l1.6-.2" strokeWidth={1.6} />
    </Svg>
  );
}

export function MenuIcon(p: P) {
  return (
    <Svg {...p} stroke="none" fill="currentColor">
      <circle cx="5.4" cy="12.3" r="2" />
      <circle cx="12" cy="11.8" r="2.1" />
      <circle cx="18.6" cy="12.2" r="2" />
    </Svg>
  );
}

/** The Re-Seed star: chunky, hand-inked, warm gold. */
export function StarIcon(p: P) {
  return (
    <Svg {...p} strokeWidth={1.7}>
      <path d="M12 2.9l2.6 5.6 6 .7-4.5 4.1 1.3 6-5.4-3.1-5.3 3.2 1.2-6.1L3.4 9.2l6.1-.8Z" fill="var(--gold)" />
    </Svg>
  );
}
