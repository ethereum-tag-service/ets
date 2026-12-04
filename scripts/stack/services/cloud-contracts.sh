#!/usr/bin/env bash
# Cloud Contracts Service - Deploy ETS contracts to live networks

# Helper to run commands with Node 22 (required for Hardhat 3)
# Takes a single command string, e.g.: run_with_node22 "pnpm compile"
run_with_node22() {
    if command -v fnm &> /dev/null; then
        bash -c "eval \"\$(fnm env --shell bash)\" && fnm use 22 && $1"
    elif command -v nvm &> /dev/null || [[ -s "$HOME/.nvm/nvm.sh" ]]; then
        bash -c "source \"\${NVM_DIR:-$HOME/.nvm}/nvm.sh\" && nvm use 22 && $1"
    else
        echo -e "${RED:-}Error: Neither fnm nor nvm found. Install one to use Node 22.${NC:-}"
        return 1
    fi
}

cloud_contracts_deploy() {
    local environment=$1

    echo "  Environment: $environment"
    echo "  Network: $NETWORK"
    echo "  Chain ID: $CHAIN_ID"
    echo ""

    cd "$ROOT_DIR/packages/contracts"

    local deployment_dir="ignition/deployments/chain-${CHAIN_ID}"

    # Handle fresh deployment - delete existing artifacts
    if [[ "$FRESH_DEPLOY" == "true" ]]; then
        if [[ -d "$deployment_dir" ]]; then
            echo -e "  ${YELLOW}Fresh deploy requested - removing existing deployment artifacts...${NC}"
            echo "  Deleting: $deployment_dir"
            rm -rf "$deployment_dir"
            echo -e "  ${GREEN}✓ Existing artifacts removed${NC}"
            echo ""
        else
            echo "  No existing deployment artifacts found (already fresh)"
            echo ""
        fi
    elif [[ -d "$deployment_dir" ]]; then
        echo -e "  ${YELLOW}⚠ Existing deployment found at $deployment_dir${NC}"
        echo -e "  ${YELLOW}  Ignition will skip already-deployed contracts.${NC}"
        echo -e "  ${YELLOW}  Use --fresh flag to force a complete redeployment.${NC}"
        echo ""
    fi

    # Production safety check
    if [[ "$environment" == "production" ]]; then
        echo -e "${RED}⚠️  PRODUCTION DEPLOYMENT WARNING ⚠️${NC}"
        echo "You are about to deploy contracts to BASE MAINNET."
        echo "This will use real ETH for gas costs."
        echo ""
        read -p "Type 'DEPLOY' to confirm: " confirmation

        if [[ "$confirmation" != "DEPLOY" ]]; then
            echo -e "${RED}Deployment cancelled${NC}"
            return 1
        fi
    fi

    echo "  Compiling contracts (using Node 22)..."
    if ! run_with_node22 "pnpm compile"; then
        echo -e "${RED}Contract compilation failed${NC}"
        return 1
    fi

    echo ""
    echo "  Deploying contracts to $NETWORK..."
    # CRITICAL: Set HARDHAT_NETWORK env var for proper mnemonic selection
    if ! run_with_node22 "HARDHAT_NETWORK=$NETWORK pnpm deploy:$NETWORK"; then
        echo -e "${RED}Contract deployment failed${NC}"
        return 1
    fi

    echo ""
    echo "  Running post-deployment configuration..."
    if ! run_with_node22 "HARDHAT_NETWORK=$NETWORK npx tsx scripts/deployment/configure-ets.ts"; then
        echo -e "${RED}Post-deployment configuration failed${NC}"
        return 1
    fi

    echo ""
    echo "  Generating Ignition exports..."
    if ! run_with_node22 "npx tsx scripts/build/generate-ignition-exports.ts"; then
        echo -e "${YELLOW}Warning: Ignition exports generation failed (non-fatal)${NC}"
    fi

    cd "$ROOT_DIR"
    return 0
}

cloud_contracts_status() {
    local environment=$1

    printf "%-20s " "contracts:"

    local deployment_dir="$ROOT_DIR/packages/contracts/ignition/deployments/chain-${CHAIN_ID}"

    if [[ -d "$deployment_dir" ]]; then
        local journal_file="$deployment_dir/journal.jsonl"
        if [[ -f "$journal_file" ]]; then
            local last_deploy=$(tail -1 "$journal_file" 2>/dev/null | grep -o '"time":[0-9]*' | head -1 | cut -d: -f2)
            if [[ -n "$last_deploy" ]]; then
                local deploy_date=$(date -r "$((last_deploy/1000))" "+%Y-%m-%d %H:%M" 2>/dev/null || echo "unknown")
                echo -e "${GREEN}● deployed${NC} (last: $deploy_date)"
            else
                echo -e "${GREEN}● deployed${NC}"
            fi
        else
            echo -e "${YELLOW}○ partial${NC}"
        fi
    else
        echo -e "${RED}○ not deployed${NC}"
    fi
}
