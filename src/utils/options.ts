/** Every option of a middleware. As a Record, leaving one out is a type error. */
export type KnownOptions<Options> = Record<keyof Required<Options>, 1>;

/**
 * Name options that have no effect, in development. A misspelt security option would
 * otherwise go unnoticed until it is needed.
 */
export function warnUnknownOptions<Options extends object>(name: string, options: Options, known: KnownOptions<Options>): void {
  if (process.env.NODE_ENV === "production" || process.env.NODE_ENV === "test") return;
  for (const option of Object.keys(options)) {
    if (!Object.hasOwn(known, option)) console.warn(`${name}(): unknown option "${option}" is ignored`);
  }
}

export const isPromise = (value: unknown): value is Promise<unknown> =>
  typeof (value as Promise<unknown> | null | undefined)?.then === "function";

/** Go on with a value now, or once it has arrived if it is a promise. */
export function whenReady<T, R>(value: T | Promise<T>, next: (value: T) => R): R | Promise<Awaited<R>> {
  return isPromise(value) ? (value.then(next as (value: unknown) => R) as Promise<Awaited<R>>) : next(value as T);
}
