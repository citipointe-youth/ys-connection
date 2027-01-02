import express, { type Express, type Request, type Response } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { env, readLinkSyncToken } from '../../config/env';
import { isProductionEnv } from '../../config/is-production';
import { RawResponse, type Route, type HttpRequest } from './types';
import type { AuthService } from '../../services/auth.service';
import { isDoor } from '../../services/access-control';
import { phoneCookieHeader, readPhoneCookie } from './phone-cookie';
import { bearerOf, resolveContext } from '../middleware/auth.middleware';
import { errorResponse } from '../middleware/error.middleware';
import { categoryForCode, type ErrorLogService } from '../../services/error-log.service';
import { AppError, BadRequestError, UnauthorizedError, ForbiddenError, MustChangePasswordError } from '../../core/errors/app-error';
import { createLogger } from '../../utils/logger';
import { RateLimiter } from '../../utils/rate-limiter';
import { RequestTimeoutError, withTimeout } from '../../utils/timeout';
import { requestContext, type CancellableQuery } from '../../utils/request-context';
import { generateId } from '../../utils/id';
import { LinkOff, LinkSwitchedOff } from '../../core/errors/link-errors';
import { NewNamesSchema } from '../../services/account.service';

const logger = createLogger('http');

// Login throttle: 30 attempts per 15 minutes, keyed by IP+account (see the login
// block below) — NOT by raw IP. The real deployment is 30-40 leaders on one shared
// church/school network (a single public IP via NAT); a per-raw-IP cap of 10 meant
// the whole team collectively got 10 logins per 15 minutes and everyone past that
// was locked out for 15 min (the 429s seen during the 2026-07 incident). Keying by
// IP+account gives each login its own bucket so a shared IP isn't pooled, while
// still capping brute-force against any one account. In-memory per instance — this
// is best-effort throttling, not a hard security boundary (that's password + JWT).
const loginRateLimiter = new RateLimiter(30, 15 * 60 * 1000);

// A stalled DB connection can hang a request indefinitely — Postgres's own
// statement_timeout only protects a query that has actually started executing, not
// a hang acquiring a connection from the pooler. This bounds every route so a stuck
// request fails fast (503, retryable) instead of silently riding to Vercel's 60s
// hard function limit and surfacing as an opaque runtime error. CSV/audit imports
// are exempt — they're expected to run long (see the 90s client-side timeout for
// those endpoints) and already have their own ceiling (Vercel's maxDuration).
const ROUTE_TIMEOUT_MS = 20_000;
export const UNTIMED_ROUTES = new Set([
  'POST /import/csv',
  'POST /import/group-csv',
  'POST /sync/import', // X2: the same import, sent by the console
  'POST /connections/allocations/import',
  'POST /audits/import-all',
  'POST /audits/sources/:source', // the admin manual Connection Audit upload: parse + full-year rebuild (the SPA allows 90 s)
  // Google gets up to GENERATE_SOLVE_BUDGET_MS (30s) here; the service's own 55s lock + Vercel's 60s cap bound it.
  'POST /bus/run/generate',
  // New youth forms: the service bounds itself (8 s GETs + two 10 s POSTs). The 20 s guard's 503 "try again"
  // could land after the student form is already in Elvanto, and invite a duplicate.
  'POST /intake/new-youth',
  // T10 admin resend: the same send path, same reason.
  'POST /admin/unsent/:id/retry',
  // Bus consent form (spec 2026-10-22): the same Elvanto send path, same reason.
  'POST /bus/consent-form',
  // F4 leader alerts: the run bounds itself (stops claiming after 40 s, under Vercel's 60 s cap).
  'POST /sync/alerts',
  'GET /sync/alerts',
]);

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest();

/**
 * The console's /sync gate (spec §10.1). The token is read per request (unset or < 32 chars → 503 LINK_OFF). The header
 * must be exactly `Bearer <token>`: compared on the raw strings, timing-safe over sha256 digests (no case or dash
 * folding). Never logs the header.
 */
function checkSyncToken(header: string | undefined): void {
  const token = readLinkSyncToken();
  if (!token) throw new LinkOff();
  checkBearer(header, token);
}

/** F4: the Vercel cron's gate. CRON_SECRET unset or under 32 chars = 503 CRON_OFF (the route does nothing). */
function checkCronSecret(header: string | undefined): void {
  const secret = (process.env['CRON_SECRET'] ?? '').trim();
  if (secret.length < 32) throw new AppError('CRON_OFF', 'The daily alert catch-up is off.', 503);
  checkBearer(header, secret);
}

