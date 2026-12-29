// Handlers written for Express compile unchanged: values that depend on the app are `any`, as in Express.
import { bunway, errorHandler, rateLimit, session } from "../../src";

const app = bunway();

app.post("/users", (req, res) => {
  const { name, email } = req.body;
  res.json({ name, email, id: 1, ...req.body });
});
app.route("/users").post((req, res) => { res.json(req.body.name.trim()); });
app.use((req, res, next) => { if (req.body?.ok) next(); });

app.use(session({ secret: "s" }));
app.get("/views", (req, res) => {
  req.session.views = (req.session.views || 0) + 1;
  res.locals.user = { name: "Ada" };
  res.send(`${req.session.views} ${res.locals.user.name} ${req.locals.tenant.id}`);
});

app.use(rateLimit({
  keyGenerator: (req) => req.session?.userId || req.get("x-api-key") || req.ip,
  skip: (req) => req.path === "/health",
  onLimitReached: (req) => console.warn(req.originalUrl),
}));

app.use(errorHandler({ logger: (err, req) => console.error(err.message, req.path) }));
app.use((err: any, req: any, res: any, next: any) => next(err));
