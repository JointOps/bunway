// Checked by tsc in `bun run typecheck`; never executed.
import { z } from "zod";
import { type BunRequest, type BunResponse, type ErrorHandler, type NextFunction, bunway, cors, errorHandler, json, Router, validate, type Handler, type RouteParams } from "../../src";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const same = <A, B>(_: Equal<A, B>) => {};

same<RouteParams<"/u/:id/p/:post">, { id: string; post: string }>(true);
same<RouteParams<"/u/:id?">, { id?: string }>(true);
same<RouteParams<"/u{/:id}/x/:y">, { id?: string; y: string }>(true);
same<RouteParams<"/files/*path">, { path: string[] }>(true);
same<RouteParams<"/f/:from-:to">, { from: string; to: string }>(true);
same<RouteParams<"/n/:id(\\d+)">, { id: string }>(true);
same<RouteParams<"/plain">, Record<string, string>>(true);
same<RouteParams<string>, Record<string, string>>(true);
same<RouteParams<RegExp>, Record<string, string>>(true);

const app = bunway();
const auth: Handler = (req, _res, next) => { req.params.anything satisfies string | undefined; next(); };

app.get("/u/:id/p/:post", (req, res) => {
  req.params.id satisfies string;
  // @ts-expect-error unknown param
  void req.params.idd;
  res.json({}).status(200);
});
app.get("/files/*path", auth, (req) => { req.params.path satisfies string[]; });
app.get("/files/*path", (req) => { req.params.path.join("/"); });
app.get("/u/:id", auth, [auth, [auth]], (req) => { req.params.id satisfies string; });
app.route("/u/:id").get((req) => { req.params.id satisfies string; }).post(auth);

const path: string = "/x/:id";
app.get(path, (req) => { req.params.anything satisfies string | undefined; });
app.get(["/a/:id", /^\/b/], (req) => { req.params.anything satisfies string | undefined; });
app.get("env") satisfies unknown;

app.use(cors(), json(), [auth]);
app.use("/api", auth, new Router());
app.use(new Router());
app.use(errorHandler());
// Four parameters need types of their own, as with @types/express
app.use((err: unknown, req: BunRequest, res: BunResponse, next: NextFunction) => { req.path; res.send("x"); next(err); });
const onError: ErrorHandler = (err, _req, _res, next) => next(err);
app.use("/api", onError);
app.use((req, _res, next) => { req.path satisfies string; next(); });

const User = z.object({ email: z.string(), age: z.coerce.number() });
app.post("/u/:id", validate({ body: User }), (req) => {
  req.body.age satisfies number;
  req.params.id satisfies string;
  // @ts-expect-error unknown field
  req.body.name;
});
app.post("/u/:id", validate({ params: z.object({ id: z.coerce.number() }), query: z.object({ page: z.coerce.number() }) }), (req) => {
  req.params.id satisfies number;
  req.query.page satisfies number;
});
app.post("/rules", validate({ body: { email: { type: "email" } } }), (req) => { req.body satisfies unknown; });
app.post("/late", (req) => {
  req.body.email satisfies string; // any without a schema, as in Express
});

// A router can be mounted under a path with parameters of its own
app.group("/g/:org", (r) => {
  r.get("/:id", (req) => { req.params.org satisfies string | undefined; req.params.id satisfies string; });
  r.get("/f/*path", (req) => { req.params.path.join("/"); req.params.org satisfies string | undefined; });
});
new Router({ mergeParams: true }).get("/:b", (req) => { req.params.a satisfies string | undefined; req.params.b satisfies string; });
const asRouter: Router = app;
app.use("/sub", bunway(), [new Router()]);
asRouter.use(app);
