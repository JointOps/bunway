---
title: WebSockets
description: Real-time communication with WebSockets in bunWay, built on Bun's native WebSocket support.
---

# WebSockets

`app.ws()` adds WebSocket routes next to your HTTP routes. They use Bun's own WebSocket server.

## Quick Start

```ts
import { bunway } from 'bunway';

const app = bunway();

app.ws('/chat', {
  open(ws) {
    console.log('Client connected');
    ws.send('Welcome to the chat!');
  },
  message(ws, message) {
    console.log('Received:', message);
    ws.send(`Echo: ${message}`);
  },
  close(ws, code, reason) {
    console.log('Client disconnected:', code, reason);
  }
});

app.listen(3000);
```

::: tip WebSocket over HTTPS
When TLS is enabled, WebSocket connections automatically use `wss://`:
```ts
app.listen({ port: 443, tls: { cert, key } });
// Clients connect via wss://localhost:443/chat
```
:::

## WebSocket Handlers

Define handlers for WebSocket lifecycle events:

```ts
interface WebSocketHandlers {
  open?: (ws: BunWebSocket) => void;
  message?: (ws: BunWebSocket, message: string | Buffer) => void;
  close?: (ws: BunWebSocket, code: number, reason: string) => void;
  drain?: (ws: BunWebSocket) => void;
}
```

| Handler | Description |
|---------|-------------|
| `open` | Called when a client connects |
| `message` | Called when a message is received |
| `close` | Called when the connection closes |
| `drain` | Called when the socket is ready for more data after backpressure |

## Route Parameters

Parameters work as in HTTP routes:

```ts
app.ws('/room/:roomId', {
  open(ws) {
    const roomId = ws.data.params.roomId;
    console.log(`Client joined room: ${roomId}`);
  },
  message(ws, message) {
    const roomId = ws.data.params.roomId;
    // Broadcast to room...
  }
});
```

## Middleware Support

Apply middleware before the WebSocket upgrade:

```ts
import { bunway, session, rateLimit } from 'bunway';

const envSessionSecret = process.env.SESSION_SECRET;
if (!envSessionSecret) throw new Error("Set SESSION_SECRET");

const app = bunway();

app.use(session({ secret: envSessionSecret }));

// Middleware runs before upgrade
const authMiddleware = (req, res, next) => {
  if (req.get('origin') !== 'https://app.example.com') {
    return res.status(403).end();
  }
  if (!req.session.userId) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
};

app.ws('/protected', authMiddleware, {
  open(ws) {
    // User is authenticated
    console.log('Authenticated user connected');
  },
  message(ws, message) {
    // Handle message
  }
});

app.listen(3000);
```

Middleware registered with `app.use()` before the route runs too, including middleware with a path and that of routers and groups.

| What the middleware does | The client gets |
|---|---|
| calls `next()` | the connection |
| answers, such as `res.status(401)` | that answer |
| throws, or calls `next(err)` | `403 Upgrade rejected`, whatever the error's status |

A path without a WebSocket route gives `404`. A session created during the upgrade cannot set its cookie, so log in over HTTP first.

Browsers send cookies with cross-site WebSocket requests, and CORS does not apply to them. If you authenticate with cookies, compare `req.get("origin")` with your own site in the middleware.

## WebSocket Data

Each WebSocket connection has associated data accessible via `ws.data`:

```ts
interface WebSocketData {
  routePath: string;              // The matched route path
  params: Record<string, string>; // Route parameters
  handlers: WebSocketHandlers;    // The handlers for this route
  req: BunRequest;                // The original upgrade request
}
```

Access the original request to get session data, headers, etc.:

```ts
app.ws('/user', {
  open(ws) {
    // Access the original request
    const userId = ws.data.req.session?.userId;
    const userAgent = ws.data.req.get('user-agent');
  }
});
```

## BunWebSocket API

`BunWebSocket` is Bun's `ServerWebSocket` with `ws.data` typed:

```ts
// Send a message
ws.send('Hello');
ws.send(Buffer.from([0x01, 0x02]));

// Send JSON
ws.send(JSON.stringify({ type: 'message', text: 'Hello' }));

// Close the connection
ws.close(1000, 'Normal closure');

// Check if ready for more data
if (ws.readyState === 1) {
  ws.send('Ready!');
}

// Bytes waiting to be sent
console.log(ws.getBufferedAmount());

// Publish and subscribe
ws.subscribe('news');
ws.publish('news', 'Hello');        // everyone subscribed, except this socket
app.server?.publish('news', 'Hello'); // everyone subscribed
ws.unsubscribe('news');
```

All methods are in the [Bun documentation](https://bun.sh/docs/api/websockets).

## Examples

### Chat Room

```ts
app.ws('/chat/:room', {
  open(ws) {
    const room = ws.data.params.room!;
    ws.subscribe(room);
    ws.publish(room, 'User joined'); // to the others
  },

  message(ws, message) {
    ws.publish(ws.data.params.room!, message);
  },

  close(ws) {
    app.server?.publish(ws.data.params.room!, 'User left');
  }
});
```

### Real-time Notifications

```ts
// authMiddleware has checked that session.userId is set
app.ws('/notifications', authMiddleware, {
  open(ws) {
    ws.subscribe(`user:${ws.data.req.session.userId}`);
  }
});

// Reaches every open tab of the user
function notifyUser(userId: string, notification: object) {
  app.server?.publish(`user:${userId}`, JSON.stringify(notification));
}

// Use in HTTP routes
app.post('/api/order', async (req, res) => {
  const order = await createOrder(req.body);
  notifyUser(req.session.userId, {
    type: 'order_created',
    orderId: order.id
  });
  res.json(order);
});
```

### Heartbeat / Keep-alive

Bun sends ping frames itself and closes a socket after 120 seconds without traffic, so you need no code for this. If something between you and the client needs messages it can see, send your own:

```ts
const timers = new WeakMap<BunWebSocket, Timer>();

app.ws('/stream', {
  open(ws) {
    timers.set(ws, setInterval(() => ws.send('ping'), 30_000));
  },
  close(ws) {
    clearInterval(timers.get(ws));
  }
});
```

## With express-ws

Handlers written for the `express-ws` package work unchanged. Functions instead of a handler object make a route for it:

```ts
import expressWs from "express-ws";

const app = bunway();
expressWs(app); // app.listen() now starts a server of node:http

app.ws("/echo", (ws, req) => {
  ws.on("message", (message) => ws.send(message));
});

app.listen(3000);
```

It needs `bun add express-ws express`. Without the package, use a handler object as above: that needs no dependency and runs on Bun's own WebSockets.

## Type Exports

Import WebSocket types for TypeScript:

```ts
import type {
  WebSocketData,
  WebSocketHandlers,
  WebSocketRouteDefinition,
  BunWebSocket
} from 'bunway';
```

## Debugging

Use `printRoutes()` to see all registered routes including WebSocket routes:

```ts
app.get('/', (req, res) => res.text('Hello'));
app.ws('/chat', { message(ws, m) { ws.send(m); } });

app.printRoutes();
// GET     /
// WS      /chat
```

## Client-side Connection

Connect from the browser:

```js
const ws = new WebSocket('ws://localhost:3000/chat/general');

ws.onopen = () => {
  console.log('Connected');
  ws.send('Hello!');
};

ws.onmessage = (event) => {
  console.log('Received:', event.data);
};

ws.onclose = (event) => {
  console.log('Disconnected:', event.code, event.reason);
};

ws.onerror = (error) => {
  console.error('WebSocket error:', error);
};
```
