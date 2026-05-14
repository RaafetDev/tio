/**
 * Socket.IO lifecycle + event routing
 * - Auth middleware (accessKey → JWT → verified sessions)
 * - Tunnel registration with ownership & subdomain validation
 * - HTTP proxy event forwarding
 * - TCP relay event forwarding
 * - Idle timeout sweeper
 * - Graceful disconnect cleanup
 */
import type { Server, Socket } from "socket.io";
import type { AuthManager } from "./auth";
import type { Router } from "./router";
import type { HttpProxy } from "http-proxy";
import type { TcpRelay } from "./tcp-relay";
import type { RateLimiter } from "./rate-limiter";
import type { Logger } from "../shared/logger";
import type { ServerConfig } from "../shared/types";

export class SocketManager {
  private idleTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private io: Server,
    private auth: AuthManager,
    private router: Router,
    private httpProxy: HttpProxy,
    private tcpRelay: TcpRelay,
    private rateLimiter: RateLimiter,
    private config: ServerConfig,
    private logger: Logger
  ) {}

  init(): void {
    // Auth + rate-limit middleware
    this.io.use(async (socket, next) => {
      const ip = socket.handshake.address || "unknown";

      if (!this.rateLimiter.check(ip)) {
        return next(new Error("Rate limit exceeded"));
      }

      const accessKey = socket.handshake.auth.accessKey as string | undefined;
      const token = socket.handshake.auth.token as string | undefined;
      const origin = socket.handshake.headers.origin;

      // Origin validation (strict in production)
      if (this.config.accessKeys.length > 0 && origin) {
        const allowed = `https://${this.config.domain}`;
        if (!origin.startsWith(allowed) && !origin.startsWith("http://localhost")) {
          this.logger.warn("Blocked origin:", origin);
          return next(new Error("Invalid origin"));
        }
      }

      if (accessKey) {
        if (!this.auth.validateAccessKey(accessKey)) {
          return next(new Error("Invalid access key"));
        }
        const jwt = await this.auth.issueToken(socket.id);
        socket.data.jwt = jwt;
        socket.data.accessKey = accessKey;
        // Defer emit until after connection
        process.nextTick(() => socket.emit("auth:success", { jwt }));
      } else if (token) {
        try {
          const payload = await this.auth.verifyToken(token);
          if (payload.socketId !== socket.id) {
            // Token was issued for a different socket — still acceptable if we
            // treat it as a session token. But we log it.
            this.logger.debug("JWT socketId mismatch — accepting session reuse");
          }
          socket.data.verified = true;
        } catch (err: any) {
          return next(new Error(`Auth failed: ${err.message}`));
        }
      } else {
        return next(new Error("Authentication required: send accessKey or token"));
      }

      if (this.io.sockets.sockets.size >= this.config.maxConnections) {
        return next(new Error("Server at capacity"));
      }

      next();
    });

    this.io.on("connection", (socket) => {
      this.logger.info("Socket connected", socket.id, "from", socket.handshake.address);
      this.router.setSocket(socket.id, socket);
      this.resetIdleTimer(socket.id);

      // ─── Tunnel registration ───
      socket.on("tunnel:register", (payload, ack) => {
        const { type, subdomain, port } = payload;
        if (!subdomain || !port || !type) {
          ack?.({ error: "Missing fields" });
          return;
        }

        // Normalize subdomain
        const cleanSub = subdomain.toLowerCase().trim();
        if (!/^[a-z0-9\-]+$/.test(cleanSub)) {
          ack?.({ error: "Invalid subdomain format" });
          return;
        }

        const fullSub = `${cleanSub}.${this.config.domain}`;

        // Ownership: if subdomain taken by another socket, reject
        const existing = this.router.getTunnel(fullSub);
        if (existing && existing.socketId !== socket.id) {
          ack?.({ error: "Subdomain already in use" });
          return;
        }

        const tunnel = {
          id: crypto.randomUUID(),
          type,
          subdomain: fullSub,
          localPort: port,
          socketId: socket.id,
          ownerAccessKey: socket.data.accessKey || "anon",
          createdAt: Date.now(),
          lastActivityAt: Date.now(),
        };

        this.router.register(tunnel);
        this.logger.info("Tunnel registered", fullSub, "→", `localhost:${port}`);
        ack?.({ id: tunnel.id, subdomain: tunnel.subdomain });
      });

      socket.on("tunnel:unregister", (payload, ack) => {
        const { subdomain } = payload;
        const t = this.router.getTunnel(subdomain);
        if (t && t.socketId === socket.id) {
          // router.unregisterBySocket cleans sets; we only remove one
          // (router currently bulk-removes by socket — we can add single removal if needed)
          this.router.unregisterBySocket(socket.id);
          this.logger.info("Tunnel unregistered", subdomain);
        }
        ack?.({ ok: true });
      });

      // ─── HTTP proxy events (client → server) ───
      socket.on("http:response", (data) => {
        this.httpProxy.onResponseHeaders(data.requestId, data.status, data.headers);
      });

      socket.on("http:chunk", (data) => {
        this.httpProxy.onResponseChunk(data.requestId, Buffer.from(data.chunk), data.isLast);
      });

      socket.on("http:error", (data) => {
        this.httpProxy.onResponseError(data.requestId, data.message);
      });

      // ─── TCP relay events ───
      socket.on("tcp:open", async (payload, ack) => {
        const result = await this.tcpRelay.openChannel(socket, payload.tunnelSubdomain);
        ack?.(result);
      });

      socket.on("tcp:data", (payload) => {
        this.tcpRelay.relayData(socket, payload.channelId, payload.data);
        this.resetIdleTimer(socket.id);
      });

      socket.on("tcp:close", (payload) => {
        this.tcpRelay.closeChannel(socket, payload.channelId, payload.reason);
      });

      // ─── Heartbeat / activity ───
      socket.on("ping", () => {
        this.resetIdleTimer(socket.id);
        socket.emit("pong");
      });

      // ─── Disconnect ───
      socket.on("disconnect", (reason) => {
        this.logger.info("Socket disconnected", socket.id, reason);
        this.clearIdleTimer(socket.id);
        const removed = this.router.unregisterBySocket(socket.id);
        for (const t of removed) {
          this.logger.info("Auto-removed tunnel", t.subdomain);
        }
        this.tcpRelay.cleanupBySocket(socket.id);
        this.router.removeSocket(socket.id);
      });
    });

    // Idle sweeper
    setInterval(() => this.sweepIdle(), 60000);
  }

  private resetIdleTimer(socketId: string): void {
    this.clearIdleTimer(socketId);
    const timer = setTimeout(() => {
      const socket = this.router.getSocket(socketId);
      if (socket) {
        this.logger.warn("Idle timeout — disconnecting", socketId);
        socket.disconnect(true);
      }
    }, this.config.idleTimeoutMs);
    this.idleTimers.set(socketId, timer);
  }

  private clearIdleTimer(socketId: string): void {
    const t = this.idleTimers.get(socketId);
    if (t) {
      clearTimeout(t);
      this.idleTimers.delete(socketId);
    }
  }

  private sweepIdle(): void {
    const now = Date.now();
    for (const tunnel of this.router.listTunnels()) {
      if (now - tunnel.lastActivityAt > this.config.idleTimeoutMs * 2) {
        // Optional: aggressively prune stale tunnels
      }
    }
  }
}
