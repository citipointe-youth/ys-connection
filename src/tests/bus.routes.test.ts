import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildContainer } from '../container';
import { buildRoutes } from '../api/http/router';
import { UNTIMED_ROUTES } from '../api/http/express-adapter';

describe('bus routes', () => {
  it('registers /bus routes, all authenticated', async () => {
    const { services } = await buildContainer();
    const bus = buildRoutes(services).filter((r) => r.path.startsWith('/bus'));
    expect(bus.length).toBeGreaterThanOrEqual(18);
    expect(bus.every((r) => r.auth)).toBe(true);
  });
  it('is reachable through vercel.json and bypasses the SW cache', () => {
    const root = join(__dirname, '..', '..');
    expect(readFileSync(join(root, 'vercel.json'), 'utf8')).toMatch(/[|(]bus[|)]/);
    expect(readFileSync(join(root, 'public', 'sw.js'), 'utf8')).toMatch(/API_RE = .*[|(]bus[|)]/);
  });
});

describe('R2 routes', () => {
  it('registers autocomplete, generate and undo (authenticated)', async () => {
    const { services } = await buildContainer();
    const routes = buildRoutes(services).filter((r) => r.path.startsWith('/bus'));
    const keys = routes.map((r) => `${r.method} ${r.path}`);
    expect(keys).toEqual(expect.arrayContaining(['GET /bus/places/autocomplete', 'POST /bus/run/generate', 'POST /bus/run/undo']));
    expect(routes.every((r) => r.auth)).toBe(true);
  });
});

describe('R3 routes', () => {
  it('registers analysis, extra-cars and map', async () => {
    const { services } = await buildContainer();
    const keys = buildRoutes(services).map((r) => `${r.method} ${r.path}`);
    expect(keys).toEqual(expect.arrayContaining(['GET /bus/analysis', 'POST /bus/analysis/extra-cars', 'GET /bus/analysis/map']));
  });
});

describe('timeouts', () => {
  it('generate is untimed (its own 55s lock bounds it, not the 20s route timeout)', () => {
    expect(UNTIMED_ROUTES.has('POST /bus/run/generate')).toBe(true);
  });
});

describe('L7 routes', () => {
  it('registers the L7 writes with a ruling scope', async () => {
    const { services } = await buildContainer();
    const routes = buildRoutes(services);
    for (const k of ['POST /bus/riders/:id/elsewhere', 'POST /bus/my-car/log', 'POST /bus/lift']) {
      const r = routes.find((x) => `${x.method} ${x.path}` === k);
      expect(r, k).toBeTruthy();
      expect(r!.auth).toBe(true);
      expect(r!.scope).toMatchObject({ by: 'ruling' });
    }
    expect(routes.some((x) => `${x.method} ${x.path}` === 'GET /bus/lift' && x.auth)).toBe(true);
    expect(routes.some((x) => `${x.method} ${x.path}` === 'GET /bus/my-logs' && x.auth)).toBe(true); // L7 T7
  });
});

describe('FL-1 route', () => {
  it('registers POST /bus/run/fill (authenticated)', async () => {
    const { services } = await buildContainer();
    const r = buildRoutes(services).find((x) => x.method === 'POST' && x.path === '/bus/run/fill');
    expect(r?.auth).toBe(true);
  });
});
