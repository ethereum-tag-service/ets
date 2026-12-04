<!-- created: 2026-11-24 (ets-ount.12) -->
# ETS Core Processor — External Decommission Runbook

The ETS Core Processor was deleted from this repository in `ets-ount.12`
(target metadata now travels inside the tagging transaction; see
`docs/architecture/AUTONOMOUS-TARGET-DATA-SPEC.md` §13.2). The repository no
longer contains any code, CI, stack wiring, or monitoring that can start or
redeploy it. This runbook covers the **external** resources that only an
operator with Fly.io/AWS credentials can remove. Nothing here is executed by
automation; every step is idempotent and safe to re-run.

## Scope and holds

Delete only what the processor owned exclusively. Three resources look
processor-owned but are **shared — do not delete them**:

| Resource | Why it stays |
| -------- | ------------ |
| Local Docker Postgres `ets-core-postgres` (port 5435), volume `ets-core-postgres-data` | The `ets_core` database also holds Channel API's `channel_api` schema (`apps/channel-api/drizzle.config.ts`, `.env.template` `CHANNEL_API_POSTGRES_URL`). Only processor-owned objects inside it are dropped (see "Database objects"). |
| Fly app `tagcaster-processor-*`, its secrets and volumes | Owned by Tagcaster, an external app adapter: github.com/ethereum-tag-service/tagcaster. |
| Observatory Grafana Fly app | Still serves Channel API dashboards; the processor dashboards and alert rules were removed from its provisioning in `ets-ount.12`. |

## Decisions recorded by ets-ount.12

These answer the two open choices in `docs/plans/ETS-OUNT-CUTOVER-MATRIX.md`
§2.5 and §4.

- **Shared `ets_core` Postgres: Channel API stays on it; no migration first.**
  The 5435 instance (`infrastructure/docker-compose.yml` service
  `ets-core-postgresql`, volume `ets-core-postgres-data`) is kept and is now
  documented as Channel API's database (`infrastructure/CLAUDE.md`). Channel
  API owns only the `channel_api` schema and its drizzle config already scopes
  introspection to it (`schemaFilter: ["channel_api"]`), so dropping the
  processor's `public.*` objects cannot affect it. Moving Channel API to its
  own instance would add risk for no gain and is out of scope. Only the
  object-level drops in section 4 apply; the instance, volume, and
  `channel_api` schema are never deleted.
