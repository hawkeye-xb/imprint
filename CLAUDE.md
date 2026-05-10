# Imprint — Project notes for AI assistants

This file is loaded automatically by Claude Code (and similar) when working in this repo. It encodes project-specific norms that aren't obvious from reading the code.

## What this project is

Imprint is a tool-agnostic memory layer for AI coding assistants. The product surface is intentionally tiny: **store, fetch, list** — exposed via MCP and a parallel REST API. Path conventions and taxonomy are decided by the user's AI, not by this product.

Read [`docs/product/PRD.md`](docs/product/PRD.md) and [`docs/tech/architecture.md`](docs/tech/architecture.md) before making non-trivial changes.

## Stack

- **Runtime**: Cloudflare Workers (Hono) + Cloudflare D1 (SQLite + FTS5)
- **Auth**: Logto (web dashboard) + Personal API Tokens (`imp_…`, hashed at rest) for tool integrations
- **Frontend**: Vue 3 + Vite + TypeScript on Cloudflare Pages
- **Shared**: `packages/shared` for types and zod schemas across worker & dashboard

## Conventions

- **Monorepo**: pnpm workspaces. Don't add Turborepo / Nx until the build graph actually justifies it.
- **TypeScript everywhere**, strict mode, `noUncheckedIndexedAccess`. Validate all external input with zod (`packages/shared/src/schemas.ts`).
- **MCP query whitelist**: only `ls / cat / grep / write / rm` are accepted. Any other command must return `"command not supported"`. No wildcards in `rm`. No clear-all operation. Ever.
- **All DB queries are scoped to `user_id`** derived from the authenticated token. Never accept `user_id` from request input.
- **Migrations are append-only**. Never edit a migration that has shipped.

## Deploy

Currently manual: `wrangler deploy` from `apps/worker` and `wrangler pages deploy` from `apps/dashboard`. See [`docs/tech/deploy.md`](docs/tech/deploy.md) for the full SOP.

CI/CD (Cloudflare Workers Builds on push to `main`) is planned but not yet connected. Until then, the developer who pushes changes is responsible for deploying.

## Security boundaries

- Secrets live in Cloudflare environment variables (Workers + Pages). Never in committed code, never in `wrangler.toml`.
- Local development uses `.dev.vars` (gitignored). A redacted `.dev.vars.example` is committed.
- Personal API Tokens are stored as SHA-256 hashes; the plaintext is shown to the user once at creation and never persisted.

## Working norms

- Prefer editing existing files to adding new ones.
- Don't add framework abstractions (DI containers, generic repositories, etc.) until there are at least three concrete callers.
- When the product docs and the code disagree, fix one of them in the same PR.

## Internal notes (gitignored)

`docs/internal/` is gitignored and holds per-session scaffold notes / decision logs / "where we left off" summaries. **Read it first when picking the project up after a gap** — the most recent file there describes what state the repo is in and what's next. Add a new dated file at the end of any non-trivial session.
