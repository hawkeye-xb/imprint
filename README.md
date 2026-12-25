# Imprint

Tool-agnostic persistent memory layer for AI coding agents over MCP (Streamable HTTP) and REST, backed by Cloudflare Workers and D1 (SQLite + FTS5).

Web Dashboard: [imprint.hawkeye-xb.com](https://imprint.hawkeye-xb.com) · MCP Endpoint: `https://imprint-api.hawkeye-xb.com/mcp` · License: [Elastic License 2.0](./LICENSE)

Authenticate once and bind a single Personal API Token across **Claude Code**, **Cursor**, **Codex**, and **Hermes Agent**. Your architectural decisions, working-style rules, and cross-project context follow you across tools, machines, and repositories without locking your notes into any single vendor's local directory.

---

## Why

Developers routinely switch between AI coding tools across tasks and machines. Today, agent memory is fragmented across incompatible local silos (`~/.claude/`, `.cursor/`, `.codex/`, `~/.hermes/`): switch editors, SSH into another workstation, or open a fresh repository, and every agent starts from amnesia.

Existing memory servers often over-engineer the storage layer — imposing fixed entity schemas, background LLM summarization pipelines, or mandatory vector databases that obscure what was actually saved and cost money while idle.

Imprint takes the opposite stance:
- **Thin, deterministic storage**: Imprint provides three primitives — store, read/search, and list — behind a 5-command shell-like surface (`ls`, `cat`, `grep`, `write`, `rm`).
- **Agent-owned taxonomy**: the storage engine imposes no folder hierarchy or session schema. The connected AI agent organizes paths (such as `users/`, `projects/<name>/`, `feedback/`, `references/`) and overwrites stale facts directly.
- **Zero-idle-cost edge deployment**: runs entirely on stateless Cloudflare Workers and Cloudflare D1 SQLite with built-in FTS5 `trigram` full-text indexing — no external vector cluster, no background workers, and sub-second cold starts.

---

## Architecture

### System Overview

```mermaid
flowchart LR
  subgraph agents ["AI Coding Agents"]
    cc["Claude Code (~/.claude.json)"]
    cursor["Cursor (~/.cursor/mcp.json)"]
    codex["Codex CLI (~/.codex/config.toml)"]
    hermes["Hermes Agent (~/.hermes/config.yaml)"]
  end

  subgraph onboarding ["Client & Web Onboarding"]
    cli["@hawkeye-xb.com/imprint-cli"]
    dash["Vue 3 Dashboard (Cloudflare Pages)"]
    wellknown["/.well-known/imprint.json"]
    logto["Logto OIDC (JWKS)"]
    cli -->|"1. Resolve api_base"| wellknown
    cli -->|"2. Loopback OAuth (127.0.0.1)"| dash
    dash <-->|"OIDC Sign-In"| logto
  end

  subgraph worker ["Cloudflare Worker (apps/worker · Hono)"]
    mcp["POST /mcp (MCP 2025-03-26 Streamable HTTP)"]
    rest["/api/v1/* (REST API: memories, tokens, whoami)"]
    patAuth["PAT Middleware (SHA-256 + Pepper)"]
    jwtAuth["Logto JWT Middleware (jose JWKS)"]
    mcp --> patAuth
    rest --> patAuth
    rest --> jwtAuth
  end

  subgraph storage ["Cloudflare D1 (SQLite)"]
    tables[("users · tokens · memories")]
    fts[("memories_fts (FTS5 trigram + sync triggers)")]
    tables -->|"AFTER INSERT / UPDATE / DELETE"| fts
  end

  agents -->|"Bearer imp_* (JSON-RPC)"| mcp
  cli -->|"Seed _imprint-usage.md + verify /whoami"| rest
  dash -->|"Mint / revoke PATs (Bearer JWT)"| rest
  jwtAuth -.->|"Verify ID token"| logto
  patAuth --> tables
  patAuth --> fts
```

### One-Command CLI Onboarding Flow

```mermaid
sequenceDiagram
  participant User
  participant CLI as imprint-cli (Local Node)
  participant Pages as Dashboard (CF Pages)
  participant Logto as Logto OIDC
  participant Worker as Imprint Worker (D1)

  User->>CLI: npx --yes @hawkeye-xb.com/imprint-cli install --tool all
  CLI->>Pages: GET /.well-known/imprint.json
  Pages-->>CLI: { api_base: "https://imprint-api.hawkeye-xb.com" }
  CLI->>CLI: Bind ephemeral HTTP callback on 127.0.0.1:PORT + CSRF state
  CLI->>Pages: Open browser at /cli-login?port=PORT&state=STATE
  Pages->>Logto: OIDC authorization (if not signed in)
  Logto-->>Pages: Verified SPA ID Token
  Pages->>Worker: POST /api/v1/tokens (Authorization: Bearer ID_TOKEN)
  Worker->>Worker: Mint imp_ token (32B base64url), store SHA-256(pepper || token)
  Worker-->>Pages: One-time plaintext PAT (imp_...)
  Pages-->>CLI: Redirect http://127.0.0.1:PORT/callback?token=imp_...&state=STATE
  CLI->>CLI: Validate Host & CSRF state, write ~/.imprint/credentials.json (0600)
  CLI->>CLI: Non-destructively merge MCP entry into detected agent configs
  CLI->>Worker: HEAD/POST /api/v1/memories/users/_imprint-usage.md (idempotent seed)
  CLI->>Worker: GET /api/v1/whoami (confirm bound account identity)
```

---

## Key Engineering Decisions

### 1. Single `query` Tool & Zero-SDK Streamable-HTTP MCP Server
**Files**: `apps/worker/src/mcp/server.ts`, `apps/worker/src/mcp/query.ts`, `packages/shared/src/query.ts`

Most MCP servers pull in `@modelcontextprotocol/sdk` (whose transport abstractions assume Node.js streams) and register separate tools for every CRUD verb, inflating tool schemas on every turn. Imprint hand-rolls the MCP `2025-03-26` Streamable-HTTP specification in ~150 lines of stateless JSON-RPC over Hono (`POST /mcp`, returning `405` on `GET /mcp` so SSE-probing clients fall back cleanly to stateless POST).

It exposes a single `query(command: string)` tool backed by a strict parser in `@imprint/shared`:

| Command | Semantics | Guardrails |
| :--- | :--- | :--- |
| `ls [path]` | List aggregated path prefixes, item counts, and relative timestamps (`~50 tokens`) | Scoped to authenticated `user_id`; max 50 entries |
| `cat <path>` | Read full memory content at exact path | Exact `(user_id, path)` lookup |
| `grep <keyword> [path]` | Full-text search across path and content, optionally scoped by path prefix | FTS5 `trigram` match (or `LIKE` fallback); max 50 hits |
| `write <path> <content>` | Create or overwrite memory at path (`ON CONFLICT(user_id, path) DO UPDATE`) | Idempotent upsert by path |
| `rm <path>` | Delete a single memory entry | Wildcards (`rm *`, `rm dev/*`) are explicitly rejected; no bulk wipe |

### 2. Three-Layer Agent Attention Architecture
**Files**: `apps/worker/src/mcp/server.ts`, `apps/cli/src/install.ts`, [`docs/blog/one-line-mcp-install.md`](./docs/blog/one-line-mcp-install.md)

Putting usage guidance solely inside `tools/list[].description` fails in practice: MCP clients lazy-load tool descriptions only *after* the model has already decided a tool might be relevant. Without an eager signal, sessions start cold and never check memory unprompted.

Imprint splits behavioral steering across three protocol layers matched to model attention:
1. **Eager System-Prompt Layer (`initialize.instructions`)**: returned during the MCP `initialize` handshake and injected directly into the host agent's system prompt. Holds concise, directive rules on *when* to act (run `ls /` at session start before asking user identity/preference questions; `write` proactively when decisions or constraints surface; overwrite stale entries).
2. **Lazy Schema Layer (`tools/list[].description`)**: consulted when invoking `query`; documents *how* to structure entries (rule/fact lead line + `**Why:**` + `**How to apply:**`), what not to store (code structure or git history recoverable from the repo), and command syntax.
3. **User-Owned Data Layer (`users/_imprint-usage.md`)**: idempotently seeded on first `imprint install`. The leading underscore sorts it to the top of `ls /`, giving the agent an immediate in-band primer that the user can edit or `rm` without forking the server.

### 3. SQLite FTS5 `trigram` Tokenizer for Unified CJK + Latin Recall
**Files**: `apps/worker/migrations/0001_init.sql`, `apps/worker/src/mcp/fts.ts`, `apps/worker/src/db/memories.ts`

SQLite's default `unicode61` FTS5 tokenizer splits on whitespace and punctuation, which fails completely on contiguous Chinese/Japanese/Korean phrases (`MATCH "小红书"` returns zero rows). Imprint configures an external-content FTS5 virtual table (`content=memories, content_rowid=rowid`, halving storage overhead) with `tokenize="trigram"`, kept synchronized via `AFTER INSERT`, `AFTER DELETE`, and `AFTER UPDATE` triggers. Overlapping 3-character windows index English identifiers and CJK text uniformly with zero external embedding API cost, while `fts.ts` probes FTS availability at runtime and falls back transparently to SQL `LIKE` if needed.

### 4. Dual-Track Auth & Peppered One-Way PAT Hashing
**Files**: `apps/worker/src/auth/tokens.ts`, `apps/worker/src/auth/middleware.ts`, `apps/worker/src/api/routes.ts`

- **Dashboard track (Logto OIDC JWT)**: the Vue 3 SPA authenticates users via Logto; the Worker verifies SPA ID tokens directly against `LOGTO_JWKS_URI` using `jose` (`audience === LOGTO_APP_ID`), restricted to `/api/v1/tokens` and `/api/v1/me`.
- **Agent track (Personal API Token)**: tokens are minted from 32 CSPRNG bytes as `imp_<base64url>` (modeled after `ghp_` prefixes for secret-scanner visibility). Plaintext is returned once; D1 stores only `SHA-256(TOKEN_HASH_PEPPER || plaintext)`.

### 5. Client Config Stability Invariants & Format-Preserving Mergers
**Files**: `apps/cli/src/install.ts`, `apps/cli/src/switch.ts`, `apps/cli/src/config.ts`, `apps/dashboard/public/.well-known/imprint.json`

Because `imprint install` writes static configuration across `M` machines × `N` coding tools, the server enforces three invariants so installed configs never silently rot: (1) `imp_*` tokens have no server-side TTL (invalidation occurs exclusively via explicit Dashboard revocation), (2) the CLI discovers the Worker URL dynamically from `<dashboard>/.well-known/imprint.json` rather than baking URLs into published tarballs, and (3) MCP config entries remain strictly backward-compatible.

On the client side, each tool's config format is mutated non-destructively:
- **Claude Code (`~/.claude.json`) & Cursor (`~/.cursor/mcp.json`)**: deep-merges `mcpServers.imprint` while preserving sibling servers, plugins, and keybindings (and automatically cleans up legacy `~/.claude/settings.json` entries from older CLI versions).
- **Codex CLI (`~/.codex/config.toml`)**: manages an idempotent `# === imprint:begin / end ===` TOML block without pulling a heavyweight TOML parser.
- **Hermes Agent (`~/.hermes/config.yaml`)**: uses the `yaml` package's AST `Document` API (`parseDocument` with `lineWidth: 0, indentSeq: false`) to mutate `mcp_servers.imprint` in place without re-folding comments, unicode, or multi-line strings.
- **Atomic account switching (`imprint switch`)**: completes fresh browser OAuth *before* overwriting any local credentials or agent config files, preventing a cancelled login from leaving tools half-wiped.

---

## Quick Start

### Connect Your AI Coding Agents (Hosted Service)

Run a single command in your terminal (or ask your AI agent to run it):

```bash
# Auto-detect and configure all supported agents installed on this machine
npx --yes @hawkeye-xb.com/imprint-cli install --tool all
```

Or target a specific agent (`claude-code`, `cursor`, `codex`, `hermes`):

```bash
npx --yes @hawkeye-xb.com/imprint-cli install --tool claude-code
npx --yes @hawkeye-xb.com/imprint-cli install --tool cursor
npx --yes @hawkeye-xb.com/imprint-cli install --tool codex
npx --yes @hawkeye-xb.com/imprint-cli install --tool hermes
```

If npm registry access is restricted, execute directly from the Cloudflare Pages tarball mirror:

```bash
npx --yes https://imprint.hawkeye-xb.com/cli/latest.tgz install --tool all
```

#### CLI Commands

| Command | Behavior |
| :--- | :--- |
| `imprint [login]` | Authenticate via browser loopback OAuth; saves PAT to `~/.imprint/credentials.json` (`0600`). |
| `imprint install [--tool <id\|all>]` | Log in if needed, merge MCP config into target tool(s), seed `users/_imprint-usage.md`, and verify `/api/v1/whoami`. |
| `imprint switch` | Complete fresh OAuth first, then atomically rebind all previously configured tools to the new account. |
| `imprint whoami [--path]` | Print the account bound to the active PAT (or print the local credentials file path). |
| `imprint logout` | Remove `~/.imprint/credentials.json` and strip `imprint` entries from all four agent config files. |

---

### Local Development & Self-Hosting

Requirements: **Node.js `>= 20`**, **`pnpm >= 10`**, and a Logto SPA application (`http://localhost:5173/callback` in Redirect URIs and `http://localhost:5173` in CORS allowed origins).

```bash
pnpm install

# Copy local environment templates (gitignored)
cp apps/worker/.dev.vars.example apps/worker/.dev.vars
cp apps/dashboard/.env.example apps/dashboard/.env.local

# Apply local D1 SQLite + FTS5 trigram migration
pnpm --filter @imprint/worker db:migrate:local

# Terminal A: start Cloudflare Worker on http://localhost:8787
pnpm dev:worker

# Terminal B: start Vue 3 Dashboard on http://localhost:5173
pnpm dev:dashboard
```

Verify FTS5 readiness, run type checks, and execute the Vitest test suites:

```bash
curl -s http://localhost:8787/health
# Expected: {"ok":true,"fts":true}

pnpm typecheck
pnpm test
```

#### Production Deployment

Production deployments are driven exclusively by Cloudflare Git integration on pushes to `main` (local `wrangler deploy` is intentionally disabled in `apps/worker/package.json` so secrets and deployment history remain centralized). See [`docs/tech/deploy.md`](./docs/tech/deploy.md) and [`docs/tech/local-dev.md`](./docs/tech/local-dev.md) for the complete Cloudflare D1, Workers, Pages, and Logto wiring guide.

---

## REST API Surface (`/api/v1`)

| Method & Route | Auth | Description |
| :--- | :--- | :--- |
| `GET /health` | None | Health check and runtime FTS5 `trigram` self-test (`{ ok, fts }`) |
| `POST /mcp` | Bearer PAT | Stateless MCP `2025-03-26` Streamable-HTTP JSON-RPC endpoint |
| `GET /api/v1/memories?q=&path=` | Bearer PAT | List aggregated path index or run FTS5 full-text search (`?q=`) |
| `POST /api/v1/memories` | Bearer PAT | Idempotent upsert by `{ path, content }` |
| `GET /api/v1/memories/:path` | Bearer PAT | Read memory entry at `:path` (`/.+` nested paths supported) |
| `PATCH /api/v1/memories/:path` | Bearer PAT | Update content at `:path` |
| `DELETE /api/v1/memories/:path` | Bearer PAT | Delete memory entry at `:path` |
| `GET /api/v1/whoami` | Bearer PAT | Return `{ userId, email, tokenId }` bound to the presented PAT |
| `GET /api/v1/me` | Logto JWT | Validate dashboard OIDC session |
| `GET / POST / DELETE /api/v1/tokens[:id]` | Logto JWT | List, mint (`imp_*`), or revoke Personal API Tokens |

---

## Project Structure

```text
apps/
  worker/               Cloudflare Worker — stateless MCP server + REST API (Hono, jose, D1)
    src/mcp/              MCP 2025-03-26 JSON-RPC server, 5-command query executor, FTS5 probe
    src/auth/             Logto JWKS verification and peppered SHA-256 PAT minting/middleware
    src/db/               D1 repositories for users, tokens, and FTS5-backed memories
    src/api/              /api/v1 Hono routes
    migrations/           Append-only D1 SQL schema & FTS5 trigram synchronization triggers
  cli/                  @hawkeye-xb.com/imprint-cli — loopback OAuth & multi-agent config installer
    src/                  login, install (JSON / markered TOML / AST YAML), switch, logout, whoami
  dashboard/            Vue 3 SPA on Cloudflare Pages — Logto login, PAT management, /.well-known
packages/
  shared/               Workspace package (@imprint/shared) — Zod schemas, types, query parser
docs/
  tech/                 Architecture specification, local verification SOP, Cloudflare deploy guide, FTS5 plan
  blog/                 Engineering deep-dives (one-liner MCP onboarding & prompt attention layers)
  product/              Product requirements and MVP scope definitions
```

---

## License

[Elastic License 2.0 (ELv2)](./LICENSE). You may freely use, modify, and self-host Imprint for personal or internal organizational use. You may not offer Imprint to third parties as a hosted or managed commercial service.

---

<details>
<summary><b>中文概述（Chinese Overview）</b></summary>

### Imprint — 跨工具通用的 AI 编程助手持久化记忆层

**Imprint** 是一个与具体客户端解耦的 AI 编程记忆层，基于 **MCP（`2025-03-26` Streamable HTTP 规范）** 与 REST API 构建，完全运行在 Cloudflare Workers 与 Cloudflare D1（SQLite + FTS5）之上。只需一次浏览器授权，即可在 **Claude Code、Cursor、Codex 与 Hermes Agent** 之间共享同一份长期上下文，切换工具、目录或电脑不再「失忆」。

**核心工程设计：**
1. **极简无状态 MCP 服务与单一 `query` 接口**：不依赖面向 Node 流设计的官方重型 SDK，用约 150 行 TypeScript 原生实现无状态 Streamable HTTP JSON-RPC，仅暴露单一 `query` 工具与 5 条白名单类 Shell 命令（`ls`、`cat`、`grep`、`write`、`rm`），不预设死板的分类表结构，目录组织权完全交由 AI 自主演进。
2. **三层注意力引导机制**：解决传统 MCP 工具描述懒加载导致 AI「装了也不用」的顽疾——在握手阶段通过 `initialize.instructions` 直接写入客户端系统提示词（定义**何时**读写记忆），在 `tools/list` 描述中收敛**如何**调用的语法，并在首次安装时自动注入排在 `ls /` 首位的 `users/_imprint-usage.md` 引导文档。
3. **D1 FTS5 `trigram` 中英混合全文检索**：采用外部内容虚拟表（`content=memories` 节省一半存储）配合 `trigram` 三字滑动窗口分词器与自动同步触发器，零外部向量库成本同时解决英文标识符与中文连续词组检索，并在运行时支持透明降级至 `LIKE`。
4. **一行命令无损接入与配置稳定性不变量**：`@hawkeye-xb.com/imprint-cli` 通过 `127.0.0.1` 本地回环完成 Logto OAuth 授权，经 `/.well-known/imprint.json` 动态解析服务端地址，并针对 JSON（Claude Code `~/.claude.json`、Cursor）、带标记块的 TOML（Codex）与保留原格式的 YAML AST（Hermes）执行幂等无损合并；`imprint switch` 采用「先完成新账号 OAuth、再原子覆盖配置」策略防止半途中断锁死。

快速接入可执行 `npx --yes @hawkeye-xb.com/imprint-cli install --tool all`；本地自托管开发参见上方 `Local Development & Self-Hosting` 章节。

</details>
