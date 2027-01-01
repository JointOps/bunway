import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { Server as BunServer } from "bun";
import { LazyRequest, LazyResponse } from "./stand-in";

/** A message that express-ws made out of a WebSocket has the socket with it. */
type Message = IncomingMessage & { ws?: unknown; wsHandled?: boolean };

export interface NodeExchange {
  message: Message;
  out: ServerResponse;
  done?: () => void;
}

/** `null`: nothing answered, and `done` was called. */
type Respond = (request: Request, server: BunServer<unknown>, node: NodeExchange) => Promise<Response | null>;

/** Show handlers the socket, and express-ws whether one of them took it. */
export function adoptSocket(req: object, message: Message): void {
  Object.defineProperties(req, {
    ws: { value: message.ws, configurable: true, enumerable: true },
    wsHandled: { get: () => message.wsHandled, set: (handled: boolean) => { message.wsHandled = handled; }, configurable: true, enumerable: true },
  });
}

const origins = new Map<string, string>();

/** "http://host" as a URL would have it. */
function originOf(scheme: string, host: string): string {
  const text = `${scheme}://${host}`;
  let origin = origins.get(text);
  if (origin === undefined) {
    if (/[\s/\\?#@]/.test(host)) throw new TypeError("Invalid Host header");
    origin = new URL(text).origin;
    if (origins.size >= 100) origins.clear(); // clients choose the name
    origins.set(text, origin);
  }
  return origin;
}

/** A path that a URL would leave as it is: no dot segments, nothing to escape. */
const PLAIN_TARGET = /^(?!.*(?:\/\.|%2e))\/[\w\-.~!$&()*+,;=:@%/]*(?:\?[\w\-.~!$&()*+,;=:@%/?]*)?$/i;
const COMMON_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

function toRequest(message: IncomingMessage): LazyRequest {
  const { rawHeaders, method = "GET", url: target = "/" } = message;
  const headers = new Headers();
  for (let i = 0; i < rawHeaders.length; i += 2) {
    if (!rawHeaders[i]!.startsWith(":")) headers.append(rawHeaders[i]!, rawHeaders[i + 1]!);
  }
  const host = message.headers.host ?? (message.headers[":authority"] as string | undefined) ?? "localhost";
  const origin = originOf("encrypted" in message.socket && message.socket.encrypted ? "https" : "http", host);
  let url = target.startsWith("/") ? origin + target : target === "*" ? `${origin}/*` : target;
  if (!PLAIN_TARGET.test(target)) url = new URL(url).href;
  // Refuses CONNECT and TRACE
  const known = { url, method: COMMON_METHODS.has(method) ? method : new Request(url, { method }).method, headers };

  const hasBody = (headers.has("content-length") || headers.has("transfer-encoding")) && method !== "GET" && method !== "HEAD";
  return new LazyRequest(known, hasBody ? () => Readable.toWeb(message) as unknown as ReadableStream : null);
}

/** Answer a request of node:http, for programs that create the server themselves. */
export async function handleNodeRequest(respond: Respond, message: Message, out: ServerResponse, done?: () => void): Promise<void> {
  let request: LazyRequest;
  try {
    request = toRequest(message);
  } catch {
    out.writeHead(400, { "content-type": "text/plain; charset=utf-8", connection: "close" }).end("Bad Request");
    return;
  }
  out.on("close", () => { if (!out.writableFinished) request.abort(); });
  message.on?.("aborted", () => request.abort()); // Bun before 1.4 tells only the message

  const { remoteAddress: address = "", remotePort: port = 0, remoteFamily: family = "IPv4" } = message.socket;
  const response = await respond(request, {
    requestIP: () => (address ? { address, port, family } : null),
    timeout: (_request: Request, seconds: number) => void message.socket.setTimeout(seconds * 1000),
  } as unknown as BunServer<unknown>, { message, out, done });
  if (!response) return;
  if (message.ws) {
    out.writeHead(response.status); // express-ws closes the socket when this is an error
    return;
  }

  if (response instanceof LazyResponse) {
    // Before the event loop turns, so that head and body leave together
    const { body, status, statusText, headers, cookies } = response.parts;
    out.statusCode = status;
    if (statusText) out.statusMessage = statusText;
    if (headers) for (const [name, value] of headers) out.setHeader(name, value);
    if (cookies) out.setHeader("set-cookie", cookies);
    const bytes = body instanceof ArrayBuffer ? new Uint8Array(body) : body;
    if (bytes === null) {
      out.end();
      return;
    }
    if (!out.hasHeader("content-length")) out.setHeader("content-length", Buffer.byteLength(bytes));
    out.end(bytes);
    return;
  }

  out.statusCode = response.status;
  if (response.statusText) out.statusMessage = response.statusText;
  response.headers.forEach((value, name) => { if (name !== "set-cookie") out.setHeader(name, value); });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) out.setHeader("set-cookie", cookies);

  if (!response.body) {
    out.end();
    return;
  }
  const reader = response.body.getReader();
  request.signal.addEventListener("abort", () => void reader.cancel().catch(() => {}), { once: true });
  try {
    const first = await reader.read();
    if (first.done) {
      out.end();
      return;
    }
    // One chunk is all there is for most answers, and then its length can be told
    const second: ReturnType<typeof reader.read> = reader.read();
    const next = await Promise.race([second, new Promise<null>((resolve) => setImmediate(() => resolve(null)))]);
    if (next?.done) {
      if (!out.hasHeader("content-length")) out.setHeader("content-length", first.value.byteLength);
      out.end(first.value);
      return;
    }
    let chunk: Awaited<typeof second> = first;
    for (let following: typeof second | null = second; !chunk.done; following = null) {
      if (!out.write(chunk.value)) {
        await new Promise<void>((resolve) => {
          const go = () => { out.off("drain", go).off("close", go); resolve(); };
          out.on("drain", go).on("close", go);
        });
      }
      chunk = await (following ?? reader.read());
    }
    out.end();
  } catch (error) {
    out.destroy(error as Error); // so that the client sees that something is missing
  }
}

