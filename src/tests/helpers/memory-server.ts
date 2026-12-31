// L1: one seeded memory-mode server on a free port, signed in per seed login. Stop it with close().
import type { AddressInfo } from 'node:net';
import { buildContainer, type Container } from '../../container';
import { buildRoutes } from '../../api/http/router';
import { createApp } from '../../api/http/express-adapter';
import { seedDemoData } from '../../seed';

export type Res = { status: number; body: any };
/** A session token, or one with the quad leader's PIN proof beside it (X-Quad-Pin). */
export type Tok = string | { token: string; pin: string };
export async function startMemoryServer(modules: Record<string, unknown> = {}) {
  const c: Container = await buildContainer();
  const pw = (await seedDemoData(c.repos))!;
  if (Object.keys(modules).length) {
    const s = await c.repos.settings.getSettings();
    await c.repos.settings.updateSettings({ ministryConfig: { ...s.ministryConfig, modules: { ...s.ministryConfig.modules, ...modules } } } as any);
  }
  const server = createApp(buildRoutes(c.services), c.services.auth).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tokens = new Map<string, string>();
  const call = async (method: string, path: string, tok?: Tok, body?: unknown): Promise<Res> => {
    const t = typeof tok === 'string' ? { token: tok, pin: '' } : tok;
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(t?.token ? { authorization: `Bearer ${t.token}` } : {}), ...(t?.pin ? { 'x-quad-pin': t.pin } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let parsed: unknown = text; try { parsed = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, body: parsed };
  };
  const login = async (email: string, password = pw): Promise<string> => {
    if (!tokens.has(email)) {
      const r = await call('POST', '/auth/login', undefined, { email, password });
      if (r.status !== 200) throw new Error(`login ${email}: ${r.status}`);
      tokens.set(email, r.body.token);
    }
    return tokens.get(email)!;
  };
  const as = async (email: string, method: string, path: string, body?: unknown) => call(method, path, await login(email), body);
  return { c, base, pw, call, login, as, close: () => new Promise<void>((res) => server.close(() => res())) };
}
