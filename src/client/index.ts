#!/usr/bin/env bun
/**
 * tio — tunnel.io CLI
 * Usage:
 *   tio                          Start daemon with all registered tunnels
 *   tio -s <domain> -key <key>  Configure server & access key
 *   tio -http --add <port>       Add HTTP tunnel port
 *   tio -http --rem <port>       Remove HTTP tunnel port
 *   tio -http --clr              Clear all HTTP ports
 *   tio -tcp --add <port>        Add TCP tunnel port
 *   tio -tcp --rem <port>        Remove TCP tunnel port
 *   tio -tcp --clr               Clear all TCP ports
 *   tio -run <http|tcp|all>      Run tunnels in foreground
 *   tio connect <subdomain>      Consume a remote TCP tunnel locally
 *   tio -verb                    Verbose logging
 *   tio --stop                   Stop daemon
 *   tio --version                Show version
 *   tio --help                   Show help
 */
import { parseArgs } from "node:util";
import { loadClientConfig, saveClientConfig } from "./config";
import { startDaemon, stopDaemon, isDaemonRunning } from "./daemon";
import { TunnelClient } from "./tunnel-client";

const VERSION = "1.0.0";

function showHelp(): void {
  console.log(`
╔══════════════════════════════════════════════════════════════╗
║  tio — tunnel.io client CLI                                  ║
║  Self-hosted tunneling for Render free tier                  ║
╚══════════════════════════════════════════════════════════════╝

Usage:
  tio                          Start daemon (all tunnels)
  tio -s <domain> -key <key>   Save server & access key
  tio -http --add <n>          Add HTTP port (e.g. 3000)
  tio -http --rem <n>          Remove HTTP port
  tio -http --clr              Clear HTTP list
  tio -tcp --add <n>           Add TCP port (e.g. 22)
  tio -tcp --rem <n>           Remove TCP port
  tio -tcp --clr              Clear TCP list
  tio -run <http|tcp|all>      Run tunnels in foreground
  tio connect <subdomain>      Consume remote TCP tunnel locally
  tio -verb                    Verbose output
  tio --stop                   Stop background daemon
  tio --version                Print version
  tio --help                   Show this message

Examples:
  tio -s raafet.sbs -key abc123
  tio -http --add 3000
  tio -tcp --add 22
  tio -tcp --add [22,13729,21]
  tio -run all
  tio connect tcp-22.raafet.sbs
`);
}

function parsePortList(input: string | undefined): number[] {
  if (!input) return [];
  const cleaned = input.replace(/[\[\]\s]/g, "");
  return cleaned
    .split(",")
    .map((p) => parseInt(p, 10))
    .filter((n) => !isNaN(n) && n > 0 && n < 65536);
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      s: { type: "string" },
      key: { type: "string" },
      http: { type: "boolean" },
      tcp: { type: "boolean" },
      add: { type: "string" },
      rem: { type: "string" },
      clr: { type: "boolean" },
      run: { type: "string" },
      verb: { type: "boolean" },
      stop: { type: "boolean" },
      version: { type: "boolean" },
      help: { type: "boolean" },
      "daemon-internal": { type: "boolean" },
    },
    allowPositionals: true,
  });

  if (values.help) {
    showHelp();
    return;
  }

  if (values.version) {
    console.log(`tio ${VERSION}`);
    return;
  }

  if (values.stop) {
    stopDaemon();
    return;
  }

  // ─── Setup ───
  if (values.s && values.key) {
    saveClientConfig({ server: values.s, accessKey: values.key });
    console.log(`✓ Config saved: server=${values.s}`);
    return;
  }

  const config = loadClientConfig();

  // ─── HTTP port management ───
  if (values.http) {
    const ports = config.httpPorts || [];
    if (values.add) {
      const added = parsePortList(values.add);
      const merged = [...new Set([...ports, ...added])];
      saveClientConfig({ httpPorts: merged });
      console.log(`✓ HTTP ports: ${merged.join(", ")}`);
      return;
    }
    if (values.rem) {
      const rem = parseInt(values.rem, 10);
      const merged = ports.filter((p) => p !== rem);
      saveClientConfig({ httpPorts: merged });
      console.log(`✓ Removed ${rem}. Remaining: ${merged.join(", ")}`);
      return;
    }
    if (values.clr) {
      saveClientConfig({ httpPorts: [] });
      console.log("✓ Cleared HTTP ports");
      return;
    }
  }

  // ─── TCP port management ───
  if (values.tcp) {
    const ports = config.tcpPorts || [];
    if (values.add) {
      const added = parsePortList(values.add);
      const merged = [...new Set([...ports, ...added])];
      saveClientConfig({ tcpPorts: merged });
      console.log(`✓ TCP ports: ${merged.join(", ")}`);
      return;
    }
    if (values.rem) {
      const rem = parseInt(values.rem, 10);
      const merged = ports.filter((p) => p !== rem);
      saveClientConfig({ tcpPorts: merged });
      console.log(`✓ Removed ${rem}. Remaining: ${merged.join(", ")}`);
      return;
    }
    if (values.clr) {
      saveClientConfig({ tcpPorts: [] });
      console.log("✓ Cleared TCP ports");
      return;
    }
  }

  // ─── Consumer mode: tio connect <subdomain> ───
  if (positionals[0] === "connect" && positionals[1]) {
    const target = positionals[1];
    const localPort = positionals[2] ? parseInt(positionals[2], 10) : 0;
    const client = new TunnelClient({
      server: config.server,
      accessKey: config.accessKey,
      jwt: config.jwt,
      httpPorts: [],
      tcpPorts: [],
      verbose: !!values.verb,
      isConsumer: true,
      consumerTarget: target,
      consumerLocalPort: localPort,
    });
    await client.start();
    return;
  }

  // ─── Determine run mode ───
  const runHttp = !values.run || values.run === "http" || values.run === "all";
  const runTcp = !values.run || values.run === "tcp" || values.run === "all";

  const httpPorts = runHttp ? config.httpPorts : [];
  const tcpPorts = runTcp ? config.tcpPorts : [];

  if (httpPorts.length === 0 && tcpPorts.length === 0) {
    console.log("No tunnels configured. Use: tio -http --add <port>  or  tio -tcp --add <port>");
    return;
  }

  // ─── Foreground vs Daemon ───
  const isForeground = !!values.run || !!values.verb || values["daemon-internal"];

  if (!isForeground && !values["daemon-internal"]) {
    // Start daemon and exit
    if (isDaemonRunning()) {
      console.log("Daemon already running — use `tio --stop` to restart");
      return;
    }
    startDaemon(process.argv[1], process.argv.slice(2));
    return;
  }

  // Foreground / daemon-internal: run client directly
  const client = new TunnelClient({
    server: config.server,
    accessKey: config.accessKey,
    jwt: config.jwt,
    httpPorts,
    tcpPorts,
    verbose: !!values.verb,
  });

  await client.start();
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
