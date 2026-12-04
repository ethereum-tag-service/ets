#!/usr/bin/env bash
# Infrastructure Postgres helpers
#
# The shared job-queue Postgres container (ETS Core on 5435) lives in
# infrastructure/docker-compose.yml and carries the `ets.infrastructure=true`
# label. It is deliberately NOT part of the stack-manager's AVAILABLE_SERVICES
# list, so `start all` never started it — channel-api, which depends on it,
# historically assumed it was already running.
#
# After a host reboot or `docker compose down`, it is not running, and
# nothing brings it back: channel-api fails its health check.
#
# These helpers bring the required container up idempotently — `docker compose
# up -d` is a no-op when the service is already running — so the dependent
# service can self-heal regardless of entry point: `start all`, `start all
# --fresh`, or a lone `restart channel-api`.

INFRA_COMPOSE_FILE="$ROOT_DIR/infrastructure/docker-compose.yml"

# ensure_infra_postgres <compose-service> <container-name> <label>
# Ensures one infra Postgres compose service is running. Idempotent and safe to
# call from multiple dependent services in the same `start all` run. Readiness
# (port accepting connections) is left to each dependent service's own
# wait-for-postgres loop; this helper only guarantees the container is started.
ensure_infra_postgres() {
    local compose_service=$1
    local container_name=$2
    local label=${3:-$compose_service}

    if [[ ! -f "$INFRA_COMPOSE_FILE" ]]; then
        echo -e "${YELLOW}  Infra compose file not found: $INFRA_COMPOSE_FILE — skipping $label Postgres${NC}"
        return 0
    fi

    if ! command -v docker > /dev/null 2>&1; then
        echo -e "${YELLOW}  docker not on PATH — cannot ensure $label Postgres${NC}"
        return 0
    fi

    # Quiet no-op when the container is already running.
    if [[ -n "$(docker ps --filter "name=^${container_name}$" --filter "status=running" -q 2>/dev/null)" ]]; then
        return 0
    fi

    echo "  Ensuring $label Postgres is up (infra compose: $compose_service)..."
    # docker compose interpolates the ENTIRE compose file before acting, even
    # when one service is targeted. infrastructure/docker-compose.yml has an
    # unrelated alertmanager-discord service that hard-requires
    # DISCORD_WEBHOOK_URL (${VAR:?...}). We only ever bring up the Postgres
    # service (no dependents), so a throwaway value satisfies file-level
    # interpolation without ever being consumed. A real value, if set, wins.
    if ! DISCORD_WEBHOOK_URL="${DISCORD_WEBHOOK_URL:-unused-infra-postgres-bringup}" \
        docker compose -f "$INFRA_COMPOSE_FILE" up -d "$compose_service" > /dev/null 2>&1; then
        echo -e "${RED}  Failed to start $label Postgres via infrastructure/docker-compose.yml${NC}"
        return 1
    fi
    return 0
}

# Canonical infra Postgres instances — wrappers so callers don't repeat the
# compose-service / container-name / port triples.
ensure_ets_core_postgres() {
    ensure_infra_postgres "ets-core-postgresql" "ets-core-postgres" "ETS Core"
}
