---
title: IP Filter
description: Allow or refuse requests by client address or address range in bunWay.
---

# IP Filter

`ipFilter()` lets requests in, or keeps them out, by the address of the client (`req.ip`). A refused request gets `403` through your error middleware.

## Usage

```ts
import bunway, { ipFilter } from "bunway";

const app = bunway();

app.use("/admin", ipFilter({ allow: ["10.0.0.0/8", "2001:db8::/32", "loopback"] }));
app.use(ipFilter({ deny: ["203.0.113.7"] }));
```

::: warning Behind a proxy
Set [`trust proxy`](/guide/server-lifecycle#behind-a-reverse-proxy) to the number of your proxies. Without it every client has the proxy's address. With `true`, clients can choose their address and get past the filter.
:::

## Options

| Option | Type | Description |
|--------|------|-------------|
| `allow` | `string[]` | Only these get in |
| `deny` | `string[]` | These do not get in, even when `allow` covers them |
| `message` | `string` | Text of the error. Default: `"Forbidden"` |

An entry is an address, a range such as `"10.0.0.0/8"` or `"2001:db8::/32"`, or one of `"loopback"`, `"linklocal"` and `"uniquelocal"`. Anything else throws at startup, and so does leaving out both lists.

## Related

- [Rate Limiting](./rate-limit)
- [Origin Check](./origin-check)
