# Imprint — MVP 建设日志

从零到 production，端到端可用的全过程总结。读这一篇能拿到全貌；具体实现细节散在 `docs/tech/` 和代码里。

---

## 这是个什么东西

**面向 AI 编程助手的、跨工具长期记忆层**。

- 一个 token 同时插进 Claude Code / Cursor / Codex / Windsurf 等 MCP 客户端
- 用户走到哪台机器、用哪个工具、跨任意项目目录，AI 看到的是同一份记忆
- 产品表面刻意做小：**store / fetch / list** 三件事，分别走 MCP 和镜像的 REST API
- 路径分类、记忆分门别类的策略，**完全交给 AI 自己**——产品不强加 schema

---

## 最终架构

```
                 ┌──────────────────────────────────┐
   AI tool ─────▶│  MCP / REST  ─────▶  Worker      │
   (CC/Cursor/   │  HTTPS + PAT       (Hono on CF)  │
    Codex/...)   │                       │          │
                 │                       ▼          │
                 │                    D1 (+FTS5)    │
                 └──────────────────────────────────┘
                              ▲
                              │
   User ─▶ Dashboard ─▶ Logto ┘
   (browser)  (Vue SPA on Pages)
```

**Stack**：

- **Worker**：Cloudflare Workers + Hono，TypeScript strict，~600 LOC
- **DB**：Cloudflare D1（SQLite）+ FTS5 trigram tokenizer（中英文都能 grep）
- **Web**：Vue 3 + Vite + Pinia + vue-router + `@logto/vue` 3.x，部署 Cloudflare Pages
- **Auth**：Logto Cloud（dashboard 登录）+ Personal API Tokens（工具集成；`imp_` 前缀，pepper-加盐 SHA-256 仅存 hash）
- **CLI**：发到 npm（`@hawkeye-xb.com/imprint-cli`），零运行时依赖，tsup 打 ESM 单文件
- **Monorepo**：pnpm workspaces，三个 app（worker / dashboard / cli）+ 一个共享 schema 包

---

## 用户上手路径（"一句话指令"）

朋友的 AI agent 拿到一个 URL，不需要任何额外提示就能装好：

```text
请把这个服务接进来当我的记忆层： https://imprint.hawkeye-xb.com
```

AI 干的事：

1. WebFetch 那个 URL → 在静态 HTML 里看到 install 一行命令（SPA 加载前的 fallback 内容）
2. 跑 `npx --yes @hawkeye-xb.com/imprint-cli install`
3. CLI 起本地随机端口 → 自动开浏览器到 dashboard `/cli-login`
4. 用户点一下 Logto Authorize
5. Dashboard 通过 Logto JWT 调 worker `POST /api/v1/tokens`，把明文 PAT 重定向回 `localhost:<port>/callback?token=...`
6. CLI 收到 token → 写进对应工具的 MCP 配置（不破坏用户其他 MCP server）
7. 重启 AI 工具，新会话里 imprint MCP server 就在了

**用户实际操作**：浏览器点一次 Authorize。其余全自动。

---

## 阶段拆解

### 1. Scaffolding（约 1 小时）

- pnpm monorepo：`apps/{worker,dashboard,cli}` + `packages/shared`
- 没上 Turborepo / Nx——workspace 自带的足够；不在三个 caller 之前不引抽象
- TypeScript 全项目 strict + `noUncheckedIndexedAccess`，外部输入一律走 zod
- ELv2 license（短期闭源、长期开源都不冲突）

### 2. Worker / API（核心）

- **Hono** 而不是 itty-router：路由 + middleware + CORS + error handler 一站式
- **MCP 手撸**：参考 spec 2025-03-26，~150 LOC，方法只覆盖 `initialize / tools/list / tools/call / ping / notifications/*`。**没用 `@modelcontextprotocol/sdk` 是因为它的 transport 假设 Node streams，Worker 兼容性未知**——手撸更安心，没坑
- **白名单 = 安全边界**：`packages/shared/src/query.ts` 解析的 5 条命令（`ls / cat / grep / write / rm`），`rm` 拒绝任何通配符。任何不在白名单的命令一律返 `"command not supported"`。这是 product 红线，不可让步
- **数据 scope 永远在 worker 端绑死 user_id**——从 token 反查的 user_id，**绝不接受请求里传 user_id**
- **PAT 存储**：`imp_<32-byte base64url>`，存的是 `SHA-256(pepper + plaintext)` 的 hex。明文只在创建时给前端一次

