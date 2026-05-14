/**
 * TCP-over-WebSocket multiplexing via Socket.IO rooms
 * Design: the server acts as a zero-copy switchboard.
 * - Publisher registers a TCP tunnel (local port)
 * - Consumer requests a channel → server assigns channelId
 * - Both sides join Socket.IO room `tcp:{channelId}`
 * - Binary data is relayed via `socket.to(room).emit()`
 * Server never buffers payload bytes — only coordinates.
 */
import type { Socket } from "socket.io";
import type { Router } from "./router";
import type { Logger } from "../shared/logger";

export class TcpRelay {
  private channels = new Map<string, {
    publisherSocketId: string;
    consumerSocketId?: string;
    port: number;
    createdAt: number;
  }>();

  constructor(private router: Router, private logger: Logger) {}

  /** Consumer calls this to open a channel to a TCP tunnel */
  async openChannel(socket: Socket, tunnelSubdomain: string): Promise<{ channelId: string } | { error: string }> {
    const tunnel = this.router.getTunnel(tunnelSubdomain);
    if (!tunnel || tunnel.type !== "tcp") {
      return { error: "Tunnel not found" };
    }

    const publisher = this.router.getSocket(tunnel.socketId);
    if (!publisher || !publisher.connected) {
      return { error: "Tunnel offline" };
    }

    const channelId = crypto.randomUUID();
    const room = `tcp:${channelId}`;

    this.channels.set(channelId, {
      publisherSocketId: tunnel.socketId,
      consumerSocketId: socket.id,
      port: tunnel.localPort,
      createdAt: Date.now(),
    });

    // Join both sides to the relay room
    socket.join(room);
    publisher.join(room);

    // Instruct publisher to open local TCP connection
    publisher.emit("tcp:open", { channelId, port: tunnel.localPort });

    this.logger.debug("TCP channel opened", channelId, "port", tunnel.localPort);
    return { channelId };
  }

  /** Called by either side to relay binary data */
  relayData(socket: Socket, channelId: string, data: Uint8Array): void {
    const room = `tcp:${channelId}`;
    // Emit to everyone in room except sender (zero-copy broadcast)
    socket.to(room).emit("tcp:data", { channelId, data });
  }

  /** Graceful channel teardown */
  closeChannel(socket: Socket, channelId: string, reason?: string): void {
    const room = `tcp:${channelId}`;
    const ch = this.channels.get(channelId);
    if (!ch) return;

    socket.to(room).emit("tcp:close", { channelId, reason });
    socket.leave(room);

    const otherId = socket.id === ch.publisherSocketId ? ch.consumerSocketId : ch.publisherSocketId;
    if (otherId) {
      const other = this.router.getSocket(otherId);
      other?.leave(room);
    }

    this.channels.delete(channelId);
    this.logger.debug("TCP channel closed", channelId, reason || "");
  }

  cleanupBySocket(socketId: string): void {
    for (const [cid, ch] of this.channels) {
      if (ch.publisherSocketId === socketId || ch.consumerSocketId === socketId) {
        const room = `tcp:${cid}`;
        const pub = this.router.getSocket(ch.publisherSocketId);
        const con = ch.consumerSocketId ? this.router.getSocket(ch.consumerSocketId) : undefined;
        pub?.to(room).emit("tcp:close", { channelId: cid, reason: "Peer disconnected" });
        pub?.leave(room);
        con?.leave(room);
        this.channels.delete(cid);
      }
    }
  }
}
