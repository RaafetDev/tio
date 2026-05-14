/**
 * Server configuration from environment variables
 * Render injects PORT automatically. All values have safe defaults.
 */
import type { ServerConfig } from "../shared/types";

export function loadConfig(): ServerConfig {
  const domain = process.env.DOMAIN || "localhost";
  return {
    port: parseInt(process.env.PORT || "3000", 10),
    domain,
    accessKeys: (process.env.ACCESS_KEYS || "")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean),
    jwtSecret: process.env.JWT_SECRET || crypto.randomUUID(),
    maxConnections: parseInt(process.env.MAX_CONNECTIONS || "500", 10),
    logLevel: (process.env.LOG_LEVEL as ServerConfig["logLevel"]) || "info",
    idleTimeoutMs: parseInt(process.env.IDLE_TIMEOUT_MS || "300000", 10), // 5 min
  };
}
