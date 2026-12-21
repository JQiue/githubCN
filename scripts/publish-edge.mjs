// Microsoft Edge Add-ons 发布 API 客户端（支持 v1.1 API Key 与 v1 OAuth 两种认证方式）。
// v1.1：Publish API 页面显示 Client ID + API Key。
// v1：Publish API 页面显示 Client ID + Client Secret + Access token URL。
import fs from "node:fs";

export const EDGE_API_BASE = "https://api.addons.microsoftedge.microsoft.com";

const DEFAULT_RETRIES = 10;
const DEFAULT_INTERVAL_MS = 3000;

function pick(env, ...names) {
  for (const name of names) {
    const value = env && env[name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

/** 从环境变量解析发布配置：优先使用 API_KEY（v1.1），否则使用 Client Secret + Access token URL（v1）。 */
export function resolveAuthConfig(env = process.env) {
  const productId = pick(env, "PRODUCT_ID", "EDGE_PRODUCT_ID");
  const clientId = pick(env, "CLIENT_ID", "EDGE_CLIENT_ID");
  const apiKey = pick(env, "API_KEY", "EDGE_API_KEY");
  const clientSecret = pick(env, "CLIENT_SECRET", "EDGE_CLIENT_SECRET");
  const accessTokenUrl = pick(env, "ACCESS_TOKEN_URL", "EDGE_ACCESS_TOKEN_URL");

  const missing = [];
  if (!productId) missing.push("PRODUCT_ID");
  if (!clientId) missing.push("CLIENT_ID");
  if (!apiKey && (!clientSecret || !accessTokenUrl)) {
    missing.push("API_KEY（v1.1）或 CLIENT_SECRET + ACCESS_TOKEN_URL（v1）");
  }
  if (missing.length > 0) {
    return {
      ok: false,
      message: `缺少发布凭据：${missing.join("、")}。请参考 README 的「发布到 Edge 应用商店」配置 Secrets 或 .env。`,
    };
  }

  if (apiKey) {
    return { ok: true, mode: "apikey", productId, clientId, apiKey };
  }
  return { ok: true, mode: "oauth", productId, clientId, clientSecret, accessTokenUrl };
}

export function extractOperationId(location) {
  if (!location || typeof location !== "string") return "";
  const withoutQuery = location.split(/[?#]/)[0];
  const parts = withoutQuery.split("/").filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : "";
}

async function readErrorDetail(response) {
  let text = "";
  try {
    text = await response.text();
  } catch {
    return "";
  }
  if (!text) return "";
  let detail = text;
  try {
    const data = JSON.parse(text);
    detail =
      (data && typeof data === "object" && (data.message || (data.error && (data.error.message || data.error)) || data.errorCode || data.code)) ||
      "";
    if (!detail && data && Array.isArray(data.errors)) detail = data.errors.join("；");
  } catch {
    // 非 JSON 错误体，直接使用文本
  }
  return String(detail).replace(/\s+/g, " ").trim().slice(0, 240);
}

async function describeApiError(action, response) {
  const detail = await readErrorDetail(response);
  const status = response && response.status;
  const hint =
    status === 401 || status === 403
      ? "（请检查 Client ID / API Key 或 Client Secret 是否正确、是否已过期）"
      : "";
  return `${action}失败（HTTP ${status}）${hint}${detail ? `：${detail}` : ""}`;
}

export async function getAccessToken({ clientId, clientSecret, accessTokenUrl }, fetchImpl = fetch) {
  const body = new URLSearchParams({
    client_id: clientId,
    scope: `${EDGE_API_BASE}/.default`,
    client_secret: clientSecret,
    grant_type: "client_credentials",
  });
  let response;
  try {
    response = await fetchImpl(accessTokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
  } catch (error) {
    throw new Error(`获取访问令牌失败：无法连接 ${accessTokenUrl}（${error && error.message ? error.message : "网络错误"}）`);
  }
  if (!response.ok) {
    throw new Error(await describeApiError("获取访问令牌", response));
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("获取访问令牌失败：响应不是有效 JSON");
  }
  if (!data || typeof data.access_token !== "string" || !data.access_token) {
    throw new Error("获取访问令牌失败：响应中没有 access_token");
  }
  return data.access_token;
}

export async function uploadPackage({ productId, authHeaders, zipPath, fetchImpl = fetch, apiBase = EDGE_API_BASE }) {
  const file = fs.readFileSync(zipPath);
  const url = `${apiBase}/v1/products/${encodeURIComponent(productId)}/submissions/draft/package`;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { ...authHeaders, "Content-Type": "application/zip" },
    body: file,
  });
  if (response.status !== 202) {
    throw new Error(await describeApiError("上传安装包", response));
  }
  const location = (response.headers && (response.headers.get("location") || response.headers.get("Location"))) || "";
  const operationId = extractOperationId(location);
  if (!operationId) {
    throw new Error("上传安装包失败：响应头中缺少 Location（操作 ID）");
  }
  return operationId;
}

export async function waitForOperation({
  productId,
  authHeaders,
  kind,
  operationId,
  fetchImpl = fetch,
  apiBase = EDGE_API_BASE,
  retries = DEFAULT_RETRIES,
  intervalMs = DEFAULT_INTERVAL_MS,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const segment = kind === "publish" ? "submissions/operations" : "submissions/draft/package/operations";
  const url = `${apiBase}/v1/products/${encodeURIComponent(productId)}/${segment}/${encodeURIComponent(operationId)}`;
  let lastStatus = "未知";

  for (let attempt = 0; attempt <= retries; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, { method: "GET", headers: { ...authHeaders } });
    } catch (error) {
      if (attempt === retries) {
        throw new Error(`查询操作状态失败：${error && error.message ? error.message : "网络错误"}`);
      }
      await sleep(intervalMs);
      continue;
    }
    if (!response.ok) {
      throw new Error(await describeApiError("查询操作状态", response));
    }
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error("查询操作状态失败：响应不是有效 JSON");
    }
    const status = String((data && data.status) || "");
    lastStatus = status || "未知";

    if (/^succeeded$/i.test(status)) {
      return { ok: true, status: data.status, message: data.message || "" };
    }
    if (/^failed$/i.test(status)) {
      const errors = Array.isArray(data.errors) ? data.errors.filter(Boolean) : [];
      const detail = [data.errorCode, data.message, ...errors].filter(Boolean).join("；");
      throw new Error(`操作失败：${detail || "Edge 未提供错误详情"}`);
    }
    if (attempt < retries) await sleep(intervalMs);
  }

  throw new Error(`等待操作完成超时（最后状态：${lastStatus}）`);
}

export async function publishSubmission({ productId, authHeaders, notes, fetchImpl = fetch, apiBase = EDGE_API_BASE }) {
  const url = `${apiBase}/v1/products/${encodeURIComponent(productId)}/submissions`;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { ...authHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ notes: notes || "" }),
  });
  if (response.status !== 202) {
    throw new Error(await describeApiError("创建发布提交", response));
  }
  const location = (response.headers && (response.headers.get("location") || response.headers.get("Location"))) || "";
  const operationId = extractOperationId(location);
  if (!operationId) {
    throw new Error("创建发布提交失败：响应头中缺少 Location（操作 ID）");
  }
  return operationId;
}

