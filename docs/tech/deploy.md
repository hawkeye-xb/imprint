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
gh repo create <username>/imprint --private --source=. --remote=origin --push
```

> CF Workers Builds 和 Pages 都**支持私有仓库**——授权 Cloudflare 的 GitHub App 时勾选这个 repo 即可。MVP 阶段先闭源；想开源时改 visibility 不影响部署。

### 2. 创建 D1 数据库

在 Cloudflare Dashboard：

```
Workers & Pages → D1 → Create database
名称：imprint        ← 必须和 apps/worker/wrangler.toml 里的 database_name 完全一致
位置：自动（亚太）
```

记录 `database_id`，替换 `apps/worker/wrangler.toml` 里的 `PLACEHOLDER_REPLACE_AFTER_D1_CREATE`。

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
| Root directory | `apps/worker` |

> Deploy 命令显式跑 migration——wrangler deploy **不会**自动 apply migrations。
> CF Workers Builds 在你账号上下文中执行 wrangler，不需要显式设置 API Token。

环境变量（在 Cloudflare Dashboard 的 Worker Settings → Variables and Secrets 配置，**不要写进 wrangler.toml**）：

| 变量 | 类型 | 值 |
|---|---|---|
| `LOGTO_ENDPOINT` | Plain text | `https://fn2daz.logto.app` |
| `LOGTO_APP_ID` | Plain text | `umq1fdqazk83xq8760z9a` |
| `LOGTO_JWKS_URI` | Plain text | `https://fn2daz.logto.app/oidc/jwks` |
| `LOGTO_AUDIENCE` | Plain text | **同 `LOGTO_APP_ID`** —— Worker 校验的是 SPA 的 ID token，audience claim 等于 client_id |
| `DASHBOARD_ORIGIN` | Plain text | `https://imprint.hawkeye-xb.com` |
| `TOKEN_HASH_PEPPER` | **Secret** | 随机 32 字节 hex；本地用 `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` 生成，复制进 Dashboard，**别贴聊天里、别 commit** |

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

| 变量 | 值 |
|---|---|
| `VITE_API_BASE` | `https://imprint-api.hawkeye-xb.com`（域名指向 Worker 后填这个；过渡期可填 `https://imprint-worker.<account>.workers.dev`） |
| `VITE_LOGTO_ENDPOINT` | `https://fn2daz.logto.app` |
| `VITE_LOGTO_APP_ID` | `umq1fdqazk83xq8760z9a` |

> Dashboard 的 `pnpm build` 会自动把 CLI 打成 tarball 放到 `dist/cli/latest.tgz`，部署后访问 `https://imprint.hawkeye-xb.com/cli/latest.tgz` 即可。无需额外配置。

### 5. 域名

```
imprint.hawkeye-xb.com      →  Pages (dashboard)
imprint-api.hawkeye-xb.com  →  Worker
```

在 Cloudflare DNS 加 CNAME 指向 Pages / Worker 域名。**绑域名后，回到 Logto Console 把这两个域名加进 SPA 的 Redirect URIs / CORS / Post sign-out URIs**：

- Redirect URI：`https://imprint.hawkeye-xb.com/callback`
- Post sign-out URI：`https://imprint.hawkeye-xb.com/`
- CORS Allowed Origin：`https://imprint.hawkeye-xb.com`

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
database_name = "imprint"
database_id = "..."
migrations_dir = "migrations"
```

每次 push 后，CF Workers Builds 跑（来自前面的 Deploy command）：

```bash
pnpm wrangler d1 migrations apply imprint --remote
```

**新 migration 只能 append**，禁止改已经 ship 过的 migration 文件。
