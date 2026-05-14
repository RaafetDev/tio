/**
 * Zero-dependency structured logger
 * Levels: debug < info < warn < error
 */
export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVELS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

export class Logger {
  private threshold: number;

  constructor(level: LogLevel = "info") {
    this.threshold = LEVELS[level] ?? 1;
  }

  private log(level: LogLevel, color: string, msg: string, ...args: unknown[]) {
    if (LEVELS[level] < this.threshold) return;
    const time = new Date().toISOString();
    const prefix = `\x1b[${color}m[${level.toUpperCase()}]\x1b[0m`;
    console.log(`${time} ${prefix} ${msg}`, ...args);
  }

  debug(msg: string, ...args: unknown[]) { this.log("debug", "36", msg, ...args); }
  info(msg: string, ...args: unknown[])  { this.log("info",  "32", msg, ...args); }
  warn(msg: string, ...args: unknown[])  { this.log("warn",  "33", msg, ...args); }
  error(msg: string, ...args: unknown[]) { this.log("error", "31", msg, ...args); }
}
