# 技术架构 · Imprint

最后更新：2026-05-09  
状态：草稿

---

## 一、设计原则

**产品只提供三件事：存、取、列。**  
路径分类、层级组织、命名约定——全部交给用户的 AI 自主决定。产品不强制任何分类体系。

---

## 二、系统全景

```
┌─────────────────────────────────────────────────────────┐
│                     用户的 AI 工具                       │
│         Claude Code / Cursor / Codex / Windsurf          │
└──────────────────────────┬──────────────────────────────┘
                           │ MCP over HTTP (Streamable HTTP)
                           │ Authorization: Bearer <PAT>
┌──────────────────────────▼──────────────────────────────┐
│              Cloudflare Workers                          │
│                                                          │
│   /mcp          MCP Server (query 接口，白名单命令)        │
│   /api/v1/*     REST API (同等能力，供 curl/CLI 使用)     │
│   /auth/*       Logto 回调处理                           │
└──────────────┬──────────────────────┬───────────────────┘
               │                      │
    ┌──────────▼──────────┐  ┌────────▼────────┐
    │   Cloudflare D1     │  │     Logto        │
    │   (SQLite + FTS5)   │  │   (用户认证)      │
    │                     │  │                  │
    │   users             │  │  注册/登录        │
    │   tokens (PAT)      │  │  JWT 签发         │
    │   memories          │  └─────────────────┘
    │   memories_fts      │
    └─────────────────────┘

┌─────────────────────────────────────────────────────────┐
│              Cloudflare Pages                            │
│              Vue 3 Dashboard                             │
│   登录 → 生成 PAT → 复制 MCP 配置片段                    │
└─────────────────────────────────────────────────────────┘
```

---

## 三、数据模型（D1 Schema）

```sql
-- 用户表（Logto 同步过来的 user_id）
CREATE TABLE users (
  id          TEXT PRIMARY KEY,  -- Logto sub claim
  email       TEXT UNIQUE NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Personal API Token（供 MCP / HTTP API 使用）
CREATE TABLE tokens (
  id          TEXT PRIMARY KEY,  -- UUID
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,     -- 用户自己起的名字，如 "Claude Code MacBook"
  last_used   INTEGER,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- 记忆主表
CREATE TABLE memories (
  id          TEXT PRIMARY KEY,  -- UUID
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  path        TEXT NOT NULL,     -- AI 自定义路径，如 "dev/xisper" 或 "life/health"
  content     TEXT NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- FTS5 全文检索虚拟表
CREATE VIRTUAL TABLE memories_fts USING fts5(
  path,
  content,
  content=memories,
  content_rowid=rowid,
  tokenize="unicode61"
);

-- 索引
CREATE INDEX idx_memories_user_path ON memories(user_id, path);
CREATE INDEX idx_memories_user_created ON memories(user_id, created_at DESC);
```

---

## 四、MCP Server 设计

### 传输协议
使用 **Streamable HTTP**（MCP 2025-03-26 规范），Cloudflare Workers 原生支持。

### 安装时行为：CLAUDE.md 注入

用户配置 MCP 后，Imprint 自动往 `~/.claude/CLAUDE.md` 写入一段指令：

```
## Imprint Memory Service
You have a personal memory service connected.
At the start of each session, call query("ls /") to get your memory index.
When you learn something worth keeping, call query("write <path> <content>").
When you need context, call query("cat <path>") or query("grep <keyword>").
```

此后每次 session 开始，AI 无需额外配置，自动知道 Imprint 的存在和用法。

### 元数据索引

`query("ls /")` 返回轻量索引，不含具体内容：

```
dev/xisper      12 条（2天前更新）
investment/etf   8 条（1周前）
personal         3 条（1个月前）
```

~50 tokens。AI 读完知道有什么，按需决定是否深入读取。  
每次写入操作同时更新索引，保持实时准确。

### 暴露的工具：单一 query 接口

```typescript
query(command: string): string
```

**支持的命令（白名单）：**

