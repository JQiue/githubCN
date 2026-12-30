# 参与 GithubCN 开发

## 提交翻译

在侧边栏打开「更多 → 贡献词条」，点击「仅复制新增词条」。扩展会跳过内置词库已有的原文和少于 3 个字符的词条。提交前请删除私人信息、仓库名和项目专属文案。

将新词条加到 [zh-CN.json](src/dictionary/zh-CN.json) 的 `entries` 数组中，修改已有译文时直接替换原条目。每次提交词库变更时，将文件顶部的整数 `version` 加一。

```json
["Settings", "设置"]
```

提交 PR 时请注明词条出现的页面和控件，涉及多种含义时请附上脱敏截图或复现步骤。

### 词条规则

- 按整段原文精确匹配，区分大小写，忽略首尾空白，连续空白视为一个空格。
- 原文至少 3 个字符，不能重复。原文和译文两端都不要留空格。
- 只收录通用界面文案。保留分支名等用户定义的内容，避免把完整句子拆成多个短词条。

### 富文本词条

导出时沿用原有二元组格式。成对标记包住可翻译的文字，单个标记代表不改动的元素。标记编号和嵌套关系必须保留，同级标记可以换序。链接地址取自当前页面，不写进词条。

```json
["You can manage verified email addresses in your ⟦0⟧email settings⟦/0⟧.",
 "你可以在⟦0⟧电子邮件设置⟦/0⟧中管理已验证的电子邮件地址。"]
```

### 发布词库

合并到 `main` 并通过检查后，GitHub Actions 在 `dictionary` 分支发布 `manifest.json`，其中包含词库版本、词条数、源提交和 SHA-256。扩展按提交下载对应的 JSON。词库内容变更但版本号未递增时，发布会失败。

撤回错误译文时，恢复正确的词条内容并使用更高的版本号。修改语境规则或模型术语表仍须发布扩展。

### 处理多义词

同一英文在不同控件中含义不同时，在 [rules.js](src/js/rules.js) 的 `contexts` 中按原文添加选择器和译文。优先使用稳定的语义标记，范围尽量小。例如 `Open` 在状态徽标中译为「未关闭」，在普通按钮上译为「打开」。匹配顺序为个人词条、已启用的术语偏好、上下文规则、通用词条。请同时测试命中与未命中的场景。

### 本地术语匹配

[术语表](src/js/glossary.js) 结合 GitHub 中文文档和项目现有译法维护。请求界面翻译建议时，整条原文匹配术语就直接填入本地译文，无需模型。其他界面文案和 README、Issue、PR 正文在请求模型前先按词界匹配，忽略大小写，优先选择较长的短语。每次最多附带 32 个相关术语，不发送个人词库。

`Manage repository secrets and variables` 匹配「仓库」和「机密和变量」。后者参考 [GitHub Actions 中文文档](https://docs.github.com/zh/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)。修改术语或匹配策略时请同步递增 `version`，以免命中旧的模型缓存。

## 开发

推荐 Node.js 24 和 pnpm 12。

```bash
pnpm install
pnpm check   # 检查词条
pnpm test    # 单元测试
pnpm exec playwright install chromium --no-shell
pnpm run test:browser
pnpm run package   # 生成 dist.zip
```

浏览器回归测试在临时 Chromium 配置中加载 `src/`，拦截 GitHub 页面请求并模拟模型响应，无需登录或密钥。测试覆盖原文切换、动态节点、侧边栏、小窗、跨标签页更新、同步存取、正文翻译与取消、缓存清理。提交 PR 后 GitHub Actions 会运行上述检查。线上 GitHub 修改页面结构后，请用实际页面复核选择器。
