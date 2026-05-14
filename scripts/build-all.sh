#!/usr/bin/env bash
# =============================================================================
# tunnel.io — Cross-platform binary build script
# Requires: Bun 1.1+, Docker (optional for Linux ARM64)
# =============================================================================
set -euo pipefail

OUT="assets/download"
mkdir -p "$OUT"

echo "[1/5] Building server bundle..."
bun build src/server/index.ts --outdir dist --target bun --minify --entry-naming server.js

echo "[2/5] Building client: Linux x64..."
bun build --compile src/client/index.ts --outfile "$OUT/tio-linux-x64" --target=bun-linux-x64
chmod +x "$OUT/tio-linux-x64"

echo "[3/5] Building client: Linux ARM64..."
# Bun compile cross-compilation requires Docker or QEMU for ARM64
if command -v docker &> /dev/null; then
  docker run --rm -v "$(pwd):/app" -w /app oven/bun:1.1     bun build --compile src/client/index.ts --outfile "$OUT/tio-linux-arm64" --target=bun-linux-arm64
  chmod +x "$OUT/tio-linux-arm64"
else
  echo "    ⚠ Docker not found — skipping ARM64 Linux binary"
fi

echo "[4/5] Building client: Windows x64..."
bun build --compile src/client/index.ts --outfile "$OUT/tio-windows-x64.exe" --target=bun-windows-x64

echo "[5/5] Building client: macOS ARM64..."
bun build --compile src/client/index.ts --outfile "$OUT/tio-darwin-arm64" --target=bun-darwin-arm64
chmod +x "$OUT/tio-darwin-arm64"

echo ""
echo "✓ Binaries ready in $OUT/"
ls -lh "$OUT/"