- **Tagcaster stays functional, not parked.** After `ets-ount.7` Tagcaster
  submits through Channel API and still builds and tests green, so the
  ordering risk in matrix §4 did not materialize. Its stack service
  (`scripts/stack/services/tagcaster-processor.sh`), CI workflow
  (`.github/workflows/tagcaster-processor-tests.yml`), `deploy-staging.yml`
  dispatch choice, Postgres on 5434, and observatory rows all remain. Its
  remaining enrichment-era types and wallet-pool code belong to `ets-ount.9`
  (now ethereum-tag-service/tagcaster#2).
  (Superseded by epic `ets-jzt6`: Tagcaster and all of the above moved to
  github.com/ethereum-tag-service/tagcaster.)

## 1. Fly.io apps

Processor apps (staging is the only one known to have been deployed;
production was name-reserved in tooling and may not exist):

```bash
# Discovery — confirm what actually exists before destroying anything
flyctl apps list | grep ets-core-processor || echo "no processor apps remain"
```

For each app that exists (`ets-core-processor-staging`,
`ets-core-processor-production`):

```bash
# 1a. Dependency check: confirm no shared Fly Postgres is attached.
#     If this lists a postgres cluster, check who else is attached to it
#     (flyctl postgres users list / attachments) BEFORE destroying the app;
#     detach rather than destroy anything another app uses.
flyctl postgres list
flyctl secrets list --app ets-core-processor-staging   # DB_* secrets indicate an attachment

# 1b. Destroy the app. This also deletes its machines, app-scoped secrets
#     (ALCHEMY_API_KEY, EVENTPROCESSOR_POOL_SIZE, AWS_ACCESS_KEY_ID,
#     AWS_SECRET_ACCESS_KEY, ETS_PROCESSOR_KEY, STAGING_MNEMONIC), and its
#     volumes (the `ets_checkpoints` checkpoint volume).
flyctl apps destroy ets-core-processor-staging --yes

# 1c. Verify (idempotent — safe if already gone)
flyctl apps list | grep ets-core-processor-staging && echo "STILL PRESENT" || echo "gone"
```

**Recoverability: none.** `flyctl apps destroy` is permanent — machines,
volumes (checkpoint files), and secrets are unrecoverable. That is acceptable:
checkpoints are only cursors into chain history, and the fresh `ets-ount.15`
deployment starts from its own start block. If the deploy pipeline is ever
wanted again it must be rebuilt from Git history (`git log -- apps/ets-core-processor`).

## 2. AWS DynamoDB checkpoint store

The processor's distributed checkpoint store (`CHECKPOINT_STORE=dynamodb`):

```bash
# Dependency check: the only reader (observatory collector lib/checkpoints.sh)
# was deleted in ets-ount.12; confirm nothing else scans the table:
rg -l 'ets-checkpoints' . || echo "no repo consumers"

# Destroy (idempotent: errors with ResourceNotFoundException when already gone)
aws dynamodb delete-table --table-name ets-checkpoints --region us-west-2

# Verify
aws dynamodb describe-table --table-name ets-checkpoints --region us-west-2 \
  2>&1 | grep -q ResourceNotFoundException && echo "gone"
```

Then retire the IAM user/credentials that existed only for this table
(the `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` pair set as Fly secrets).
Check IAM for other policies attached to that principal before deleting it.

**Recoverability:** table contents are gone permanently; same reasoning as
above — checkpoints are disposable cursors.

## 3. Keys, wallets, and on-chain grants (Base Sepolia)

- `ETS_PROCESSOR_KEY` / `EVENT_PROCESSOR_PRIVATE_KEY`: remove from every
  operator `.env`/`.env.local` and any secret manager entry. The repo's
  `.env.template` and all scripts no longer reference them.
- Defund the processor wallets (sweep remaining Base Sepolia ETH to the
  deployer `0x723cA26A8012Aa542DcF5612B3b953c17E2aff4E`):
  - Event Processor (HD position 2): `0x2Ec13d553A02068B15AaA5cDbc863c8eA702AD4C`
  - Pool (HD positions 10–12):
    `0x13775886B688cDe6e858b9ECC723876dff3F0724`,
    `0xB7642eaE4f7246ABfF68562b068d4fC45206B12f`,
    `0x92CFB88D6D9fFaf55827B8119f181DAa9e731352`

  **Dependency check before sweeping the pool wallets:** Tagcaster can still
  derive a wallet pool from the same `STAGING_MNEMONIC` positions 10+ when
  `EVENTPROCESSOR_POOL_SIZE` > 0. No repo config enables it, but confirm the
  deployed app does not:

  ```bash
  flyctl secrets list --app tagcaster-processor-staging | grep EVENTPROCESSOR_POOL_SIZE \
    && echo "HOLD: Tagcaster may use positions 10+; leave the pool wallets funded" \
    || echo "pool wallets unused; safe to sweep"
  ```

  ```bash
  # per wallet; idempotent in effect (second run sweeps ~0)
  cast balance <wallet> --rpc-url https://sepolia.base.org
  cast send 0x723cA26A8012Aa542DcF5612B3b953c17E2aff4E \
    --value <balance-minus-gas> --private-key <wallet-key> \
    --rpc-url https://sepolia.base.org
  ```

- On-chain `EVENT_PROCESSOR_ROLE` grants exist only on the **current** Base
  Sepolia deployment, which is superseded wholesale by the fresh `ets-ount.15`
  deployment (the role no longer exists in the contracts after `ets-ount.6`).
  No revocation transaction is required; verification on the new deployment is
  `ets-ount.15/.16`'s role query showing no processor grants.

## 4. Database objects (shared `ets_core` Postgres, local)

The shared instance stays (see holds above). Drop only processor-owned
objects. On any machine where the local stack has run:

```bash
# Dependency check: list schemas — channel_api must remain untouched
PGPASSWORD="$ETS_CORE_POSTGRES_PASSWORD" psql -h 127.0.0.1 -p 5435 -U ets_core -d ets_core \
  -c "\dn" -c "\dt public.*"

# Idempotent drops of the processor's job-queue objects
PGPASSWORD="$ETS_CORE_POSTGRES_PASSWORD" psql -h 127.0.0.1 -p 5435 -U ets_core -d ets_core <<'SQL'
DROP TABLE IF EXISTS public.jobs;        -- queue table (+ its indexes)
DROP TABLE IF EXISTS public.tag_jobs;    -- stale pre-refactor migration output, if present
DROP SCHEMA IF EXISTS drizzle CASCADE;   -- processor drizzle metadata, if migrate ever ran
SQL

# Verify channel_api untouched
PGPASSWORD="$ETS_CORE_POSTGRES_PASSWORD" psql -h 127.0.0.1 -p 5435 -U ets_core -d ets_core \
  -c "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'channel_api';"
```

A `stack-manager.sh clean` (which removes the `ets-core-postgres-data` volume
and lets Channel API re-push its schema) achieves the same end state and
remains the simplest local reset. No **remote** database holds processor
objects unless the Fly discovery in step 1a finds an attached cluster — in
that case apply the same object-level drops there, never a cluster delete,
after confirming its attachment list.

**Transition for a dev stack that was running the old processor:**
`stack-manager.sh stop all` no longer knows the `ets-core-processor` service,
so it cannot stop a processor started before this change. Once per checkout,
from the repo root:

```bash
pid_file=.stack/pids/ets-core-processor.pid
if [[ -f "$pid_file" ]] && ps -p "$(cat "$pid_file")" -o cmd= | grep -q node; then
  kill "$(cat "$pid_file")"
fi
rm -f "$pid_file"
rm -rf .stack/state/ets-core-processor
```

## 5. Final verification

```bash
flyctl apps list | grep -i ets-core || echo OK
aws dynamodb list-tables --region us-west-2 | grep -i checkpoints || echo OK
rg -l 'ets-core-processor|ETS_PROCESSOR_KEY|EVENTPROCESSOR' . \
  --glob '!docs/archive/**' --glob '!docs/plans/**' --glob '!docs/architecture/**' \
  --glob '!CHANGELOG.md' --glob '!packages/contracts/AUDIT.md' \
  --glob '!packages/contracts/ignition/deployments/**' \
  --glob '!docs/deployment/ETS-CORE-PROCESSOR-DECOMMISSION.md' \
  --glob '!docs/deployment/evidence/**' \
  --glob '!docs/deployment/KEY-MANAGEMENT.md' \
  --glob '!docs/product/canon/**' \
  --glob '!docs/development/pilot-house-v1.md' \
  || echo "repo clean"
```
