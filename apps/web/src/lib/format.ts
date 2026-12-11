const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/**
 * One rule for every mass and score: whole numbers with a thousands comma up to
 * 9,999, then one decimal from 10,000 on ("10.0k", "253.7k", "1.2M"), so a value
 * never changes digit count by jumping format mid-climb.
 */
export function fmtMass(n: number) {
  if (n >= 999_950) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 9_999.5) return `${(n / 1e3).toFixed(1)}k`;
  return whole.format(Math.round(n));
}
