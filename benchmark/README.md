# bunWay Benchmark Suite

Professional, fair, and reproducible benchmarks for comparing web framework performance.

> **Why benchmark?** bunWay gives you Express-compatible APIs on Bun. These benchmarks compare bunWay with other Bun frameworks (Hono, Elysia) on the same runtime, and with Node.js frameworks (Express, Fastify). Bun-vs-Node.js comparisons measure **runtime + framework together**, not the framework alone.

## Quick Start

```bash
# Install benchmark tool (one-time setup)
brew install oha

# Run benchmarks
bun run benchmark:quick    # ~9 minutes (4 endpoints)
bun run benchmark          # ~85 minutes (10 endpoints, full suite)
```

Results are saved to `benchmark/results/FAIR_COMPARISON.md`.

---

## Methodology

This benchmark suite follows **TechEmpower-style methodology** for fair and accurate results:

| Aspect | Configuration | Why It Matters |
|--------|---------------|----------------|
| **No Global Middleware** | No server registers global middleware; middleware is only attached per route (`/mw5`, `/mw10`, and the JSON parser on `POST /body`) | Global middleware unfairly handicaps frameworks |
| **External Tool** | Uses `oha` (Rust) | Avoids client-side bottlenecks at high RPS |
| **Warmup Period** | 3-5 seconds, discarded | Cold code performs differently than warm code |
| **Multiple Runs** | 2-3 independent runs | Single runs are statistically invalid |
| **CV% Validation** | Coefficient of Variation < 10% | Identifies noisy/unreliable results |
| **Runtime Separation** | Bun and Node.js frameworks are ranked in separate tables; any cross-runtime ratio (e.g. bunWay vs Express) is labelled as such | Runtime differences dominate framework differences |

---

## Prerequisites

