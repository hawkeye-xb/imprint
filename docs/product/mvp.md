# MVP 定义 · Imprint

最后更新：2026-05-09  
域名：imprint.hawkeye-xb.com

---

## MVP 要验证的假设

> 开发者愿意为「工具无关的 AI 记忆同步」付费。

要验证这一点，需要让产品能跑通一个完整的体验闭环：
**存进去 → 换个工具/换个项目 → 还能取出来。**

---

## MVP 保留的最小功能集

经过马斯克式删除后，剩下 5 件事：

| 功能 | 说明 |
|---|---|
| `remember(text)` | 存一条记忆，支持指定域（dev/investment/personal/…） |
| `recall(query)` | 语义查询返回相关记忆片段 |
| MCP server | Claude Code / Cursor 等工具可接入 |
| 云端存储 | 跨设备同步，这是和竞品的核心差异 |
| 账号 + token 鉴权 | 注册后拿 token，配进工具即用（Supabase Auth 或 Logto） |

---

## MVP 删掉的一切

| 删掉的功能 | 原因 |
|---|---|
| 智能自动提取 | 全自动太复杂，先做主动说「记住」 |
| 记忆分类 UI | 用对话操作，不需要界面 |
| 本地缓存 / 离线 | 先跑通云端，离线是 v2 |
| HTTP API | MCP 够用，HTTP 是 v2 扩展 |
| 导入导出 | v2 |
| 自托管文档 | 先把托管版跑通 |
| 移动端 | 不做 |
| 计费系统 | 先免费跑，验证有人用再收费 |
| 管理界面 | v2 |

---

## MVP 使用体验

```bash
# 第一步：注册，拿到 token
# 在 memory-layer 网站注册 → 复制 MCP 配置

# 第二步：加到 Claude Code（30 秒）
# 在 ~/.claude/settings.json 加一段 MCP 配置

# 第三步：开始用
你：记住，xisper 项目用 Swift，目标用户是 macOS 专业用户
AI：[调用 remember("xisper: Swift, macOS 专业用户", domain="dev")]
→ 已存

# 换到 Cursor，打开完全不同的项目目录：
AI：[调用 recall("xisper 项目背景")]
→ 返回：xisper: Swift, macOS 专业用户

# 换到家里电脑的 Codex：
# 同样的 token，同样能用
```

---

## MVP 验证标准

产品验证完成的标志，按顺序：

1. **创始人自己每天在用**（吃自己的狗粮）
2. **跨工具验证**：Claude Code 存，Cursor 取，能取到
3. **跨设备验证**：A 电脑存，B 电脑取，能取到
4. **跨项目验证**：在 xisper 目录工作，能取到 chats 目录相关的记忆

以上四步全部 OK = MVP 核心价值验证完成。

---

## 下一步行动

按方法论，建议顺序：

```
Option A：先做 Landing Page
  → 发 HN 看有没有人想要
  → 收邮件 → 验证付费意愿
  → 再动手写代码

Option B：先把产品跑通给自己用
  → 创始人=用户，直接吃狗粮
  → 跑通后发 HN
  → 边用边迭代
```

创始人选择了 Option B 方向（「我自己就是用户，我想用」）。
