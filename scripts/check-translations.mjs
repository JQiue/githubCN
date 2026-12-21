import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const filePath = path.resolve(__dirname, "../src/js/translations.js");
const source = fs.readFileSync(filePath, "utf8");

const errors = [];
let entries;

try {
  const context = vm.createContext({});
  vm.runInContext(
    `${source}\n;globalThis.__allData = typeof allData === "undefined" ? undefined : allData;`,
    context,
    { filename: filePath }
  );
  entries = context.__allData;
  if (!Array.isArray(entries)) {
    errors.push("translations.js 必须定义数组 allData");
  }
} catch (error) {
  errors.push(`translations.js 无法执行: ${error.message}`);
}

function normalize(text) {
  return String(text).replace(/\s+/g, " ").trim();
}

if (Array.isArray(entries)) {
  if (entries.length === 0) errors.push("allData 为空");

  const seenKeys = new Map();

  entries.forEach((entry, index) => {
    const where = `第 ${index + 1} 条`;
    if (!Array.isArray(entry) || entry.length !== 2) {
      errors.push(`${where}: 必须是 [原文, 译文] 二元组`);
      return;
    }
    const [rawKey, rawValue] = entry;
    if (typeof rawKey !== "string" || typeof rawValue !== "string") {
      errors.push(`${where}: 原文和译文都必须是字符串`);
      return;
    }

    const key = normalize(rawKey);
    const value = normalize(rawValue);
    const label = JSON.stringify(key || rawKey);

    if (!key) errors.push(`${where}: 原文为空`);
    if (!value) errors.push(`${where}: 译文为空: ${label}`);
    if (rawKey !== key) {
      errors.push(`${where}: 原文含首尾空格或连续空白: ${JSON.stringify(rawKey)}`);
    }
    if (rawValue !== value) {
      errors.push(`${where}: 译文含首尾空格或连续空白: ${JSON.stringify(rawValue)}`);
    }
    if (key && value && key === value) {
      errors.push(`${where}: 译文与原文相同: ${label}`);
    }
    if (key && key.length < 3) {
      errors.push(`${where}: 原文过短（至少 3 个字符，避免误伤单个字母/单词）: ${label}`);
    }
    if (seenKeys.has(key)) {
      errors.push(`${where}: 重复原文 ${label}（首次出现在第 ${seenKeys.get(key)} 条）`);
    } else {
      seenKeys.set(key, index + 1);
    }
  });
}

if (errors.length > 0) {
  console.error(errors.map((error) => `- ${error}`).join("\n"));
  process.exitCode = 1;
} else {
  console.log(`translation check passed: ${entries.length} entries`);
}
