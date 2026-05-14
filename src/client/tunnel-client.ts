/**
 * tunnel.io CLIENT ENGINE
 * - Auto-reconnect with exponential backoff
 * - HTTP reverse-proxy client (server asks us to proxy a request)
 * - TCP bridge (publisher: open local TCP when server asks; consumer: expose local listener)
 * - Graceful shutdown, backpressure aware
 */
import { io, Socket as ClientSocket } from "socket.io-client";
import { request as httpRequest, IncomingMessage } from "node:http";
import { connect as netConnect, createServer, Server as NetServer, Socket as NetSocket } from "node:net";
import { Logger } from "../shared/logger";
import type {
  HttpRequestPayload,
  HttpResponseHeadersPayload,
  HttpChunkPayload,
  TcpOpenPayload,
  TcpDataPayload,
  TcpClosePayload,
  AuthSuccessPayload,
} from "../shared/types";

interface TunnelClientOptions {
  server: string;
  accessKey?: string;
  jwt?: string;
  httpPorts: number[];
  tcpPorts: number[];
  verbose: boolean;
  isConsumer?: boolean;
  consumerTarget?: string; // subdomain to consume
  consumerLocalPort?: number;
}

export class TunnelClient {
  private socket: ClientSocket | null = null;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private reconnectDelay = 1000;
  private activeHttp = new Map<string, IncomingMessage>(); // requestId → proxy req
  private activeTcp = new Map<string, NetSocket>();      // channelId → local socket
  private tcpServers: NetServer[] = [];
  private consumerServer?: NetServer;
  private logger: Logger;
  private shuttingDown = false;

  constructor(private opts: TunnelClientOptions) {
    this.logger = new Logger(opts.verbose ? "debug" : "info");
  }

  async start(): Promise<void> {
    this.connect();

    process.on("SIGINT", () => this.stop());
    process.on("SIGTERM", () => this.stop());

    // Keep process alive
    await new Promise(() => {});
  }

  private connect(): void {
    if (this.shuttingDown) return;

    const url = `wss://${this.opts.server}`;
    this.logger.info("Connecting to", url);

    this.socket = io(url, {
      transports: ["websocket"],
      auth: {
        accessKey: this.opts.accessKey,
        token: this.opts.jwt,
      },
      reconnection: false, // We handle manually for full control
    });

    this.socket.on("connect", () => {
      this.logger.info("Connected — authenticating");
      this.reconnectDelay = 1000; // Reset backoff
      this.registerTunnels();
      if (this.opts.isConsumer && this.opts.consumerTarget) {
        this.startConsumerListener();
      }
    });

    this.socket.on("auth:success", (data: AuthSuccessPayload) => {
      this.logger.debug("Authenticated — JWT received");
      // Could persist JWT here if we wanted seamless reconnects
    });

    this.socket.on("disconnect", (reason) => {
      this.logger.warn("Disconnected:", reason);
      this.scheduleReconnect();
    });

    this.socket.on("connect_error", (err) => {
      this.logger.error("Connection error:", err.message);
      this.scheduleReconnect();
    });

    // ─── HTTP proxy events ───
    this.socket.on("http:request", (data: HttpRequestPayload) => {
      this.handleHttpRequest(data);
    });

    this.socket.on("http:abort", (data: { requestId: string }) => {
      const req = this.activeHttp.get(data.requestId);
      if (req) {
        req.destroy();
        this.activeHttp.delete(data.requestId);
      }
    });

    // ─── TCP publisher events ───
    this.socket.on("tcp:open", (data: TcpOpenPayload) => {
      this.handleTcpOpen(data.channelId, data.port);
    });

    this.socket.on("tcp:data", (data: TcpDataPayload) => {
      const sock = this.activeTcp.get(data.channelId);
      if (sock) {
        sock.write(Buffer.from(data.data));
      }
    });

    this.socket.on("tcp:close", (data: TcpClosePayload) => {
      const sock = this.activeTcp.get(data.channelId);
      if (sock) {
        sock.end();
        this.activeTcp.delete(data.channelId);
      }
    });
  }

  private registerTunnels(): void {
    if (!this.socket) return;

    for (const port of this.opts.httpPorts) {
      const subdomain = `${port}.${this.opts.server}`;
      this.socket.emit("tunnel:register", { type: "http", subdomain, port }, (res: any) => {
        if (res?.error) {
          this.logger.error(`HTTP tunnel ${subdomain} failed:`, res.error);
        } else {
          this.logger.info(`HTTP tunnel active: https://${subdomain} → localhost:${port}`);
        }
      });
    }

    for (const port of this.opts.tcpPorts) {
      const subdomain = `tcp-${port}.${this.opts.server}`;
      this.socket.emit("tunnel:register", { type: "tcp", subdomain, port }, (res: any) => {
        if (res?.error) {
          this.logger.error(`TCP tunnel ${subdomain} failed:`, res.error);
        } else {
          this.logger.info(`TCP tunnel active: ${subdomain} → localhost:${port}`);
        }
      });
    }
  }

