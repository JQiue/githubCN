import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  EDGE_API_BASE,
  resolveAuthConfig,
  extractOperationId,
  getAccessToken,
  uploadPackage,
  waitForOperation,
  publishSubmission,
  publishToEdgeStore,
} from "../scripts/publish-edge.mjs";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghcn-publish-"));
const zipPath = path.join(tmpDir, "dist.zip");
fs.writeFileSync(zipPath, Buffer.from("PK-fake-zip"));
process.on("exit", () => fs.rmSync(tmpDir, { recursive: true, force: true }));

function response(status, { json, text, headers = {} } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get(name) {
        const found = Object.keys(headers).find((key) => key.toLowerCase() === name.toLowerCase());
        return found ? headers[found] : null;
      },
    },
    async json() {
      if (json === undefined) throw new Error("no json body");
      return json;
    },
    async text() {
      if (text !== undefined) return text;
      return json !== undefined ? JSON.stringify(json) : "";
    },
  };
}

test("resolveAuthConfig 支持 v1.1 API Key 与 v1 OAuth 两种模式", () => {
  assert.equal(resolveAuthConfig({}).ok, false);
  assert.match(resolveAuthConfig({}).message, /PRODUCT_ID/);
  assert.match(resolveAuthConfig({ PRODUCT_ID: "p" }).message, /CLIENT_ID/);
  assert.match(resolveAuthConfig({ PRODUCT_ID: "p", CLIENT_ID: "c" }).message, /API_KEY/);

  const apiKey = resolveAuthConfig({ PRODUCT_ID: " p ", CLIENT_ID: " c ", API_KEY: " k " });
  assert.deepEqual(apiKey, { ok: true, mode: "apikey", productId: "p", clientId: "c", apiKey: "k" });

  const oauth = resolveAuthConfig({ PRODUCT_ID: "p", CLIENT_ID: "c", CLIENT_SECRET: "s", ACCESS_TOKEN_URL: "https://login.test/token" });
  assert.deepEqual(oauth, {
    ok: true,
    mode: "oauth",
    productId: "p",
    clientId: "c",
    clientSecret: "s",
    accessTokenUrl: "https://login.test/token",
  });

  // 同时配置时优先 v1.1 API Key
  assert.equal(
    resolveAuthConfig({ PRODUCT_ID: "p", CLIENT_ID: "c", API_KEY: "k", CLIENT_SECRET: "s", ACCESS_TOKEN_URL: "https://login.test/token" }).mode,
    "apikey"
  );
  // 兼容 EDGE_ 前缀的变量名
  assert.equal(resolveAuthConfig({ EDGE_PRODUCT_ID: "p", EDGE_CLIENT_ID: "c", EDGE_API_KEY: "k" }).mode, "apikey");
});

test("extractOperationId 从绝对/相对 Location 中提取操作 ID", () => {
  assert.equal(
    extractOperationId("https://api.addons.microsoftedge.microsoft.com/v1/products/p/submissions/draft/package/operations/abc-123?x=1"),
    "abc-123"
  );
  assert.equal(extractOperationId("/v1/products/p/submissions/operations/op-456"), "op-456");
  assert.equal(extractOperationId("op-789"), "op-789");
  assert.equal(extractOperationId(""), "");
  assert.equal(extractOperationId(null), "");
});

test("getAccessToken 以 client_credentials 方式换取 Bearer 令牌", async () => {
  const calls = [];
  const token = await getAccessToken(
    { clientId: "cid", clientSecret: "secret", accessTokenUrl: "https://login.test/token" },
    async (url, init) => {
      calls.push({ url, init });
      return response(200, { json: { access_token: "tok-123" } });
    }
  );
  assert.equal(token, "tok-123");
  assert.equal(calls[0].url, "https://login.test/token");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["Content-Type"], "application/x-www-form-urlencoded");
  const params = new URLSearchParams(calls[0].init.body);
  assert.equal(params.get("client_id"), "cid");
  assert.equal(params.get("client_secret"), "secret");
  assert.equal(params.get("grant_type"), "client_credentials");
  assert.equal(params.get("scope"), `${EDGE_API_BASE}/.default`);

  await assert.rejects(
    () => getAccessToken({ clientId: "c", clientSecret: "s", accessTokenUrl: "https://login.test/token" }, async () => response(401, { json: { error: "invalid_client" } })),
    /获取访问令牌失败（HTTP 401）/
  );
  await assert.rejects(
    () => getAccessToken({ clientId: "c", clientSecret: "s", accessTokenUrl: "https://login.test/token" }, async () => response(200, { json: {} })),
    /没有 access_token/
  );
});

