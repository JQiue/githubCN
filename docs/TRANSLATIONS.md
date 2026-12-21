# 补充翻译词条

所有内置词条都在 `src/js/translations.js` 的 `allData` 中：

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

修改后运行：

```bash
pnpm check
pnpm test
```