  // ───────────────────────────────────────────────
  // HTTP Proxy Client
  // ───────────────────────────────────────────────
  private handleHttpRequest(data: HttpRequestPayload): void {
    if (!this.socket) return;

    const options = {
      hostname: "localhost",
      port: data.port,
      path: data.path,
      method: data.method,
      headers: { ...data.headers, host: `localhost:${data.port}` },
    };

    try {
      const proxyReq = httpRequest(options, (proxyRes: IncomingMessage) => {
        const headers: Record<string, string | string[]> = {};
        for (const [k, v] of Object.entries(proxyRes.headers)) {
          if (v !== undefined) headers[k] = v;
        }

        this.socket!.emit("http:response", {
          requestId: data.requestId,
          status: proxyRes.statusCode || 200,
          headers,
        } as HttpResponseHeadersPayload);

        proxyRes.on("data", (chunk: Buffer) => {
          this.socket!.emit("http:chunk", {
            requestId: data.requestId,
            chunk,
            isLast: false,
          } as HttpChunkPayload);
        });

        proxyRes.on("end", () => {
          this.socket!.emit("http:chunk", {
            requestId: data.requestId,
            chunk: Buffer.alloc(0),
            isLast: true,
          } as HttpChunkPayload);
          this.activeHttp.delete(data.requestId);
        });

        proxyRes.on("error", (err) => {
          this.socket!.emit("http:error", { requestId: data.requestId, message: err.message });
          this.activeHttp.delete(data.requestId);
        });
      });

      proxyReq.on("error", (err) => {
        this.socket!.emit("http:error", { requestId: data.requestId, message: err.message });
        this.activeHttp.delete(data.requestId);
      });

      if (data.body && data.body.byteLength > 0) {
        proxyReq.write(Buffer.from(data.body));
      }
      proxyReq.end();
      this.activeHttp.set(data.requestId, proxyReq);
    } catch (err: any) {
      this.socket.emit("http:error", { requestId: data.requestId, message: err.message });
    }
  }

  // ───────────────────────────────────────────────
  // TCP Publisher Bridge
  // ───────────────────────────────────────────────
  private handleTcpOpen(channelId: string, port: number): void {
    if (!this.socket) return;

    const local = netConnect(port, "localhost", () => {
      this.activeTcp.set(channelId, local);
      this.logger.debug("TCP local connected", channelId, "port", port);
    });

    local.on("data", (data: Buffer) => {
      this.socket!.emit("tcp:data", { channelId, data } as TcpDataPayload);
    });

    local.on("close", () => {
      this.activeTcp.delete(channelId);
      this.socket!.emit("tcp:close", { channelId } as TcpClosePayload);
    });

    local.on("error", (err) => {
      this.logger.error("TCP local error:", err.message);
      this.activeTcp.delete(channelId);
      this.socket!.emit("tcp:close", { channelId, reason: err.message } as TcpClosePayload);
    });
  }

  // ───────────────────────────────────────────────
  // TCP Consumer Listener
  // ───────────────────────────────────────────────
  private startConsumerListener(): void {
    const target = this.opts.consumerTarget!;
    const localPort = this.opts.consumerLocalPort || 0; // 0 = auto-assign

    const server = createServer((localSock) => {
      if (!this.socket || !this.socket.connected) {
        localSock.destroy();
        return;
      }

      // Ask server to open a channel to the target tunnel
      this.socket.emit("tcp:open", { tunnelSubdomain: target }, (res: any) => {
        if (res?.error) {
          this.logger.error("Failed to open TCP channel:", res.error);
          localSock.destroy();
          return;
        }

        const channelId = res.channelId;
        this.logger.info("TCP consumer channel opened", channelId);

        localSock.on("data", (data: Buffer) => {
          this.socket!.emit("tcp:data", { channelId, data });
        });

        localSock.on("close", () => {
          this.socket!.emit("tcp:close", { channelId });
        });

        localSock.on("error", () => {
          this.socket!.emit("tcp:close", { channelId });
        });

        // Store reverse mapping so server->client data can route here
        this.activeTcp.set(channelId, localSock);
      });
    });

    server.listen(localPort, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : localPort;
      this.logger.info(`TCP consumer listening on 127.0.0.1:${port} → ${target}`);
    });

    this.consumerServer = server;
  }

  // ───────────────────────────────────────────────
  // Lifecycle
  // ───────────────────────────────────────────────
  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.shuttingDown) return;
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, 30000);
    this.logger.info(`Reconnecting in ${this.reconnectDelay}ms...`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connect();
    }, this.reconnectDelay);
  }

  stop(): void {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    this.logger.info("Shutting down...");

    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);

    for (const [id, req] of this.activeHttp) {
      req.destroy();
    }
    this.activeHttp.clear();

    for (const [id, sock] of this.activeTcp) {
      sock.destroy();
    }
    this.activeTcp.clear();

    for (const s of this.tcpServers) s.close();
    this.consumerServer?.close();

    this.socket?.disconnect();
    this.socket?.close();

    console.log("tio stopped gracefully");
    process.exit(0);
  }
}
