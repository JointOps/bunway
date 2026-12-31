---
title: Performance
description: Routing, middleware and JSON benchmarks for the bunWay 2.0.0 candidate on Bun.
---

# Performance

The 2.0.0 candidate indexes common parameterized routes, reduces per-request allocations, shortens synchronous `next()` handling and avoids intermediate header copies for simple JSON responses.

## HTTP throughput

Median requests per second on Apple silicon with Bun 1.5.0, 32 concurrent connections and eight rounds of 35,000 requests per case per server. Change compares the two PR commits.

| Workload | Earlier PR `6bee92a` | 2.0.0 candidate `98a7963` | Change | Express 5.3.0 | bunWay 1.1.0 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dynamic routes | 52,526 | 78,164 | +48.8% | 33,626 | 50,152 |
| JSON | 79,872 | 81,502 | +2.0% | 62,900 | 80,667 |
| 10 middleware | 77,586 | 81,122 | +4.6% | 60,060 | 72,438 |

### Latency and variation

The table shows the median of each round’s 95th-percentile latency in milliseconds. A win means higher throughput than the earlier PR in the same round.

| Workload | Earlier PR p95 | Candidate p95 | Throughput wins |
| --- | ---: | ---: | ---: |
| Dynamic routes | 1.047 | 0.722 | 8/8 |
| JSON | 0.702 | 0.687 | 6/8 |
| 10 middleware | 0.724 | 0.690 | 8/8 |

On a shared Linux x64 host with Bun 1.5.0 and oha 1.17.0, throughput varied between series. Each percentage compares candidate and earlier PR medians within the indicated sample.

| Requests per round | Dynamic routes | JSON | 10 middleware |
| --- | ---: | ---: | ---: |
| 20,000 × 6 rounds | +90.8% | +18.2% | +9.6% |
| 15,000 × 8 rounds | +65.2% | −0.9% | −2.7% |
| All 14 rounds pooled | +101.4% | +15.0% | +24.6% |

The six-round series used every ordering of the two PR builds and Express. The eight-round series included npm 1.1.0. The pooled comparison uses medians of all observations per build, so it can fall outside the two individual changes.

### What changed

- **Routing.** With at least 16 nonliteral routes, the router can narrow the search for paths like `/api/users/:id` by fixed prefix. A single pattern can skip the combined regular expression. The original path still has to match, and registration order still decides between competing routes. [Register authentication before protected routes](./upgrade.md).
- **Requests.** The router can reuse the new request’s empty parameter object. Signed cookie storage is allocated on demand. Nested routers still isolate their parameters.
- **Middleware.** The common synchronous case where a handler calls `next()` without an error and returns `undefined` avoids extra checks. Promise returns, errors and repeated callbacks still receive separate handling.
- **JSON.** Simple `res.json()` responses pass headers directly to the response constructor. Serialization is unchanged. Explicit content types, hooks, cookies, ETags and conditional requests still apply.

These paths are automatic. Keep your existing middleware order and response settings when comparing builds.

### Test setup

Each server ran under Bun 1.5.0 with `NODE_ENV=production`, default framework settings and the public `app.listen()` entry point. The PR builds used source checkouts of [6bee92a](https://github.com/JointOps/bunway/commit/6bee92a791d9b23a73a3d59ac0ef28016abaf287) and [98a7963](https://github.com/JointOps/bunway/commit/98a79639c02247db9cc326a742d11630d7f72f7e). Express and bunWay 1.1.0 came from npm. The comparison excludes bunWay’s `http.createServer` adapter and opt-in Express compatibility settings.

- **Dynamic routes** register 500 paths and randomly request `/api/r100` through `/api/r499` with a two-digit ID. Each handler returns the route number and ID as JSON.
- **JSON** returns a small greeting from `/json`.
- **10 middleware** runs ten synchronous handlers on `/mw10`. Each writes a request property and calls `next()` before the final JSON response.

On macOS arm64, oha 1.14.0 sent HTTP requests over loopback. We compared sample bodies across servers and required every measured request to return HTTP 200 without transport errors. Each server received 8,000 warm-up requests per workload. We rotated the four servers through four orders, then reversed each order for the last four rounds. Rates were rounded to whole requests per second before taking medians.

These tests exclude database calls, TLS and external network delays. Check latency and throughput with your own route mix, middleware and payloads before estimating capacity.

[Download per-round results (CSV)](/benchmarks/bunway-2.0.0.csv) · [Reproduce the workloads](https://github.com/JointOps/bunway/tree/main/benchmark)
