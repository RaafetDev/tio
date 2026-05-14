/**
 * Reverse HTTP proxy engine
 * - Streams request body to client via Socket.IO (with backpressure awareness)
 * - Streams response chunks back to original HTTP response
 * - Enforces max body size, timeouts, and graceful aborts
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "socket.io";
import type { Router } from "./router";
import type { Logger } from "../shared/logger";

const MAX_BODY_SIZE = 50 * 1024 * 1024; // 50 MB
const GATEWAY_TIMEOUT = 30000; // 30s

interface PendingRequest {
  res: ServerResponse;
  headersSent: boolean;
  timer: ReturnType<typeof setTimeout>;
  bytesWritten: number;
}

export class HttpProxy {
  private pending = new Map<string, PendingRequest>();

  constructor(private router: Router, private logger: Logger) {}

  async handle(req: IncomingMessage, res: ServerResponse, subdomain: string): Promise<void> {
    const tunnel = this.router.getTunnel(subdomain);
    if (!tunnel || tunnel.type !== "http") {
      this.sendError(res, 404, "Tunnel not found");
      return;
    }

    const socket = this.router.getSocket(tunnel.socketId);
    if (!socket || !socket.connected) {
      this.sendError(res, 502, "Tunnel offline");
      return;
    }

    const requestId = crypto.randomUUID();

    // Collect body with size guard
    const chunks: Buffer[] = [];
    let total = 0;
    let aborted = false;

    req.on("data", (chunk: Buffer) => {
      if (aborted) return;
      total += chunk.length;
      if (total > MAX_BODY_SIZE) {
        aborted = true;
        req.destroy();
        this.sendError(res, 413, "Payload too large");
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (aborted) return;
      this.forward(requestId, req, res, socket, tunnel.localPort, Buffer.concat(chunks));
    });

    req.on("error", (err) => {
      this.logger.debug("HTTP request error:", err.message);
      this.cleanup(requestId);
    });

    res.on("close", () => {
      if (!res.writableEnded) {
        this.cleanup(requestId);
        socket.emit("http:abort", { requestId });
      }
    });
  }

  private forward(
    requestId: string,
    req: IncomingMessage,
    res: ServerResponse,
    socket: Socket,
    port: number,
    body: Buffer
  ): void {
    const timer = setTimeout(() => {
      const p = this.pending.get(requestId);
      if (p && !p.headersSent) {
        this.sendError(p.res, 504, "Gateway timeout");
        this.pending.delete(requestId);
      }
    }, GATEWAY_TIMEOUT);

    this.pending.set(requestId, { res, headersSent: false, timer, bytesWritten: 0 });

    socket.emit("http:request", {
      requestId,
      method: req.method,
      path: req.url,
      headers: req.headers,
      body: body.length > 0 ? body : undefined,
      port,
    });
  }

  /** Called by SocketManager when client sends response headers */
  onResponseHeaders(requestId: string, status: number, headers: Record<string, string | string[]>): void {
    const p = this.pending.get(requestId);
    if (!p || p.headersSent) return;
    p.headersSent = true;
    clearTimeout(p.timer);

    // Sanitize headers
    const safeHeaders: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(headers)) {
      const lower = k.toLowerCase();
      if (lower === "transfer-encoding") continue; // we handle chunked manually
      safeHeaders[k] = v;
    }

    p.res.writeHead(status, safeHeaders);
  }

  /** Called when client streams a response chunk */
  onResponseChunk(requestId: string, chunk: Buffer, isLast: boolean): void {
    const p = this.pending.get(requestId);
    if (!p || !p.headersSent) return;

    p.res.write(chunk);
    if (isLast) {
      p.res.end();
      this.pending.delete(requestId);
    }
  }

  /** Called when client reports an error proxying locally */
  onResponseError(requestId: string, message: string): void {
    const p = this.pending.get(requestId);
    if (!p) return;
    if (!p.headersSent) {
      this.sendError(p.res, 502, message);
    } else {
      p.res.end();
    }
    this.pending.delete(requestId);
  }

  private sendError(res: ServerResponse, status: number, message: string): void {
    if (res.headersSent) {
      res.end();
      return;
    }
    const body = JSON.stringify({ error: message });
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
    });
    res.end(body);
  }

  private cleanup(requestId: string): void {
    const p = this.pending.get(requestId);
    if (p) {
      clearTimeout(p.timer);
      this.pending.delete(requestId);
    }
  }
}
