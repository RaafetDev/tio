/**
 * Access-key + JWT session manager
 * - First connection: client sends accessKey → server replies with JWT
 * - Reconnect: client sends JWT → server verifies
 * - Replay protection: JWT has short expiry + strict signature
 */
import type { ServerConfig } from "../shared/types";
import { signJwt, verifyJwt } from "../shared/jwt";

export interface TokenPayload {
  socketId: string;
  iat: number;
  exp: number;
}

export class AuthManager {
  constructor(private config: ServerConfig) {}

  validateAccessKey(key: string): boolean {
    if (this.config.accessKeys.length === 0) {
      // Dev mode: warn but allow if no keys configured
      console.warn("[auth] No ACCESS_KEYS configured — accepting any key");
      return true;
    }
    return this.config.accessKeys.includes(key);
  }

  async issueToken(socketId: string): Promise<string> {
    return signJwt({ socketId }, this.config.jwtSecret, 86400);
  }

  async verifyToken(token: string): Promise<TokenPayload> {
    return verifyJwt<TokenPayload>(token, this.config.jwtSecret);
  }
}
