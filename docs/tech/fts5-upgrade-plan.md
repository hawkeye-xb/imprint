# FTS5 升级计划 — 暴露已有的高级检索能力

> Status: planned, not started · Created 2026-05-19

## 背景

Imprint 的 FTS5 基础设施做得很扎实（D1 + trigram + content table + 自动同步 trigger），但 `grep` 命令对 AI 客户端暴露的检索能力**被 `escapeFtsQuery` 一行 escape 函数堵死了**——所有 keyword 被强制包成 phrase 查询，等于 FTS5 的 boolean / prefix / NEAR / column filter 全部失效。

本计划的目标：**不动 MCP 对外 API、不动 schema、不动 PRD 第一原则**（只接受 `ls/cat/grep/write/rm`），把已经有的 FTS5 能力暴露给 AI 客户端使用。

## 现状评估

读完 `apps/worker/src/mcp/`、`apps/worker/src/db/memories.ts`、`apps/worker/migrations/0001_init.sql` 后，确认以下已经做对、不用动：

- FTS5 virtual table 用 content table 模式（`content=memories, content_rowid=rowid`），省一半空间
- 3 个 trigger 自动同步索引（`memories_ai` / `memories_ad` / `memories_au`）
- Trigram tokenizer 解决 CJK 检索（2026-05-09 验证过）
- `ORDER BY rank`（FTS5 内置 BM25）
- FTS5 不可用时透明 fallback 到 LIKE（`apps/worker/src/mcp/fts.ts`）

## 核心问题

`apps/worker/src/db/memories.ts:217`

```ts
function escapeFtsQuery(keyword: string): string {
  return `"${keyword.replace(/"/g, '""')}"`;
}
```

整个 keyword 被强制包成 phrase。导致：

- `grep "ai OR memory"` → 字面量搜 "ai OR memory" 这串字符
- `grep "ai*"` → 字面量搜 "ai*"，prefix 失效
- `grep "ai NEAR memory"` → 字面量

## 待办清单

按"改动小到大"排序，每条独立可 ship。

### 1. 智能 escape（核心改动）

`memories.ts:217` 的 `escapeFtsQuery` 改成 `buildFtsQuery`：

```
检测 keyword 是否含 FTS5 元字符：" ( ) : * - ^ AND OR NOT NEAR
  含  → 直接传给 MATCH（让 AI 用高级语法）
  不含 → 包成 phrase（现状行为，保护普通字面量搜索）
```

`ftsSearch` 用 try/catch 包住，FTS5 语法错时降级到 LIKE，**保证不会因为 AI 写错语法就 500**。

### 2. 短 keyword 显式走 LIKE

Trigram tokenizer 对 < 3 char 的 keyword 无效。在 `searchMemories` 入口检查：keyword.length < 3 → 强制走 LIKE，不浪费 FTS5 一次查询。

### 3. BM25 自定义权重

`memories.ts:103` / `:110`：

```sql
-- 现状
ORDER BY rank

-- 改为：path 权重 ×2，更符合"AI 按路径分类找东西"的用法
ORDER BY bm25(memories_fts, 2.0, 1.0)
```

### 4. SQL 层 snippet 替代手写 excerpt

`apps/worker/src/mcp/query.ts:95` 的 `excerpt()` 是手写 JS 截字符，FTS5 自带的 `snippet()` 按 token 位置截，更准。

```sql
SELECT
  m.path,
  snippet(memories_fts, 1, '«', '»', '…', 16) AS snippet
FROM memories_fts f
JOIN memories m ON m.rowid = f.rowid
...
```

返回结构里加 `snippet` 字段，`formatGrep` 直接读，删掉 `excerpt()` 函数。

### 5. 文档更新

`docs/product/PRD.md` 加一段说明：

> `grep` 命令支持 FTS5 高级语法：
> - 纯字面量自动当短语处理（默认行为）
> - 支持 `OR` / `AND` / `NOT` / `NEAR` / `prefix*` / `"exact phrase"`
> - 支持 column filter：`path:dev/* content:bug`
> - 短于 3 字符的 keyword 自动走 LIKE fallback

## 明确不做的事

为了保持 Imprint "thin storage layer / tool-agnostic" 的定位，以下方向**明确排除**：

- ❌ `sessions` 元数据表（model / token / cost / 起止时间）—— Imprint 是 thin storage，"AI 决定怎么用"，加 sessions 表 = 产品级 taxonomy，违反 PRD 第一原则
- ❌ 由 storage 层自主生成 / 沉淀内容 —— 写什么是 AI 客户端的事
- ❌ storage 层主动 nudge / 提醒 agent —— 属于 agent runtime
- ❌ 内置分层架构（hot / cold / external user model）—— 用户的 AI 自己用 path convention 实现分层就行

## 验证

| 改动 | 验证方式 |
|---|---|
| 智能 escape | 用 `grep "ai* OR memory"` 跟 `grep "ai memory"` 对比返回，前者应触发 FTS5 高级模式 |
| 语法错 fallback | 故意写不平衡引号 `grep 'a"b`，应不报 500，降级到 LIKE 返回结果 |
| 短 keyword | `grep ai` (2 char) 应走 LIKE 分支，能匹配到 "ai memory" |
| BM25 权重 | 同一关键字在 path 命中 vs 在 content 命中，path 命中应排前 |
| Snippet | grep 返回里能看到匹配关键字被 `«»` 包围 |

## PR 拆分建议

- **PR1**（必做）：1 + 2 —— 暴露 FTS5 高级语法 + 语法错降级 + 短词降级
- **PR2**（顺手）：3 + 4 —— BM25 权重 + SQL snippet
- **PR3**（文档）：5

PR1 是核心价值，PR2 是 polish。建议至少 PR1 独立合，方便回滚。
