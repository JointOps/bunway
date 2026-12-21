# bunWay Performance Report - 5/27/2026, 8:16:57 AM

> **Historical results.** This run predates the v1.1.0 router and performance changes. It was run on macOS (darwin arm64) with Bun 1.3.10 and Node.js v24.3.0 using oha (c=100, 30s x 3 runs). Re-run `bun run benchmark` before quoting these numbers for a current release.
>
> Notes on this report (edited by hand after generation; the generator in `benchmark/fair-bench.ts` now emits the corrected labels):
> - The "vs Hono (/json)" column in the ranking table is each framework's /json throughput divided by Hono's.
> - Comparisons with Express and Fastify are **cross-runtime** (bunWay on Bun vs Express/Fastify on Node.js), so they measure runtime + framework together, not the framework alone.
> - p999 was not recorded for this run: the parser read oha's `p999` key, but oha emits `p99.9`. Fixed in `fair-bench.ts`.
> - The Errors column (~300 per endpoint) roughly equals connections x runs; it most likely counts in-flight requests cut off when oha's `-z` deadline expires, not server errors.

## Executive Summary
bunWay achieves **66,515 req/s** on JSON - **92.0% of Hono** (both on Bun) and **1.6x Express** (bunWay on Bun vs Express on Node.js: runtime + framework, not framework alone).

## TechEmpower-Style Results (Bun runtime, c=100, 30s x 3 runs)

| Endpoint | bunWay | Hono | Elysia | bunWay/Hono |
|----------|--------|------|--------|-------------|
| /json | 66,515 | 72,263 | 80,607 | 92.0% |
| /plaintext | 67,633 | 78,527 | 81,045 | 86.1% |
| /params/:id | 64,838 | 68,408 | 79,853 | 94.8% |
| /params/:a/:b/:c | 64,814 | 68,517 | 77,441 | 94.6% |
| /db | 18,112 | 17,285 | 18,340 | 104.8% |
| POST /body | 55,103 | 62,466 | 65,320 | 88.2% |
| /mw5 | 63,306 | 62,752 | 81,790 | 100.9% |
| /mw10 | 61,527 | 58,819 | 86,301 | 104.6% |
| /route50/:id | 61,552 | 67,451 | 82,384 | 91.3% |
| /nonexistent (404) | 66,369 | 68,632 | 85,524 | 96.7% |

## Bun Framework Ranking

| Rank | Framework | /json | /plaintext | /params/:id | /params/:a/:b/:c | /db | POST /body | /mw5 | /mw10 | /route50/:id | /nonexistent (404) | vs Hono (/json) |
|------|-----------|--------|--------|--------|--------|--------|--------|--------|--------|--------|--------|-------------|
| 1 | Elysia | 80,607 | 81,045 | 79,853 | 77,441 | 18,340 | 65,320 | 81,790 | 86,301 | 82,384 | 85,524 | 111.5% |
| 2 | Hono | 72,263 | 78,527 | 68,408 | 68,517 | 17,285 | 62,466 | 62,752 | 58,819 | 67,451 | 68,632 | 100.0% |
| 3 | bunWay | 66,515 | 67,633 | 64,838 | 64,814 | 18,112 | 55,103 | 63,306 | 61,527 | 61,552 | 66,369 | 92.0% |

## Latency Percentiles - /json, c=100

| Framework | p50 | p75 | p99 | p999 |
|-----------|-----|-----|-----|------|
| Elysia | 1.21ms | 1.24ms | 2.37ms | n/a |
| Hono | 1.35ms | 1.38ms | 2.61ms | n/a |
| bunWay | 1.45ms | 1.50ms | 2.80ms | n/a |

## Concurrency Saturation - bunWay /json

| Connections | RPS | p99 |
|-------------|-----|-----|
| c=10 | 62,931 | 0.33ms |
| c=50 | 65,294 | 1.50ms |
| c=100 | 66,088 | 2.89ms |
| c=500 | 64,291 | 8.61ms |

## Node.js Frameworks (Node.js v24.3.0, c=100, 30s x 3 runs)

The last column compares bunWay **on Bun** with Fastify **on Node.js**, so it measures runtime + framework together.

