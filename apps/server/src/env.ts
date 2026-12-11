export interface Env {
  FIELD: DurableObjectNamespace;
  REGISTRY: DurableObjectNamespace;
  DB: D1Database;
  GIT_SHA: string;
  WEB_ORIGIN: string;
  /** Bearer secret for /api/admin/*. Without it every admin route answers 401. */
  ADMIN_SECRET?: string;
  /** Mixed with the day and the address so rate-limit keys rotate daily and no raw IP is kept. */
  SALT_SECRET?: string;
  /** Signs Re-Seed star tokens. Without it, online stars are always 0. */
  STAR_SECRET?: string;
}
