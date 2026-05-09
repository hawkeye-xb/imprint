# 本地开发与验证 SOP · Imprint

最后更新：2026-05-09

跑通这份 SOP 表示 Imprint MVP 在本地端到端可用——浏览器登录、签发 PAT、PAT 调 REST + MCP、撤销生效——可以进入 Cloudflare 部署。

---

## 0. 一次性准备

### 0.1 Logto Console（最少配置）

打开 Logto Console → Applications → 你的 SPA 应用。**只需确认两项**：

- **Redirect URIs** 包含 `http://localhost:5173/callback`
- **CORS allowed origins** 包含 `http://localhost:5173`

> 不需要建 API resource、不需要在哪里"勾权限"。Worker 直接验 SPA 的 ID token，audience 就是 App ID 自身。等以后真的有需要把 API 给 M2M 客户端调的时候，再升级 Logto 套餐建自定义 resource。

### 0.2 本地环境文件

`apps/worker/.dev.vars` 和 `apps/dashboard/.env.local` 已经填好了 Logto 的公开值（endpoint / app id / jwks）。**这两个文件 gitignored，不要 commit**。`TOKEN_HASH_PEPPER` 是本地占位，生产环境的 pepper 在 Cloudflare Secrets 里另存。

### 0.3 装依赖、初始化本地 D1

```bash
cd /Users/zhaowenli/github/imprint
pnpm install
pnpm --filter @imprint/worker db:migrate:local
```

`db:migrate:local` 末尾应该看到 `1 migration applied`。

---

## 1. 启动 dev server

两个终端：

```bash
# Terminal A — Worker (http://localhost:8787)
pnpm dev:worker

# Terminal B — Dashboard (http://localhost:5173)
pnpm dev:dashboard
```

---

## 2. 最短验证路径（5 分钟）

### 2.1 Worker 健康检查

```bash
curl -s http://localhost:8787/health
# 期望：{"ok":true,"fts":true}
```

`fts:true` 说明 FTS5 trigram 虚拟表建好了，CJK 检索能用。

### 2.2 浏览器登录 + 发 token

1. 访问 http://localhost:5173
2. 点 **Login** → 跳到 Logto → 注册（首次）或登录
3. 回到 `/dashboard`
4. 输入 token 名（比如 `local-test`）→ **Generate**
5. 复制以 `imp_` 开头的明文 token（**只显示这一次**）
6. 列表里出现这条 token

```bash
export IMP=imp_xxxxxxxxxxxxxxxxxxxxxx
```

### 2.3 用 PAT 调 MCP

```bash
curl -s -X POST http://localhost:8787/mcp \
  -H "Authorization: Bearer $IMP" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"query","arguments":{"command":"write notes/check hello"}}}'

curl -s -X POST http://localhost:8787/mcp \
  -H "Authorization: Bearer $IMP" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"query","arguments":{"command":"cat notes/check"}}}'
```

第二条返回里看到 `hello` 就算端到端通了。

---

## 3. 完整验证（部署前跑一遍）

跑过 Section 2 后建议把下面这套都过一遍。

### 3.1 REST API（PAT 鉴权）

```bash
BASE=http://localhost:8787
H="Authorization: Bearer $IMP"

# 写
curl -s -X POST $BASE/api/v1/memories -H "$H" -H "Content-Type: application/json" \
  -d '{"path":"projects/imprint/local","content":"hello from SOP"}' | jq

# 列索引（按一级路径聚合）
curl -s $BASE/api/v1/memories -H "$H" | jq

# 读单条
curl -s $BASE/api/v1/memories/projects/imprint/local -H "$H" | jq

# 全文搜索（trigram 索引）
curl -s "$BASE/api/v1/memories?q=hello" -H "$H" | jq

# CJK 也能搜——这是 trigram tokenizer 的关键收益
curl -s -X POST $BASE/api/v1/memories -H "$H" -H "Content-Type: application/json" \
  -d '{"path":"notes/cjk","content":"小红书的笔记草稿"}' | jq
curl -s "$BASE/api/v1/memories?q=小红书" -H "$H" | jq

# 删
curl -s -X DELETE $BASE/api/v1/memories/notes/cjk -H "$H" -w "\nHTTP %{http_code}\n"
```

### 3.2 MCP 完整命令矩阵

```bash
MCP=$BASE/mcp
post() { curl -s -X POST $MCP -H "$H" -H "Content-Type: application/json" -d "$1" | jq; }

# initialize
post '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'

# tools/list — 期望唯一工具 query
post '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# 白名单 5 条命令依次过一遍
post '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"query","arguments":{"command":"write notes/mcp hello via mcp"}}}'
post '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"query","arguments":{"command":"ls /"}}}'
post '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"query","arguments":{"command":"cat notes/mcp"}}}'
post '{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"query","arguments":{"command":"grep mcp"}}}'
post '{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"query","arguments":{"command":"rm notes/mcp"}}}'

# 安全红线 — 期望 "command not supported"
post '{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"query","arguments":{"command":"echo hi"}}}'

# 安全红线 — 期望 "wildcards not allowed"
post '{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"query","arguments":{"command":"rm *"}}}'
```

### 3.3 鉴权边界

```bash
# 不带 token — 期望 401
curl -s -X POST $MCP -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' -w "\nHTTP %{http_code}\n"

# token 格式不对 — 期望 401
curl -s -X POST $MCP -H "Authorization: Bearer not-a-real-token" -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' -w "\nHTTP %{http_code}\n"
```

### 3.4 token 撤销生效

1. Dashboard 列表里点对应行的 **Revoke**
2. 用同一个 `$IMP` 重跑 3.1 任意 curl → 期望 401

---

## 4. 重置 / 收尾

```bash
# 完全清空本地 D1，从头来
rm -rf apps/worker/.wrangler
pnpm --filter @imprint/worker db:migrate:local
```

---

## 排错速查

| 症状 | 原因 / 处理 |
|---|---|
| Dashboard 跳到 Logto 后回不到本地 | Logto 的 Redirect URIs 没含 `http://localhost:5173/callback` |
| 浏览器 Console 报 CORS | Logto 的 CORS allowed origins 缺 `http://localhost:5173`；或 Worker 的 `DASHBOARD_ORIGIN` 不是 localhost（应该已在 `.dev.vars`） |
| Dashboard 登录后调 `/api/v1/tokens` 401 | ID token 的 audience 和 Worker 的 `LOGTO_AUDIENCE` 不一致——两个都得是 SPA 的 App ID |
| `/health` 返回 `fts: false` | trigram 虚拟表没建上，跑 §4 重置后再 migrate |
| `pnpm dev:worker` 抱怨 `database_id` 是 PLACEHOLDER | 本地 dev 不读这个 id（用本地 sqlite 文件），可忽略；远程部署时必须填 |
| Logout 后又自动登回 | Logto 的 Post sign-out redirect URIs 没设 `http://localhost:5173/`；不影响登录验证，部署前再补 |

---

## 下一步

跑通这份 SOP → 进入 [`docs/tech/deploy.md`](./deploy.md) 把 D1 / Worker / Pages 在 Cloudflare 配起来。
