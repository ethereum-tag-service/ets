#!/usr/bin/env bash
# Cloud Explorer Service - Deploy ETS Explorer to Vercel
#
# Tagscan reads its subgraph from two server-only Vercel variables
# (apps/explorer/lib/subgraph.ts):
#   SUBGRAPH_URL   The Graph Network gateway URL of a published deployment,
#                  https://gateway.thegraph.com/api/deployments/id/<deployment id>
#   GRAPH_API_KEY  the gateway API key. Set it in Vercel from the secrets
#                  manager; this script never reads or writes it.
#
# A Graph Studio deploy does not move Tagscan. To move it, publish the new
# version to The Graph Network, then run this deploy with ETSCAN_SUBGRAPH_URL
# set to the new deployment's gateway URL.
#
# The variable is written to the Vercel environment in VERCEL_ENV, which
# cloud-deployer.sh sets to "preview" for staging. sepolia.scan.ets.xyz reads
# the explorer project's Production environment, so a staging deploy that
# writes SUBGRAPH_URL does not move that site.

# Gateway URL forms that carry no API key. The gateway also accepts
# /api/<key>/deployments/id/<id>; that form is refused here because Tagscan
# shows SUBGRAPH_URL to readers.
ETSCAN_GATEWAY_URL_PATTERN='^https://gateway\.thegraph\.com/api/(deployments|subgraphs)/id/[A-Za-z0-9]+$'

cloud_explorer_deploy() {
    local environment=$1

    echo "  Environment: $environment"
    echo "  Vercel Environment: $VERCEL_ENV"
    echo ""

    cd "$ROOT_DIR/apps/explorer"

    if [[ -n "${ETSCAN_SUBGRAPH_URL:-}" ]]; then
        if [[ ! "$ETSCAN_SUBGRAPH_URL" =~ $ETSCAN_GATEWAY_URL_PATTERN ]]; then
            echo -e "${RED}  Error: ETSCAN_SUBGRAPH_URL is not a keyless gateway URL${NC}"
            echo "  Expected: https://gateway.thegraph.com/api/deployments/id/<deployment id>"
            echo "  Vercel's SUBGRAPH_URL is unchanged."
            cd "$ROOT_DIR"
            return 1
        fi

        echo "  Updating SUBGRAPH_URL..."
        echo "    $ETSCAN_SUBGRAPH_URL"
        echo ""

        # Remove existing env var (suppress errors if not found)
        vercel env rm SUBGRAPH_URL "$VERCEL_ENV" --yes 2>/dev/null || true

        # Add new env var
        if ! printf '%s' "$ETSCAN_SUBGRAPH_URL" | vercel env add SUBGRAPH_URL "$VERCEL_ENV"; then
            echo -e "${RED}  Error: could not set SUBGRAPH_URL in Vercel ($VERCEL_ENV)${NC}"
            echo "  SUBGRAPH_URL may now be unset there. Set it before deploying:"
            echo "    printf '%s' '<gateway URL>' | vercel env add SUBGRAPH_URL $VERCEL_ENV"
            cd "$ROOT_DIR"
            return 1
        fi

        if [[ "$VERCEL_ENV" != "production" ]]; then
            echo -e "${YELLOW}  SUBGRAPH_URL was written to Vercel's $VERCEL_ENV environment. sepolia.scan.ets.xyz reads the Production environment.${NC}"
            echo ""
        fi
    else
        echo "  ETSCAN_SUBGRAPH_URL is not set: Vercel's SUBGRAPH_URL is unchanged."
        echo "  To point Tagscan at a newly published deployment, run:"
        echo "    vercel env rm SUBGRAPH_URL $VERCEL_ENV --yes"
        echo "    printf '%s' 'https://gateway.thegraph.com/api/deployments/id/<deployment id>' | vercel env add SUBGRAPH_URL $VERCEL_ENV"
        echo ""
    fi

    # Deploy to Vercel
    echo "  Deploying to Vercel..."

    local deploy_cmd="vercel deploy"

    if [[ "$environment" == "production" ]]; then
        deploy_cmd="$deploy_cmd --prod"
    fi

    if ! $deploy_cmd; then
        echo -e "${RED}Vercel deployment failed${NC}"
        return 1
    fi

    echo ""
    echo -e "${GREEN}  Explorer deployed to Vercel ($VERCEL_ENV)${NC}"

    cd "$ROOT_DIR"
    return 0
}

cloud_explorer_status() {
    local environment=$1

    printf "%-20s " "explorer:"

    # Check if vercel CLI is available
    if ! command -v vercel &> /dev/null; then
        echo -e "${YELLOW}○ vercel CLI not installed${NC}"
        return
    fi

    cd "$ROOT_DIR/apps/explorer" 2>/dev/null || {
        echo -e "${RED}○ directory not found${NC}"
        return
    }

    # Try to get project info
    local project_info=$(vercel project inspect 2>/dev/null | head -5)

    if [[ -n "$project_info" ]]; then
        echo -e "${GREEN}● linked to Vercel${NC}"
    else
        echo -e "${YELLOW}○ not linked${NC}"
    fi

    cd "$ROOT_DIR"
}
