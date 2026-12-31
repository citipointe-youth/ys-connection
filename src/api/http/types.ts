import type { Actor } from '../../core/entities/user';
import type { PhoneCookie } from '../../services/auth.service';

export interface HttpRequest {
  ctx: Actor | null;
  params: Record<string, string>;
  query: Record<string, string | undefined>;
  body: unknown;
  /** Request origin (scheme://host), from X-Forwarded-Host when present. */
  origin?: string;
  /** The bearer token, on session routes and /auth/*. Read by the quad leader PIN routes, the own password change and sign-out. */
  token?: string;
  /** The remembered phone's cookie (0080): only on a JSON request to /auth/*, so a form posted by another site cannot plant a login. */
  phone?: { cookie: string | undefined; set(c: PhoneCookie): void; clear(): void };
}

/** What an `auth: true` handler receives: the adapter has already returned 401 when there is no session. */
export type AuthedRequest = HttpRequest & { ctx: Actor };

/** A non-JSON route result (e.g. an image). The adapter sends the bytes as-is; errors stay JSON. */
export class RawResponse {
  constructor(readonly contentType: string, readonly body: Uint8Array) {}
}

/** L1 T12 (BK-X1): what a write touches. Extractors may pass raw body values; non-string ids are ignored. */
export type WriteTarget = { students?: unknown[]; leaders?: unknown[]; cohort?: { grade: unknown; gender: unknown } };
/** L1 T12: every non-GET session route is classed. `target` runs the write guard; `by` names who checks instead. */
export type RouteScope = { target: (r: AuthedRequest) => WriteTarget } | { by: 'role' | 'service' | 'ruling'; why: string };

interface RouteBase {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  // If true, this route stays reachable for an actor with mustChangePassword set —
  // everything else 403s (MUST_CHANGE_PASSWORD) until the password is changed.
  // Only /auth/me, /auth/renew, /auth/logout, and /accounts/me/password should ever need this.
  allowMustChangePassword?: boolean;
  // CI-1: the door login (role `checkin`) reaches only routes that carry this flag; every other `auth: true` route is 403 for it.
  allowCheckin?: true;
  // The console's /sync routes: no session. The adapter checks `Authorization: Bearer <LINK_SYNC_TOKEN>` instead
  // (exact, timing-safe) and calls the handler with ctx === null. Use with auth: false.
  sync?: true;
  // F4: the Vercel cron (GET /sync/alerts). The adapter checks `Authorization: Bearer <CRON_SECRET>` instead (same rules
  // as `sync`; unset = 503 CRON_OFF). Use with auth: false.
  cron?: true;
  /** L1 T12: required on every non-GET `auth: true` route (applyWriteGuard throws at startup otherwise). */
  scope?: RouteScope;
}

export type Route =
  | (RouteBase & { auth: true; handler: (req: AuthedRequest) => Promise<unknown> })
  | (RouteBase & { auth: false; handler: (req: HttpRequest) => Promise<unknown> });
