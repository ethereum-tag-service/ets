# ETS Project Context for Codex

Guidance to bootstrap Codex sessions for the ETS mono-repo. Codex does **not** persist context between chats—link or paste from this file at the start of each thread.

## How to Use
- In your first message, include: working area/package, goal, related docs (link this file + any sequence docs), and constraints (timebox, no network, etc.).
- Point to relevant files with paths (e.g., `apps/temporal-processor/...`) and preferred commands.
- Mention any local changes or branches that matter.
- Task tracking: we use Beads. Start sessions with `br sync --flush-only` and do not discard `.beads/` changes.

### Quick Session Template
```
Context: working in <package/app>, task = <short goal>
Docs: docs/CODEX.md, docs/architecture/sequences/01-tag-coin-creation.md, <others>
Commands: prefer pnpm; use rg for search
Tracker: Beads (run `br sync --flush-only`; keep bead `in_progress` until PR is merged)
Notes: <env constraints, active branches, known gotchas>
```

## Repo Orientation (pnpm workspace)
- `packages/contracts` – Solidity (Hardhat 3, Ignition deployments)
- `apps/app` – Next.js web app
- `apps/temporal-processor` – Temporal workflows for TAG coin deployment
- `packages/ets-cli` – Contract CLI (Commander.js)
- Docs of interest: `docs/architecture/sequences/01-tag-coin-creation.md` (TAG coin flow)

## Core Commands
- Build: `pnpm build`; Lint: `pnpm lint`; Format: `pnpm format`
- Contracts: `cd packages/contracts && pnpm hardhat:test` (or `pnpm hardhat test test/ETS.test.ts`)
- Local stack: `./scripts/start-local-stack.sh`
- Deploy local: `cd packages/contracts && pnpm deploy:localhost && tsx scripts/configure.ts`
- Use `pnpm`, not `npm`/`npx`. Prefer `rg` for search.

## Environment
- Node: v20.19.4 (`.nvmrc`)
- pnpm: v10.14.0 (`packageManager`)
- When committing with correct Node: `PATH="/Users/User/.nvm/versions/node/v20.19.4/bin:$PATH" git commit -m "..."`

## Style & Patterns
- Formatting: double quotes, trailing commas, 2-space indent (4 for Solidity)
- TypeScript strict; avoid `any`; no barrel exports
- Biome enforced: fix issues rather than bypass; no `--no-verify`
- Migrations: prefer viem patterns over ethers in new code
- Logging: use `console.info`; production strips non-error consoles
- Prefer `for...of` over `forEach`

## Architecture Notes
- TAG coin flow: ETS emits `TagCreated` with predicted coin address; Temporal deploys ERC-20 via Zora; see `docs/architecture/sequences/01-tag-coin-creation.md`.
- Deterministic coin address via Zora factory (`ETSToken.computeCoinAddress`).
- Temporal workflows idempotent: `tag-coin-{tagId}`, checkpoints prevent duplicates.
- Three tag forms: `originalInput`, `displayVersion`, `machineName` (lowercase unique key).

## When Codex Lacks Context
- Point to the exact files and docs to load.
- If a question spans packages, specify primary vs secondary areas.
- Note any custom scripts or forks before asking for changes.
