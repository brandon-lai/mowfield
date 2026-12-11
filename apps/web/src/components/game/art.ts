import { renderBadge } from "@/game/art/icons";
import { renderMower, tierColor } from "@/game/art/mowers";

const cache = new Map<string, string>();

/** A tier's stitched badge as an image URL, drawn once per size at the device's pixel ratio. */
export function badgeUrl(tier: number, css: number, locked = false) {
  const px = Math.round(css * Math.min(3, window.devicePixelRatio || 1));
  const k = `${tier}:${px}:${locked}`;
  let u = cache.get(k);
  if (!u) {
    const cv = renderBadge(tier, px, (c, size) => {
      // Badges show the mower nose-up, the way it is first seen on the lawn.
      c.save();
      c.translate(size / 2, size / 2);
      c.rotate(-Math.PI / 2);
      const z = size * 1.3;
      c.drawImage(renderMower(tier, tierColor(tier), Math.round(z)), -z / 2, -z / 2, z, z);
      c.restore();
    }, { locked });
    u = cv.toDataURL();
    cache.set(k, u);
  }
  return u;
}
