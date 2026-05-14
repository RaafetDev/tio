/**
 * tunnel.io — Shared TypeScript definitions
 * Strict contracts between server and client to prevent runtime drift.
 */

export interface ServerConfig {
  port: number;
  domain: string;
  accessKeys: string[];
  jwtSecret: string;
  maxConnections: number;
  logLevel: "debug" | "info" | "warn" | "error";
  idleTimeoutMs: number;
}

export interface ClientConfigFile {
  server: string;
  accessKey?: string;
  jwt?: string;
  httpPorts: number[];
  tcpPorts: number[];
}

export interface TunnelRecord {
  id: string;
  type: "http" | "tcp";
  subdomain: string;
  localPort: number;
  socketId: string;
  ownerAccessKey: string;
  createdAt: number;
  lastActivityAt: number;
}

export interface HttpRequestPayload {
  requestId: string;
  method: string;
  path: string;
  headers: Record<string, string | string[]>;
  body?: Uint8Array;
  port: number; // local port the client should proxy to
}

export interface HttpResponseHeadersPayload {
  requestId: string;
  status: number;
  headers: Record<string, string | string[]>;
}

export interface HttpChunkPayload {
  requestId: string;
  chunk: Uint8Array;
  isLast: boolean;
}

export interface HttpAbortPayload {
  requestId: string;
}

export interface TcpOpenPayload {
  channelId: string;
  port: number;
}

export interface TcpDataPayload {
  channelId: string;
  data: Uint8Array;
}

export interface TcpClosePayload {
  channelId: string;
  reason?: string;
}

export interface AuthSuccessPayload {
  jwt: string;
}

export interface TunnelRegisterPayload {
  type: "http" | "tcp";
  subdomain: string;
  port: number;
}

export interface TunnelRegisteredPayload {
  id: string;
  subdomain: string;
}

export interface ServerStatusPayload {
  connections: number;
  tunnels: number;
  uptime: number;
}
