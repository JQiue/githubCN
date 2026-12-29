// 项目译法。更新术语或匹配策略时递增 version，避免复用旧译文。
(function (root) {
  const version = 1;
  const entries = [
    ["Issues", "问题"],
    ["Issue", "问题"],
    ["Pull requests", "拉取请求"],
    ["Pull request", "拉取请求"],
    ["Repository", "仓库"],
    ["Repositories", "仓库"],
    ["Branch", "分支"],
    ["Branches", "分支"],
    ["Commit", "提交"],
    ["Commits", "提交"],
    ["Releases", "发布"],
    ["Fork", "复刻"],
    ["Star", "标星"],
    ["Watch", "关注"],
    ["Merge", "合并"],
    ["Rebase", "变基"],
    ["Labels", "标签"],
    ["Milestones", "里程碑"],
    ["Organization", "组织"],
    ["Code review", "代码评审"],
    ["Workflow", "工作流"],
    ["Settings", "设置"],
    ["Notifications", "通知"],
    ["Discussions", "讨论"],
    ["Deployment", "部署"],
    ["Deployments", "部署"],
    ["Workflows", "工作流"],
    ["Workflow run", "工作流运行"],
    ["Workflow runs", "工作流运行记录"],
    ["Job", "作业"],
    ["Jobs", "作业"],
    ["Runner", "运行器"],
    ["Runners", "运行器"],
    ["Self-hosted runner", "自托管运行器"],
    ["Artifact", "构建产物"],
    ["Artifacts", "构建产物"],
    // https://docs.github.com/zh/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets
    ["Secrets and variables", "机密和变量"],
    ["Repository secret", "仓库机密"],
    ["Repository secrets", "仓库机密"],
    ["Organization secrets", "组织机密"],
    ["Environment secrets", "环境机密"],
    ["Secret", "机密"],
    ["Secrets", "机密"],
    ["Variable", "变量"],
    ["Variables", "变量"],
    ["Environment variable", "环境变量"],
    ["Environment variables", "环境变量"],
    // 文档中也使用“秘密扫描”，本项目统一使用“机密”。
    // https://docs.github.com/zh/code-security/secret-scanning/introduction/about-secret-scanning
    ["Secret scanning", "机密扫描"],
    ["Secret protection", "机密保护"],
    ["SSH key", "SSH 密钥"],
    ["SSH keys", "SSH 密钥"],
    ["Private key", "私钥"],
    ["Public key", "公钥"],
    ["Access token", "访问令牌"],
    ["Personal access token", "个人访问令牌"],
  ];

  const byName = new Map(entries.map((pair) => [pair[0].toLowerCase(), pair]));
  // 按短语长度优先占用词位，避免 "repository secrets" 抢先匹配
  // "repository secrets and variables" 中更完整的 "secrets and variables"。
  const phrases = [...byName.keys()].sort((a, b) => b.length - a.length)
    .map((key) => [key, new RegExp("\\b" + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "gi")]);

  function match(texts) {
    const blocks = texts.map((text) => {
      const source = root.GithubCN.normalizeKey(text);
      return { source, occupied: new Uint8Array(source.length) };
    });
    const found = new Set();
    for (const [key, pattern] of phrases) {
      for (const { source, occupied } of blocks) {
        for (const { index } of source.matchAll(pattern)) {
          const end = index + key.length;
          if (occupied.subarray(index, end).includes(1)) continue;
          occupied.fill(1, index, end);
          found.add(byName.get(key));
          if (found.size === 32) return [...found];
        }
      }
    }
    return [...found];
  }

  function exact(text) {
    return byName.get(root.GithubCN.normalizeKey(text).toLowerCase())?.[1];
  }

  root.GithubCNGlossary = { version, entries, match, exact };
})(globalThis);