/** 完整发布流程：上传安装包 → 等待上传校验 → 创建发布提交 → 等待发布确认。 */
export async function publishToEdgeStore({
  env = process.env,
  zipPath = "dist.zip",
  fetchImpl = fetch,
  sleep,
  retries = DEFAULT_RETRIES,
  intervalMs = DEFAULT_INTERVAL_MS,
  apiBase = EDGE_API_BASE,
  log = (message) => console.log(message),
} = {}) {
  const config = resolveAuthConfig(env);
  if (!config.ok) throw new Error(config.message);

  let authHeaders;
  if (config.mode === "apikey") {
    authHeaders = { Authorization: `ApiKey ${config.apiKey}`, "X-ClientID": config.clientId };
    log("使用 API Key（Edge Publish API v1.1）认证");
  } else {
    log("使用 Client Secret + Access token URL（Edge Publish API v1）认证");
    const token = await getAccessToken(config, fetchImpl);
    authHeaders = { Authorization: `Bearer ${token}` };
  }

  const uploadOperationId = await uploadPackage({
    productId: config.productId,
    authHeaders,
    zipPath,
    fetchImpl,
    apiBase,
  });
  log(`安装包已上传，操作 ID：${uploadOperationId}，等待 Edge 校验…`);
  await waitForOperation({
    productId: config.productId,
    authHeaders,
    kind: "upload",
    operationId: uploadOperationId,
    fetchImpl,
    apiBase,
    retries,
    intervalMs,
    sleep,
  });
  log("安装包校验通过，正在创建发布提交…");

  const notes = (env.PUBLISH_NOTES || "").trim();
  const publishOperationId = await publishSubmission({
    productId: config.productId,
    authHeaders,
    notes,
    fetchImpl,
    apiBase,
  });
  log(`发布提交已创建，操作 ID：${publishOperationId}，等待 Edge 确认…`);

  let confirmed = true;
  try {
    await waitForOperation({
      productId: config.productId,
      authHeaders,
      kind: "publish",
      operationId: publishOperationId,
      fetchImpl,
      apiBase,
      retries,
      intervalMs,
      sleep,
    });
  } catch (error) {
    if (String(error && error.message).startsWith("操作失败")) throw error;
    confirmed = false;
    log(`提示：发布提交已被接受，但状态查询尚未确认成功（${error.message}）。`);
  }

  log(`完成。发布操作 ID：${publishOperationId}。请到 Partner Center 查看审核状态，审核通过后才会在商店生效。`);
  return {
    mode: config.mode,
    productId: config.productId,
    uploadOperationId,
    publishOperationId,
    confirmed,
  };
}