function checkBearer(header: string | undefined, token: string): void {
  const given = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!timingSafeEqual(sha256(given), sha256(token)) || !given) throw new UnauthorizedError();
}

/**
 * CI-W1: who is at the door. A `checkin` login is shared, so the SPA sends the person's name (URI-encoded) in `X-Door-Name`
 * and every writer records "<name> (check-in login)" instead of the shared account's name. Same rules as a new account's
 * display name (1-60 chars, no hidden or markup characters). Missing on a write, undecodable (URIError) or invalid is a
 * 400 "Enter your name", never a 500. Other roles never call this, so for them the header is ignored.
 */
function withDoorName(ctx: NonNullable<HttpRequest['ctx']>, header: string | string[] | undefined, route: { method: string }): NonNullable<HttpRequest['ctx']> {
  const need = new BadRequestError('Enter your name');
  if (header === undefined) {
    if (route.method === 'GET') return ctx;
    throw need;
  }
  let name: string;
  try { name = typeof header === 'string' ? decodeURIComponent(header) : ''; } catch { throw need; }
  const parsed = NewNamesSchema.safeParse({ displayName: name });
  if (!parsed.success || !parsed.data.displayName) throw need;
  return { ...ctx, displayName: `${parsed.data.displayName} (check-in login)` };
}

