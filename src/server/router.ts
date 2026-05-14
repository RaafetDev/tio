/**
 * Subdomain routing table + socket registry
 * Thread-safe within single Bun event loop (no locks needed)
 */
import type { TunnelRecord } from "../shared/types";
import type { Socket } from "socket.io";

export class Router {
  private tunnels = new Map<string, TunnelRecord>(); // subdomain → tunnel
  private sockets = new Map<string, Socket>();       // socketId → socket
  private tunnelsBySocket = new Map<string, Set<string>>(); // socketId → subdomains

  register(tunnel: TunnelRecord): void {
    this.tunnels.set(tunnel.subdomain, tunnel);
    if (!this.tunnelsBySocket.has(tunnel.socketId)) {
      this.tunnelsBySocket.set(tunnel.socketId, new Set());
    }
    this.tunnelsBySocket.get(tunnel.socketId)!.add(tunnel.subdomain);
  }

  unregisterBySocket(socketId: string): TunnelRecord[] {
    const removed: TunnelRecord[] = [];
    const subs = this.tunnelsBySocket.get(socketId);
    if (subs) {
      for (const sub of subs) {
        const t = this.tunnels.get(sub);
        if (t) removed.push(t);
        this.tunnels.delete(sub);
      }
      this.tunnelsBySocket.delete(socketId);
    }
    return removed;
  }

  getTunnel(subdomain: string): TunnelRecord | undefined {
    return this.tunnels.get(subdomain);
  }

  getSocket(socketId: string): Socket | undefined {
    return this.sockets.get(socketId);
  }

  setSocket(socketId: string, socket: Socket): void {
    this.sockets.set(socketId, socket);
  }

  removeSocket(socketId: string): void {
    this.sockets.delete(socketId);
  }

  listTunnels(): TunnelRecord[] {
    return Array.from(this.tunnels.values());
  }

  count(): number {
    return this.tunnels.size;
  }
}
