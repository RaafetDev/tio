/**
 * Minimal cross-platform daemon manager using PID files
 * No external service managers required.
 */
import { spawn, execSync } from "node:child_process";
import { join } from "node:path";
import { openSync, writeFileSync, readFileSync, existsSync, unlinkSync } from "node:fs";
import { getConfigDir } from "./config";

const PID_FILE = join(getConfigDir(), "daemon.pid");
const LOG_FILE = join(getConfigDir(), "daemon.log");

export function startDaemon(scriptPath: string, args: string[]): void {
  if (isDaemonRunning()) {
    console.log("Daemon already running");
    return;
  }
  const out = openSync(LOG_FILE, "a");
  const err = openSync(LOG_FILE, "a");

  const child = spawn(process.execPath, [scriptPath, ...args, "--daemon-internal"], {
    detached: true,
    stdio: ["ignore", out, err],
    env: process.env,
  });

  child.unref();
  writeFileSync(PID_FILE, String(child.pid));
  console.log(`Daemon started (PID ${child.pid}) — logs: ${LOG_FILE}`);
}

export function stopDaemon(): void {
  if (!existsSync(PID_FILE)) {
    console.log("Daemon not running");
    return;
  }
  const pid = parseInt(readFileSync(PID_FILE, "utf8"), 10);
  try {
    if (process.platform === "win32") {
      execSync(`taskkill /PID ${pid} /T /F`);
    } else {
      process.kill(pid, "SIGTERM");
    }
    unlinkSync(PID_FILE);
    console.log("Daemon stopped");
  } catch (e: any) {
    console.log("Failed to stop daemon:", e.message);
    // Force cleanup PID file if process is gone
    try { unlinkSync(PID_FILE); } catch {}
  }
}

export function isDaemonRunning(): boolean {
  if (!existsSync(PID_FILE)) return false;
  const pid = parseInt(readFileSync(PID_FILE, "utf8"), 10);
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    try { unlinkSync(PID_FILE); } catch {}
    return false;
  }
}
