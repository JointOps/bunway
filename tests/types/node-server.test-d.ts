// Compiled, never run: an app and a router are functions, for TypeScript too.
import { createServer } from "node:http";
import bunway, { Router, json, rateLimit, responseTime } from "../../src";

const app = bunway();
const router = Router();
createServer(app);
createServer(app).listen(0);

app.use("/api", router);
app.use((req, res, next) => router(req, res, next));
app.get("/users/:id", json(), (req, res) => { const id: string = req.params.id; res.json(id); });
app.propfind("/", (_req, res) => { res.send(""); });
app["m-search"]("/", (_req, res) => { res.send(""); });
app.route("/x").purge((_req, res) => { res.send(""); });
app.on("mount", (parent) => { parent.get("title"); });
app.request.who = () => "me";
bunway.Router({ mergeParams: true }).get("/", (_req, res) => { res.send(""); });
app.use(rateLimit({ limit: (req) => req.ip.length }), responseTime((req, _res, time) => { req.path.at(time); }));
app.use((req) => { req.pipe(process.stdout); req.socket.remoteAddress satisfies string | undefined; });
