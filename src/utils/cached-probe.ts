/** Wraps an async probe so it runs at most once per ttl per instance; concurrent callers share one call.
 *  `ttlFor` picks the ttl per value (HC-B6 / W0-2-04: a down/null health is kept 5 s, so an outage is not re-probed per request). */
export function cachedProbe<T>(probe: () => Promise<T>, ttlMs: number, now: () => number = Date.now, ttlFor: (v: T) => number = () => ttlMs): () => Promise<T> {
  let value: { v: T; until: number } | null = null;
  let inflight: Promise<T> | null = null;
  return async () => {
    if (value && now() < value.until) return value.v;
    if (inflight) return inflight;
    inflight = probe().then((v) => { value = { v, until: now() + ttlFor(v) }; return v; }).finally(() => { inflight = null; });
    return inflight;
  };
}
