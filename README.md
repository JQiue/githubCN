# GithubCN

GitHub 界面中文汉化浏览器扩展。

## 功能

- **界面汉化**：内置词条精确匹配翻译 GitHub 界面文案，支持动态内容与单页跳转，自动跳过 README、评论、代码等用户内容。
- **手动翻译**：选中未翻译的英文，点击悬浮的扩展图标填写译文；个人词条保存在本地，立即生效并优先于内置词条。
- **个人词库**：点击扩展图标从浏览器右侧打开侧边栏，支持添加、编辑、删除词条，导入 / 导出 JSON 或词条代码。
- **LLM 建议**（可选，默认关闭）：配置任意 OpenAI 兼容接口（支持自定义请求头），在翻译小窗中生成译文草稿，确认后保存；相同结果本地缓存。
- **README / Issue / PR 翻译**（可选，需启用 LLM）：在仓库首页 README、Issue 详情页和 Pull Request 页面，通过悬浮按钮按需翻译正文、标题与评论，保留行内代码、链接与强调格式，支持一键切换原文 / 译文，结果按段落本地缓存。
- **设置页**：配置 LLM 接口、模型、API Key、自定义请求头，测试连接与清除缓存。

## 安装

| 浏览器 | 方式 |
|---|---|
| Edge | [Edge 应用商店](https://microsoftedge.microsoft.com/addons/detail/githubcn/onlodfoebaobhmlhgcbddjngjbkdbfaj) |
| Chrome | 下载源码，在扩展管理页开启开发者模式，加载 `src/` 目录 |

## 开发

需要 Node.js 20+：

```bash
pnpm check                      # 检查词条
pnpm test                       # 运行测试
pnpm run publish -- --zip-only  # 仅打包 dist.zip
```

- 补充内置词条：[docs/TRANSLATIONS.md](docs/TRANSLATIONS.md)
- 发布到 Edge 应用商店：[docs/PUBLISH.md](docs/PUBLISH.md)
