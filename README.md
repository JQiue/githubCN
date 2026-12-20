# GithubCN

Github 浏览器中文汉化插件，基于 [JQiue/githubCN](https://github.com/JQiue/githubCN) 持续更新词条（当前版本 1.6）。

## 安装 && 使用

支持的浏览器|使用方式
---|---
Edge|[Edge 应用商店](<https://microsoftedge.microsoft.com/addons/detail/githubcn/onlodfoebaobhmlhgcbddjngjbkdbfaj>)（商店版本可能滞后）
Google Chrome / Edge|[下载最新 Release](https://github.com/TonySen1/githubCN/releases/latest)，解压后在扩展页开启开发者模式，点击「加载解压缩的扩展」选择解压后的目录

## 更新说明

- 1.6：对照真实 GitHub 页面新增 185 条界面词条，覆盖新版全站导航、页脚及仓库各标签页（Issues / Pull requests / Commits / Branches / Releases / Actions），词条共 529 条
- 1.5：同步 `next` 分支 54 条新词条，更新 14 条已有译文，修正 `Terms` 误译

## 如何补充翻译词条？

所有的翻译内容都在 `src/js/content.js` 的 `allData` 中

```js
const allData = [
  [`English`, `英文`],
]
```

每条词条为 `[英文原文, 中文译文]`，英文原文需与 GitHub 页面文本（去除首尾空白、合并连续空白后）完全一致才会被替换。
