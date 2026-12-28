import type { HandlerArgument, RouteHandlers, RoutePath } from "../types";
import type { Router } from "./router";

const METHODS = ["get", "post", "put", "delete", "patch", "options", "head", "all"] as const;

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

  constructor(path: RoutePath, router: Router<any>) {
    for (const method of METHODS) {
      this[method] = ((...handlers: HandlerArgument[]) => {
        router[method](path, ...handlers);
        return this;
      }) as RouteHandlers<P, this>;
    }
  }
}