#### FTS5 选 tokenizer 的坑

architecture.md 最初推荐 `unicode61`——实测：**对连续中文不分词**，`MATCH '"小红书"'` 返回空。换成 **`trigram`**（D1 自带）后：

- 索引重叠的 3 字符窗口，语言无关
- 英文 (`Swift`, `macOS`) 和中文 (`小红书`, `推荐算法`) 都能命中
- 唯一代价：长度 < 3 的 query 匹配不到

代价对 MVP 可忽略，价值（CJK 用户能用）巨大。

#### Logto 验签：access token vs ID token

按 OAuth 规矩，dashboard 应该拿 access token 调 API，audience 是自定义的 API resource identifier。**Logto Cloud 免费档不能建自定义 API resource**——只有内置的 Management API 可用，但 SPA 拿不到该 resource 的 token。

替代方案：**直接验签 ID token，audience = SPA App ID**。

- 严格说是 OIDC 的 anti-pattern（ID token 给客户端"知道用户身份"用，不是 API 鉴权用）
- 但闭源单租户 MVP 完全够；以后真有第三方 API 需求再升级 Logto 套餐切回 access token

### 3. Dashboard

- Vue 3 SPA，4 个路由：home / login / callback / dashboard / cli-login
- `@logto/vue` 3.x 装好就用：`signIn(callbackUrl)` → Logto → `/callback` 用 `useHandleSignInCallback`
- Token CRUD UI：明文只在创建那一刻显示，复制按钮 + 警告语
- `/cli-login` 是 CLI 走 OAuth 的中转：读 query 参数（`port`/`state`/`name`）→ 调 `/api/v1/tokens` 拿明文 → 重定向到 `http://localhost:<port>/callback?token=...&state=...`

未登录时，把 CLI 参数暂存 sessionStorage，触发 Logto 登录，登录回来检测 sessionStorage 然后回到 `/cli-login` 续接。

### 4. CLI

设计目标：**零依赖、零配置、跨平台、AI agent 直接能调**。

- TypeScript + tsup → ESM 单文件 ~10KB
- 用 Node builtins：`http` / `crypto` / `child_process` / `fs/promises` / `os` / `net`
- 命令：`login`（默认）/ `install` / `logout` / `whoami` / `--help`

#### Login = OAuth localhost callback

参考 wrangler / gh 的实现：

1. 起 `127.0.0.1:<random>` HTTP server
2. 用 `state` 随机串防 CSRF
3. 开浏览器到 `<dashboard>/cli-login?port=...&state=...&name=...`
4. 5 分钟超时
5. 回调收到 → 校验 `state` → 写 `~/.imprint/credentials.json`（mode 0600）
6. 浏览器收到 success HTML 页面 + `history.replaceState({}, "", "/")` 抹掉 URL 里的 token

只接受 Host 头是 localhost 的回调，外部攻击者无法绑用户的 loopback 端口。

#### Install = 写各家 MCP 配置

每个工具的配置位置和格式都不同，但合并逻辑统一：

- **Claude Code** `~/.claude/settings.json`：JSON 合并 `mcpServers.imprint`，其他键不动
- **Cursor** `~/.cursor/mcp.json`：同 JSON 合并
- **Codex** `~/.codex/config.toml`：用 `# === imprint:begin / end ===` 包住自己那一段；幂等替换；不解析 TOML（避免依赖 TOML 库）

每次 install 都重新解析现有文件、merge、写回——重复跑不堆叠。

### 5. 分发

#### 5.1 第一阶段：tarball-via-Pages

- `pnpm pack` 出 `.tgz`，prepare-cli.sh 在 dashboard build 阶段把它塞进 `dist/cli/latest.tgz`
- 用户命令：`npx --yes https://imprint.hawkeye-xb.com/cli/latest.tgz install`
- 优点：零 npm 账号需求；缺点：URL 长

#### 5.2 第二阶段：npm publish

- 包名 `@hawkeye-xb.com/imprint-cli`（npm scope 允许点号）
- bin 里同时注册 `imprint` 和 `imprint-cli` 两个 alias，让 `npx --yes @hawkeye-xb.com/imprint-cli` 能按 package-name 末段匹配 bin
- npm 强制 2FA：用 **Granular Access Token** + 勾 "Bypass 2FA when publishing" 一次性发布
- 用户命令缩短为：`npx --yes @hawkeye-xb.com/imprint-cli install`

