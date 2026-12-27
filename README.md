# notes-sites — 通用笔记站模板

一套阅读器 + 页面编辑，多个笔记站共用。每个站是一个独立 Vercel 项目，
笔记原文是仓库里的 Markdown，页面改完保存即提交 GitHub，Vercel 自动部署。

## 架构

```
notes-sites/
  template/            共用代码的唯一源头（改这里）
    index.html styles.css app.js     阅读器 + 编辑 UI
    build_data.py                    构建：notes/*.md → dist/
    api/save.js api/redeploy.js api/_shared.js   Vercel 函数
    vercel.json .env.example
  scripts/sync_template.py   把 template/ 同步到每个站（注入站名）
  sites/
    langgraph/         LangGraph 文档（132 篇）
    langchain/         LangChain 文档（数据待灌入，现为示例占位）
      site.config.json   {siteId, siteName}
      index.json         篇目索引（index/title/meta/file）
      notes/NNN.md       笔记原文（唯一数据源）
      index.html … api/  模板副本（由 sync 脚本生成，一并提交）
      dist/              构建产物（gitignore，不提交）
  tests/test_api.js    接口单元测试（mock fetch）
```

**为什么每站自带模板副本**：Vercel 项目 Root Directory 指向 `sites/<site>`，
构建时读 Root Directory 之外文件不可靠。自带副本后每站完全自包含，
本地与线上构建一致。改完 `template/` 后跑：

```bash
python3 scripts/sync_template.py        # 同步全部站
python3 scripts/sync_template.py langgraph
```

## 编辑流程

阅读页「编辑正文」→ 输入编辑密码（存 sessionStorage）→ Markdown 编辑框
+ 实时预览 →「保存并部署」→ `POST /api/save` 校验密码 → GitHub Contents
API 更新 `sites/<site>/notes/<slug>.md` → Vercel 自动部署（约 30–60 秒）
→ 前端轮询确认新内容上线。只改正文，不改标题/新增篇目。
「重新部署」按钮同理走 `POST /api/redeploy` 调 Deploy Hook。

## 环境变量（每个 Vercel 项目各配一份）

| 变量 | 说明 |
|---|---|
| `EDIT_PASSWORD` | 编辑密码（两站可用同一个） |
| `GITHUB_TOKEN` | fine-grained token，仅本仓库 Contents 读写 |
| `GITHUB_REPO` | `owner/notes-sites` |
| `GITHUB_BRANCH` | `main`（可省） |
| `SITE_DIR` | `sites/langgraph` 或 `sites/langchain` |
| `DEPLOY_HOOK_URL` | 该项目 Settings → Git → Deploy Hooks 新建 |

真实值只填 Vercel 环境变量，仓库里只有 `.env.example` 占位。

## 部署一个站（Vercel）

1. 仓库推到 GitHub（公开）。
2. Vercel 新建/关联项目，Root Directory 选 `sites/<site>`。
   构建命令与输出目录已由站内 `vercel.json` 声明
   （`python3 build_data.py` → `dist/`），无需手填。
3. 按上表填环境变量，建 Deploy Hook 后把 URL 填回 `DEPLOY_HOOK_URL`。
4. 部署后验收：阅读、搜索、编辑保存→自动部署→上线、密码错误被拒。

## 新增一个站

1. `mkdir -p sites/<id>/notes`，写 `site.config.json`（siteId/siteName）。
2. 放入 `notes/NNN.md` 与 `index.json`
   （items: index/title/duration_seconds/file_size_bytes/created_at/file，
   file 形如 `notes/001.md`；后三项可为 null）。
3. `python3 scripts/sync_template.py <id>`，本地 `cd sites/<id> && python3 build_data.py` 验证。
4. 按上节在 Vercel 建项目（Root Directory `sites/<id>`，`SITE_DIR` 对应修改）。

## 本地验证

```bash
cd sites/langgraph && python3 build_data.py   # 构建
python3 -m http.server -d dist 8000           # 预览（编辑接口本地不可用）
node tests/test_api.js                        # 接口测试（mock，不真提交）
```
