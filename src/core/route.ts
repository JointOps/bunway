import { METHODS } from "node:http";
import type { HandlerArgument, RouteHandlers, RoutePath } from "../types";
import type { Router } from "./router";

const NAMES = [...METHODS.map((method) => method.toLowerCase()), "all"];

/** Handlers for several methods on one path: `app.route("/users").get(list).post(create)`. */
export class Route<P = Record<string, string>> {
  declare get: RouteHandlers<P, this>;
  declare post: RouteHandlers<P, this>;
  declare put: RouteHandlers<P, this>;
  declare delete: RouteHandlers<P, this>;
  declare patch: RouteHandlers<P, this>;
  declare options: RouteHandlers<P, this>;
  declare head: RouteHandlers<P, this>;
  declare all: RouteHandlers<P, this>;
  declare acl: RouteHandlers<P, this>;
  declare bind: RouteHandlers<P, this>;
  declare checkout: RouteHandlers<P, this>;
  declare connect: RouteHandlers<P, this>;
  declare copy: RouteHandlers<P, this>;
  declare link: RouteHandlers<P, this>;
  declare lock: RouteHandlers<P, this>;
  declare "m-search": RouteHandlers<P, this>;
  declare merge: RouteHandlers<P, this>;
  declare mkactivity: RouteHandlers<P, this>;
  declare mkcalendar: RouteHandlers<P, this>;
  declare mkcol: RouteHandlers<P, this>;
  declare move: RouteHandlers<P, this>;
  declare notify: RouteHandlers<P, this>;
  declare propfind: RouteHandlers<P, this>;
  declare proppatch: RouteHandlers<P, this>;
  declare purge: RouteHandlers<P, this>;
  declare query: RouteHandlers<P, this>;
  declare rebind: RouteHandlers<P, this>;
  declare report: RouteHandlers<P, this>;
  declare search: RouteHandlers<P, this>;
  declare source: RouteHandlers<P, this>;
  declare subscribe: RouteHandlers<P, this>;
  declare trace: RouteHandlers<P, this>;
  declare unbind: RouteHandlers<P, this>;
  declare unlink: RouteHandlers<P, this>;
  declare unlock: RouteHandlers<P, this>;
  declare unsubscribe: RouteHandlers<P, this>;

  constructor(public readonly path: RoutePath, router: Router<any>) {
    for (const name of NAMES) {
      (this as Record<string, unknown>)[name] = (...handlers: HandlerArgument[]) => {
        (router as unknown as Record<string, (path: RoutePath, ...handlers: HandlerArgument[]) => void>)[name]!(path, ...handlers);
        return this;
      };
    }
  }
}
