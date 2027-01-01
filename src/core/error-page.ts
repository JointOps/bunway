import { STATUS_CODES } from "node:http";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** The page Express sends for an error or an unknown path. */
export function errorPage(message: string): string {
  const text = message.replace(/[&<>"']/g, (char) => ESCAPES[char]!).replaceAll("\n", "<br>").replaceAll("  ", " &nbsp;");
  return `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Error</title>\n</head>\n<body>\n<pre>${text}</pre>\n</body>\n</html>\n`;
}

/** What that page says: the stack while developing, and nothing but the status in production. */
export function errorPageText(err: unknown, status: number, env: unknown): string {
  if (env === "production") return STATUS_CODES[status] ?? String(status);
  return err instanceof Error ? err.stack ?? err.message : String(err);
}