tarball 路径作为 fallback 仍然保留（dashboard build 还在打）。

#### 5.3 well-known indirection

worker URL（`imprint-api.<custom-domain>`）和 dashboard URL（`imprint.<custom-domain>`）不绑死在 CLI 里：

- `apps/dashboard/public/.well-known/imprint.json` 声明当前 `api_base`
- CLI 启动时 fetch 一次：`<DASHBOARD_URL>/.well-known/imprint.json` → 读 `api_base`
- 优先级：环境变量 `IMPRINT_API_BASE` > well-known > 硬编码 fallback

后续如果 worker 域名换了——改这一个 JSON 文件 + 重 deploy dashboard，**已发布的 npm 包不需要动**。

#### 5.4 AI-friendly home page

Vue SPA 默认 `<div id="app"></div>` 是空的，AI agent 用 WebFetch 抓首页只看到空壳子。

解决：往 `#app` 里塞静态 fallback 内容（含 install 命令完整描述）。Vue 在浏览器端 mount 后会替换掉这段；AI agent / 不执行 JS 的爬虫看到的就是这段说明。

### 6. 部署

CF 那边的事：

- **D1**：`wrangler d1 create imprint` → `database_id` 写回 `wrangler.toml`
- **Migration**：`wrangler d1 migrations apply imprint --remote`
- **Worker**：`wrangler deploy` + 5 个 secret 用 `wrangler secret put` 设进去（TOKEN_HASH_PEPPER + 4 个 LOGTO_*）
- **Pages**：`wrangler pages project create` + `wrangler pages deploy`
- **CORS**：`DASHBOARD_ORIGIN` 设成逗号分隔 allowlist，prod 自定义域名 + Pages 默认域名都允许
- **自定义域名**：CF Dashboard 里给 Worker 和 Pages 各绑一个，CF 自动配 DNS + SSL

CI/CD 暂时没接 GitHub Actions——MVP 阶段宁可手 deploy 也不引入构建复杂度。后续接 CF Workers Builds 即可。

### 7. AI 行为：双层注入（initialize.instructions + tool description）

最初版本把所有指令塞进 MCP `tools/list` 的 description 字段，~340 词。这有效——但有个被低估的事实：**description 是延迟加载的**，agent 只在决定调具体工具时才把它读进 context。如果 agent 还没意识到该用 imprint，永远看不到 description。

观察到的行为分裂：

- 用户问"你知道我是谁吗"——agent 看 MCP 列表里有 `user-imprint`，主动读 description，触发 `ls /`，没问题
- 用户给一个普通工作请求——agent 不会先逐个读 MCP 工具的描述，直接动手；imprint 永远没机会被加载
- Cursor 比 CC 更明显，因为 CC 自带 auto-memory 兜底；Cursor 必须用户明说 "imprint" 才查

修复：MCP 规范（2025-03-26）在 `initialize` 响应里有顶级 `instructions?: string` 字段。Claude Code / Cursor 都会把它直接注入 system prompt，**和 user rules 并列**——这才是注入"何时调用"的正确层。

```ts
// apps/worker/src/mcp/server.ts
case "initialize": {
  return {
    jsonrpc: "2.0", id,
    result: {
      protocolVersion: "2025-03-26",
      capabilities: { tools: {} },
      serverInfo: { name: "imprint", version: "0.0.1" },
      instructions: SERVER_INSTRUCTIONS,  // ← 关键
    },
  };
}
```

指令分两层：

- **`initialize.instructions`（即时层，~140 词）**：何时调用、为什么调用——"先 `ls /`、主动 write、矛盾就 update / rm"。每会话开头就进 system prompt。
- **`tools/list[].description`（延迟层）**：怎么用——白名单语法、path 约定、该存什么不该存什么。agent 调用工具时才读。

行为验证：改完之后 Cursor 给"今天下午建议我做点啥"这种开放请求，agent 主动 `ls /` 然后 `cat` 9-10 次，给出基于 imprint 内容的具体回答。CC 一样。这是 description-only 阶段从未达到的跨工具一致性。