export function createApp(routes: Route[], authService: AuthService, health?: () => Promise<Record<string, unknown>>,
  errorLog?: Pick<ErrorLogService, 'record'>): Express {
  const app = express();
  app.disable('x-powered-by'); // don't advertise the framework (minor info-leak reduction)

  if (isProductionEnv() && env.CORS_ORIGINS.includes('*')) {
    logger.warn('CORS_ORIGINS is set to * in production — lock it to your domain for security');
  }

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    // Cross-origin isolation: this is a standalone same-origin PWA (no cross-origin popups or
    // embedders), so these are zero-friction hardening — they stop other sites opener-linking or
    // hot-linking our resources. Ported from the Camp Platform sister app.
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    // HSTS: enforce HTTPS for a long window. Prod-only (localhost dev is plain HTTP); browsers
    // ignore it over HTTP anyway, but gating on NODE_ENV keeps the header honest.
    if (isProductionEnv()) {
      res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
    }
    next();
  });

  app.use((req, res, next) => {
    const origin = req.headers['origin'];
    if (!origin || env.CORS_ORIGINS.includes(origin) || env.CORS_ORIGINS.includes('*')) {
      res.setHeader('Access-Control-Allow-Origin', origin ?? '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Door-Name,X-Quad-Pin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
    next();
  });

  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  app.get('/health', async (_req: Request, res: Response) => {
    const extra: Record<string, unknown> = health ? await health().catch(() => ({ db: 'down' })) : {};
    const down = extra['db'] === 'down'; // HC-B6: a down db is a 503, not a 200 'ok'
    res.status(down ? 503 : 200).json({ status: down ? 'down' : 'ok', ts: new Date().toISOString(), ...extra });
  });

  app.use(express.static('public'));

  app.set('trust proxy', 1);

  for (const route of routes) {
    const method = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
    app[method](route.path, async (req: Request, res: Response) => {
      // API + export responses can carry personal/medical-adjacent data — never let a browser
      // or proxy cache them. Static assets are served by express.static above and stay cacheable.
      res.setHeader('Cache-Control', 'no-store');
      const reqId = generateId().slice(0, 8);
      const routeLabel = `${route.method} ${route.path}`;
      const store = { id: reqId, route: routeLabel, start: Date.now(), pendingQueries: new Set<CancellableQuery>() };
      await requestContext.run(store, async () => {
      let ctx: HttpRequest['ctx'] = null;
      let timedOut = false;
      try {
        // Throttle login attempts per account, keyed by IP+email (not raw IP) so a
        // whole youth team behind one shared NAT/public IP isn't collectively capped.
        // Falls back to IP-only if the email is missing (malformed request).
        if ((route.path === '/auth/login' || route.path === '/setup/admin') && route.method === 'POST') {
          const ip = req.ip ?? req.headers['x-forwarded-for']?.toString() ?? 'unknown';
          const isSetup = route.path === '/setup/admin';
          const email = !isSetup && typeof (req.body as { email?: unknown })?.email === 'string'
            ? (req.body as { email: string }).email.toLowerCase().trim()
            : '';
          const rlKey = isSetup ? `setup:${ip}` : email ? `${ip}:${email}` : ip;
          if (loginRateLimiter.isBlocked(rlKey)) {
            // Security review 2026-11-04: code + route only, never the username or IP. record() never throws and folds repeats.
            // ponytail: not awaited, so a frozen serverless instance can lose a row; the next throttled attempt writes again.
            void errorLog?.record({ category: 'server', code: 'login-throttled', route: routeLabel, status: 429 });
            res.status(429).setHeader('Retry-After', String(loginRateLimiter.retryAfterSeconds(rlKey)));
            res.json({
              code: 'RATE_LIMITED',
              message: isSetup ? 'Too many attempts. Wait 15 minutes. Then try again.' : 'Too many login attempts. Try again later.',
            });
            return;
          }
        }

        if (route.sync) checkSyncToken(req.headers['authorization']);
        else if (route.cron) checkCronSecret(req.headers['authorization']);
        else {
          // The quad leader PIN opens Leaders Discipleship and nothing else, so no other route reads its proof.
          ctx = await resolveContext(req.headers['authorization'], authService, route.auth, route.path.startsWith('/id-checks') ? req.get('x-quad-pin') : undefined);
          if (route.auth && !ctx) throw new UnauthorizedError();
          if (ctx?.mustChangePassword && !route.allowMustChangePassword) throw new MustChangePasswordError();
          if (route.auth && ctx && isDoor(ctx)) { // the public routes (auth: false) have no session to fence
            if (!route.allowCheckin) throw new ForbiddenError();
            ctx = withDoorName(ctx, req.headers['x-door-name'], route);
          }
        }

        const isAuth = route.path.startsWith('/auth/');
        // After a timeout the reply is a 503, sent once its Error log row is written: a late handler must not touch its headers.
        const setPhone = (value: string, maxAgeSec: number) => { if (!timedOut) res.setHeader('Set-Cookie', phoneCookieHeader(value, maxAgeSec)); };
        const httpReq: HttpRequest = {
          ctx,
          params: req.params as Record<string, string>,
          query: req.query as Record<string, string | undefined>,
          body: req.body,
          ...(route.auth || isAuth ? { token: bearerOf(req.headers['authorization']) } : {}),
          ...(isAuth && /^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')
            ? { phone: { cookie: readPhoneCookie(req.headers.cookie), set: (p) => setPhone(p.value, p.maxAgeSec), clear: () => setPhone('', 0) } } : {}),
          origin: `${req.protocol}://${req.get('x-forwarded-host') ?? req.get('host') ?? ''}`,
        };

        const untimed = UNTIMED_ROUTES.has(routeLabel);
        // `auth: true` routes only run with a session (401 above), so their handlers may type ctx as non-null (AuthedRequest).
        const handle = route.handler as (req: HttpRequest) => Promise<unknown>;
        const result = untimed
          ? await handle(httpReq)
          : await withTimeout(handle(httpReq), ROUTE_TIMEOUT_MS);
        if (result instanceof RawResponse) res.type(result.contentType).send(Buffer.from(result.body));
        else {
          // A /batch reply with a failed section is never confirmed as "unchanged" (304): the phone gets it in full and asks again.
          if (route.path === '/batch' && Object.keys((result as { errors: object }).errors).length) delete req.headers['if-none-match'];
          res.json(result);
        }
      } catch (err) {
        timedOut = err instanceof RequestTimeoutError;
        const r = errorResponse(err);
        // T3: every 5xx goes to the admin Error log (code + route + role only), before the reply so serverless can't freeze it.
        // CRON_OFF is the intended state (CRON_SECRET unset), so a hit on the cron GET leaves no row; nor does the link switch an admin turned off.
        if (r.status >= 500 && errorLog && r.body.code !== 'CRON_OFF' && !(err instanceof LinkSwitchedOff)) {
          await errorLog.record({ category: categoryForCode(r.body.code), code: r.body.code, route: routeLabel, status: r.status,
            role: ctx?.role ?? (route.sync ? 'console' : route.cron ? 'cron' : null) });
        }
        // SY-06: a wrong /sync token leaves a row (code + route only). Session 401s are normal traffic.
        else if (r.status === 401 && route.sync && errorLog) {
          await errorLog.record({ category: 'link', code: 'sync-bad-token', route: routeLabel, status: 401, role: 'console' });
        } else if (r.status === 401 && route.cron && errorLog) {
          await errorLog.record({ category: 'server', code: 'cron-bad-token', route: routeLabel, status: 401, role: 'cron' });
        }
        res.status(r.status).json(r.body);
      }
      });
    });
  }

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ code: 'NOT_FOUND', message: 'Endpoint not found' });
  });

  return app;
}
