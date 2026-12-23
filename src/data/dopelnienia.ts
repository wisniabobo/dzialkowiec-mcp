/**
 * Biblioteka do PDF-ów korzysta z nowości języka, których starsze wersje Node jeszcze nie mają. Bez nich czytanie
 * uchwał kończy się błędem już przy ładowaniu. Dokładamy tylko to, czego brakuje, i tylko w standardowym kształcie.
 */
// biome-ignore lint/suspicious/noExplicitAny: uzupełniamy obiekty wbudowane, których typy znają już te metody
const g = globalThis as any;
const doloz = (cel: object, nazwa: string, wartosc: unknown) => {
  if (!(nazwa in cel)) Object.defineProperty(cel, nazwa, { value: wartosc, writable: true, configurable: true });
};

if (!('Iterator' in g)) {
  const wzor = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
  const Iterator = function Iterator() {} as unknown as { prototype: object; from: unknown };
  Iterator.prototype = wzor;
  Iterator.from = function* (o: Iterable<unknown>) {
    yield* o;
  };
  g.Iterator = Iterator;
  type I = Iterable<unknown>;
  type F = (x: unknown, i: number) => unknown;
  doloz(wzor, 'map', function* (this: I, f: F) {
    let i = 0;
    for (const x of this) yield f(x, i++);
  });
  doloz(wzor, 'filter', function* (this: I, f: F) {
    let i = 0;
    for (const x of this) if (f(x, i++)) yield x;
  });
  doloz(wzor, 'flatMap', function* (this: I, f: (x: unknown, i: number) => I) {
    let i = 0;
    for (const x of this) yield* f(x, i++);
  });
  doloz(wzor, 'take', function* (this: I, n: number) {
    let i = 0;
    if (n > 0)
      for (const x of this) {
        yield x;
        if (++i >= n) return;
      }
  });
  doloz(wzor, 'drop', function* (this: I, n: number) {
    let i = 0;
    for (const x of this) if (i++ >= n) yield x;
  });
  doloz(wzor, 'toArray', function (this: I) {
    return [...this];
  });
  doloz(wzor, 'forEach', function (this: I, f: F) {
    let i = 0;
    for (const x of this) f(x, i++);
  });
  doloz(wzor, 'reduce', function (this: I, f: (s: unknown, x: unknown) => unknown, ...p: unknown[]) {
    return p.length ? [...this].reduce(f, p[0]) : [...this].reduce(f);
  });
  doloz(wzor, 'some', function (this: I, f: F) {
    return [...this].some(f);
  });
  doloz(wzor, 'every', function (this: I, f: F) {
    return [...this].every(f);
  });
  doloz(wzor, 'find', function (this: I, f: F) {
    return [...this].find(f);
  });
}

doloz(Promise, 'withResolvers', function <T>(this: PromiseConstructor) {
  let resolve!: (v: T | PromiseLike<T>) => void;
  let reject!: (e?: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
});
doloz(Promise, 'try', (f: (...a: unknown[]) => unknown, ...a: unknown[]) => new Promise((ok) => ok(f(...a))));
doloz(URL, 'parse', (u: string, baza?: string) => {
  try {
    return new URL(u, baza);
  } catch {
    return null;
  }
});
for (const K of [Map, WeakMap]) {
  type M = Map<unknown, unknown>;
  doloz(K.prototype, 'getOrInsert', function (this: M, k: unknown, v: unknown) {
    if (!this.has(k)) this.set(k, v);
    return this.get(k);
  });
  doloz(K.prototype, 'getOrInsertComputed', function (this: M, k: unknown, f: (k: unknown) => unknown) {
    if (!this.has(k)) this.set(k, f(k));
    return this.get(k);
  });
}
for (const nazwa of ['transfer', 'transferToFixedLength'])
  doloz(ArrayBuffer.prototype, nazwa, function (this: ArrayBuffer, dlugosc = this.byteLength) {
    const kopia = new ArrayBuffer(dlugosc);
    new Uint8Array(kopia).set(new Uint8Array(this, 0, Math.min(dlugosc, this.byteLength)));
    return kopia;
  });
doloz(Set.prototype, 'intersection', function (this: Set<unknown>, o: Set<unknown>) {
  return new Set([...this].filter((x) => o.has(x)));
});
