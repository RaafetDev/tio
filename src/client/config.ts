/**
 * Client configuration persistence
 * Windows: %USERPROFILE%/.tunnel.io/tio.json
 * Unix:    $HOME/.tunnel.io/tio.json
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import type { ClientConfigFile } from "../shared/types";

const CONFIG_DIR = join(homedir(), ".tunnel.io");
const CONFIG_FILE = join(CONFIG_DIR, "tio.json");

const DEFAULT: ClientConfigFile = {
  server: "raafet.sbs",
  httpPorts: [],
  tcpPorts: [],
};

export function loadClientConfig(): ClientConfigFile {
  try {
    const raw = readFileSync(CONFIG_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<ClientConfigFile>;
    return { ...DEFAULT, ...parsed };
  } catch {
    return { ...DEFAULT };
  }
}

export function saveClientConfig(patch: Partial<ClientConfigFile>): void {
  mkdirSync(CONFIG_DIR, { recursive: true });
  const current = loadClientConfig();
  const next: ClientConfigFile = { ...current, ...patch };
  writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2));
}

export function getConfigDir(): string {
  return CONFIG_DIR;
}
