#!/usr/bin/env bun
/**
 * tunnel.io SERVER
 * Single-port HTTP server + Socket.IO upgrade
 * Render free tier: one public port, infinite tunnels via WebSocket multiplexing
 */
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

// ─── CRASH GUARD ───
// Catch any top-level errors and print them before exiting
process.on("uncaughtException", (err) => {
  console.error("[FATAL] Uncaught exception:", err);
  process.exit(1);
});
process.on("unhandledRejection", (reason) => {
  console.error("[FATAL] Unhandled rejection:", reason);
  process.exit(1);
});

// Dynamically import socket.io so we can catch import errors
let Server: typeof import("socket.io").Server;
try {
  const socketio = await import("socket.io");
  Server = socketio.Server;
} catch (err: any) {
  console.error("[FATAL] Failed to import socket.io:", err.message);
  process.exit(1);
}

import { loadConfig } from "./config";
import { AuthManager } from "./auth";
import { Router } from "./router";
import { HttpProxy } from "./http-proxy";
import { TcpRelay } from "./tcp-relay";
import { RateLimiter } from "./rate-limiter";
import { SocketManager } from "./socket-manager";
import { Logger } from "../shared/logger";

const config = loadConfig();
const logger = new Logger(config.logLevel);

logger.info("[tunnel.io] Starting server...");
logger.info(`[tunnel.io] PORT=${config.port}, DOMAIN=${config.domain}`);

const auth = new AuthManager(config);
const router = new Router();
const httpProxy = new HttpProxy(router, logger);
const tcpRelay = new TcpRelay(router, logger);
const rateLimiter = new RateLimiter(100, 200);

// Resolve public directory: bundled file is at /app/server.js, public is at /app/public
const PUBLIC_DIR = resolve(process.cwd(), "public");

// ─── HTTP Server ───
const httpServer = createServer(async (req, res) => {
  try {
    const host = (req.headers.host || "").toLowerCase();
    const url = new URL(req.url || "/", `http://${host}`);

    // 1. Health & status API
    if (url.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        status: "ok",
        connections: router.listTunnels().length,
        tunnels: router.count(),
        uptime: process.uptime(),
      }));
      return;
    }

    if (url.pathname === "/api/status") {
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": `https://${config.domain}`,
      });
      res.end(JSON.stringify({
        domain: config.domain,
        tunnels: router.listTunnels().map((t) => ({
          subdomain: t.subdomain,
          type: t.type,
          port: t.localPort,
        })),
      }));
      return;
    }

    // 2. Static homepage for root domain
    const isRoot = host === config.domain || host === `www.${config.domain}` || host === `www.${config.domain}:${config.port}`;
    if (isRoot && url.pathname === "/") {
      try {
        const htmlPath = resolve(PUBLIC_DIR, "index.html");
        if (!existsSync(htmlPath)) {
          throw new Error("index.html not found");
        }
        const html = readFileSync(htmlPath, "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
      } catch (err: any) {
        logger.error("Failed to serve homepage:", err.message);
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end("Server misconfiguration: index.html missing");
      }
      return;
    }

    // 3. HTTP tunnel reverse proxy
    const subdomain = host.split(":")[0]; // strip port
    if (subdomain && subdomain !== config.domain && subdomain !== `www.${config.domain}`) {
      await httpProxy.handle(req, res, subdomain);
      return;
    }

    // 4. Fallback
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  } catch (err: any) {
    logger.error("HTTP handler error:", err.message);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("Internal server error");
    }
  }
});

// ─── Socket.IO ───
const io = new Server(httpServer, {
  cors: {
    origin: [`https://${config.domain}`, `http://localhost:*`, `https://localhost:*`],
    methods: ["GET", "POST"],
  },
  maxHttpBufferSize: 2 * 1024 * 1024, // 2 MB max per packet
  pingTimeout: 60000,
  pingInterval: 25000,
  transports: ["websocket"], // Force WebSocket for TCP binary perf
});

const socketManager = new SocketManager(
  io, auth, router, httpProxy, tcpRelay, rateLimiter, config, logger
);
socketManager.init();

// ─── Start ───
httpServer.listen(config.port, "0.0.0.0", () => {
  logger.info(`[tunnel.io] Server listening on 0.0.0.0:${config.port}`);
  logger.info(`[tunnel.io] Domain: ${config.domain}`);
  logger.info(`[tunnel.io] Max connections: ${config.maxConnections}`);
});

// Graceful shutdown
process.on("SIGTERM", () => {
  logger.info("SIGTERM received — closing server");
  io.close(() => {
    httpServer.close(() => process.exit(0));
  });
});
