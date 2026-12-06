/**
 * Memoize a pure function of one string. Rescans see the same comments over
 * and over, so every text feature is computed once per distinct text. The
 * cache is bounded (oldest entries go first) and results are shared, so
 * callers must treat them as read-only.
 */
export function memo<T>(fn: (text: string) => T, max = 5_000): (text: string) => T {
  const cache = new Map<string, T>();
  return (text) => {
    if (cache.has(text)) return cache.get(text)!;
    const value = fn(text);
    if (cache.size >= max) cache.delete(cache.keys().next().value!);
    cache.set(text, value);
    return value;
  };
}
