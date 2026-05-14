# =============================================================================
# tunnel.io — Multi-stage production Dockerfile
# Optimized for Render free tier: single port, tiny footprint, fast startup
# =============================================================================

# ---------------------------------------------------------------------------
# Stage 1: Builder
# ---------------------------------------------------------------------------
FROM oven/bun:1.1-slim AS builder

WORKDIR /app

# Copy manifests first for layer caching
COPY package.json bunfig.toml tsconfig.json ./
RUN bun install --frozen-lockfile

# Copy source and assets
COPY src ./src
COPY public ./public

# Bundle server to a single executable JS blob
# Use --outdir with single entry to avoid "Must use --outdir when specifying more than one entry point"
RUN bun build ./src/server/index.ts     --outdir ./dist     --target bun     --minify

# ---------------------------------------------------------------------------
# Stage 2: Production (distroless-like minimal image)
# ---------------------------------------------------------------------------
FROM oven/bun:1.1-distroless AS production

WORKDIR /app

# Only ship the bundled server and static assets
COPY --from=builder /app/dist/index.js ./server.js
COPY --from=builder /app/public ./public

ENV NODE_ENV=production
ENV PORT=10000

EXPOSE 10000

# Bun runs the bundled file directly — no node_modules needed
CMD ["bun", "run", "server.js"]
