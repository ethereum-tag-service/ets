# ADR-001: ETS CLI Platform / Framework Posture

| Field       | Value                          |
|-------------|--------------------------------|
| Status      | **Accepted**                   |
| Date        | 2026-03-27                     |
| Decision    | Keep Commander.js              |
| Epic        | ets-e5e (CLI audit & refactor) |

## Context

The ETS CLI (`packages/ets-cli`) is an internal operator tool for interacting with
ETS smart contracts — managing channels, tags, targets, roles, and test data across
localhost, Base Sepolia, and Base mainnet.

As part of the **ets-e5e** audit the question arose: should ETS stay on Commander.js,
or migrate to a richer CLI framework?

### Current Stack

| Dependency   | Role                         |
|--------------|------------------------------|
| Commander.js | Command routing, options, help |
| viem         | Blockchain interaction       |
| chalk        | Terminal colors              |
| ora          | Spinners                     |
| dotenv       | Environment variable loading |
| tsup / tsx   | Build and dev runner         |

The CLI is ~9 source files, 7 command groups, and zero plugins. It is private
(`"private": true`) and not published to npm.

### Frameworks Evaluated

| Framework    | Strengths                                                             | Weaknesses (for ETS today)                              |
|--------------|-----------------------------------------------------------------------|---------------------------------------------------------|
| **Commander.js** | Zero-boilerplate, familiar API, minimal deps, fast startup        | No plugin system, no built-in autocomplete or updater   |
| **oclif**    | Plugin architecture, autocomplete, installers, topic-based help, Salesforce-backed | Heavy scaffolding, class-based commands, overkill for ~7 commands |
| **Clipanion**| Typed commands via decorators, structured option parsing, Yarn-proven | Smaller ecosystem, decorator syntax adds learning curve |
| **yargs**    | Wide adoption, middleware, bash completions                          | Verbose config, less structured than Commander           |

## Decision

**Keep Commander.js** as the CLI framework.

### Rationale

1. **Right-sized for the workload.** Seven command groups, one audience (ETS operators),
   no plugins. Commander's flat, function-based registration (`setupXCommands(program)`)
   maps directly to the current source layout with no ceremony.

2. **No external distribution requirement.** The CLI is private, run via
   `pnpm ets <command>` inside the monorepo. The packaging, installer, and auto-update
   features that justify oclif are not needed.

3. **Migration cost exceeds benefit.** Rewriting commands into oclif classes or Clipanion
   decorators would touch every source file for no user-visible improvement.

4. **Ecosystem alignment.** Commander is the most widely used Node.js CLI library,
   well-maintained, and already a transitive dependency of many tools in the monorepo.

## Migration Triggers

Revisit this decision if **any** of the following become true:

| Trigger | Likely Target |
|---------|---------------|
| The CLI is published to npm or distributed as a standalone binary (e.g., via `pkg` or installers) | **oclif** — native installer support, auto-update, signed binaries |
| Command count exceeds ~20 and/or multi-level topic nesting is needed | **oclif** — topic-based help, lazy command loading |
| External plugin/extension model is required (third-party command authors) | **oclif** — first-class plugin architecture |
| The team wants decorator-based typed commands without a full framework migration | **Clipanion** — lighter lift than oclif, stronger type safety than Commander |
| Interactive prompts, wizards, or TUI flows dominate the CLI surface | Evaluate **Ink** (React for CLIs) or **@inquirer/prompts** as complements, not replacements |

Until a trigger is met, the default answer to "should we migrate?" is **no**.

## Alternatives Not Chosen

- **oclif**: Best-in-class for large, externally distributed CLIs. Overkill for a
  private 7-command operator tool. Becomes the primary migration candidate if
  distribution requirements change.

- **Clipanion**: Attractive typed-command model. Would be the lightweight upgrade path
  if the team wants stronger command-level type safety without oclif's scaffolding.
  Not justified today given the small command surface.

- **yargs**: Comparable to Commander in scope but with a less structured API.
  No compelling reason to switch laterally.

## Consequences

- No framework migration or dependency churn in the current audit epic.
- Runtime code changes (bootstrap, error handling, command structure) remain
  Commander-idiomatic.
- This document is the canonical reference so the team does not re-litigate the
  framework question from scratch.
