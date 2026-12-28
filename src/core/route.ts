import type { HandlerArgument, RoutePath } from "../types";
import type { Router } from "./router";

export class Route {
  private path: RoutePath;
  private router: Router;

  constructor(path: RoutePath, router: Router) {
    this.path = path;
    this.router = router;
  }

  get(...handlers: HandlerArgument[]): this {
    this.router.get(this.path, ...handlers);
    return this;
  }

  post(...handlers: HandlerArgument[]): this {
    this.router.post(this.path, ...handlers);
    return this;
  }

  put(...handlers: HandlerArgument[]): this {
    this.router.put(this.path, ...handlers);
    return this;
  }

  delete(...handlers: HandlerArgument[]): this {
    this.router.delete(this.path, ...handlers);
    return this;
  }

  patch(...handlers: HandlerArgument[]): this {
    this.router.patch(this.path, ...handlers);
    return this;
  }

  options(...handlers: HandlerArgument[]): this {
    this.router.options(this.path, ...handlers);
    return this;
  }

  head(...handlers: HandlerArgument[]): this {
    this.router.head(this.path, ...handlers);
    return this;
  }

  all(...handlers: HandlerArgument[]): this {
    this.router.all(this.path, ...handlers);
    return this;
  }
}
