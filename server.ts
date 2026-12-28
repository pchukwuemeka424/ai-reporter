import { createServer, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import next from "next";
import { loadEnvConfig } from "@next/env";
import { WebSocket, WebSocketServer } from "ws";

const args = process.argv.slice(2);
function arg(names: string[]): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    for (const name of names) {
      if (args[i] === name) return args[i + 1];
      if (args[i].startsWith(`${name}=`)) return args[i].slice(name.length + 1);
    }
  }
  return undefined;
}

const dev = args.includes("--dev") || (process.env.NODE_ENV !== "production" && !args.includes("--production"));
(process.env as Record<string, string | undefined>).NODE_ENV = dev ? "development" : "production";
loadEnvConfig(process.cwd(), dev);

const port = Number(arg(["-p", "--port"]) || process.env.PORT || 3000);
const hostname =
  arg(["-H", "--hostname"]) ||
  (process.env.HOSTNAME === "0.0.0.0" || process.env.HOSTNAME === "127.0.0.1" ? process.env.HOSTNAME : undefined) ||
  "0.0.0.0";

function allowedOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (process.env.APP_URL && parsed.origin === new URL(process.env.APP_URL).origin) return true;
    const host = req.headers.host;
    return Boolean(host && parsed.host.toLowerCase() === host!.toLowerCase());
  } catch {
    return false;
  }
}

async function main() {
  const app = next({ dev, hostname, port });
  await app.prepare();
  const handle = app.getRequestHandler();
  const upgrade = app.getUpgradeHandler();

  const { getRedis } = await import("./src/lib/redis/client");
  const { connectDatabase } = await import("./src/lib/database/connection");
  const { Client } = await import("./src/models/Client");
  const { LIVE_CHANNEL } = await import("./src/lib/live/types");
  const mongoose = (await import("mongoose")).default;

  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const clients = new Map<WebSocket, { clientId: string; alive: boolean }>();

  const subscriber = getRedis().duplicate();
  subscriber.on("error", (error) => console.error("Live updates Redis error:", error.message));
  void subscriber.subscribe(LIVE_CHANNEL).catch((error) => console.error("Live subscription failed:", error));
  subscriber.on("message", (_channel, raw) => {
    let message: { type: string; clientId?: string; model?: string; event?: { clientId?: string } };
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    const owner = message.type === "agent" ? message.event?.clientId : message.clientId;
    for (const [socket, info] of clients) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      if (owner && owner !== info.clientId && message.model !== "Client") continue;
      if (socket.bufferedAmount > 2_000_000) {
        socket.terminate();
        continue;
      }
      socket.send(raw);
    }
  });

  // Next.js registers its own upgrade listener on the first HTTP request.
  // Use a single dispatcher so /api/live and development hot reload coexist.
  let nextUpgrade: ((req: IncomingMessage, socket: Duplex, head: Buffer) => unknown) | undefined;
  const captureNextUpgrades = () => {
    for (const listener of server.listeners("upgrade")) {
      if (listener === onUpgrade) continue;
      const handler = listener as (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
      server.removeListener("upgrade", handler);
      nextUpgrade = handler;
    }
  };

  const server = createServer((req, res) => {
    const request = handle(req, res);
    captureNextUpgrades();
    void request.catch((error) => {
      console.error(error);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end("Internal server error");
      }
    });
  });

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    captureNextUpgrades();
    let url: URL;
    try {
      url = new URL(req.url || "/", "http://localhost");
    } catch {
      socket.destroy();
      return;
    }
    if (url.pathname !== "/api/live") {
      void Promise.resolve((nextUpgrade ?? upgrade)(req, socket, head)).catch(() => socket.destroy());
      return;
    }
    const reject = (status: string) => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    if (!allowedOrigin(req)) {
      reject("403 Forbidden");
      return;
    }
    const clientId = url.searchParams.get("clientId") || "";
    if (!mongoose.isValidObjectId(clientId)) {
      reject("400 Bad Request");
      return;
    }
    void (async () => {
      await connectDatabase();
      if (!(await Client.exists({ _id: clientId }))) {
        reject("404 Not Found");
        return;
      }
      if (socket.destroyed) return;
      wss.handleUpgrade(req, socket, head, (ws) => {
        clients.set(ws, { clientId, alive: true });
        ws.on("pong", () => {
          const info = clients.get(ws);
          if (info) info.alive = true;
        });
        ws.on("message", () => {
          // The live connection is read-only.
        });
        ws.on("close", () => clients.delete(ws));
        ws.on("error", () => clients.delete(ws));
        ws.send(JSON.stringify({ type: "ready" }));
      });
    })().catch((error) => {
      console.error("Live WebSocket connection failed:", error);
      reject("503 Service Unavailable");
    });
  };
  server.on("upgrade", onUpgrade);

  const heartbeat = setInterval(() => {
    for (const [socket, info] of clients) {
      if (!info.alive) {
        socket.terminate();
        clients.delete(socket);
        continue;
      }
      info.alive = false;
      socket.ping();
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "ping" }));
    }
  }, 25_000);

  server.listen(port, hostname, () => {
    console.log(`> AI Risk Desk ready on http://${hostname}:${port}`);
  });

  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    clearInterval(heartbeat);
    for (const socket of clients.keys()) socket.terminate();
    subscriber.disconnect();
    server.close();
    setTimeout(() => process.exit(0), 3000).unref();
    void app.close().finally(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
