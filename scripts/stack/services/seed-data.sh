#!/usr/bin/env bash
# Seed Data Service Module
# Generates test data for local development and staging

# Configuration - set dynamically based on profile
SEED_LOG_FILE="$LOGS_DIR/seed-data.log"

# Resolve a Graph Studio URL when ETS_SUBGRAPH_URL is not set in the env.
# Seeding reads Studio's keyless development endpoint: a few queries per run.
# Reads the live subgraph version from launch-truth.json (single source of truth);
# falls back to /version/latest if jq is unavailable or the file can't be parsed.
# Studio routes pinned versions at /<version> and "latest" at /version/latest.
default_studio_url() {
    local subgraph_name=$1   # e.g., ets-base-sepolia-staging
    local _profile=$2        # reserved for future per-env overrides
    local query_key="${GRAPH_STUDIO_QUERY_KEY:-87165}"
    local base="https://api.studio.thegraph.com/query/${query_key}/${subgraph_name}"
    local version=""
    local launch_truth="${ROOT_DIR:-$(pwd)}/docs/product/canon/launch-truth.json"

    if command -v jq >/dev/null 2>&1 && [[ -f "$launch_truth" ]]; then
        version=$(jq -r '.. | objects | select(.id=="subgraph") | .version' "$launch_truth" 2>/dev/null | head -n 1)
    fi

    if [[ -n "$version" && "$version" != "null" ]]; then
        echo "${base}/v${version}"
    else
        echo "${base}/version/latest"
    fi
}

# Configure URLs based on active stack profile
# Called at the start of seed functions to set correct endpoints
configure_seed_urls() {
    local profile="${STACK_PROFILE:-local}"

    case "$profile" in
        local)
            # Local development: Anvil fork with local Graph Node
            SEED_RPC_URL="http://127.0.0.1:8545"
            SEED_SUBGRAPH_URL="http://localhost:8000/subgraphs/name/ets-local"
            SEED_NETWORK="anvilFork"
            SEED_USE_FAUCET=true
            ;;
        staging-local)
            # Live Base Sepolia with local Graph Node
            SEED_RPC_URL="https://base-sepolia.g.alchemy.com/v2/${ALCHEMY_API_KEY}"
            SEED_SUBGRAPH_URL="http://localhost:8000/subgraphs/name/ets-local"
            SEED_NETWORK="baseSepolia"
            SEED_USE_FAUCET=false
            ;;
        staging-cloud)
            # Live Base Sepolia with Graph Studio
            SEED_RPC_URL="https://base-sepolia.g.alchemy.com/v2/${ALCHEMY_API_KEY}"
            # Prefer the caller's ETS_SUBGRAPH_URL (the same override the ETS CLI
            # reads); otherwise auto-resolve from launch-truth.
            SEED_SUBGRAPH_URL="${ETS_SUBGRAPH_URL:-$(default_studio_url ets-base-sepolia-staging staging)}"
            SEED_NETWORK="baseSepolia"
            SEED_USE_FAUCET=false
            ;;
        production)
            # Base Mainnet - production subgraph
            SEED_RPC_URL="https://base-mainnet.g.alchemy.com/v2/${ALCHEMY_API_KEY}"
            SEED_SUBGRAPH_URL="${ETS_SUBGRAPH_URL:-$(default_studio_url ets-base-production production)}"
            SEED_NETWORK="base"
            SEED_USE_FAUCET=false
            ;;
        *)
            # Fallback to local
            SEED_RPC_URL="http://127.0.0.1:8545"
            SEED_SUBGRAPH_URL="http://localhost:8000/subgraphs/name/ets-local"
            SEED_NETWORK="anvilFork"
            SEED_USE_FAUCET=true
            ;;
    esac

    # Export for use in subprocesses
    export SEED_RPC_URL SEED_SUBGRAPH_URL SEED_NETWORK SEED_USE_FAUCET

    echo "  Profile: $profile"
    echo "  RPC: $SEED_RPC_URL"
    echo "  Subgraph: ${SEED_SUBGRAPH_URL:-<not configured>}"
    echo "  Network: $SEED_NETWORK"
}

# Fallback RPC for helpers that run before configure_seed_urls.
# Use :- (preserve-if-set) so an env-exported RPC_URL is not clobbered at source-time.
RPC_URL="${RPC_URL:-${SEED_RPC_URL:-http://127.0.0.1:8545}}"