test("publishToEdgeStore（API Key / v1.1）：上传 → 轮询 → 发布 → 轮询", async () => {
  const calls = [];
  const responses = [
    response(202, { headers: { location: `${EDGE_API_BASE}/v1/products/prod-1/submissions/draft/package/operations/up-1` } }),
    response(200, { json: { status: "InProgress" } }),
    response(200, { json: { status: "Succeeded", message: "ok" } }),
    response(202, { headers: { location: `${EDGE_API_BASE}/v1/products/prod-1/submissions/operations/pub-2` } }),
    response(200, { json: { status: "Succeeded" } }),
  ];
  const sleeps = [];
  const logs = [];
  const result = await publishToEdgeStore({
    env: { PRODUCT_ID: "prod-1", CLIENT_ID: "cid-1", API_KEY: "key-1", PUBLISH_NOTES: "更新说明" },
    zipPath,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      const next = responses.shift();
      if (!next) throw new Error("unexpected fetch");
      return next;
    },
    sleep: async (ms) => sleeps.push(ms),
    log: (message) => logs.push(message),
  });

  assert.deepEqual(result, {
    mode: "apikey",
    productId: "prod-1",
    uploadOperationId: "up-1",
    publishOperationId: "pub-2",
    confirmed: true,
  });
  assert.equal(calls.length, 5);
  assert.deepEqual(sleeps, [3000]);
  assert.equal(calls[0].url, `${EDGE_API_BASE}/v1/products/prod-1/submissions/draft/package`);
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "ApiKey key-1");
  assert.equal(calls[0].init.headers["X-ClientID"], "cid-1");
  assert.equal(calls[0].init.headers["Content-Type"], "application/zip");
  assert.equal(Buffer.from(calls[0].init.body).toString(), "PK-fake-zip");

  assert.equal(calls[1].url, `${EDGE_API_BASE}/v1/products/prod-1/submissions/draft/package/operations/up-1`);
  assert.equal(calls[1].init.method, "GET");
  assert.equal(calls[1].init.headers.Authorization, "ApiKey key-1");

  assert.equal(calls[3].url, `${EDGE_API_BASE}/v1/products/prod-1/submissions`);
  assert.equal(calls[3].init.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(calls[3].init.body), { notes: "更新说明" });
  assert.equal(calls[4].url, `${EDGE_API_BASE}/v1/products/prod-1/submissions/operations/pub-2`);
  assert.ok(logs.some((line) => line.includes("pub-2")));
});

test("publishToEdgeStore（OAuth / v1）：先换令牌再带 Bearer 上传", async () => {
  const calls = [];
  const responses = [
    response(200, { json: { access_token: "tok-abc" } }),
    response(202, { headers: { location: "/operations/up-9" } }),
    response(200, { json: { status: "Succeeded" } }),
    response(202, { headers: { location: "/operations/pub-9" } }),
    response(200, { json: { status: "Succeeded" } }),
  ];
  const result = await publishToEdgeStore({
    env: {
      PRODUCT_ID: "prod-2",
      CLIENT_ID: "cid-2",
      CLIENT_SECRET: "sec-2",
      ACCESS_TOKEN_URL: "https://login.test/token",
    },
    zipPath,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return responses.shift();
    },
    sleep: async () => {},
    log: () => {},
  });

  assert.equal(result.mode, "oauth");
  assert.equal(result.confirmed, true);
  assert.equal(calls[0].url, "https://login.test/token");
  assert.equal(calls[1].init.headers.Authorization, "Bearer tok-abc");
  assert.equal("X-ClientID" in calls[1].init.headers, false);
  assert.deepEqual(JSON.parse(calls[3].init.body), { notes: "" });
});

