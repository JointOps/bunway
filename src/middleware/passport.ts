import type { BunRequest } from "../core/request";
import { BunResponse } from "../core/response";
import type { Handler } from "../types";
import { ReportedPromise } from "../utils/reported-promise";

type PassportCallback = (err?: unknown, value?: unknown) => void;
type PassportLike = {
  serializeUser(user: unknown, req: BunRequest, done: PassportCallback): void;
  deserializeUser(obj: unknown, req: BunRequest, done: PassportCallback): void;
  authenticate(strategyName: string | string[], options: Record<string, unknown>): Handler;
};

type PassportSession = {
  passport?: { user?: unknown };
  save(callback?: (err?: Error) => void): void;
  regenerate?(callback?: (err?: Error) => void): void;
};

/**
 * Give the session a new id and keep its data. Without this, an id planted in the
 * victim's browser before login is an authenticated session afterwards (fixation).
 */
async function renewSessionId(session: PassportSession): Promise<void> {
  if (typeof session.regenerate !== "function") return;
  const data = Object.entries(session as Record<string, unknown>).filter(
    ([key, value]) => key !== "id" && key !== "cookie" && key !== "passport" && typeof value !== "function"
  );
  await new Promise<void>((resolve, reject) => {
    session.regenerate!((err) => (err ? reject(err) : resolve()));
  });
  Object.assign(session, Object.fromEntries(data));
}

export function passportInitialize(passportInstance: PassportLike): Handler {
  return (req, res, next) => {
    const pp = passportInstance;
    const mutableReq = req as BunRequest & Record<string, unknown>;

    const conn = { remoteAddress: req.ip, encrypted: req.secure };
    mutableReq.connection = conn;
    mutableReq.socket = conn;

    mutableReq._passport = { instance: pp };

    // Passport calls req.logIn(user, options, callback) on success — the callback
    // continuation is how it hands control back to the middleware chain.
    // Also supports req.logIn(user, callback) (options omitted).
    // Without a callback the promise is the only way to hear about a failure
    const reported = (work: Promise<void>) =>
      new ReportedPromise(work, (err) =>
        (req.app?.getLogger() ?? console).error(`passport: ${err instanceof Error ? err.stack ?? err.message : err}`));

    const logIn = async (
      user: unknown,
      optionsOrCb: { session?: boolean } | ((err?: unknown) => void) = {},
      maybeCb?: (err?: unknown) => void
    ): Promise<void> => {
      const options: { session?: boolean } =
        typeof optionsOrCb === "function" ? {} : optionsOrCb;
      const cb: ((err?: unknown) => void) | undefined =
        typeof optionsOrCb === "function" ? optionsOrCb : maybeCb;

      try {
        req.user = user as typeof req.user;
        req.auth = user as typeof req.auth;
        const passportSession = req.session as PassportSession | undefined;
        if (passportSession && typeof passportSession.save === "function" && options.session !== false) {
          await renewSessionId(passportSession);
          await new Promise<void>((resolve, reject) => {
            pp.serializeUser(user, req, (err, obj) => {
              if (err) return reject(err);
              passportSession.passport = { user: obj };
              passportSession.save((saveErr) => {
                if (saveErr) return reject(saveErr);
                resolve();
              });
            });
          });
        }
      } catch (err) {
        if (!cb) throw err;
        return cb(err);
      }
      cb?.(undefined);
    };

    // Supports req.logout(callback) and req.logout(options, callback).
    const logOut = async (
      optionsOrCb?: { keepSessionInfo?: boolean } | ((err?: unknown) => void),
      maybeCb?: (err?: unknown) => void
    ): Promise<void> => {
      const cb: ((err?: unknown) => void) | undefined =
        typeof optionsOrCb === "function" ? optionsOrCb : maybeCb;

      try {
        req.user = undefined;
        req.auth = undefined;
        const passportSession = req.session as PassportSession | undefined;
        if (passportSession?.passport) {
          delete passportSession.passport;
          await renewSessionId(passportSession);
          await new Promise<void>((resolve, reject) => {
            passportSession.save((err) => (err ? reject(err) : resolve()));
          });
        }
      } catch (err) {
        if (!cb) throw err;
        return cb(err);
      }
      cb?.(undefined);
    };

    mutableReq.login = mutableReq.logIn = (...args: Parameters<typeof logIn>) => reported(logIn(...args));
    mutableReq.logout = mutableReq.logOut = (...args: Parameters<typeof logOut>) => reported(logOut(...args));

    req.isAuthenticated = () => !!req.user;
    req.isUnauthenticated = () => !req.isAuthenticated();


    next();
  };
}

export function passportSession(passportInstance: PassportLike): Handler {
  return async (req, res, next) => {
    const pp = passportInstance;

    if (!req.session) {
      return next();
    }

    const sessionData = (req.session as PassportSession).passport;
    if (!sessionData?.user) return next();

    try {
      const user = await new Promise<unknown>((resolve, reject) => {
        pp.deserializeUser(sessionData.user, req, (err, u) => {
          err ? reject(err) : resolve(u);
        });
      });
      req.user = user as typeof req.user;
      req.auth = user as typeof req.auth;
    } catch {
      // Soft-fail intentionally: a broken/corrupt session entry should
      // degrade to "unauthenticated" rather than 500 every request for
      // that client, so the error is swallowed here rather than via next(err).
      req.user = undefined;
    }

    next();
  };
}

export function passportAuthenticate(
  passportInstance: PassportLike,
  strategyName: string | string[],
  options: Record<string, unknown> = {}
): Handler {
  return (req, res, next) => {
    if (!(req as BunRequest & Record<string, unknown>)._passport) {
      return next(new Error(
        "passportAuthenticate(): passportInitialize() middleware must be applied before authenticate(). " +
        "Add app.use(bunway.passportInitialize(passport)) before your route handlers."
      ));
    }

    passportInstance.authenticate(strategyName, options)(req, res, next);
  };
}

export const passport = {
  initialize: passportInitialize,
  session: passportSession,
  authenticate: passportAuthenticate,
};