# This file does not read or set SUBGRAPH_URL: that name belongs to Tagscan
# (apps/explorer), where it means The Graph Network gateway. The subgraph the
# seed reads is SEED_SUBGRAPH_URL, set by configure_seed_urls.

# Number of ephemeral test wallets to generate at runtime
NUM_TEST_WALLETS=4

# Ephemeral wallet arrays — populated by generate_test_wallets()
TEST_WALLET_KEYS=()
TEST_WALLET_ADDRS=()

# Real URLs for targets (variety of content types)
# Note: Common URLs may already exist on fork - use FRESH_URLS for guaranteed new targets
TARGET_URLS=(
    "https://ethereum.org"
    "https://github.com/ethereum/go-ethereum"
    "https://vitalik.eth.limo"
    "https://uniswap.org"
    "https://opensea.io/collection/cryptopunks"
    "https://zora.co"
    "https://base.org"
    "https://paragraph.xyz"
    "https://farcaster.xyz"
    "https://warpcast.com/dwr.eth"
    "https://mirror.xyz/vitalik.eth"
    "https://docs.soliditylang.org"
)

# Fresh URLs unlikely to exist on fork (for testing new target creation)
FRESH_URLS=(
    "https://github.com/ethereum-tag-service/ets/issues/$RANDOM"
    "https://warpcast.com/test-$RANDOM"
    "https://x.com/status/$RANDOM$RANDOM"
    "https://paragraph.xyz/@test/post-$RANDOM"
    "https://mirror.xyz/test.eth/$RANDOM"
    "https://zora.co/collect/base:0x$RANDOM$RANDOM"
    "https://opensea.io/assets/base/0x$RANDOM"
    "https://basescan.org/tx/0x$RANDOM$RANDOM"
)

# Random word pool for tags (crypto-related)
TAG_WORDS=(
    "defi" "ethereum" "nft" "web3" "dao" "dapp" "solidity" "evm"
    "layer2" "rollup" "bridge" "staking" "yield" "liquidity" "amm"
    "governance" "token" "wallet" "protocol" "smartcontract"
    "blockchain" "crypto" "decentralized" "onchain" "offchain"
    "mainnet" "testnet" "gas" "gwei" "wei" "ether"
    "opensea" "uniswap" "aave" "compound" "maker" "curve"
    "zora" "base" "optimism" "arbitrum" "polygon" "zksync"
)

# Channels to use (fresh test channels, not pre-existing ones)
# This ensures channel creation events are emitted after the fork block
CHANNELS=("TestChannel1" "TestChannel2")

# Get address for an operational account (0=deployer, 1=platform).
get_operational_address() {
    local position=$1
    local addr=""
    case "$position" in
        0) [[ -n "${ETS_DEPLOYER_KEY:-}" ]] && addr=$(cast wallet address --private-key "$ETS_DEPLOYER_KEY" 2>&1) ;;
        1) [[ -n "${ETS_PLATFORM_KEY:-}" ]] && addr=$(cast wallet address --private-key "$ETS_PLATFORM_KEY" 2>&1) ;;
        *) echo "ERROR: get_operational_address only supports positions 0-1, got $position" >&2; return 1 ;;
    esac
    if [[ -z "$addr" || ! "$addr" =~ ^0x[0-9a-fA-F]{40}$ ]]; then
        echo "ERROR: Failed to derive address for operational position $position" >&2
        return 1
    fi
    echo "$addr"
}

# Get private key for an operational account.
get_operational_key() {
    local position=$1
    case "$position" in
        0) echo "${ETS_DEPLOYER_KEY:-}" ;;
        1) echo "${ETS_PLATFORM_KEY:-}" ;;
        *) echo "ERROR: get_operational_key only supports positions 0-1, got $position" >&2; return 1 ;;
    esac
}

