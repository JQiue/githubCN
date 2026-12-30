# GithubCN

![GitHub Release](https://img.shields.io/github/v/release/JQiue/githubCN)
![GitHub Issues or Pull Requests](https://img.shields.io/github/issues/JQiue/githubCN)
![GitHub commit activity](https://img.shields.io/github/commit-activity/t/JQiue/githubCN)
![GitHub Downloads (all assets, all releases)](https://img.shields.io/github/downloads/JQiue/githubCN/total)
![GitHub License](https://img.shields.io/github/license/JQiue/githubCN)
![Code Lines](https://img.shields.io/endpoint?url=https://ghloc.vercel.app/api/JQiue/githubCN/badge?filter=%5B.%5Djs%24)

GithubCN 是一款用 JavaScript 编写的 Manifest V3 浏览器扩展，为 Chrome 和 Edge 上的 github.com 提供简体中文界面。菜单、按钮和设置项通过本地词库翻译，代码和用户正文默认保留原文。

## 功能

- **双语显示**：在中文旁显示英文原文，方便对照英文文档。
- **语境翻译**：同一个 `Open`，在按钮上译为“打开”，在问题状态中译为“未关闭”。
- **个人词库**：自定义译法优先于内置词条，支持 JSON 导入导出和手动跨设备同步。
- **漏译定位**：扫描当前页的英文文案，从列表跳转到对应位置，逐处查看同一句话的用法。
- **富文本翻译**：按中文语序移动句中的链接和强调文字，保留原链接和格式。
- **AI 翻译**：按需生成词条建议，或单独翻译 README、Issue、拉取请求和评论。

<img src="docs/sidepanel.png" width="285" alt="定位未翻译的设置项">
<img src="docs/rich-entry.png" width="285" alt="编辑带链接的译文">

## 安装

**Edge** 用户可从 [Microsoft Edge 加载项商店](https://microsoftedge.microsoft.com/addons/detail/githubcn/onlodfoebaobhmlhgcbddjngjbkdbfaj) 安装。

**Chrome 或 Edge 手动安装**

1. 从[最新发行版](https://github.com/JQiue/githubCN/releases/latest)下载 `Source code (zip)` 并解压。
2. 打开 `chrome://extensions` 或 `edge://extensions`，开启开发者模式。
3. 点击“加载已解压的扩展程序”，选择解压后的 `src` 目录。

也可以登录 GitHub，从[发布工作流](https://github.com/JQiue/githubCN/actions/workflows/publish-edge.yml)下载保留 7 天的 `githubcn-edge-package`。解压其中的 `dist.zip`，在第 3 步直接选择包含 `manifest.json` 的目录。

## 使用

刷新已打开的 GitHub 页面。点击工具栏中的扩展图标，在侧边栏切换中文、双语或原文。按住 **Alt + G** 可临时查看英文，macOS 使用 **Option + G**。

选中漏译的英文，点击选区旁的图标，填入译文并保存。要检查整页，打开「待翻译 → 扫描当前页」，点击词条旁的准星查看上下文。

AI 默认关闭。需要时，在侧边栏右上角的设置中启用「AI 建议」，填写兼容 OpenAI 的接口地址、模型名称和所需密钥。请求模型时，原文和匹配的术语会直接发送到该接口。[隐私政策](./PRIVACY.md)

### 词库更新

扩展自带离线词库，默认每天从 GitHub 检查一次更新。在侧边栏右上角打开设置，可查看词库版本、手动检查或关闭自动更新。更新成功后，已打开的 GitHub 页面会自动应用新译文。个人词库不受影响。

## 开发

开发环境使用 Node.js 24 和 pnpm 12。

```sh
pnpm install
pnpm check
pnpm test
pnpm exec playwright install --with-deps --no-shell chromium
pnpm run test:browser
pnpm run package
```

浏览器测试在临时 Chromium 配置中加载扩展，模拟 GitHub 页面和模型响应。打包命令在仓库根目录生成 `dist.zip`。

### 目录结构

- `src/manifest.json` — 扩展入口与权限
- `src/js/` — 页面翻译、词库、侧边栏与模型请求
- `scripts/` — 词条校验、浏览器测试与打包
- `test/` — 单元测试
- `docs/` — 界面截图

## 贡献

通用词条维护在 [zh-CN.json](./src/dictionary/zh-CN.json)，多义词的匹配规则在 [rules.js](./src/js/rules.js)。提交修正时请注明原文、所在页面和建议译法。详见[贡献指南](./CONTRIBUTING.md)。

## 许可证

[GPL-3.0-only](./LICENSE) © 2024 JQiue
