/**
 * Request validation with Zod.
 *
 * validate() takes Zod, Valibot and ArkType schemas. Handlers get the parsed
 * values with their types.
 *
 * Run: bun examples/validation-zod.ts
 * In your own project: bun add bunway@2 zod, and import from "bunway"
 */

import bunway, { json, validate } from "../src";
import { z } from "zod";

const user = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  email: z.email("Invalid email format"),
  age: z.int().min(0).max(150).optional(),
});
const userId = z.object({ id: z.uuid("Invalid user ID format") });
const pagination = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

const app = bunway();
app.use(json());

app.get("/users", validate({ query: pagination }), (req, res) => {
  const { page, limit } = req.query; // numbers
  res.json({ users: [], pagination: { page, limit, total: 0 } });
});

app.post("/users", validate({ body: user }), (req, res) => {
  res.status(201).json({ id: crypto.randomUUID(), ...req.body });
});

app.get("/users/:id", validate({ params: userId }), (req, res) => {
  res.json({ id: req.params.id, name: "Example User" });
});

app.patch("/users/:id", validate({ params: userId, body: user.partial() }), (req, res) => {
  res.json({ id: req.params.id, ...req.body });
});

app.listen(Number(process.env.PORT ?? 3000), () => {
  console.log(`Listening on http://localhost:${process.env.PORT ?? 3000}

Try:
  curl http://localhost:3000/users?page=2
  curl -X POST http://localhost:3000/users -H "Content-Type: application/json" -d '{"name": "", "email": "invalid"}'`);
});