# Generate N ephemeral test wallets at runtime.
# These are disposable — they only exist for the seed session.
# On Anvil forks they're funded from the faucet; on live networks from the deployer.
generate_test_wallets() {
    local count=${1:-$NUM_TEST_WALLETS}
    echo "  Generating $count ephemeral test wallets..."

    TEST_WALLET_KEYS=()
    TEST_WALLET_ADDRS=()

    for ((i=0; i<count; i++)); do
        local output
        output=$(cast wallet new 2>/dev/null)

        # Parse "Address:     0x..." and "Private key: 0x..." lines
        local addr
        addr=$(echo "$output" | /usr/bin/grep -i 'address' | /usr/bin/grep -oE '0x[0-9a-fA-F]{40}')
        local key
        key=$(echo "$output" | /usr/bin/grep -i 'private' | /usr/bin/grep -oE '0x[0-9a-fA-F]{64}')

        if [[ -z "$addr" || -z "$key" ]]; then
            echo "    ⚠ Failed to generate wallet $((i+1))"
            continue
        fi

        TEST_WALLET_KEYS+=("$key")
        TEST_WALLET_ADDRS+=("$addr")
        echo "    Wallet $((i+1)): $addr"
    done

    if [[ ${#TEST_WALLET_KEYS[@]} -eq 0 ]]; then
        echo "    ❌ No test wallets generated"
        return 1
    fi
}

# Run ETS CLI using built version (avoids tsx temp directory permission issues)
# Usage: run_ets_cli <args...>
run_ets_cli() {
    node "$ROOT_DIR/packages/ets-cli/dist/index.js" "$@"
}

# Get a random element from an array
random_element() {
    local array=("$@")
    local index=$((RANDOM % ${#array[@]}))
    echo "${array[$index]}"
}

# Get N random unique tags
get_random_tags() {
    local count=$1
    local tags=()
    local used=""

    while [[ ${#tags[@]} -lt $count ]]; do
        local word=$(random_element "${TAG_WORDS[@]}")
        # Check if already used (simple string search)
        if [[ ! "$used" =~ "|$word|" ]]; then
            tags+=("#$word")
            used="$used|$word|"
        fi
    done

    echo "${tags[*]}"
}

# Check if subgraph is ready
check_subgraph() {
    local url="${SEED_SUBGRAPH_URL:-http://localhost:8000/subgraphs/name/ets-local}"
    local response=$(curl -s "$url" \
        -H "Content-Type: application/json" \
        -d '{"query":"{ _meta { hasIndexingErrors } }"}' 2>/dev/null)

    if echo "$response" | grep -q '"hasIndexingErrors":false'; then
        return 0
    fi
    return 1
}

# Query tag status from subgraph
get_tag_status() {
    local tag_string=$1
    # Remove # prefix for query (machineName in subgraph includes the #)
    local clean_tag="${tag_string#\#}"
    local url="${SEED_SUBGRAPH_URL:-http://localhost:8000/subgraphs/name/ets-local}"

    local response=$(curl -s "$url" \
        -H "Content-Type: application/json" \
        -d "{\"query\":\"{ tags(where: { machineName_contains_nocase: \\\"#$clean_tag\\\" }, first: 1) { id machineName status } }\"}" 2>/dev/null)

    echo "$response"
}

# Wait for tag coin to be minted
wait_for_tag_coin() {
    local tag_string=$1
    local timeout=${2:-60}
    local start_time=$(date +%s)

    echo -n "    Waiting for $tag_string coin..."

    while true; do
        local current_time=$(date +%s)
        local elapsed=$((current_time - start_time))

        if [[ $elapsed -ge $timeout ]]; then
            echo " timeout"
            return 1
        fi

        local response=$(get_tag_status "$tag_string")

        # Check for TOKENIZED status (uppercase as returned by subgraph)
        if echo "$response" | grep -qi '"status":"TOKENIZED"'; then
            echo " minted ✓"
            return 0
        fi

        sleep 2
        echo -n "."
    done
}

# Anvil's default test mnemonic (pre-funded with 10K ETH each)
ANVIL_MNEMONIC="test test test test test test test test test test test junk"

# Fund ephemeral test wallets and operational accounts.
# On Anvil forks: funded from Anvil's pre-loaded default account (free ETH).
# On live networks: funded from ETS_DEPLOYER_KEY (small amounts).
fund_test_accounts() {
    local rpc="${SEED_RPC_URL:-$RPC_URL}"
    # Caller may override the live-network fund amount (e.g. seed_trades needs more
    # than the default to cover WETH wraps + swaps). Anvil branch always uses 0.5ether.
    local fund_amount="${1:-0.01ether}"

    if [[ ${#TEST_WALLET_ADDRS[@]} -eq 0 ]]; then
        echo "  ⚠ No test wallets to fund (run generate_test_wallets first)"
        return 1
    fi

    if [[ "${SEED_USE_FAUCET:-true}" == "true" ]]; then
        # Local fork: fund from Anvil's pre-funded default account
        echo "  Funding from Anvil faucet..."
        fund_amount="0.5ether"

        # Fund operational accounts (deployer + platform) on fork
        echo "  Funding operational accounts on fork..."
        for position in 0 1; do
            local address
            address=$(get_operational_address "$position") || continue
            local name
            case $position in 0) name="ETSAdmin";; 1) name="ETSPlatform";; esac

            echo -n "    Funding $name ($address)... "
            if cast send "$address" --value "1ether" \
                --rpc-url "$rpc" \
                --mnemonic "$ANVIL_MNEMONIC" \
                --mnemonic-index 0 \
                > /dev/null 2>&1; then
                echo "✓ 1ether"
            else
                echo "⚠ failed"
            fi
        done

        # Fund ephemeral test wallets from Anvil faucet
        echo "  Funding ephemeral test wallets..."
        for ((i=0; i<${#TEST_WALLET_ADDRS[@]}; i++)); do
            local addr="${TEST_WALLET_ADDRS[$i]}"
            echo -n "    Funding TestWallet$((i+1)) ($addr)... "
            if cast send "$addr" --value "$fund_amount" \
                --rpc-url "$rpc" \
                --mnemonic "$ANVIL_MNEMONIC" \
                --mnemonic-index 0 \
                > /dev/null 2>&1; then
                echo "✓ $fund_amount"
            else
                echo "⚠ failed"
            fi
        done
    else
        # Live network: fund from deployer
        echo "  Funding ephemeral test wallets from deployer..."
        local deployer_key="${ETS_DEPLOYER_KEY:-}"
        if [[ -z "$deployer_key" ]]; then
            echo "  ❌ ETS_DEPLOYER_KEY not set — cannot fund test wallets"
            return 1
        fi

        # Explicit nonce sequencing. Back-to-back cast sends against Alchemy/public RPCs
        # can race on nonce fetch (second tx reads stale nonce before first has propagated),
        # which produced silent "⚠ failed" for 3 of 4 wallets. Read once, increment manually.
        local deployer_addr nonce_err
        deployer_addr=$(cast wallet address --private-key "$deployer_key" 2>&1)
        if [[ $? -ne 0 || -z "$deployer_addr" ]]; then
            echo "  ❌ Failed to derive deployer address: $deployer_addr"
            return 1
        fi
        local start_nonce
        start_nonce=$(cast nonce "$deployer_addr" --rpc-url "$rpc" 2>&1)
        if [[ $? -ne 0 || -z "$start_nonce" || ! "$start_nonce" =~ ^[0-9]+$ ]]; then
            echo "  ❌ Failed to read deployer nonce from $rpc"
            echo "    Response: $start_nonce"
            return 1
        fi

        for ((i=0; i<${#TEST_WALLET_ADDRS[@]}; i++)); do
            local addr="${TEST_WALLET_ADDRS[$i]}"
            local nonce=$((start_nonce + i))
            echo -n "    Funding TestWallet$((i+1)) ($addr) nonce=$nonce... "
            # Capture stderr to surface the actual RPC failure on error paths.
            # Without this, misconfigured keys / rate-limits / insufficient funds
            # all present as a bare "⚠ failed" with no actionable signal.
            local send_out
            send_out=$(cast send "$addr" --value "$fund_amount" \
                --rpc-url "$rpc" \
                --private-key "$deployer_key" \
                --nonce "$nonce" \
                2>&1 > /dev/null)
            if [[ $? -eq 0 ]]; then
                echo "✓ $fund_amount"
            else
                echo "⚠ failed"
                # Print the first meaningful line from cast's stderr.
                local first_err
                first_err=$(echo "$send_out" | grep -iE "error|revert|insufficient|nonce|rpc" | head -1)
                echo "      ↳ ${first_err:-$(echo "$send_out" | head -1)}"
            fi
        done
    fi
}

# Create a single channel using a private key
# Usage: create_channel <channel_name> <private_key> <label>
create_channel() {
    local channel_name=$1
    local private_key=$2
    local label=$3
    local network="${SEED_NETWORK:-anvilFork}"

    local owner_address
    owner_address=$(cast wallet address --private-key "$private_key" 2>/dev/null)

    # Check if channel already exists via CLI
    local existing
    existing=$(PRIVATE_KEY="$private_key" run_ets_cli channel info "$channel_name" --network "$network" 2>&1) || true

    if echo "$existing" | /usr/bin/grep -q "not found"; then
        echo -n "    Creating $channel_name channel... "

        local result
        if result=$(PRIVATE_KEY="$private_key" run_ets_cli channel add "$channel_name" --network "$network" 2>&1); then
            echo "$result" >> "$SEED_LOG_FILE"
            echo "✓ (owner: $label / $owner_address)"
        else
            echo "⚠ failed"
            echo "$result" >> "$SEED_LOG_FILE"
        fi
    else
        echo "    $channel_name channel already exists"
    fi
}

# Create test channels using ephemeral wallets
create_test_channels() {
    echo "  Creating test channels..."

    if [[ ${#TEST_WALLET_KEYS[@]} -lt 2 ]]; then
        echo "    ⚠ Need at least 2 test wallets for channels"
        return 1
    fi

    cd "$ROOT_DIR/packages/ets-cli" || return 1

    create_channel "TestChannel1" "${TEST_WALLET_KEYS[0]}" "TestWallet1"
    create_channel "TestChannel2" "${TEST_WALLET_KEYS[1]}" "TestWallet2"

    cd - > /dev/null
}

# Create tagging records
create_tagging_records() {
    local num_records=${1:-8}
    local network="${SEED_NETWORK:-anvilFork}"

    echo "  Creating $num_records tagging records..."

    cd "$ROOT_DIR/packages/ets-cli" || return 1

    local created=0
    # Use string to track tags (avoids unbound array issues)
    CREATED_TAGS_STRING=""

    for ((i=0; i<num_records; i++)); do
        # Rotate through ephemeral test wallets
        local wallet_index=$((i % ${#TEST_WALLET_KEYS[@]}))
        local user_num=$((wallet_index + 1))
        local private_key="${TEST_WALLET_KEYS[$wallet_index]}"

        # Pick a URL - use FRESH_URLS for local/fork to ensure new targets are created
        local url
        if [[ "${SEED_USE_FAUCET:-true}" == "true" ]]; then
            # Local/fork: use fresh URLs with random suffixes for new targets
            url=$(random_element "${FRESH_URLS[@]}")
        else
            # Live networks: use standard URLs
            url=$(random_element "${TARGET_URLS[@]}")
        fi

        # Generate 2-3 random tags
        local tag_count=$((2 + RANDOM % 2))
        local tags=$(get_random_tags "$tag_count")

        # Pick a channel (50% TestChannel1, 50% TestChannel2)
        local channel_roll=$((RANDOM % 10))
        local channel
        if [[ $channel_roll -lt 5 ]]; then
            channel="TestChannel1"
        else
            channel="TestChannel2"
        fi

        echo -n "    [$((i+1))/$num_records] Applying $tags to $url (User$user_num, $channel)... "

        local result
        # Fresh test channels hold no balance; each funded test wallet pays
        # the quoted fee itself as msg.value.
        result=$(PRIVATE_KEY="$private_key" run_ets_cli tags apply "$url" "$tags" \
            --channel "$channel" \
            --self-fund \
            --network "$network" 2>&1) || true
        echo "$result" >> "$SEED_LOG_FILE"

        if echo "$result" | grep -q "Applied\|successfully"; then
            echo "✓"
            created=$((created + 1))

            # Track tags for coin waiting (string-based to avoid unbound array)
            for tag in $tags; do
                if [[ ! "$CREATED_TAGS_STRING" =~ " $tag " ]]; then
                    CREATED_TAGS_STRING="$CREATED_TAGS_STRING $tag "
                fi
            done
        else
            echo "⚠"
        fi

        # Small delay between transactions
        sleep 1
    done

    cd - > /dev/null

    echo "  Created $created/$num_records tagging records"
}

# Wait for all TAG coins to be minted
wait_for_tag_coins() {
    if [[ -z "${CREATED_TAGS_STRING:-}" ]]; then
        echo "  No tags to wait for"
        return 0
    fi

    echo "  Waiting for TAG coins to be minted..."
    echo "  (TAG coins are minted on demand via mintTagCoin())"

    local minted=0
    local failed=0

    # Convert string back to array for iteration
    for tag in $CREATED_TAGS_STRING; do
        if wait_for_tag_coin "$tag" 90; then
            ((minted++))
        else
            ((failed++))
        fi
    done

    echo "  TAG coins: $minted minted, $failed failed/timeout"
}

# Default number of tagging records to create
DEFAULT_RECORD_COUNT=4

# Main seed function
# Usage: seed_data [count]
#   count - number of tagging records to create (default: 4)
seed_data() {
    local record_count="${1:-$DEFAULT_RECORD_COUNT}"

    echo -e "${BLUE}Seeding test data ($record_count records)...${NC}"

    # Configure URLs based on profile
    configure_seed_urls

    # Check prerequisites — operational accounts need PK env vars
    if [[ -z "${ETS_DEPLOYER_KEY:-}" || -z "${ETS_PLATFORM_KEY:-}" ]]; then
        echo -e "${RED}  Error: ETS_DEPLOYER_KEY and ETS_PLATFORM_KEY must be set${NC}"
        echo "  Please ensure .env is loaded with PK-based account keys"
        return 1
    fi

    # Check if RPC is reachable
    if ! curl -s "$SEED_RPC_URL" -X POST -H "Content-Type: application/json" \
        -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}' > /dev/null 2>&1; then
        echo -e "${RED}  Error: RPC not reachable at $SEED_RPC_URL${NC}"
        if [[ "${SEED_USE_FAUCET:-true}" == "true" ]]; then
            echo "  Start the stack first: ./stack-manager.sh start all"
        else
            echo "  Check your ALCHEMY_API_KEY and network connectivity"
        fi
        return 1
    fi

    # Check if subgraph is ready (non-fatal — core seeding doesn't require it)
    if [[ -z "${SEED_SUBGRAPH_URL:-}" ]]; then
        echo "  No subgraph configured — skipping subgraph check"
    elif ! check_subgraph; then
        echo -e "${RED}  Warning: Subgraph not ready at $SEED_SUBGRAPH_URL${NC}"
        if [[ "$SEED_SUBGRAPH_URL" == *"localhost"* ]]; then
            echo "  Wait for graph-node to sync or restart it"
        else
            echo "  Check Graph Studio for indexing status"
        fi
        echo "  Continuing without subgraph (core seeding doesn't require it)..."
    fi

    # Initialize log
    mkdir -p "$(dirname "$SEED_LOG_FILE")"
    echo "=== Seed started at $(date) ===" >> "$SEED_LOG_FILE"

    # Step 0: Generate ephemeral test wallets
    generate_test_wallets "$NUM_TEST_WALLETS"

    # Step 1: Fund test wallets (from Anvil faucet or deployer)
    fund_test_accounts

    # Step 2: Create test channels (fresh channels for fork compatibility)
    create_test_channels

    # Step 3: Create tagging records
    create_tagging_records "$record_count"

    # Step 4: Wait for TAG coins (disabled by default - coins are no longer auto-minted)
    # TAG coins are now minted on-demand, not automatically for every new tag.
    # Set WAIT_FOR_COINS=true to enable waiting (e.g., for testing coin deployment).
    if [[ "${WAIT_FOR_COINS:-}" == "true" ]]; then
        echo ""
        echo "  Waiting for TAG coins (WAIT_FOR_COINS=true)..."
        echo "  Note: This may timeout if coins aren't being minted."
        echo ""
        wait_for_tag_coins
    else
        echo "  Skipping TAG coin wait (coins are minted on-demand, not auto-deployed)"
    fi

    echo ""
    echo -e "${GREEN}✓ Seed complete${NC}"
    echo "  Tagging records created successfully."
    [[ -n "${SEED_SUBGRAPH_URL:-}" ]] && echo "  Check subgraph: $SEED_SUBGRAPH_URL"
    echo "  Logs: $SEED_LOG_FILE"
}

# Execute trades on minted TAG coins
# Usage: seed_trades [count]
#   count - number of trades to execute (default: 10)
seed_trades() {
    local trade_count="${1:-10}"

    echo -e "${BLUE}Executing $trade_count trades on minted TAG coins...${NC}"

    # Configure URLs based on profile
    configure_seed_urls

    # Check prerequisites — operational accounts need PK env vars
    if [[ -z "${ETS_DEPLOYER_KEY:-}" || -z "${ETS_PLATFORM_KEY:-}" ]]; then
        echo -e "${RED}  Error: ETS_DEPLOYER_KEY and ETS_PLATFORM_KEY must be set${NC}"
        return 1
    fi

    # Check if RPC is reachable
    if ! curl -s "$SEED_RPC_URL" -X POST -H "Content-Type: application/json" \
        -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}' > /dev/null 2>&1; then
        echo -e "${RED}  Error: RPC not reachable at $SEED_RPC_URL${NC}"
        return 1
    fi

    # Check if subgraph is ready (required for trades — need to query minted coins)
    if [[ -z "${SEED_SUBGRAPH_URL:-}" ]]; then
        echo -e "${RED}  Error: SEED_SUBGRAPH_URL is empty: configure_seed_urls has not run${NC}"
        echo "  seed_trades queries the subgraph for TAG coins and cannot run without it"
        return 1
    fi

    if ! check_subgraph; then
        echo -e "${RED}  Error: Subgraph not ready at $SEED_SUBGRAPH_URL${NC}"
        return 1
    fi

    # Generate ephemeral trader wallets and fund them.
    # Trades need ETH for wrap → WETH + gas. TRADE_AMOUNTS in seed-trades.ts
    # range 0.001–0.01 WETH; 0.05 ETH per wallet covers ~3–5 max-size trades.
    local num_traders=4
    if ! generate_test_wallets "$num_traders"; then
        echo -e "${RED}  Error: Failed to generate trader wallets${NC}"
        return 1
    fi

    # fund_test_accounts uses a fixed amount; override via local trader_fund_amount.
    # We bump above the 0.01 ETH default used for tagging-record seeding.
    # Override with SEED_TRADER_FUND env var (e.g., "0.2ether") for large trades.
    local trader_fund_amount="${SEED_TRADER_FUND:-0.05ether}"
    if ! fund_test_accounts "$trader_fund_amount"; then
        echo -e "${RED}  Error: Failed to fund trader wallets${NC}"
        return 1
    fi

    # Build comma-separated trader keys for the tsx script
    local trader_keys
    trader_keys=$(IFS=','; echo "${TEST_WALLET_KEYS[*]}")

    # Run the TypeScript trading script
    # Use Node 22 via nvm; set temp directories to avoid tsx permission issues
    cd "$ROOT_DIR/packages/contracts" || return 1

    # Ensure temp dir exists and is writable
    local tmp_dir="${TMPDIR:-$HOME/.tmp}"
    mkdir -p "$tmp_dir" 2>/dev/null || true

    local node22_cmd
    if command -v fnm &> /dev/null; then
        node22_cmd='eval "$(fnm env --shell bash)" && fnm use 22'
    elif [[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]]; then
        node22_cmd="source \"${NVM_DIR:-$HOME/.nvm}/nvm.sh\" && nvm use 22"
    else
        echo -e "${RED}Error: Neither fnm nor nvm found. Install one to use Node 22.${NC}"
        return 1
    fi

    # Optional: target a specific TAG coin. Set SEED_TAG to a coin address to
    # route every trade through that coin (skips subgraph lookup of minted coins).
    local tag_arg=""
    if [[ -n "${SEED_TAG:-}" ]]; then
        tag_arg="--tag $SEED_TAG"
        echo "  Targeting specific TAG coin: $SEED_TAG"
    fi

    # Optional: force every trade to use an exact WETH amount in wei.
    local amount_arg=""
    if [[ -n "${SEED_AMOUNT_WEI:-}" ]]; then
        amount_arg="--amount-wei $SEED_AMOUNT_WEI"
        echo "  Forcing trade amount: $SEED_AMOUNT_WEI wei"
    fi

    if TMPDIR="$tmp_dir" bash -c "$node22_cmd > /dev/null 2>&1 && npx tsx scripts/debug/seed-trades.ts \
        --rpc-url \"$SEED_RPC_URL\" \
        --subgraph-url \"$SEED_SUBGRAPH_URL\" \
        --count \"$trade_count\" \
        --trader-keys \"$trader_keys\" \
        $tag_arg \
        $amount_arg"; then
        echo -e "${GREEN}✓ Trading complete${NC}"
    else
        echo -e "${RED}✗ Trading failed${NC}"
        return 1
    fi

    cd - > /dev/null
}
