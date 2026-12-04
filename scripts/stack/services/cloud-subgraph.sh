#!/usr/bin/env bash
# Cloud Subgraph Service - Deploy ETS subgraph to The Graph Studio

cloud_subgraph_deploy() {
    local environment=$1

    # Read and auto-bump version in version.ts
    local version_file="$ROOT_DIR/apps/data-api/src/version.ts"
    local version=""

    if [[ -f "$version_file" ]]; then
        local current_version=$(grep -o '"[0-9.]*"' "$version_file" | tr -d '"')

        if [[ -n "$current_version" ]]; then
            # Auto-increment patch version (0.0.6 -> 0.0.7)
            version=$(echo "$current_version" | awk -F. '{print $1"."$2"."$3+1}')
        fi
    fi

    if [[ -z "$version" ]]; then
        echo -e "${RED}Error: Could not read/bump version from $version_file${NC}"
        return 1
    fi

    # Every published version needs its apps/data-api/CHANGELOG.md entry. Check
    # for it before version.ts is changed, so a missing entry leaves the
    # version where it was and a rerun targets the same version.
    if ! node "$ROOT_DIR/apps/data-api/scripts/check-changelog.mjs" --publishing "$version"; then
        echo -e "${RED}Subgraph v$version was not deployed: apps/data-api/CHANGELOG.md has no complete \"## v$version\" entry.${NC}"
        echo "  Add the entry, then run this deploy again. $version_file was not changed."
        return 1
    fi

    echo "  Bumping version: v$current_version → v$version"
    sed -i "s/\"$current_version\"/\"$version\"/" "$version_file"

    echo "  Environment: $environment"
    echo "  Studio Name: $SUBGRAPH_STUDIO_NAME"
    echo "  Version: v$version"

    # Handle start block offset
    local dev_block_arg=""
    if [[ -n "$START_BLOCK_OFFSET" && "$START_BLOCK_OFFSET" != "full" ]]; then
        # Get current block from RPC
        local rpc_url=""
        case "$environment" in
            staging) rpc_url="https://sepolia.base.org" ;;
            production) rpc_url="https://mainnet.base.org" ;;
        esac

        local hex_block=$(curl -s "$rpc_url" -X POST -H "Content-Type: application/json" \
            -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}' | \
            grep -o '"result":"[^"]*"' | cut -d'"' -f4)
        # Convert hex to decimal (works in both bash and zsh)
        local current_block=$(printf "%d" "$hex_block")

        if [[ "$START_BLOCK_OFFSET" == "fresh" ]]; then
            # Use current block
            dev_block_arg="--dev-block $current_block"
            echo "  Start block: fresh (block $current_block)"
        else
            # Calculate block from offset
            local start_block=$((current_block - START_BLOCK_OFFSET))
            dev_block_arg="--dev-block $start_block"
            echo "  Start block: $start_block (current: $current_block, offset: -$START_BLOCK_OFFSET)"
        fi
    else
        echo "  Start block: full (from deployment journal)"
    fi
    echo ""

    cd "$ROOT_DIR/apps/data-api"

    echo "  Deploying subgraph (generates YAML, codegen, and deploys)..."

    # Capture output to detect failures (graph CLI exits 0 even on failure)
    local deploy_output
    local deploy_exit_code

    # Build deploy command with optional dev-block
    local deploy_cmd=""
    case "$environment" in
        staging)
            deploy_cmd="pnpm deploy:staging:base $dev_block_arg"
            ;;
        production)
            deploy_cmd="pnpm deploy:production:base $dev_block_arg"
            ;;
    esac

    deploy_exit_code=0
    deploy_output=$($deploy_cmd 2>&1) || deploy_exit_code=$?

    # Print the output
    echo "$deploy_output"

    # The deploy failed when the command exited non-zero (for example a
    # ts-node compile error, which prints none of the markers below) or when
    # its output holds a failure marker (the graph CLI can exit 0 on failure).
    # "Deployment failed:" is what scripts/deploy.ts prints when a step throws,
    # including the CHANGELOG.md entry check that runs before a Studio deploy.
    if [[ "$deploy_exit_code" -ne 0 ]] ||
        echo "$deploy_output" | grep -q "Failed to deploy\|EEXIT: 1\|error:\|Deployment failed:"; then
        echo -e "${RED}Subgraph deployment failed (exit status $deploy_exit_code)${NC}"
        # Nothing was published as v$version: put the label back so a rerun
        # targets the same version instead of the one after it.
        sed -i "s/\"$version\"/\"$current_version\"/" "$version_file"
        echo "  $version_file is back at v$current_version."
        return 1
    fi

    echo ""
    echo -e "${GREEN}  Subgraph v$version deployed to $SUBGRAPH_STUDIO_NAME${NC}"

    # Output the Studio development query URL for reference. Studio caps it at
    # 3,000 queries a day for the whole endpoint, so it is for checking the new
    # version, not for serving a site.
    local studio_query_url="https://api.studio.thegraph.com/query/87165/${SUBGRAPH_STUDIO_NAME}/v${version}"
    echo ""
    echo -e "${BLUE}  Studio development query URL:${NC}"
    echo "    $studio_query_url"
    echo ""
    echo -e "${YELLOW}  Note: Tagscan does not read this URL. It reads The Graph Network gateway.${NC}"
    echo "  To move Tagscan to v$version: publish it to The Graph Network in Studio,"
    echo "  then deploy the explorer with ETSCAN_SUBGRAPH_URL set to"
    echo "    https://gateway.thegraph.com/api/deployments/id/<deployment id>"

    # Always emit ReleaseAddressesV1 post-deploy.
    #
    # Graph Studio occasionally fails to backfill from startBlock on redeploys, leaving
    # the Release entity (and critical channel metadata) out of sync with onchain state.
    # The handleReleaseAddressesEmitted handler in ETSAccessControls.ts uses this event
    # to refresh Release AND trigger a metadata resync for known critical channels.
    # Running it after every deploy is idempotent and cheap.
    echo ""
    echo "  Emitting ReleaseAddressesV1 event for subgraph sync..."

    local network=""
    case "$environment" in
        staging) network="baseSepolia" ;;
        production) network="base" ;;
    esac

    cd "$ROOT_DIR/packages/contracts"
    # Capture exit code and output. The script's success string is not a stable contract;
    # a refactor of the log line would silently pass this check and leave the subgraph
    # stale. Bail on non-zero exit instead.
    local emit_output
    local emit_exit
    emit_output=$(HARDHAT_NETWORK="$network" npx tsx scripts/deployment/emit-release-addresses.ts 2>&1)
    emit_exit=$?
    if [[ "$emit_exit" -eq 0 ]]; then
        echo -e "${GREEN}  ✓ ReleaseAddressesV1 emitted${NC}"
    else
        echo -e "${RED}  ✗ ReleaseAddressesV1 emission failed (exit $emit_exit)${NC}"
        # Surface the first actionable error line, plus the tail for context
        local error_line
        error_line=$(echo "$emit_output" | grep -i "error\|revert\|failed\|insufficient" | head -1)
        if [[ -n "$error_line" ]]; then
            echo -e "${RED}    Reason: $error_line${NC}"
        fi
        echo "    Last 10 lines of output:"
        echo "$emit_output" | tail -10 | sed 's/^/      /'
        echo -e "${RED}  Subgraph Release + critical channels will be out-of-sync — rerun manually:${NC}"
        echo -e "${RED}    HARDHAT_NETWORK=$network npx tsx scripts/deployment/emit-release-addresses.ts${NC}"
        cd "$ROOT_DIR"
        return 1
    fi

    cd "$ROOT_DIR"
    return 0
}

cloud_subgraph_status() {
    local environment=$1

    printf "%-20s " "subgraph:"

    # Read version from version.ts
    local version_file="$ROOT_DIR/apps/data-api/src/version.ts"
    local version=""

    if [[ -f "$version_file" ]]; then
        version=$(grep -o '"[0-9.]*"' "$version_file" | tr -d '"')
    fi

    if [[ -n "$version" ]]; then
        echo -e "${GREEN}● version v$version${NC} ($SUBGRAPH_STUDIO_NAME)"
    else
        echo -e "${YELLOW}○ version unknown${NC}"
    fi
}
