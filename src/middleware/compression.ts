import { constants, type BrotliOptions } from "node:zlib";
import type { Handler } from "../types";
import type { BunRequest } from "../core/request";
import type { BunResponse } from "../core/response";
import { acceptedEncodings, createEncoder, type Encoding } from "../utils/compress";
import { warnUnknownOptions } from "../utils/options";
import { toBytes } from "../utils/size";

export interface CompressionOptions {
  /** From 0, no compression, to 9, the smallest result. Default: 6. */
  level?: number;
  /** Bytes, or text such as "1kb". Smaller answers are sent as they are. Default: 1024. */
  threshold?: number | string;
  /**
   * Whether to compress an answer. A function with two parameters gets the request and the
   * response, one with a single parameter the content type.
   */
  filter?: ((req: BunRequest, res: BunResponse) => boolean) | ((contentType: string) => boolean);
  /** Options for Brotli, such as `{ quality: 5 }` or those of node:zlib, or false to leave it out. */
  brotli?: false | (BrotliOptions & { quality?: number });
  /** Encoding for clients that send no Accept-Encoding. Default: none. */
  enforceEncoding?: Encoding | "identity";
  chunkSize?: number;
  memLevel?: number;
  strategy?: number;
  windowBits?: number;
}

const COMPRESSIBLE = /^(?!text\/event-stream)(?:text\/|application\/(?:json|javascript|xml|manifest|wasm|graphql|x-javascript|x-ndjson)|image\/(?:svg|bmp|x-icon)|font\/(?:ttf|otf)|[^;]+\+(?:json|xml|text))/i;

const isCompressible = (contentType: string) => COMPRESSIBLE.test(contentType);

function createCompression(options: CompressionOptions = {}): Handler {
  warnUnknownOptions("compression", options, {
    level: 1, threshold: 1, filter: 1, brotli: 1, enforceEncoding: 1, chunkSize: 1, memLevel: 1, strategy: 1, windowBits: 1,
  });
  const { level = 6, filter, brotli, enforceEncoding, chunkSize, memLevel, strategy, windowBits } = options;
  const threshold = toBytes(options.threshold ?? 1024, 1024);
  const { quality, ...brotliOptions } = brotli || {};
  const encoder = createEncoder(
    { level, chunkSize, memLevel, strategy, windowBits },
    // The default of zlib, 11, is meant for files that are compressed once
    { ...brotliOptions, params: { [constants.BROTLI_PARAM_QUALITY]: quality ?? 4, ...brotliOptions.params } }
  );
  const offered: Encoding[] = brotli === false ? ["gzip", "deflate"] : ["br", "gzip", "deflate"];

  return (req, res, next) => {
    res._compression ??= {
      threshold,
      encoder,
      encodings: acceptedEncodings(req.get("accept-encoding") || enforceEncoding || "", offered),
      wants: () => {
        const type = res.get("content-type") ?? "";
        if (!filter) return isCompressible(type);
        return filter.length >= 2 ? (filter as (req: BunRequest, res: BunResponse) => boolean)(req, res) : (filter as (type: string) => boolean)(type);
      },
    };
    next();
  };
}

export const compression = Object.assign(createCompression, {
  /** The default: compress text, JSON, SVG and the like. */
  filter: (_req: BunRequest, res: BunResponse): boolean => isCompressible(res.get("content-type") ?? ""),
});
