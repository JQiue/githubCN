# GithubCN

GitHub 界面中文汉化浏览器扩展。基础汉化离线运行，无需配置模型。

[安装 Edge 版](https://microsoftedge.microsoft.com/addons/detail/githubcn/onlodfoebaobhmlhgcbddjngjbkdbfaj) · [贡献词条](#补充翻译词条) · [隐私政策](PRIVACY.md)

以下说明对应仓库源码，商店版功能以已发布的版本为准。

## 使用侧边栏

点击扩展图标打开个人词库。界面偏好对当前浏览器中的 GitHub 标签页生效。

| 操作 | 效果 |
|---|---|
| 按住 Alt + G（macOS 为 Option + G） | 临时显示英文界面，松开或窗口失焦后恢复。输入框内不触发 |
| 原文 | 暂停界面汉化，点击「中文」或「双语」恢复 |
| 双语 | 同时显示译文和原文，如「设置 (Settings)」 |
| 保留 Issue / PR | 常见开发术语保留英文或缩写，个人词条仍优先 |
| 待翻译 → 扫描当前页 | 从当前 GitHub 页的控件中找出最多 80 个候选词，点击后可填写译文 |

暂停和快捷键只控制界面汉化。已手动翻译的正文仍可用内容旁的按钮切换。

「个人词库」支持搜索原文和译文。「待翻译」支持原地编辑，Enter 保存并继续，Esc 取消。翻译小窗和两个词库表单都提供「AI 建议」，草稿在保存后生效。

扫描会尝试过滤当前页面的用户和仓库名称、专有名词以及已知词条。默认隐藏常见大写缩写，可勾选「显示缩写」查看。点击 × 忽略词条，之后可在「更多 → 忽略词库」恢复。扫描结果可能包含私人信息，请在使用 AI、保存或分享前核对。

<details>
<summary>查看侧边栏示例</summary>

![翻译小窗](docs/translation-popup.png)

![个人词库](docs/library.png)
![新增词条与本地术语建议](docs/add-entry.png)
![待翻译](docs/sidepanel.png)
![深色模式](docs/sidepanel-dark.png)

</details>

### 跨设备使用个人词库

默认仅保存在本机。需要在同一浏览器账号的其他设备使用时，可展开「更多 → 跨设备同步」，点击「上传词库」并确认。上传会覆盖上次备份。浏览器需要开启扩展数据同步，实际传输时间由浏览器决定。

在另一台设备选择「取回并合并」。同名词条保留本机译文，删除同步备份也会保留本地词条。同步只包含已保存的个人词条，不含 LLM 设置和密钥。超出浏览器容量时请使用 JSON 导出。

## 功能

- **界面汉化**：内置词条精确匹配翻译 GitHub 界面文案，支持动态内容与单页跳转，自动跳过 README、评论、代码等用户内容。
- **手动翻译**：选中未翻译的英文，点击悬浮的扩展图标填写译文；个人词条保存在本地，立即生效并优先于内置词条。
- **个人词库**：点击扩展图标从浏览器右侧打开侧边栏，支持添加、编辑、删除词条，导入 / 导出 JSON 或词条代码。
- **AI 建议**：默认关闭的可选功能，支持自定义请求头，在翻译小窗中生成译文草稿，确认后保存；相同结果本地缓存。
- **README / Issue / PR 翻译**：需启用 LLM。在仓库首页 README、Issue 详情页和 Pull Request 页面，通过悬浮按钮按需翻译正文、标题与评论；Issue / PR 的标题和每个正文/评论卡片各自独立翻译，悬浮按钮仅在鼠标移到对应内容时显示；翻译中可点击「取消」中止请求并恢复原文，保留行内代码、链接与强调格式，支持一键切换原文 / 译文，结果按段落本地缓存并在各页面间共享。
- **设置页**：配置 LLM 接口、模型、API Key、自定义请求头，测试连接与清除缓存。

## 安装

| 浏览器 | 方式 |
|---|---|
| Edge | [Edge 应用商店](https://microsoftedge.microsoft.com/addons/detail/githubcn/onlodfoebaobhmlhgcbddjngjbkdbfaj) |
| Chrome | 下载源码，在扩展管理页开启开发者模式，加载 `src/` 目录 |

## 补充翻译词条

通用内置词条都在 `src/js/translations.js` 的 `allData` 中：

```js
const allData = [
  [`English`, `英文`],
];
```

### 通过扩展生成 PR 词条

1. 在 GitHub 页面选中未翻译的英文，点击悬浮的扩展图标，填写译文并保存；也可以点「AI 建议」生成草稿，确认后再保存；
2. 点击扩展图标或小窗里的「管理词库」打开右侧个人词库侧边栏；
3. 在「更多 → 贡献词条」中点击 **仅复制新增词条**，自动跳过已有原文和少于 3 个字符的词条。请检查候选词中是否含私人信息。若要修改已有词条，可从「导入 / 导出」复制全部词条代码。示例

   ```js
   [`Deployments`, `部署项`],
   ```

4. Fork 本项目，把复制的词条粘贴到 `src/js/translations.js` 的 `allData` 数组末尾；如果原文已存在则替换原条目；
5. 本地运行 `pnpm install`、`pnpm check`、`pnpm test`，确认通过后提交 PR。

侧边栏还支持导出 JSON、导入合并 / 替换个人词条，方便备份或批量整理后再提交 PR。

### 词条规则

- 每条是 `[原文, 译文]` 二元组，原文按**整段文本**精确匹配，忽略首尾空白并折叠连续空白，不做子串替换；
- 原文至少 3 个字符，不要添加单个字母或过短的单词；
- 原文不要带首尾空格，译文不要带首尾空格，原文不能重复；
- 不要翻译 README、评论、代码等用户内容，脚本已自动跳过 `.markdown-body`、`pre`、`code` 等区域。

### 处理多义词

同一英文在不同控件中含义不同时，在 [rules.js](src/js/rules.js) 的 `contexts` 中按原文添加选择器和译文。优先使用稳定的语义标记，范围尽量小。例如 `Open` 在状态徽标中译为「未关闭」，在普通按钮上译为「打开」。匹配顺序为个人词条、已启用的术语偏好、上下文规则、通用词条。请同时测试命中与未命中的场景。

### 本地术语匹配

[术语表](src/js/glossary.js) 结合 GitHub 中文文档和项目现有译法维护。请求界面翻译建议时，整条原文匹配术语就直接填入本地译文，无需模型。其他界面文案和 README、Issue、PR 正文在请求模型前先按词界匹配，忽略大小写，优先选择较长的短语。每次最多附带 32 个相关术语，不发送个人词库。

例如，`Manage repository secrets and variables` 匹配「仓库」和「机密和变量」。后者参考 [GitHub Actions 中文文档](https://docs.github.com/zh/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)。修改术语或匹配策略时请同步递增 `version`，以免命中旧的模型缓存。

## 开发

推荐 Node.js 24 和 pnpm 12。复制以下命令运行本地检查。

```bash
pnpm install
pnpm check   # 检查词条
pnpm test    # 单元测试
pnpm exec playwright install chromium --no-shell
pnpm run test:browser
pnpm run package   # 生成 dist.zip
```

浏览器回归测试在临时 Chromium 配置中加载 `src/`，拦截 GitHub 页面请求并模拟模型响应，无需登录或密钥。测试覆盖原文切换、动态节点、侧边栏、小窗、跨标签页更新、同步存取、正文翻译与取消、缓存清理。提交 PR 后 GitHub Actions 会运行上述检查。线上 GitHub 修改页面结构后，请用实际页面复核选择器。
