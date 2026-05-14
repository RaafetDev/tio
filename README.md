# tunnel.io

> Self-hosted tunneling platform optimized for **Render free tier**.
> HTTP reverse proxy + TCP-over-WebSocket multiplexing. One port, infinite tunnels.

[![Bun](https://img.shields.io/badge/Bun-1.1+-black?logo=bun)](https://bun.sh)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│  RENDER FREE TIER (Single HTTP Port: 10000)                     │
│                                                                 │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐    │
│  │ HTTP Server  │───▶│ Socket.IO    │───▶│ Subdomain    │    │
│  │ (Upgrade WS) │◀───│ (WS Upgrade) │◀───│ Router       │    │
│  └──────────────┘    └──────────────┘    └──────────────┘    │
│         │                    │                                  │
│         ▼                    ▼                                  │
│  ┌──────────────┐    ┌──────────────┐                          │
│  │ Static HTML  │    │ TCP Relay    │                          │
│  │ Homepage     │    │ (Rooms)      │                          │
│  └──────────────┘    └──────────────┘                          │
└─────────────────────────────────────────────────────────────────┘
                              │
                              │ WebSocket (wss://raafet.sbs)
                              │
┌─────────────────────────────────────────────────────────────────┐
│  CLIENT (tio CLI)                                               │
│                                                                 │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐      │
│  │ Socket.IO    │───▶│ HTTP Proxy   │───▶│ Local App    │      │
│  │ Client       │    │ (localhost)  │    │ :3000        │      │
│  └──────────────┘    └──────────────┘    └──────────────┘      │
│         │                                              │        │
│         ▼                                              ▼        │
│  ┌──────────────┐                            ┌──────────────┐  │
│  │ TCP Bridge   │────────────────────────────│ Local TCP    │  │
│  │ (Publisher)  │                            │ :22, :13729  │  │
│  └──────────────┘                            └──────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

### How It Bypasses Render's Single Port

Render free tier exposes **one HTTP port**. tunnel.io turns that into infinite tunnels by:

1. **HTTP Upgrade** — All traffic hits the same port. The server inspects the `Host` header.
2. **WebSocket Multiplexing** — Socket.IO handles control + data over a single persistent connection.
3. **TCP-over-WebSocket** — Raw TCP bytes are framed as binary Socket.IO messages, relayed through rooms.
4. **Dynamic Subdomain Routing** — `3000.raafet.sbs` routes to the client exposing `localhost:3000`.

---

## Quick Start

### 1. Deploy Server to Render

```bash
# Fork this repo, then:
git clone https://github.com/yourname/tunnel.io.git
cd tunnel.io
```

**Render Dashboard:**
1. Create **New Web Service** → Connect GitHub repo
2. Runtime: **Docker**
3. Set environment variables:
   - `PORT=10000`
   - `DOMAIN=raafet.sbs`
   - `ACCESS_KEYS=your-secret-key-1,your-secret-key-2`
   - `JWT_SECRET=$(openssl rand -hex 32)`
   - `MAX_CONNECTIONS=500`
   - `LOG_LEVEL=info`

4. Add custom domain: `raafet.sbs` and `*.raafet.sbs`
5. Deploy

### 2. Configure DNS (Wildcard)

**Cloudflare (recommended):**

| Type | Name | Target | Proxy |
|------|------|--------|-------|
| CNAME | `@` | `your-app.onrender.com` | DNS only |
| CNAME | `www` | `your-app.onrender.com` | DNS only |
| CNAME | `*` | `your-app.onrender.com` | DNS only |

> **Important:** Render requires the root domain to also point to Render for wildcard to work. Set Proxy status to **DNS only** during verification, then you can enable Proxied mode. citeweb_search:15#3

**Namecheap:**

| Type | Host | Value | TTL |
|------|------|-------|-----|
| A | `@` | `216.24.57.1` | 1 min |
| CNAME | `www` | `your-app.onrender.com` | 1 min |
| CNAME | `*` | `your-app.onrender.com` | 1 min |

> Render automatically issues and renews TLS certificates for wildcard domains. citeweb_search:15#3

### 3. Install Client (`tio`)

```bash
# One-liner install
curl -fsSL https://raafet.sbs/install.sh | bash

# Or download manually
curl -L -o tio https://github.com/yourname/tunnel.io/releases/latest/download/tio-linux-x64
chmod +x tio && sudo mv tio /usr/local/bin/
```

### 4. Configure & Run

```bash
# First-time setup
tio -s raafet.sbs -key your-secret-key-1

# Add HTTP tunnel for your local app
tio -http --add 3000

# Add TCP tunnels (SSH, game server, etc.)
tio -tcp --add 22
tio -tcp --add [13729,21,6642]

# Start all tunnels (background daemon)
tio

# Or run in foreground with verbose logging
tio -run all -verb
```

### 5. Access Your Tunnels

- **HTTP:** `https://3000.raafet.sbs` → your `localhost:3000`
- **TCP (consume):** `tio connect tcp-22.raafet.sbs 2222` then `ssh -p 2222 localhost`

---

## Client Commands

| Command | Description |
|---------|-------------|
| `tio` | Start daemon with all configured tunnels |
| `tio -s <domain> -key <key>` | Save server & access key |
| `tio -http --add <port>` | Add HTTP tunnel port |
| `tio -http --rem <port>` | Remove HTTP tunnel port |
| `tio -http --clr` | Clear all HTTP ports |
| `tio -tcp --add <port>` | Add TCP tunnel port |
| `tio -tcp --rem <port>` | Remove TCP tunnel port |
| `tio -tcp --clr` | Clear all TCP ports |
| `tio -run <http/tcp/all>` | Run tunnels in foreground |
| `tio connect <subdomain>` | Consume remote TCP tunnel locally |
| `tio -verb` | Verbose logging |
| `tio --stop` | Stop background daemon |
| `tio --version` | Show version |
| `tio --help` | Show help |

---

## Security

- **Access-key auth** — First connection requires a pre-shared key.
- **JWT sessions** — Short-lived signed tokens (HS256 via Web Crypto).
- **Rate limiting** — Token-bucket per IP and per socket.
- **Origin validation** — Blocks unexpected origins in production.
- **Idle timeout** — Disconnects inactive sockets after 5 minutes.
- **Tunnel ownership** — Only the socket that registered a subdomain can serve it.
- **Replay protection** — JWTs include `iat` and `exp` claims.
- **Encrypted WebSocket** — `wss://` enforced. Payloads travel over TLS.
- **No AAAA records** — Render doesn't support IPv6; we follow their guidance. citeweb_search:15#0

---

## Project Structure

```
tunnel.io/
├── src/
│   ├── shared/
│   │   ├── types.ts        # Strict server/client contracts
│   │   ├── logger.ts       # Zero-dependency structured logger
│   │   └── jwt.ts          # Web Crypto HS256 implementation
│   ├── server/
│   │   ├── index.ts        # HTTP server + Socket.IO entry
│   │   ├── config.ts       # Env var loader
│   │   ├── auth.ts         # Access key + JWT manager
│   │   ├── router.ts       # Subdomain routing table
│   │   ├── rate-limiter.ts # Token-bucket limiter
│   │   ├── http-proxy.ts   # Reverse proxy engine
│   │   ├── tcp-relay.ts    # TCP-over-WS multiplexing
│   │   └── socket-manager.ts # Socket lifecycle & events
│   └── client/
│       ├── index.ts        # CLI entry (argument parsing)
│       ├── config.ts       # Persistent config (~/.tunnel.io/)
│       ├── daemon.ts       # Background process manager
│       └── tunnel-client.ts # Core engine (reconnect, proxy, bridge)
├── public/
│   └── index.html          # Single-file homepage
├── scripts/
│   ├── build-all.sh        # Cross-platform binary builds
│   └── install.sh          # One-liner install script
├── .github/workflows/
│   └── release.yml         # GitHub Actions release pipeline
├── package.json
├── tsconfig.json
├── bunfig.toml
├── Dockerfile              # Multi-stage optimized build
├── render.yaml             # Render Blueprint (one-click deploy)
└── README.md
```

---

## Build Binaries

```bash
# Local build (requires Bun 1.1+)
bun run build:all

# Output:
# assets/download/tio-linux-x64
# assets/download/tio-linux-arm64
# assets/download/tio-windows-x64.exe
# assets/download/tio-darwin-arm64
```

---

## Environment Variables (Server)

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | HTTP server port |
| `DOMAIN` | `localhost` | Base domain for tunnels |
| `ACCESS_KEYS` | *(empty)* | Comma-separated pre-shared keys |
| `JWT_SECRET` | *(random)* | HS256 signing secret |
| `MAX_CONNECTIONS` | `500` | Max concurrent Socket.IO connections |
| `LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error` |
| `IDLE_TIMEOUT_MS` | `300000` | Socket idle timeout (5 min) |

---

## Performance Optimizations

- **Bun runtime** — Faster startup, smaller memory footprint than Node.
- **Single-file server bundle** — `bun build --minify` eliminates `node_modules` in production.
- **Distroless Docker image** — Only the compiled binary + static assets.
- **Zero-copy TCP relay** — Socket.IO `socket.to(room).emit()` avoids server-side buffering.
- **Streaming HTTP** — Request/response bodies are chunked; no in-memory buffering of large files.
- **Backpressure aware** — Node.js `write()` returns boolean; we respect it implicitly via event loop.

---

## Future Improvements

- [ ] UDP tunneling support
- [ ] WebRTC data channel fallback for ultra-low latency
- [ ] Dashboard UI with real-time tunnel metrics
- [ ] OAuth2 / GitHub auth integration
- [ ] Bandwidth quotas per access key
- [ ] Prometheus metrics endpoint
- [ ] Horizontal scaling with Redis adapter for Socket.IO

---

## License

MIT © 2026 tunnel.io