| Endpoint | Express | Fastify | bunWay (Bun) / Fastify (Node.js) |
|----------|---------|---------|----------------------------------|
| /json | 41,157 | 58,360 | 114.0% |
| /plaintext | 41,623 | 57,196 | 118.2% |
| /params/:id | 36,789 | 56,966 | 113.8% |
| /params/:a/:b/:c | 34,928 | 56,636 | 114.4% |
| /db | 15,745 | 16,107 | 112.5% |
| POST /body | 29,680 | 41,559 | 132.6% |
| /mw5 | 32,260 | 55,622 | 113.8% |
| /mw10 | 32,783 | 54,293 | 113.3% |
| /route50/:id | 29,968 | 57,394 | 107.2% |
| /nonexistent (404) | 33,208 | 55,426 | 119.7% |

## Detailed Statistics

### Elysia (Bun)

| Endpoint | Mean RPS | Median | Min | Max | StdDev | CV% | Reliable | Errors |
|----------|----------|--------|-----|-----|--------|-----|----------|--------|
| /json | 80,607 | 80,540 | 80,359 | 80,923 | 235 | 0.3% | yes | 300 |
| /plaintext | 81,045 | 80,976 | 80,946 | 81,213 | 119 | 0.1% | yes | 299 |
| /params/:id | 79,853 | 79,849 | 79,830 | 79,880 | 20 | 0.0% | yes | 297 |
| /params/:a/:b/:c | 77,441 | 77,518 | 77,251 | 77,554 | 135 | 0.2% | yes | 294 |
| /db | 18,340 | 18,343 | 18,332 | 18,343 | 5 | 0.0% | yes | 300 |
| POST /body | 65,320 | 65,246 | 65,199 | 65,514 | 139 | 0.2% | yes | 297 |
| /mw5 | 81,790 | 80,466 | 80,276 | 84,628 | 2,008 | 2.5% | yes | 294 |
| /mw10 | 86,301 | 85,529 | 85,302 | 88,070 | 1,255 | 1.5% | yes | 297 |
| /route50/:id | 82,384 | 82,246 | 82,164 | 82,741 | 255 | 0.3% | yes | 295 |
| /nonexistent (404) | 85,524 | 85,957 | 84,294 | 86,322 | 883 | 1.0% | yes | 296 |

### Hono (Bun)

| Endpoint | Mean RPS | Median | Min | Max | StdDev | CV% | Reliable | Errors |
|----------|----------|--------|-----|-----|--------|-----|----------|--------|
| /json | 72,263 | 72,145 | 71,901 | 72,743 | 353 | 0.5% | yes | 293 |
| /plaintext | 78,527 | 78,408 | 78,367 | 78,806 | 198 | 0.3% | yes | 297 |
| /params/:id | 68,408 | 68,701 | 67,640 | 68,882 | 548 | 0.8% | yes | 295 |
| /params/:a/:b/:c | 68,517 | 68,458 | 68,440 | 68,652 | 96 | 0.1% | yes | 299 |
| /db | 17,285 | 17,285 | 17,257 | 17,312 | 22 | 0.1% | yes | 297 |
| POST /body | 62,466 | 62,486 | 62,249 | 62,664 | 170 | 0.3% | yes | 299 |
| /mw5 | 62,752 | 62,742 | 62,624 | 62,889 | 108 | 0.2% | yes | 297 |
| /mw10 | 58,819 | 58,905 | 58,627 | 58,924 | 136 | 0.2% | yes | 300 |
| /route50/:id | 67,451 | 67,455 | 67,390 | 67,507 | 48 | 0.1% | yes | 300 |
| /nonexistent (404) | 68,632 | 68,688 | 68,518 | 68,691 | 80 | 0.1% | yes | 298 |

### bunWay (Bun)

