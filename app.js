import compressing from "compressing";
import dotenv from "dotenv";
import fs from "node:fs";
import { publishToEdgeStore, resolveAuthConfig } from "./scripts/publish-edge.mjs";

dotenv.config();

const zipOnly = process.argv.includes("--zip-only") || process.env.DRY_RUN === "1";
const zipPath = "./dist.zip";

// ignoreBase: true 让 manifest.json 位于压缩包根目录（Edge 商店要求）
await compressing.zip.compressDir("src/", zipPath, { ignoreBase: true });
console.log(`已打包 ${zipPath}`);

if (zipOnly) {
  console.log("DRY_RUN / --zip-only：仅打包，不提交到 Edge 应用商店");
  process.exit(0);
}

const config = resolveAuthConfig(process.env);
if (!config.ok) {
  console.error(config.message);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync("src/manifest.json", "utf8"));
const notes = (process.env.PUBLISH_NOTES || `GithubCN ${manifest.version}`).trim();

try {
  await publishToEdgeStore({
    env: { ...process.env, PUBLISH_NOTES: notes },
    zipPath,
  });
} catch (error) {
  console.error(`发布到 Edge 应用商店失败：${error && error.message ? error.message : error}`);
  process.exit(1);
}
