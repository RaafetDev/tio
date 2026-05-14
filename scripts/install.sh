#!/usr/bin/env bash
# =============================================================================
# tunnel.io — One-liner install script
# Usage: curl -fsSL https://raafet.sbs/install.sh | bash
# =============================================================================
set -euo pipefail

REPO="yourname/tunnel.io"
API="https://api.github.com/repos/$REPO/releases/latest"

ARCH=$(uname -m)
OS=$(uname -s | tr '[:upper:]' '[:lower:]')

# Map architecture
if [[ "$ARCH" == "x86_64" ]]; then ARCH="x64"; fi
if [[ "$ARCH" == "aarch64" ]]; then ARCH="arm64"; fi
if [[ "$ARCH" == "arm64" ]]; then ARCH="arm64"; fi

# Map OS
if [[ "$OS" == "darwin" ]]; then
  BIN="tio-darwin-$ARCH"
elif [[ "$OS" == "linux" ]]; then
  BIN="tio-linux-$ARCH"
else
  echo "Unsupported OS: $OS"
  exit 1
fi

echo "Detected: $OS $ARCH → $BIN"

# Fetch latest release
URL=$(curl -s "$API" | grep "browser_download_url.*$BIN" | head -1 | cut -d '"' -f 4)

if [[ -z "$URL" ]]; then
  echo "Binary not found in latest release. Falling back to building from source..."
  if ! command -v bun &> /dev/null; then
    echo "Bun is required to build from source. Install: https://bun.sh"
    exit 1
  fi
  git clone "https://github.com/$REPO.git" /tmp/tunnel.io
  cd /tmp/tunnel.io
  bun install
  bun run build:client
  cp "assets/download/$BIN" /tmp/tio
else
  echo "Downloading from GitHub releases..."
  curl -L -o /tmp/tio "$URL"
fi

chmod +x /tmp/tio

# Install globally
if [[ -d /usr/local/bin ]]; then
  sudo mv /tmp/tio /usr/local/bin/tio
  echo "✓ Installed to /usr/local/bin/tio"
else
  mkdir -p "$HOME/.local/bin"
  mv /tmp/tio "$HOME/.local/bin/tio"
  echo "✓ Installed to $HOME/.local/bin/tio"
  echo '  Add to PATH: export PATH="$HOME/.local/bin:$PATH"'
fi

echo ""
echo "Run 'tio --help' to get started."
