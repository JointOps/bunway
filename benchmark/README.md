# bunWay Benchmark Suite

Use Bun 1.4.0 or later for bunWay 2.0.0. The archived runs below predate the final release. Rerun them on your target hardware before drawing conclusions.

Compares bunWay with other frameworks on your machine. The numbers are requests per second for tiny handlers: an app that waits for a database will see much less difference.

## Quick Start

```bash
# Install benchmark tool (one-time setup)
brew install oha

# Run benchmarks
bun run benchmark:quick    # 10 s per run, 2 runs
bun run benchmark          # 30 s per run, 3 runs, takes over an hour
```

Results are saved to `benchmark/results/FAIR_COMPARISON.md`.

---

## Methodology

How it measures:

| Aspect | Configuration | Why It Matters |
|--------|---------------|----------------|
| **No Global Middleware** | `/json` and `/plaintext` have zero middleware | Global middleware unfairly handicaps frameworks |
| **External Tool** | Uses `oha` (Rust) | Avoids client-side bottlenecks at high RPS |
| **Warmup Period** | 3-5 seconds, discarded | Cold code performs differently than warm code |
| **Multiple Runs** | 2-3 independent runs | A single run may be an outlier |
| **CV% Validation** | Coefficient of Variation < 10% | Identifies noisy/unreliable results |
| **Runtime Separation** | Bun vs Node.js shown separately | The runtime matters as much as the framework |

---

## Prerequisites

### Required
- [Bun](https://bun.sh)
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

### Quick Benchmark

```bash
bun run benchmark:quick
```

- 10 seconds per endpoint
- 2 independent runs
- 3 second warmup

### Full Benchmark

```bash
bun run benchmark
```

- 30 seconds per endpoint
- 3 independent runs
- 5 second warmup

### Options

```bash
# Only some frameworks: bunway, hono, elysia, express-bun, express, fastify
bun benchmark/fair-bench.ts --quick --only=bunway,express-bun

# Force a specific tool
bun benchmark/fair-bench.ts --tool=oha
bun benchmark/fair-bench.ts --tool=wrk

# Show tool installation instructions
bun benchmark/fair-bench.ts --install
```

---

## Understanding Results

### Sample Output

May 2026, bunWay 1.1.0, before the changes planned for 2.0.0:

```
BUN FRAMEWORKS (darwin arm64, Bun 1.3.10, oha, c=100, 30s×3):
  🥇 Elysia         80,607 req/s (CV: 0.3%)
  🥈 Hono           72,263 req/s (CV: 0.3%)
  🥉 bunWay         66,515 req/s (CV: 0.2%)

NODE.JS FRAMEWORKS (Node.js v24.3.0, oha, c=100, 30s×3):
  🥇 Fastify        58,360 req/s (CV: 0.4%)
  🥈 Express        41,157 req/s (CV: 0.1%)
```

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
| **bunWay** | Express API on Bun |
| **Hono** | Runs on several runtimes |
| **Elysia** | Mainly for Bun |
| **Express on Bun** | The same Express server file as on Node.js |

### Node.js Frameworks
| Framework | Description |
|-----------|-------------|
| **Fastify** | |
| **Express** | |

---

## Development snapshot (then labelled 1.2.0) and Express on Bun

Median requests per second of five runs of 2 seconds, taken in turns (`wrk -t2 -c100`, Bun 1.4.5, `NODE_ENV=production`, 4-core Linux VM, 30 December 2026). Single runs differ by up to about 15%:

| Endpoint | bunWay | Express 5 | |
|----------|--------|-----------|---|
| `/json` | 67,150 | 43,191 | 1.55× |
| `/params/:id` | 54,248 | 44,303 | 1.22× |
| `/route50/:id` | 51,855 | 37,794 | 1.37× |
| `/mw10` | 55,657 | 40,227 | 1.38× |

Requests to `app.listen()`.

## Other frameworks and `http.createServer()`

Median requests per second of five runs of 1 second, taken in turns on the same machine on the same day, but in a separate and noisier session (runs differ by up to about 30%), so compare only within a table. Hono 4.13, Elysia 1.4, Fastify 5.12 and Express 5.3:

| | Runtime | `/json` | `/params/:id` | `/route50/:id` | `/mw10` |
|---|---|---|---|---|---|
| Elysia | Bun 1.4.5 | 96k | 91k | 86k | 89k |
| Hono | Bun 1.4.5 | 72k | 61k | 60k | 33k |
| **bunWay** | Bun 1.4.5 | 55k | 44k | 45k | 48k |
| Express 5 | Bun 1.4.5 | 32k | 34k | 25k | 29k |
| Fastify | Node.js 22 | 42k | 39k | 38k | 40k |
| Express 5 | Node.js 22 | 11k | 11k | 10k | 9k |

Hono and Elysia are faster in most of these, with APIs of their own. bunWay is for apps that want the Express API.

bunWay under a server of `node:http`, which packages such as `socket.io` need (`NODE_HTTP=1`):

| | Runtime | `/json` | `/params/:id` | `/route50/:id` | `/mw10` |
|---|---|---|---|---|---|
| bunWay, `app.listen()` | Bun 1.4.5 | 46k | 42k | 46k | 44k |
| bunWay, `http.createServer(app)` | Bun 1.4.5 | 30k | 30k | 30k | 29k |
| Express 5 | Bun 1.4.5 | 34k | 31k | 25k | 29k |

---

## Benchmark Endpoints

Each framework implements identical endpoints:

| Endpoint | Description | Middleware |
|----------|-------------|------------|
| `GET /json` | JSON serialization | **None** |
| `GET /plaintext` | Plain text response | **None** |
| `GET /params/:id`, `/params/:a/:b/:c` | Route parameters | None |
| `GET /route50/:id` | One of 100 routes | None |
| `GET /mw5`, `/mw10` | 5 or 10 middleware | Yes |
| `POST /body` | JSON body parsing | Body parser only |
| `GET /db` | Simulated database wait | None |
| `GET /nonexistent` | 404 | None |

The quick benchmark uses `/json`, `/plaintext`, `/params/:id` and `/route50/:id`.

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
3. **Important**: No global middleware on `/json` and `/plaintext`
4. Add framework config to `benchmark/fair-bench.ts`:

```typescript
// In FRAMEWORKS array
{
  name: "your-framework",
  displayName: "YourFramework",
  runtime: "bun", // or "node"
  serverFile: "your-framework.ts",
  port: 3007, // 3001 to 3006 are taken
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

// Route with params (NO middleware)
for (let i = 0; i < 100; i++) {
  app.get(`/route${i}/:id`, ({ params }) => ({ route: i, id: params.id }));
}

// Middleware benchmark - ONLY here: 5 and 10 functions that only call next()
app.get("/mw5", ...mw5, () => ({ ok: true }));
app.get("/mw10", ...mw10, () => ({ ok: true }));

// Also: /params/:id, /params/:a/:b/:c and /db, see servers/bunway.ts

// Body parsing - middleware ONLY on this route
app.post("/body", bodyParser, (req) => ({
  received: true,
  size: JSON.stringify(req.body).length,
}));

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
5. No global middleware on `/json` and `/plaintext` endpoints

---

## License

MIT - See [LICENSE](../LICENSE)
