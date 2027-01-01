import {
  brotliCompressSync, constants, createBrotliCompress, createDeflate, createGzip, deflateSync, gzipSync, type BrotliOptions, type ZlibOptions,
} from "node:zlib";
import { pipeline, Readable } from "node:stream";

export type Encoding = "br" | "gzip" | "deflate";

export interface Encoder {
  /** Compress all at once. */
  whole(body: Uint8Array, encoding: Encoding): Uint8Array;
  /** Compress what passes through. With `live`, every chunk is sent on without waiting for more. */
  stream(source: ReadableStream<Uint8Array>, encoding: Encoding, live: boolean): ReadableStream<Uint8Array>;
}

export function createEncoder(gzip: ZlibOptions, brotli: BrotliOptions): Encoder {
  return {
    whole: (body, encoding) =>
      encoding === "br" ? brotliCompressSync(body, brotli) : encoding === "gzip" ? gzipSync(body, gzip) : deflateSync(body, gzip),
    stream(source, encoding, live) {
      const encoder =
        encoding === "br"
          ? createBrotliCompress(live ? { ...brotli, flush: constants.BROTLI_OPERATION_FLUSH } : brotli)
          : (encoding === "gzip" ? createGzip : createDeflate)(live ? { ...gzip, flush: constants.Z_SYNC_FLUSH } : gzip);
      // Ends both sides when either fails, for example because the client has left
      pipeline(Readable.fromWeb(source as any), encoder, () => {});
      return Readable.toWeb(encoder) as unknown as ReadableStream<Uint8Array>;
    },
  };
}

/** The encodings a client accepts, best first. On a tie the order of `offered` decides. */
export function acceptedEncodings(header: string, offered: readonly Encoding[]): Encoding[] {
  const qualities = new Map<string, number>();
  for (const entry of header.toLowerCase().split(",")) {
    const [name = "", ...params] = entry.split(";").map((part) => part.trim());
    const quality = params.find((param) => param.startsWith("q="));
    if (name) qualities.set(name, quality === undefined ? 1 : Number(quality.slice(2)) || 0);
  }
  const qualityOf = (name: string) => qualities.get(name) ?? qualities.get("*") ?? 0;
  return offered.filter((name) => qualityOf(name) > 0).sort((a, b) => qualityOf(b) - qualityOf(a));
}
