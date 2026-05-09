# Deployment · Imprint

最后更新：2026-05-09  
状态：草稿

---

## 原则

**不在开发者机器上 deploy。** 所有部署由 Cloudflare 监听 GitHub `main` 分支自动触发。本地只跑 dev server。

这一约束让秘钥、构建产物、部署历史都集中在 Cloudflare Dashboard 一处，避免任何一台个人机器变成事实上的发布机。

---

## 一次性接入步骤

> 这部分需要本人在 Cloudflare Dashboard 操作，无法脚本化。

### 1. 创建 GitHub repo（待用户执行）

```bash
# 推荐用 gh CLI
gh repo create <username>/imprint --public --source=. --remote=origin --push
```

repo 必须是 public（开源），或者付费版 Cloudflare 才支持 private repo。

### 2. 创建 D1 数据库

在 Cloudflare Dashboard：

```
Workers & Pages → D1 → Create database
名称：imprint-prod
位置：自动（亚太）
```

记录 `database_id`，写入 `apps/worker/wrangler.toml` 的 `[[d1_databases]]` 段。

### 3. 接入 Worker（apps/worker）

```
Workers & Pages → Create → Connect to Git
仓库：<username>/imprint
项目名：imprint-worker
根目录：apps/worker
```

**Build & Deploy 命令**（在项目设置中覆盖默认值）：

| 字段 | 值 |
|---|---|
| Install command | `cd ../.. && pnpm install --frozen-lockfile` |
| Build command | (留空) |
| Deploy command | `pnpm wrangler d1 migrations apply imprint --remote && pnpm wrangler deploy` |

> Deploy 命令显式跑 migration——wrangler deploy **不会**自动 apply migrations。
> CF Workers Builds 在你账号上下文中执行 wrangler，不需要显式设置 API Token。

环境变量（在 Cloudflare Dashboard 的 Worker Settings → Variables and Secrets 配置，**不要写进 wrangler.toml**）：

| 变量 | 类型 | 说明 |
|---|---|---|
| `LOGTO_ENDPOINT` | Plain text | Logto 实例 URL |
| `LOGTO_APP_ID` | Plain text | Logto 应用 ID |
| `LOGTO_JWKS_URI` | Plain text | Logto JWKS 端点 |
| `LOGTO_AUDIENCE` | Plain text | JWT audience，对应 Worker 域名 |
| `TOKEN_HASH_PEPPER` | Secret | PAT 哈希时拼接的 pepper，随机 32 字节 hex |

D1 binding 已经在 `wrangler.toml` 声明，Cloudflare 自动绑定到部署。

### 4. 接入 Dashboard（apps/dashboard）

```
Workers & Pages → Create → Pages → Connect to Git
仓库：<username>/imprint
项目名：imprint-dashboard
根目录：apps/dashboard
构建命令：pnpm build
输出目录：dist
```

环境变量：

| 变量 | 说明 |
|---|---|
| `VITE_API_BASE` | Worker 公网 URL，例如 `https://imprint-worker.<account>.workers.dev` |
| `VITE_LOGTO_ENDPOINT` | 同上 |
| `VITE_LOGTO_APP_ID` | 同上 |

### 5. 域名

```
imprint.hawkeye-xb.com    →  Pages (dashboard)
api.imprint.hawkeye-xb.com →  Worker
```

在 Cloudflare DNS 加 CNAME 指向 Pages / Worker 域名。

---

## 此后的部署流程

```
本地开发 → push 到 main → Cloudflare 自动构建 → 自动上线
```

不需要本机装 Cloudflare API Token，不需要 `wrangler deploy`。

如果部署失败，查 Cloudflare Dashboard 的 Build logs；构建脚本本身的 bug 用一次新 commit 修复，不要绕过。

---

## 数据库 migration

D1 migration 通过 wrangler 在 deploy 时执行：

```toml
# apps/worker/wrangler.toml
[[d1_databases]]
binding = "DB"
database_name = "imprint-prod"
database_id = "..."
migrations_dir = "migrations"
```

每次 push 后，CI 跑：

```bash
pnpm wrangler d1 migrations apply imprint-prod --remote
```

**新 migration 只能 append**，禁止改已经 ship 过的 migration 文件。
