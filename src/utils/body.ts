import { brotliDecompress, gunzip, inflate, type InputType, type ZlibOptions } from "node:zlib";

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });

type Decompress = (data: InputType, options: ZlibOptions, callback: (err: Error | null, result: Buffer) => void) => void;

const DECOMPRESS: Record<string, Decompress> = { gzip: gunzip, "x-gzip": gunzip, deflate: inflate, br: brotliDecompress };

/** Undo Content-Encoding. `limit` applies to the size afterwards: a few KB can hold gigabytes. */
export function decompress(raw: Uint8Array, encoding: string | undefined, limit: number, allowed = true): Uint8Array | Promise<Uint8Array> {
  const name = encoding?.trim().toLowerCase() || "identity";
  if (name === "identity") return raw;
  const method = Object.hasOwn(DECOMPRESS, name) ? DECOMPRESS[name]! : undefined;
  if (!method || !allowed) throw fail(415, `Unsupported content encoding "${name}"`);
  const maxOutputLength = Number.isFinite(limit) ? Math.max(1, limit) : undefined;
  return new Promise((resolve, reject) => {
    method(raw, maxOutputLength === undefined ? {} : { maxOutputLength }, (err, result) => {
      if (!err) resolve(result);
      else if ((err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") reject(fail(413, "Payload Too Large"));
      else reject(fail(400, "Invalid compressed body"));
    });
  });
}

/** The charset a Content-Type names, in lower case. */
export function charsetOf(contentType: string | undefined): string | undefined {
  if (!contentType?.includes(";")) return undefined;
  return /;\s*charset\s*=\s*"?([^\s;"]+)/i.exec(contentType)?.[1]?.toLowerCase();
}

const decoders = new Map<string, TextDecoder>([["utf-8", new TextDecoder()]]);

export function decodeText(bytes: Uint8Array, charset = "utf-8"): string {
  let decoder = decoders.get(charset);
  if (!decoder) {
    try {
      decoder = new TextDecoder(charset as Bun.Encoding);
    } catch {
      throw fail(415, `Unsupported charset "${charset}"`);
    }
    // By the decoder's own name, so that clients cannot fill the map with aliases
    if (decoder.encoding === charset) decoders.set(charset, decoder);
  }
  return decoder.decode(bytes);
}