| Endpoint | Mean RPS | Median | Min | Max | StdDev | CV% | Reliable | Errors |
|----------|----------|--------|-----|-----|--------|-----|----------|--------|
| /json | 66,515 | 66,354 | 66,305 | 66,885 | 263 | 0.4% | yes | 292 |
| /plaintext | 67,633 | 67,600 | 67,551 | 67,748 | 83 | 0.1% | yes | 297 |
| /params/:id | 64,838 | 64,900 | 64,706 | 64,908 | 93 | 0.1% | yes | 295 |
| /params/:a/:b/:c | 64,814 | 64,618 | 64,504 | 65,322 | 362 | 0.6% | yes | 297 |
| /db | 18,112 | 18,371 | 17,573 | 18,393 | 381 | 2.1% | yes | 300 |
| POST /body | 55,103 | 54,921 | 54,773 | 55,615 | 367 | 0.7% | yes | 299 |
| /mw5 | 63,306 | 63,291 | 62,301 | 64,327 | 827 | 1.3% | yes | 299 |
| /mw10 | 61,527 | 61,766 | 60,333 | 62,481 | 893 | 1.5% | yes | 297 |
| /route50/:id | 61,552 | 62,085 | 60,463 | 62,109 | 770 | 1.3% | yes | 291 |
| /nonexistent (404) | 66,369 | 67,292 | 64,306 | 67,509 | 1,462 | 2.2% | yes | 300 |

### Fastify (Node.js)

| Endpoint | Mean RPS | Median | Min | Max | StdDev | CV% | Reliable | Errors |
|----------|----------|--------|-----|-----|--------|-----|----------|--------|
| /json | 58,360 | 58,471 | 58,104 | 58,505 | 182 | 0.3% | yes | 299 |
| /plaintext | 57,196 | 57,205 | 57,171 | 57,212 | 18 | 0.0% | yes | 296 |
| /params/:id | 56,966 | 56,959 | 56,878 | 57,063 | 76 | 0.1% | yes | 299 |
| /params/:a/:b/:c | 56,636 | 56,627 | 56,561 | 56,721 | 66 | 0.1% | yes | 297 |
| /db | 16,107 | 16,120 | 15,939 | 16,262 | 132 | 0.8% | yes | 300 |
| POST /body | 41,559 | 41,500 | 41,489 | 41,688 | 91 | 0.2% | yes | 299 |
| /mw5 | 55,622 | 55,562 | 55,439 | 55,865 | 179 | 0.3% | yes | 298 |
| /mw10 | 54,293 | 54,311 | 54,061 | 54,507 | 182 | 0.3% | yes | 297 |
| /route50/:id | 57,394 | 57,414 | 57,097 | 57,671 | 235 | 0.4% | yes | 298 |
| /nonexistent (404) | 55,426 | 55,435 | 55,359 | 55,485 | 52 | 0.1% | yes | 297 |

### Express (Node.js)

| Endpoint | Mean RPS | Median | Min | Max | StdDev | CV% | Reliable | Errors |
|----------|----------|--------|-----|-----|--------|-----|----------|--------|
| /json | 41,157 | 41,150 | 41,125 | 41,194 | 28 | 0.1% | yes | 296 |
| /plaintext | 41,623 | 41,797 | 41,214 | 41,859 | 290 | 0.7% | yes | 300 |
| /params/:id | 36,789 | 35,716 | 35,680 | 38,972 | 1,544 | 4.2% | yes | 299 |
| /params/:a/:b/:c | 34,928 | 34,608 | 34,572 | 35,603 | 478 | 1.4% | yes | 298 |
| /db | 15,745 | 15,786 | 15,561 | 15,886 | 136 | 0.9% | yes | 297 |
| POST /body | 29,680 | 28,985 | 28,582 | 31,472 | 1,278 | 4.3% | yes | 300 |
| /mw5 | 32,260 | 31,771 | 29,529 | 35,479 | 2,453 | 7.6% | yes | 297 |
| /mw10 | 32,783 | 32,718 | 32,510 | 33,120 | 253 | 0.8% | yes | 298 |
| /route50/:id | 29,968 | 28,618 | 28,597 | 32,689 | 1,924 | 6.4% | yes | 299 |
| /nonexistent (404) | 33,208 | 33,064 | 32,940 | 33,620 | 295 | 0.9% | yes | 300 |

## Run Metadata

- Tool: oha
- OS: darwin (arm64)
- Bun: 1.3.10
- Node: v24.3.0
