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
RUN bun build ./src/server/index.ts     --outdir ./dist     --target bun     --minify     --entry-naming server.js

# ---------------------------------------------------------------------------
# Stage 2: Production
# Using slim instead of distroless because distroless hides crash logs.
# Slim is still < 100 MB and starts instantly.
# ---------------------------------------------------------------------------
FROM oven/bun:1.1-slim AS production

WORKDIR /app

# Only ship the bundled server and static assets — no node_modules
COPY --from=builder /app/dist/server.js ./server.js
COPY --from=builder /app/public ./public

ENV NODE_ENV=production
ENV PORT=10000

EXPOSE 10000

# Run the pre-built bundle directly
CMD ["bun", "run", "server.js"]
