/** Types that read the parameters out of a route path: `/u/:id{/:tab}` gives `{ id: string; tab?: string }`. */

type Letter =
  | "a" | "b" | "c" | "d" | "e" | "f" | "g" | "h" | "i" | "j" | "k" | "l" | "m"
  | "n" | "o" | "p" | "q" | "r" | "s" | "t" | "u" | "v" | "w" | "x" | "y" | "z";
type NameChar = Letter | Uppercase<Letter> | "_" | "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";

/** Split "id/rest" into ["id", "/rest"]. */
type TakeName<Path extends string, Name extends string = ""> =
  Path extends `${infer Char}${infer Rest}`
    ? Char extends NameChar ? TakeName<Rest, `${Name}${Char}`> : [Name, Path]
    : [Name, ""];

/** Drop a custom pattern such as "(\\d+)" after a name. */
type SkipPattern<Path extends string> = Path extends `(${string})${infer Rest}` ? Rest : Path;

type Unnamed = { [index: `${number}`]: string };

type Scan<Path extends string, Optional extends boolean, Found> =
  Path extends `${infer Char}${infer Rest}`
    ? Char extends "\\" ? (Rest extends `${string}${infer After}` ? Scan<After, Optional, Found> : Found)
    : Char extends "{" ? Scan<Rest, true, Found>
    : Char extends "}" ? Scan<Rest, false, Found>
    : Char extends ":" ? (TakeName<Rest> extends [infer Name extends string, infer After extends string]
        ? Name extends "" ? Scan<Rest, Optional, Found>
        : SkipPattern<After> extends `?${infer Next}`
          ? Scan<Next, Optional, Found & { [K in Name]?: string }>
          : Scan<SkipPattern<After>, Optional, Found & Param<Name, string, Optional>>
        : Found)
    : Char extends "*" ? (TakeName<Rest> extends [infer Name extends string, infer After extends string]
        ? Scan<After, Optional, Found & (Name extends "" ? Unnamed : Param<Name, string[], Optional>)>
        : Found)
    : Char extends "(" ? Scan<SkipPattern<Path>, Optional, Found & Unnamed>
    : Scan<Rest, Optional, Found>
  : Found;

type Param<Name extends string, Value, Optional extends boolean> =
  Optional extends true ? { [K in Name]?: Value } : { [K in Name]: Value };

type Flatten<T> = { [K in keyof T]: T[K] };

/**
 * The type of `req.params` for a path. Anything that is not known at compile time, and a
 * path without parameters (a parent router may add some), gives `Record<string, string>`.
 */
export type RouteParams<Path> =
  Path extends string
    ? string extends Path ? Record<string, string>
    : Scan<Path, false, unknown> extends infer Found
      ? unknown extends Found ? Record<string, string> : Flatten<Found>
      : never
    : Record<string, string>;

declare const OWN: unique symbol;

/** For the app itself, which has no parent: only the names in the path exist. */
export type OwnParamsOnly = Record<string, string> & { [OWN]: true };

/**
 * `req.params` for a route on a router. A mounted router can receive parameters of its
 * parents (`Inherited`), so names that are not in the path are strings there, not errors.
 */
export type ParamsOf<Path, Inherited> =
  Inherited extends OwnParamsOnly ? RouteParams<Path>
  : string[] extends RouteParams<Path>[keyof RouteParams<Path>] ? RouteParams<Path> & Record<string, any>
  : RouteParams<Path> & Inherited;
