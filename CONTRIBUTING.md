# Contributing

## Feedback

Bugs and feature requests go in [GitHub issues](../../issues).
Security reports follow [SECURITY.md](SECURITY.md).

## Pull requests

Pull requests target `main`. They are squash-merged.

## Checks

Node.js version: [.nvmrc](.nvmrc). Package manager: pnpm.

```bash
pnpm install
pnpm biome check <changed files>
pnpm lint:repo
pnpm --filter <package> typecheck
pnpm --filter <package> test
```
