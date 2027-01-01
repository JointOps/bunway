import net from "net";

/** Send a GET with the path exactly as written, which fetch() would normalise. Returns the raw reply. */
export function rawRequest(port: number, path: string, headers = "Connection: close\r\n"): Promise<string> {
  return new Promise((resolve) => {
    let out = "";
    const socket = net.connect(port, "127.0.0.1", () => socket.write(`GET ${path} HTTP/1.1\r\nHost: x\r\n${headers}\r\n`));
    const finish = () => {
      socket.destroy();
      resolve(out);
    };
    socket.on("data", (chunk) => {
      out += chunk;
      if (!headers.includes("close") && out.includes("\r\n\r\n")) finish();
    });
    socket.on("close", finish);
    socket.on("error", finish);
  });
}
