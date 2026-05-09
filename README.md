# Imprint

> Your AI context, imprinted on you — not on any tool.

Tool-agnostic memory layer for AI coding assistants. Register once, get a token, plug it into Claude Code / Cursor / Codex / Windsurf — your memory follows you across tools, devices, and project directories.

**Status**: pre-MVP scaffolding. Not yet usable.

## Why

You use multiple AI coding tools and switch between them based on cost or capability. Today your context is locked into whichever tool you happened to use yesterday — change tools, change machines, change project directories, and you start from scratch.

Imprint is a thin storage layer (`store / fetch / list`) exposed over MCP and HTTP. Your AI decides what to remember, where to put it, and when to recall it. The product imposes no taxonomy.

## Architecture

```
AI tool (Claude Code / Cursor / …)
        │ MCP over HTTP (Bearer PAT)
        ▼
Cloudflare Worker  ──►  Cloudflare D1 (SQLite + FTS5)
        │
        └──►  Logto (auth for the dashboard)

Cloudflare Pages (Vue 3 dashboard)  ──►  generate PAT, copy MCP config
```

See [`docs/tech/architecture.md`](docs/tech/architecture.md) for details.

## Repo layout

```
apps/
  worker/        Cloudflare Worker — MCP server + REST API
  dashboard/     Vue 3 SPA — Cloudflare Pages
packages/
  shared/        Types + zod schemas shared between worker & dashboard
docs/            Product, technical, and planning docs
```

## Development

Requirements: Node ≥ 20, pnpm ≥ 10.

```bash
pnpm install
pnpm dev:worker      # local Cloudflare Worker dev server
pnpm dev:dashboard   # local Vite dev server
```

## Deployment

Push to `main` → Cloudflare auto-deploys. See [`docs/tech/deploy.md`](docs/tech/deploy.md) for the one-time GitHub ↔ Cloudflare wiring.

Local `wrangler deploy` is **not** the supported workflow. CI is the source of truth.

## License

[Elastic License 2.0](LICENSE). You may use, modify, and self-host. You may not sell Imprint as a hosted service to third parties.
