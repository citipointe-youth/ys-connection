// Import for its side effect in a test file whose fixtures are 2026 dates and whose expected text has no year (the app adds the
// year once it is not this year, so these failed from 1 Jan 2027). The clock starts at 31 Dec 2026 8 pm Brisbane and runs on.
const Real = Date;
const shift = Real.parse('2026-12-31T10:00:00Z') - Real.now();
globalThis.Date = new Proxy(Real, {
  construct: (T, args, self) => Reflect.construct(T, args.length ? args : [Real.now() + shift], self),
  apply: () => new Real(Real.now() + shift).toString(),
  get: (T, k) => (k === 'now' ? () => Real.now() + shift : Reflect.get(T, k)),
});