| 命令 | 等价语义 | 示例 |
|---|---|---|
| `ls [path]` | 列出路径下的记忆 | `ls dev/` |
| `cat <path>` | 读取具体内容 | `cat dev/xisper` |
| `grep <keyword> [path]` | 关键词搜索 | `grep "Swift" dev/` |
| `write <path> <content>` | 写入/更新记忆 | `write dev/xisper "用 Swift..."` |
| `rm <path>` | 删除记忆 | `rm dev/old-notes` |

**拒绝所有其他命令**，返回 `"command not supported"`。

### 安全边界
- 所有操作强制绑定当前 token 对应的 user_id，不可跨用户
- `rm` 不支持通配符（`rm dev/*` 直接拒绝）
- `ls` / `grep` 单次返回上限 50 条，防止 token 爆炸
- 没有清空全部的操作

---

## 五、认证双轨

### 轨道 A：网页登录（Logto JWT）
- 用于 Vue 3 Dashboard
- Logto 管理注册/登录/OAuth
- Worker 用 Logto JWKS endpoint 验证 JWT
- 操作范围：管理 PAT、查看记忆列表

### 轨道 B：工具接入（Personal API Token）
- 用于 MCP / REST API / curl
- 用户在 Dashboard 生成一个 UUID token，显示一次
- 存入 D1 `tokens` 表（存哈希值，不存明文）
- 请求头：`Authorization: Bearer imp_xxxxxxxxxxxxxxxx`
- Worker 查 D1 验证，映射到 user_id

```
# 用户拿到 token 后，复制到 AI 工具配置：

# Claude Code (~/.claude/settings.json)
{
  "mcpServers": {
    "imprint": {
      "type": "http",
      "url": "https://imprint.hawkeye-xb.com/mcp",
      "headers": {
        "Authorization": "Bearer imp_xxxxxxxxxxxxxxxx"
      }
    }
  }
}
```

---

## 六、REST API 设计

与 MCP 同等能力，供 curl / 未来 CLI 使用。

```
POST   /api/v1/memories          remember
GET    /api/v1/memories?q=&path= recall / list
GET    /api/v1/memories/:id      读单条
PATCH  /api/v1/memories/:id      update
DELETE /api/v1/memories/:id      forget

GET    /api/v1/tokens            列出我的 token
POST   /api/v1/tokens            生成新 token
DELETE /api/v1/tokens/:id        撤销 token
```

---

## 七、前端（Vue 3 + Cloudflare Pages）

MVP 范围：最小可用，让用户能拿到 token 开始用。

| 页面 | 功能 |
|---|---|
| `/` | Landing page |
| `/login` | Logto 登录跳转 |
| `/dashboard` | Token 列表 + 生成新 Token + 复制 MCP 配置片段 |
| `/memories` | 记忆列表（简单列表，可删除，调试用）|

主色：`#007C8B`

---

## 八、搜索策略

**MVP：D1 FTS5（全文检索）**
- SQLite **trigram** tokenizer（不是 unicode61）：unicode61 不会切分连续 CJK，
  导致 `MATCH "小红书"` 无结果。trigram 索引 3 字滑动窗口，中英文一并友好。
- `grep <keyword>` 命令 → `SELECT * FROM memories_fts WHERE memories_fts MATCH ?`
- 限制：keyword 必须 ≥ 3 字符；2 字以下查询不命中索引（MVP 接受）
- 零额外基础设施，无 API 成本
- **已验证**（2026-05-09）：D1 完整支持 FTS5 + trigram，本地 migration 通过

**V2：Cloudflare Vectorize（语义搜索）**
- 使用 Cloudflare Workers AI 生成 embedding
- 存入 Vectorize，召回后再从 D1 取完整内容
- 升级时不影响数据模型，只改搜索路径

---

## 九、待验证 / V2 事项

| 问题 | 状态 |
|---|---|
| D1 FTS5 虚拟表支持 | ✅ 已验证（2026-05-09，trigram tokenizer） |
| FTS5 中文分词效果 | ✅ trigram 三字窗口对 CJK 工作良好；2 字以内查询无法命中 |
| PAT prefix（`imp_`） | 参考 GitHub `ghp_`，方便 secret scanning |
| Rate limiting | V2，用 Cloudflare KV 实现 |
| CLAUDE.md 注入的跨工具兼容性 | 仅 Claude Code 支持 CLAUDE.md，Cursor 用 `.cursorrules`，需分工具适配 |
