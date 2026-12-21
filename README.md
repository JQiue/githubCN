# GithubCN

> 当前版本：2.0.0。由于个人精力不足，不再为此项目添加词条内容，如有余力，可 fork 本项目进行词条补充

Github 浏览器中文汉化插件

## 安装 && 使用

支持的浏览器|使用方式
---|---
Edge|[Edge 应用商店](https://microsoftedge.microsoft.com/addons/detail/githubcn/onlodfoebaobhmlhgcbddjngjbkdbfaj)
Google Chrome|下载源代码，在扩展管理页开启开发者模式后，将 `src/` 目录拖入或“加载已解压的扩展程序”

## 个人词库与手动翻译

词典没收录的界面文案，可以直接在 GitHub 页面上手动补充：

1. 在未翻译的英文上拖选文字，选区下方会出现一个扩展图标按钮；
2. 点击图标打开小窗，填写中文译文并保存（`Enter` 保存，`Esc` 取消）；
3. 译文保存在本机 `chrome.storage.local`，立即对当前页面所有相同文本生效，并优先于内置词条；
4. 点击浏览器工具栏的扩展图标（或小窗里的「管理词库」），会从浏览器右侧打开**个人词库侧边栏**，可以添加、编辑、删除词条，导入 / 导出 JSON 或词条代码，也可以一键复制为可提交 PR 的词条代码。

> 注意：个人词条只保存在当前浏览器中，不会上传到任何服务器。手动入口只对选区中的英文文本出现；已经翻译成中文的界面不会重复提示。

## LLM 建议（可选，默认关闭）

2.0.0 新增：在扩展的「设置」页（LLM 建议）中配置一个 OpenAI 兼容接口后，翻译小窗会多出「LLM 建议」按钮：

1. 勾选「启用 LLM 建议」，填写接口地址、模型名称和 API Key（本地 Ollama 等无需鉴权的接口可留空 API Key），保存设置；
2. 保存并启用时，浏览器会弹出权限确认，只申请访问该接口域名（例如 `https://api.openai.com/*`）的权限；不启用则不会发起任何网络请求；
3. 在 GitHub 页面选中英文 → 点击扩展图标 → 点击「LLM 建议」，扩展后台会把**选中的这一段文本**发送给你配置的接口并生成译文草稿，填入输入框；
4. 草稿**不会自动保存**，需要你确认后点击「保存」，才会写入个人词库；
5. 相同接口地址 + 模型 + 原文的结果会缓存在本机（最多 500 条），重复使用不再发起请求；可在设置页清除缓存；
6. 「测试连接」会发送一次短文本（`Issues`）请求，可能产生少量费用；
7. 可选的「自定义请求头」按每行一个 `Key: Value` 填写，会覆盖同名默认请求头（例如 `api-key: xxx`、`HTTP-Referer: ...`、`X-Title: ...`，也可自定义 `Authorization` 覆盖默认的 Bearer 头）。

兼容示例：

| 服务 | 接口地址 | 模型示例 |
|---|---|---|
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
| 本地 Ollama | `http://localhost:11434/v1` | `qwen2.5` |

> 隐私提示：API Key、LLM 设置与翻译缓存都保存在本机 `chrome.storage.local`（API Key 为本地明文存储，请勿在共享电脑上保存敏感 Key）。只有点击「LLM 建议」或「测试连接」时才会向配置的接口发送请求。

## 如何补充翻译词条？

所有的翻译词条都在 `src/js/translations.js` 的 `allData` 中：

```js
const allData = [
  [`English`, `英文`],
];
```

规则：

- 每条是 `[原文, 译文]` 二元组，原文按**整段文本**精确匹配（忽略首尾空白，连续空白视为一个空格），不做子串替换；
- 原文至少 3 个字符，不要添加单个字母或过短的单词；
- 原文不要带首尾空格，译文不要带首尾空格，原文不能重复；
- 不要翻译 README、评论、代码等用户内容（脚本已自动跳过 `.markdown-body`、`pre`、`code` 等区域）。

## 开发与检查

需要 Node.js（建议 20+）：

```bash
pnpm check   # 校验 src/js/translations.js 的词条格式与重复项
pnpm test    # 运行 test/ 下的单元测试
pnpm run publish              # 打包并提交到 Edge 应用商店（需要发布凭据）
pnpm run publish -- --zip-only   # 只生成 dist.zip，不提交
```

目录说明：

- `src/js/translations.js`：内置词条数据；
- `src/js/core.js`：与 DOM 无关的纯逻辑（规范化、查表、空白保留、个人词条清洗、导入导出解析），可在 Node 中测试；
- `src/js/content.js`：内容脚本，负责遍历页面文本与常用属性（placeholder、aria-label、title、data-label 等），通过 `MutationObserver` 和 Turbo 事件持续翻译动态内容，并合并 `chrome.storage.local` 中的个人词库；
- `src/js/translator-ui.js`：选中文本后的扩展图标按钮与手动翻译小窗（Shadow DOM 隔离样式，内含「LLM 建议」按钮）；
- `src/js/llm.js`：LLM 相关纯逻辑（配置规范化、提示词、请求构造、响应解析校验、缓存）；
- `src/js/background.js`：Service Worker，负责点击扩展图标打开侧边栏、转发 LLM 请求与管理缓存；
- `options.html` / `src/js/options.js` / `src/options.css`：扩展设置页（LLM 建议设置）；
- `sidepanel.html` / `src/js/sidepanel.js` / `src/sidepanel.css`：个人词库侧边栏（点击扩展图标从浏览器右侧打开）；
- `scripts/check-translations.mjs`：词条检查脚本；
- `test/`：Node 单元测试、内容脚本假 DOM 测试与后台 Service Worker 测试；
- `app.js`：打包并发布到 Edge 应用商店；
- `.github/workflows/publish-edge.yml`：GitHub Actions 自动发布流程。

### 权限说明

- `storage`：保存和读取本机的个人词库、LLM 设置与翻译缓存；
- `sidePanel`：点击扩展图标时在浏览器右侧打开个人词库侧边栏；
- `optional_host_permissions`（`https://*/*`、`http://*/*`）：仅在用户启用 LLM 建议并保存设置时，按所填接口域名逐一申请；不启用则不申请、不联网；
- 内容脚本只注入 `https://github.com/*`。

## 发布到 Edge 应用商店

扩展通过 Microsoft Edge Add-ons API 发布。**首次配置好凭据后，推荐直接用 GitHub Actions 发布，不需要在本地保存密钥。**

### 第一步：拿到 Edge 发布凭据（只需一次）

1. 打开 [Microsoft Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview)，进入你的 GithubCN 扩展；
2. 在扩展的 Package / submission 页面地址中可以看到 **Product ID**（形如 `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx` 的 GUID）；
3. 打开 Partner Center 的 **Publish API** 页面（`https://partner.microsoft.com/dashboard/microsoftedge/publishapi`），点击 **Create API credentials** 生成凭据。根据页面显示的是哪套凭据，二选一填写：

| 页面显示 | 对应认证方式 | 需要的配置 |
|---|---|---|
| **Client ID** + **API Key**（新版界面，推荐） | Publish API v1.1 | `EDGE_PRODUCT_ID`、`EDGE_CLIENT_ID`、`EDGE_API_KEY` |
| **Client ID** + **Client Secret** + **Access token URL**（旧版界面） | Publish API v1 | `EDGE_PRODUCT_ID`、`EDGE_CLIENT_ID`、`EDGE_CLIENT_SECRET`、`EDGE_ACCESS_TOKEN_URL` |

> API Key / Client Secret 通常只在创建时显示一次，请立即复制保存；如果页面提示已过期，重新生成即可。项目脚本同时兼容两套认证方式（检测到 `API_KEY` 时优先用 v1.1，否则用 Client Secret + Access token URL 换取 Bearer 令牌）。

### 第二步：配置 GitHub Actions 自动发布（推荐）

在 GitHub 仓库的 **Settings → Secrets and variables → Actions → New repository secret** 添加对应 Secret：

| Secret 名称 | 说明 |
|---|---|
| `EDGE_PRODUCT_ID` | Product ID（必填） |
| `EDGE_CLIENT_ID` | Client ID（必填） |
| `EDGE_API_KEY` | 新版 Publish API 的 API Key（v1.1 方式填这个） |
| `EDGE_CLIENT_SECRET` | 旧版 Publish API 的 Client Secret（仅 v1 方式） |
| `EDGE_ACCESS_TOKEN_URL` | 旧版 Publish API 的 Access token URL（仅 v1 方式） |

然后有两种触发方式：

- **手动触发（推荐日常使用）**：GitHub 仓库页面 → **Actions** → 左侧 **Publish to Edge Add-ons** → **Run workflow**，可填写更新说明（`notes`），也可以勾选 `dry_run` 只打包验证、不上传；
- **打标签触发**：本地执行 `git tag v2.0.0 && git push origin v2.0.0`。标签版本必须与 `src/manifest.json` 中的版本号一致，否则 workflow 会报错中止。

workflow 会依次执行：

1. `pnpm check` 与 `pnpm test`（不通过不会发布）；
2. 把 `src/` 打包为 `dist.zip`（`manifest.json` 位于压缩包根目录，符合 Edge 要求）；
3. 上传为新提交草稿并调用发布 API，日志中会输出操作 ID；
4. 把 `dist.zip` 作为 artifact 上传，保留 7 天，便于排查。

> 提交成功后还需要到 Partner Center 查看审核状态并等待商店审核通过，**不是 API 返回成功就立即上架**。

### 方式二：本地手动发布（备用）

在项目根目录创建 `.env`（已被 `.gitignore` 忽略，不会提交）：

```dotenv
PRODUCT_ID=你的 Product ID
CLIENT_ID=你的 Client ID

# 方式 A（新版 Publish API v1.1，推荐）：填写 API Key
API_KEY=你的 API Key

# 方式 B（旧版 Publish API v1）：不填 API_KEY，改为填写下面两项
# CLIENT_SECRET=你的 Client Secret
# ACCESS_TOKEN_URL=你的 Access token URL

PUBLISH_NOTES=可选：更新说明（留空则默认 GithubCN <版本号>）
```

然后执行：

```bash
pnpm run publish
```

> 注意：请使用 `pnpm run publish`，不要用 `pnpm publish`（后者是 pnpm 自带的 npm 发包命令）。发布前记得同步修改 `src/manifest.json` 和 `package.json` 中的版本号。
