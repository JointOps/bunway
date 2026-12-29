import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { Server as BunServer } from "bun";

type Handle = (request: Request, server: BunServer<unknown>) => Promise<Response>;

function toRequest(message: IncomingMessage, signal: AbortSignal): Request {
  const headers = new Headers();
  for (let i = 0; i < message.rawHeaders.length; i += 2) {
    if (!message.rawHeaders[i]!.startsWith(":")) headers.append(message.rawHeaders[i]!, message.rawHeaders[i + 1]!);
  }
  const host = message.headers.host ?? (message.headers[":authority"] as string | undefined) ?? "localhost";
  if (/[\s/\\?#@]/.test(host)) throw new TypeError("Invalid Host header");
  const scheme = "encrypted" in message.socket && message.socket.encrypted ? "https" : "http";
  const url = message.url?.startsWith("/") ? `${scheme}://${host}${message.url}` : message.url === "*" ? `${scheme}://${host}/*` : message.url!;

  const hasBody = message.headers["content-length"] !== undefined || message.headers["transfer-encoding"] !== undefined;
  return new Request(url, {
    method: message.method,
    headers,
    signal,
    ...(hasBody && message.method !== "GET" && message.method !== "HEAD" ? { body: Readable.toWeb(message) as any, duplex: "half" } : {}),
  } as RequestInit);
}

/** Answer a request of node:http, for programs that create the server themselves. */
export async function handleNodeRequest(handle: Handle, message: IncomingMessage, out: ServerResponse): Promise<void> {
  const gone = new AbortController();
  out.on("close", () => { if (!out.writableFinished) gone.abort(); });

  let request: Request;
  try {
    request = toRequest(message, gone.signal);
  } catch {
    out.writeHead(400, { "content-type": "text/plain; charset=utf-8", connection: "close" }).end("Bad Request");
    return;
  }

  const { remoteAddress: address = "", remotePort: port = 0, remoteFamily: family = "IPv4" } = message.socket;
  const response = await handle(request, {
    requestIP: () => (address ? { address, port, family } : null),
    timeout: (_request: Request, seconds: number) => void message.socket.setTimeout(seconds * 1000),
  } as unknown as BunServer<unknown>);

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
  gone.signal.addEventListener("abort", () => void reader.cancel().catch(() => {}), { once: true });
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

