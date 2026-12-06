const PREFIX = '[Spambot Guard]';

/** Development builds only: `import.meta.env.DEV` is a compile-time constant. */
export function debug(...args: unknown[]): void {
  if (import.meta.env.DEV) console.debug(PREFIX, ...args);
}

export function warn(...args: unknown[]): void {
  console.warn(PREFIX, ...args);
}