test("上传与发布接口错误时给出状态码、排查提示与供应商详情", async () => {
  await assert.rejects(
    () =>
      uploadPackage({
        productId: "p",
        authHeaders: { Authorization: "ApiKey bad" },
        zipPath,
        fetchImpl: async () => response(401, { json: { message: "Invalid API key" } }),
      }),
    /上传安装包失败（HTTP 401）.*API Key.*Invalid API key/
  );

  await assert.rejects(
    () =>
      publishSubmission({
        productId: "p",
        authHeaders: {},
        notes: "x",
        fetchImpl: async () => response(400, { text: "bad notes" }),
      }),
    /创建发布提交失败（HTTP 400）：bad notes/
  );

  await assert.rejects(
    () => uploadPackage({ productId: "p", authHeaders: {}, zipPath, fetchImpl: async () => response(202, { headers: {} }) }),
    /缺少 Location/
  );
});

test("waitForOperation：失败时抛出详情，超时时报最后状态", async () => {
  await assert.rejects(
    () =>
      waitForOperation({
        productId: "p",
        authHeaders: {},
        kind: "upload",
        operationId: "op",
        retries: 2,
        intervalMs: 1,
        sleep: async () => {},
        fetchImpl: async () =>
          response(200, { json: { status: "Failed", errorCode: "InvalidPackage", message: "manifest missing", errors: ["missing manifest.json"] } }),
      }),
    /操作失败：InvalidPackage；manifest missing；missing manifest\.json/
  );

  await assert.rejects(
    () =>
      waitForOperation({
        productId: "p",
        authHeaders: {},
        kind: "publish",
        operationId: "op",
        retries: 1,
        intervalMs: 1,
        sleep: async () => {},
        fetchImpl: async () => response(200, { json: { status: "InProgress" } }),
      }),
    /等待操作完成超时（最后状态：InProgress）/
  );
});

test("publishToEdgeStore：发布操作轮询超时不视为提交失败，但 Failed 状态会抛错", async () => {
  const baseEnv = { PRODUCT_ID: "p", CLIENT_ID: "c", API_KEY: "k" };

  // 轮询超时：返回 confirmed:false，保留发布操作 ID
  const timeoutResponses = [
    response(202, { headers: { location: "/operations/up-1" } }),
    response(200, { json: { status: "Succeeded" } }),
    response(202, { headers: { location: "/operations/pub-1" } }),
    response(200, { json: { status: "InProgress" } }),
    response(200, { json: { status: "InProgress" } }),
  ];
  const timeoutResult = await publishToEdgeStore({
    env: baseEnv,
    zipPath,
    retries: 1,
    intervalMs: 1,
    fetchImpl: async () => timeoutResponses.shift(),
    sleep: async () => {},
    log: () => {},
  });
  assert.equal(timeoutResult.confirmed, false);
  assert.equal(timeoutResult.publishOperationId, "pub-1");

  // Failed 状态：抛错
  const failedResponses = [
    response(202, { headers: { location: "/operations/up-2" } }),
    response(200, { json: { status: "Succeeded" } }),
    response(202, { headers: { location: "/operations/pub-2" } }),
    response(200, { json: { status: "Failed", message: "submission rejected" } }),
  ];
  await assert.rejects(
    () =>
      publishToEdgeStore({
        env: baseEnv,
        zipPath,
        retries: 1,
        intervalMs: 1,
        fetchImpl: async () => failedResponses.shift(),
        sleep: async () => {},
        log: () => {},
      }),
    /操作失败：submission rejected/
  );

  // 缺少凭据时不发请求
  await assert.rejects(() => publishToEdgeStore({ env: {}, zipPath, fetchImpl: async () => { throw new Error("should not fetch"); } }), /缺少发布凭据/);
});
