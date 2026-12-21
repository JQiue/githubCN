# 发布到 Edge 应用商店

扩展通过 Microsoft Edge Add-ons API 发布。配置好凭据后，推荐直接用 GitHub Actions 发布，不需要在本地保存密钥。

## 一、获取 Edge 发布凭据（只需一次）

1. 打开 [Microsoft Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview)，进入你的 GithubCN 扩展；
2. 在扩展的 Package / submission 页面地址中获取 **Product ID**（形如 `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx` 的 GUID）；
3. 打开 Partner Center 的 **Publish API** 页面（`https://partner.microsoft.com/dashboard/microsoftedge/publishapi`），点击 **Create API credentials** 生成凭据。根据页面显示选择对应配置：

| 页面显示 | 认证方式 | 需要的配置 |
|---|---|---|
| **Client ID** + **API Key**（新版界面，推荐） | Publish API v1.1 | `EDGE_PRODUCT_ID`、`EDGE_CLIENT_ID`、`EDGE_API_KEY` |
| **Client ID** + **Client Secret** + **Access token URL**（旧版界面） | Publish API v1 | `EDGE_PRODUCT_ID`、`EDGE_CLIENT_ID`、`EDGE_CLIENT_SECRET`、`EDGE_ACCESS_TOKEN_URL` |

API Key / Client Secret 通常只在创建时显示一次，请立即保存；过期后重新生成即可。

## 二、GitHub Actions 自动发布（推荐）

在 GitHub 仓库 **Settings → Secrets and variables → Actions → New repository secret** 添加：

| Secret 名称 | 说明 |
|---|---|
| `EDGE_PRODUCT_ID` | Product ID（必填） |
| `EDGE_CLIENT_ID` | Client ID（必填） |
| `EDGE_API_KEY` | 新版 Publish API 的 API Key（v1.1 方式） |
| `EDGE_CLIENT_SECRET` | 旧版 Publish API 的 Client Secret（仅 v1 方式） |
| `EDGE_ACCESS_TOKEN_URL` | 旧版 Publish API 的 Access token URL（仅 v1 方式） |

触发方式：

- **手动触发**：GitHub 仓库 → **Actions** → **Publish to Edge Add-ons** → **Run workflow**；可填写更新说明，勾选 `dry_run` 只打包验证、不上传；
- **标签触发**：`git tag v2.0.0 && git push origin v2.0.0`。标签版本必须与 `src/manifest.json` 中的版本号一致。

workflow 会依次执行 `pnpm check`、`pnpm test`、打包 `dist.zip`（`manifest.json` 位于压缩包根目录）、上传并发布，最后把 `dist.zip` 作为 artifact 保留 7 天。

提交成功后还需到 Partner Center 查看审核状态并等待商店审核通过，不会立即上架。

## 三、本地手动发布（备用）

在项目根目录创建 `.env`（已被 `.gitignore` 忽略）：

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

执行：

```bash
pnpm run publish
```

请使用 `pnpm run publish`，不要用 `pnpm publish`（后者是 pnpm 自带的 npm 发包命令）。发布前同步修改 `src/manifest.json` 和 `package.json` 中的版本号。