边界（已知）：纯任务级请求（"写个 TS 小工具，先对齐风格"）agent 仍可能选择直接问用户当前任务偏好，而不是去查 `users/working-style.md`。从 agent 视角这是合理的——你说的就是"对一下风格"。要把这种边界也覆盖，要么 instructions 措辞再加狠（明示"写代码或问编码偏好前先查 `users/`"），要么退到 host-level always-apply rule（opt-in 写 `~/.claude/CLAUDE.md` / `~/.cursor/rules/imprint.mdc`）。后者侵入用户全局配置，所以暂时不默认。

### 8. Bootstrap：让首次 ls / 自带说明书

`imprint install` 写完 MCP 配置后，CLI 末尾多走一步：往用户的 imprint 里写一份默认协作约定 `users/_imprint-usage.md`（仅当文件不存在；幂等）。

```ts
// apps/cli/src/install.ts
async function bootstrapUsageDoc(token, apiBase) {
  const url = `${apiBase}/api/v1/memories/users/_imprint-usage.md`;
  const head = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (head.status === 200) return;  // 用户已经定制过；不动
  if (head.status !== 404) return;  // 未知错误；跳过（非致命）
  await fetch(`${apiBase}/api/v1/memories`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ path: "users/_imprint-usage.md", content: USAGE_DOC }),
  });
}
```

为什么有用：

- 文件名下划线开头，按字母序首位——agent 第一次 `ls /` 时它最显眼
- 内容写明何时触发、path taxonomy、entry shape（rule + **Why:** + **How to apply:**）、隐私红线
- 是用户自己的数据，可随手编辑或 `rm`，不会被重新覆盖（`head.status === 200` 短路）

这是 instructions 的第三层加固——指令在 system prompt（即时层）、syntax 在 tool description（延迟层）、协作约定在 usage doc（用户文件层）。三层互为兜底。

---

## 安全红线（写下来防自己后悔）

- MCP 命令白名单**只能减不能加**——任何新命令进入需要重写一遍威胁模型
- `rm` 永远不接通配符；不存在"清空所有"操作
- DB 查询 100% 用从 token 反查的 `user_id`；**绝不接受请求里传 user_id**
- Migration **追加式**——已 ship 的 migration 文件一行都不能改
- Secrets 全在 CF Dashboard / `wrangler secret put`，**绝不在 wrangler.toml 或 commit 里**
- 本地 `.dev.vars` / `.env.local` gitignored；分发的 example 文件占位符
- `TOKEN_HASH_PEPPER` 用 32 字节随机 hex，pepper 文件 mode 0600
- 安装 install 完，浏览器 callback 页面用 `history.replaceState` 抹掉 URL 里的 token

---

## 决定与权衡（给后来人参考）

| 决策 | 选了 | 拒绝了 | 理由 |
|---|---|---|---|
| MCP 实现 | 手撸 JSON-RPC 路由 (~150 LOC) | `@modelcontextprotocol/sdk` | SDK transport 假设 Node streams，Worker 兼容未验证；手撸控制力强 |
| FTS5 tokenizer | `trigram` | `unicode61` | unicode61 不分中文连续字 |
| 鉴权 | 验 ID token (audience=AppID) | 验 access token (custom resource) | Logto 免费档不能建自定义 API resource |
| Dashboard 框架 | Vue 3 SPA | SSR / Astro | SPA 加 SEO/AI fallback 的成本远低于上 SSR |
| CLI 分发 | npm + tarball-fallback 双轨 | 仅 tarball / 仅 npm | npm 体验最好，tarball 给不想依赖 npm 的用户兜底 |
| CLI bin 名 | 同时 `imprint` 和 `imprint-cli` | 单 `imprint` | npx 按包名末段匹配 bin，`imprint-cli` 必须存在 |
| API URL 注入 CLI | 远端 well-known JSON | 编译时 hardcode | 换域名/迁移不需要重发 npm 包 |
| AI 行为指引 | MCP tool description | 工具特定 system prompt 文件 | description 跨工具自动生效；不污染用户 CLAUDE.md/.cursorrules |
| 单元测试 | 暂缓（端到端验证为主） | 现在就铺 vitest | MVP 阶段用真实流程跑通比测试覆盖率更划算；query 解析等安全边界后续补测 |

---

## 已落地（0.1.x → 0.2.0）

