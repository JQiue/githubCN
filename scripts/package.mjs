import compressing from "compressing";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(rootDir, "src");
const zipPath = path.join(rootDir, "dist.zip");

// ignoreBase: true 让 manifest.json 位于压缩包根目录（Edge 商店要求）
await compressing.zip.compressDir(srcDir, zipPath, { ignoreBase: true });
console.log("已打包 dist.zip");
