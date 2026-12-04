#!/usr/bin/env bash
# ETS CLI installer — build, link globally, and set up config
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/ets"

cd "$SCRIPT_DIR"

echo "📦 Installing ETS CLI..."

# Build
echo "  Building..."
pnpm build --silent 2>/dev/null || pnpm build

# Link globally via npm (works without PNPM_HOME)
echo "  Linking globally..."
npm link --silent 2>/dev/null || npm link

# Set up global config directory if it doesn't exist
if [[ ! -f "$CONFIG_DIR/.env" ]]; then
  mkdir -p "$CONFIG_DIR"
  cat > "$CONFIG_DIR/.env" <<'ENVTEMPLATE'
# ETS CLI Configuration
# See: ets config

# Network (baseSepolia for testnet launch)
NETWORK=baseSepolia

# Private key for write commands (tags create, channel add, etc.)
# Read-only commands work without this.
# PRIVATE_KEY=0x...
ENVTEMPLATE
  echo "  Created $CONFIG_DIR/.env"
fi

# Verify
if command -v ets &>/dev/null; then
  VERSION=$(ets --version 2>/dev/null || echo "unknown")
  echo ""
  echo "✅ ETS CLI v${VERSION} installed successfully"
  echo ""
  echo "⚙️  Config: $CONFIG_DIR/.env"
  echo ""
  echo "   Edit it to set your PRIVATE_KEY for write commands."
  echo "   Run 'ets config' to check current settings."
else
  echo ""
  echo "⚠️  Link succeeded but 'ets' not found in PATH."
  echo "   You may need to add npm's global bin to your PATH:"
  echo "   export PATH=\"\$(npm prefix -g)/bin:\$PATH\""
fi