- [x] **`initialize.instructions` 字段**：把"何时调用 imprint"从 tool description（延迟层）提到 system prompt（即时层）。Worker 重新部署后跨 CC + Cursor 行为一致
- [x] **CLI install bootstrap `users/_imprint-usage.md`**：装机末尾幂等写入默认协作约定，让首次 `ls /` 自带说明书

## 下一步（v0.2 备忘）

- [ ] CF Workers Builds 接 GitHub，push to main 自动部署（**当前 CLAUDE.md 写的"auto-deploy"是 aspiration，实际还是 `wrangler deploy` 手发**）
- [ ] vitest 单测，**重点覆盖 `packages/shared/src/query.ts` 白名单解析**——这是安全边界
- [x] **修复 CLI install 写入路径**（2026-05-10）：`installClaudeCode` 改为写 `~/.claude.json`（user scope），因为 `~/.claude/settings.json` 的 `mcpServers` 字段 Claude Code 不读。同时加了 scope 说明，让用户知道 imprint 是全局可用的。
- [x] **项目根添加 `.mcp.json`**（2026-05-10）：用 `${IMPRINT_API_KEY}` 环境变量引用 API key 后提交仓库。开发者 clone 后设环境变量，Claude Code 打开项目自动提示 approve——这是最好的 dogfooding。详见 `CLAUDE.md`。
- [x] **修正 CLAUDE.md 部署描述**（2026-05-10）：不再写"push to main 自动部署"（实际还是手动 `wrangler deploy`），改为准确描述当前流程并注明 CI/CD 未接入。
- [ ] **`instructions` 措辞补强**：当前对纯任务级请求（"写个新工具，先对齐风格"）触发不到——agent 选择直接问用户当前任务偏好。把"写代码 / 设计模块 / 询问编码偏好前"也明确纳入触发条件；或退路是 host-level always-apply rule（opt-in 写 `~/.claude/CLAUDE.md` / `~/.cursor/rules/imprint.mdc`）
- [ ] Codex CLI 如果 HTTP MCP transport 不稳，加一个 stdio bridge 子命令（`imprint mcp-stdio` 把 stdin/stdout 桥接到 prod HTTP /mcp）
- [ ] 多工具支持：Windsurf、Continue（VS Code 插件）等
- [ ] 用量监控：CF Workers analytics + Logto MAU 看板
- [ ] 真开源准备：scope 改成 `@imprint/cli` 或类似无个人前缀；README / CONTRIBUTING / 贡献门槛
- [ ] Rate limiting：每个 token 每分钟 N 次（避免一个失控 agent 把记忆刷爆）
- [ ] CLI auto-detect 模式：`imprint install` 不带 `--tool` 时自动扫 `~/.claude` `~/.cursor` `~/.codex` 目录，全部已存在的工具批量装

### 2026-05-10 踩坑记录

**MCP scope 混淆**：`claude mcp add` 默认 `--scope local`（仅当前目录生效）。用户从其他目录开新终端，imprint 就消失了。Imprint 的产品定位是"跨项目、跨目录"，CLI install 应默认写 user scope（`~/.claude.json` 顶层），已在本次修复中落实。

**settings.json vs .claude.json**：`~/.claude/settings.json` 的 `mcpServers` 是 Claude Desktop 格式，Claude Code 完全不读。Imprint CLI 之前一直写错地方——这就是为什么作者自己的 imprint MCP 从来没生效过的根因。

---

## 给未来打开这个 repo 的自己 / 协作者

1. **先读 [`docs/product/PRD.md`](product/PRD.md) 和 [`docs/tech/architecture.md`](tech/architecture.md)** 再动代码
2. **本地跑通用 [`docs/tech/local-dev.md`](tech/local-dev.md)** 那个 SOP——前置条件 / 启动 / 验证 都在里面
3. **部署看 [`docs/tech/deploy.md`](tech/deploy.md)**——D1、Worker、Pages、Logto、域名、CORS、secrets 一套全
4. **本仓库的 `docs/internal/` 是 gitignored 的**——里面是历次会话留下的"上次讲到哪儿了"备忘，断断续续的工作就靠它接续
5. **改 `packages/shared/src/query.ts` 之前停一秒**——白名单是安全边界，每动一行需要重新审 threat model

---

最后更新：2026-05-10
状态：MVP 在 prod 跑通；自己 + 朋友可用；未开源；CLI install 路径已修复 + .mcp.json dogfooding 已落地
