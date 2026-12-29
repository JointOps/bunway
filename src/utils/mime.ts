import { extname } from "path";

/**
 * MIME type mappings for common file extensions.
 * Text-based formats include charset=utf-8 for proper encoding.
 */
export const MIME_TYPES: Record<string, string> = {
  // HTML/Text
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",

  // JavaScript
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",

  // Data formats
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",

  // Images
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".avif": "image/avif",

  // Fonts
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".eot": "application/vnd.ms-fontobject",

  // Documents
  ".pdf": "application/pdf",

  // Archives
  ".zip": "application/zip",
  ".gz": "application/gzip",
  ".tar": "application/x-tar",

  // Audio
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",

  // Video
  ".mp4": "video/mp4",
  ".webm": "video/webm",

  // WebAssembly
  ".wasm": "application/wasm",

  // Others
  ".text": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".conf": "text/plain; charset=utf-8",
  ".ini": "text/plain; charset=utf-8",
  ".cjs": "application/node",
  ".csv": "text/csv; charset=utf-8",
  ".yaml": "text/yaml; charset=utf-8",
  ".yml": "text/yaml; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".jsonld": "application/ld+json",
  ".rtf": "application/rtf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".mov": "video/quicktime",
  ".avi": "video/x-msvideo",
  ".flac": "audio/x-flac",
  ".aac": "audio/aac",
  ".m4a": "audio/mp4",
  ".m4v": "video/x-m4v",
  ".mkv": "video/x-matroska",
  ".apng": "image/apng",
  ".bmp": "image/bmp",
  ".tiff": "image/tiff",
  ".tif": "image/tiff",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".ics": "text/calendar; charset=utf-8",
  ".vtt": "text/vtt; charset=utf-8",
  ".srt": "application/x-subrip",
  ".epub": "application/epub+zip",
  ".7z": "application/x-7z-compressed",
  ".rar": "application/vnd.rar",
  ".bz2": "application/x-bzip2",
  ".jsx": "text/jsx; charset=utf-8",
  ".sh": "application/x-sh",
  ".sql": "application/sql",
  ".toml": "application/toml",
  ".xhtml": "application/xhtml+xml",
  ".rss": "application/rss+xml",
  ".atom": "application/atom+xml",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".m3u8": "application/vnd.apple.mpegurl",
  ".mpd": "application/dash+xml",
  ".weba": "audio/webm",
  ".opus": "audio/ogg",
  ".oga": "audio/ogg",
  ".ogv": "video/ogg",
  ".3gp": "video/3gpp",
  ".dmg": "application/x-apple-diskimage",
  ".iso": "application/x-iso9660-image",
  ".apk": "application/vnd.android.package-archive",
  ".jar": "application/java-archive",
};

/**
 * Get the MIME type for a file based on its extension.
 * @param filePath - The file path or filename
 * @returns The MIME type string, defaults to "application/octet-stream"
 */
export function getMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || "application/octet-stream";
}

/**
 * Get the MIME type without charset suffix (for Content-Type comparison).
 * @param filePath - The file path or filename
 * @returns The base MIME type without charset
 */
export function getBaseMimeType(filePath: string): string {
  const mimeType = getMimeType(filePath);
  return mimeType.split(";")[0]!.trim();
}
