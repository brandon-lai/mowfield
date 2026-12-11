/** Shown when the browser has no WebGL 2: a still of the lawn and the reason. */
export function NoWebGL() {
  return (
    <div className="absolute inset-0 grid place-items-center p-6">
      <img src="/lawn-still.webp" alt="A striped lawn from above, mowed in light and dark bands" className="absolute inset-0 size-full object-cover opacity-90" />
      <div className="card-float relative max-w-sm p-5 text-center">
        <p className="label-display text-2xl">The lawn needs WebGL 2</p>
        <p className="mt-2 text-muted-foreground">Your browser has WebGL 2 turned off or unavailable, so the grass can't be drawn. This is a still of it. Try a current Chrome, Safari, Firefox or Edge, or turn on hardware acceleration.</p>
        <p className="mt-3 flex justify-center gap-4 text-sm">
          <a href="/gallery" className="inline-flex min-h-11 items-center underline underline-offset-4">Stripe gallery</a>
          <a href="/boards" className="inline-flex min-h-11 items-center underline underline-offset-4">Daily boards</a>
        </p>
      </div>
    </div>
  );
}