### Required
- [Bun](https://bun.sh) v1.0+
- [Node.js](https://nodejs.org) v20+ (for Express/Fastify benchmarks)

### Benchmark Tool (Choose One)

We recommend **oha** for the most accurate results with fast Bun servers:

```bash
# macOS
brew install oha

# Linux (with Rust)
cargo install oha

# Alternative: wrk
brew install wrk        # macOS
apt-get install wrk     # Ubuntu/Debian

# Alternative: bombardier
brew install bombardier
```

**Tool Selection Guide:**

| Server Speed | Recommended Tool |
|--------------|------------------|
| < 30k req/s | Any tool works |
| 30-80k req/s | wrk or bombardier |
| > 80k req/s | **oha** (Rust) |

If no external tool is installed, the benchmark falls back to an internal implementation (less accurate for fast servers).

---

## Running Benchmarks

### Quick Benchmark (~9 minutes)

```bash
bun run benchmark:quick
```

- Endpoints: `/json`, `/plaintext`, `/params/:id`, `/route50/:id`
- 10 seconds per run, 2 independent runs, 3 second warmup (per endpoint, per framework)

### Full Benchmark (~85 minutes)

```bash
bun run benchmark
```

- All 10 endpoints below
- 30 seconds per run, 3 independent runs, 5 second warmup (per endpoint, per framework)
- Plus a concurrency ladder (c=10/50/100/500, 10s each) on `/json` for the Bun frameworks

### Options

```bash
# Force a specific tool
bun benchmark/fair-bench.ts --tool=oha
bun benchmark/fair-bench.ts --tool=wrk

# Show tool installation instructions
bun benchmark/fair-bench.ts --install
```

---

## Understanding Results

### Sample Results

`/json` throughput from the May 2026 run in `results/FAIR_COMPARISON.md` (macOS arm64, Bun 1.3.10, Node.js v24.3.0, oha, c=100, 30s x 3 runs, before v1.1.0). Your numbers will differ; re-run before quoting them.

| Runtime | Framework | /json req/s | CV% |
|---------|-----------|-------------|-----|
| Bun | Elysia | 80,607 | 0.3% |
| Bun | Hono | 72,263 | 0.5% |
| Bun | bunWay | 66,515 | 0.4% |
| Node.js | Fastify | 58,360 | 0.3% |
| Node.js | Express | 41,157 | 0.1% |

Compare frameworks within a runtime. Comparing across runtimes (for example bunWay vs Express) measures runtime + framework together.

### What the Metrics Mean

| Metric | Description |
|--------|-------------|
| **req/s** | Requests per second (higher is better) |
| **CV%** | Coefficient of Variation - measures result consistency |
| **✓** | CV < 10% = reliable result |
| **⚠️** | CV > 10% = high variance, may need more runs |

### Result Files

After running benchmarks, you'll find:

```
benchmark/results/
├── FAIR_COMPARISON.md                    # Human-readable report
├── fair_comparison_YYYYMMDD_HHMMSS.json  # Raw data with full statistics
└── ...
```

---

## Frameworks Tested

### Bun Frameworks
| Framework | Description |
|-----------|-------------|
| **bunWay** | Express-style routing for Bun |
| **Hono** | Ultrafast web framework |
| **Elysia** | TypeScript-first framework |

### Node.js Frameworks
| Framework | Description |
|-----------|-------------|
| **Fastify** | Fast and low overhead |
| **Express** | Minimalist web framework |

---

## Benchmark Endpoints

Each framework implements identical endpoints:

| Endpoint (as requested) | Description | Middleware | Suite |
|----------|-------------|------------|-------|
| `GET /json` | JSON serialization | **None** | quick, full |
| `GET /plaintext` | Plain text response | **None** | quick, full |
| `GET /params/42` | One route param (`/params/:id`) | **None** | quick, full |
| `GET /params/a/b/c` | Three route params (`/params/:a/:b/:c`) | **None** | full |
| `GET /db` | Simulated DB call (5 ms `setTimeout`, then JSON) | **None** | full |
| `POST /body` | JSON body parsing (`{"key":"value","n":42}`) | JSON parser on this route only | full |
| `GET /mw5` | 5 route-level middleware, then JSON | 5 no-op middleware | full |
| `GET /mw10` | 10 route-level middleware, then JSON | 10 no-op middleware | full |
| `GET /route50/123` | Dynamic routing among 100 `/routeN/:id` routes | **None** | quick, full |
| `GET /nonexistent` | Unmatched route (404 handling) | **None** | full |

---

## Reproducing Results

For consistent, reproducible results:

1. **Close other applications** - Reduces CPU contention
2. **Disable power saving** - Prevents CPU throttling
3. **Use wired network** - If testing remotely
4. **Run multiple times** - Verify CV% < 10%

```bash
# Run 3 times and compare
bun run benchmark:quick
bun run benchmark:quick
bun run benchmark:quick
```

---

## Manual Testing

### Run Individual Servers

```bash
# bunWay
PORT=3000 bun benchmark/servers/bunway.ts

# Express (Node.js)
PORT=3000 node benchmark/servers/express.cjs

# Elysia
PORT=3000 bun benchmark/servers/elysia.ts

# Hono
PORT=3000 bun benchmark/servers/hono.ts

# Fastify (Node.js)
PORT=3000 node benchmark/servers/fastify.cjs
```

### Manual Benchmark with oha

```bash
# Start server in one terminal
bun benchmark/servers/bunway.ts

# Run benchmark in another terminal
oha -z 10s -c 100 --no-tui http://localhost:3000/json
```

---

## Adding Your Framework

To add a new framework to the benchmark:

1. Create `benchmark/servers/your-framework.ts` (or `.cjs` for Node.js)
2. Implement all required endpoints
3. **Important**: No global middleware; attach middleware per route only
4. Add framework config to `benchmark/fair-bench.ts`:

```typescript
// In FRAMEWORKS array
{
  name: "your-framework",
  displayName: "YourFramework",
  runtime: "bun", // or "node"
  serverFile: "your-framework.ts",
  port: 3006,
}
```

### Server Template

```typescript
// benchmark/servers/your-framework.ts
import { YourFramework } from "your-framework";

const app = new YourFramework();

// NOTE: NO global middleware - ensures fair benchmarks

// JSON benchmark (NO middleware)
app.get("/json", () => ({ message: "Hello, World!" }));

// Plaintext benchmark (NO middleware)
app.get("/plaintext", () => "Hello, World!");

// Route params (NO middleware)
app.get("/params/:id", ({ params }) => ({ id: params.id }));
app.get("/params/:a/:b/:c", ({ params }) => params);

// Simulated DB latency (NO middleware)
app.get("/db", async () => {
  await new Promise((r) => setTimeout(r, 5));
  return [{ id: 1, name: "Alice" }, { id: 2, name: "Bob" }];
});

// Body parsing - parser ONLY on this route
app.post("/body", bodyParser, (req) => ({
  received: true,
  bytes: JSON.stringify(req.body).length,
}));

// Middleware chains - route-level only, never global
app.get("/mw5", ...fiveNoopMiddleware, () => ({ ok: true }));
app.get("/mw10", ...tenNoopMiddleware, () => ({ ok: true }));

// 100 dynamic routes; the suite requests /route50/123
for (let i = 0; i < 100; i++) {
  app.get(`/route${i}/:id`, ({ params }) => ({ route: i, id: params.id }));
}

// /nonexistent must fall through to the framework's default 404

const PORT = parseInt(process.env.PORT || "3000");
app.listen(PORT);
console.log(`Server running on http://localhost:${PORT}`);
```

---

## Troubleshooting

### "No benchmark tool detected"

Install oha:
```bash
brew install oha        # macOS
cargo install oha       # Linux/Windows with Rust
```

### High CV% (> 10%)

- Close background applications
- Run the full benchmark (longer duration)
- Check for thermal throttling
- Try running at different times

### Server fails to start

- Check if port is already in use: `lsof -i :3001`
- Verify all dependencies are installed: `bun install`

### Results seem too low

- Ensure you're using an external tool (oha/wrk)
- Check `Tool: internal` in output means fallback is being used
- Run `bun benchmark/fair-bench.ts --install` for setup instructions

---

## Contributing

When submitting benchmark changes:

1. Run benchmarks 3+ times to verify consistency
2. Include CV% in your results
3. Document any methodology changes
4. Ensure all frameworks have identical test conditions
5. No global middleware; middleware only on `/mw5`, `/mw10` and `POST /body`

---

## License

MIT - See [LICENSE](../LICENSE)
