// 仅对精确匹配的词条查找上下文，避免为每个文本节点运行选择器。
(function (core) {
  const contexts = new Map([
    ["Open", [
      [".State, .issue-state, [data-testid='issue-state'], [data-testid='state-label'], [data-testid='pr-state']", "未关闭"],
      ["a[href*='is%3Aopen'], a[href*='is:open']", "未关闭"],
    ]],
    ["Actions", [
      ["#actions-tab, a[href$='/actions'], [data-tab-item='actions-tab']", "GitHub Actions"],
    ]],
    ["Close", [
      ["[data-testid='close-issue-button'], .js-comment-and-button", "关闭问题"],
    ]],
  ]);

  const technicalTerms = new Map([
    ["Issue", "Issue"], ["Issues", "Issues"], ["New issue", "新建 Issue"],
    ["Create issue", "创建 Issue"], ["Close issue", "关闭 Issue"],
    ["Pull request", "PR"], ["Pull requests", "PR"], ["New pull request", "新建 PR"],
    ["Create pull request", "创建 PR"], ["Merge pull request", "合并 PR"],
    ["Commits", "Commits"], ["Fork", "Fork"], ["Star", "Star"],
  ]);

  function resolveTerm(key, element, builtin, personal, technical) {
    if (personal.has(key)) return personal.get(key);
    if (technical && technicalTerms.has(key)) return technicalTerms.get(key);
    const rules = contexts.get(key);
    if (rules && element) {
      for (const [selector, value] of rules) {
        if (element.closest(selector)) return value;
      }
    }
    return builtin.get(key) || null;
  }

  core.resolveTerm = resolveTerm;
})(globalThis.GithubCN);
