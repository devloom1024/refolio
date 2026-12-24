import { describe, expect, it } from "vitest";
import type { SourceConversation } from "@core/contracts";
import {
  deserializeSourcesFromTransport,
  discoverLocalStudio,
  pushSourcesToStudio,
  requestLocalPairing,
  pollLocalPairing,
  serializeSourcesForTransport,
  STUDIO_APP_ID,
  verifyStudioToken,
  type FetchLike
} from "../src/extension/studio-client";

const makeSource = (id: string, imgBytes: Uint8Array): SourceConversation => ({
  id,
  importedAt: "2026-12-05T12:00:00.000Z",
  selectedMessageIds: ["m1"],
  document: {
    id,
    title: "测试会话",
    sourceUrl: `https://chatgpt.com/c/${id}`,
    source: "api-json",
    messages: [
      {
        id: "m1",
        role: "assistant",
        label: "ChatGPT",
        order: 0,
        blocks: [{ type: "markdown", value: "Hello Studio" }]
      }
    ],
    assets: [
      {
        id: "img-1",
        kind: "image",
        mime: "image/png",
        localPath: "assets/images/img-1.png",
        content: imgBytes,
        status: "downloaded"
      }
    ],
    metadata: { messageCount: 1 }
  }
});

describe("Chrome Extension StudioClient", () => {
  it("自动探测本地端口段并校验应用指纹", async () => {
    const mockFetch: FetchLike = async (input) => {
      if (input === "http://127.0.0.1:18475/api/health") {
        return new Response(JSON.stringify({ app: "other-app" }), { status: 200 });
      }
      if (input === "http://127.0.0.1:18476/api/health") {
        return new Response(
          JSON.stringify({
            app: STUDIO_APP_ID,
            version: "0.2.0",
            instanceId: "studio-abc",
            mode: "desktop",
            port: 18476,
            authRequired: true
          }),
          { status: 200 }
        );
      }
      throw new Error("ECONNREFUSED");
    };

    const found = await discoverLocalStudio(mockFetch, [18475, 18476, 18477]);
    expect(found).not.toBeNull();
    expect(found?.url).toBe("http://127.0.0.1:18476");
    expect(found?.health.instanceId).toBe("studio-abc");
  });

  it("使用 Studio 返回的 id 轮询并获取一次性 Token", async () => {
    const mockFetch: FetchLike = async (input, init) => {
      if (input === "http://127.0.0.1:18475/api/pair/request" && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            id: "pair_1",
            code: "482910",
            status: "pending",
            expiresAt: "2026-12-05T13:00:00Z",
            instanceId: "studio-1"
          }),
          { status: 200 }
        );
      }
      if (input === "http://127.0.0.1:18475/api/pair/status/pair_1") {
        return new Response(
          JSON.stringify({
            id: "pair_1",
            status: "approved",
            token: "rfl_secret_token",
            instanceId: "studio-1"
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    };

    const started = await requestLocalPairing("http://127.0.0.1:18475", "Test Ext", mockFetch);
    expect(started.id).toBe("pair_1");
    expect(started.code).toBe("482910");

    const polled = await pollLocalPairing("http://127.0.0.1:18475", started.id, mockFetch);
    expect(polled.id).toBe(started.id);
    expect(polled.status).toBe("approved");
    expect(polled.token).toBe("rfl_secret_token");
  });

  it("缺少配对编号时立即报错，避免轮询 undefined", async () => {
    const mockFetch: FetchLike = async () => Response.json({ status: "pending", code: "482910" });
    await expect(requestLocalPairing("http://127.0.0.1:18475", "Test Ext", mockFetch))
      .rejects.toThrow("配对编号");
  });

  it("拒绝与请求编号不一致的配对结果", async () => {
    const mockFetch: FetchLike = async () => Response.json({ id: "pair_2", status: "approved" });
    await expect(pollLocalPairing("http://127.0.0.1:18475", "pair_1", mockFetch))
      .rejects.toThrow("配对编号不匹配");
  });

  it("通过两阶段去重上传图片并剥离二进制后推送会话元数据，且支持跨 SW 序列化往返", async () => {
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 42]);
    const original = makeSource("conv-1", pngBytes);

    // Roundtrip through Background SW transport serialization
    const transported = deserializeSourcesFromTransport(serializeSourcesForTransport([original]));
    expect(transported[0]!.document.assets[0]!.content).toEqual(pngBytes);

    const uploadedHashes: string[] = [];
    let pushedPayload: unknown = null;

    const mockFetch: FetchLike = async (input, init) => {
      expect((init?.headers as Record<string, string>)?.Authorization).toBe("Bearer tok-123");
      if (input.endsWith("/api/sources/check-assets")) {
        const body = JSON.parse(String(init?.body)) as { hashes: string[] };
        return new Response(JSON.stringify({ missing: body.hashes }), { status: 200 });
      }
      if (input.includes("/api/assets/")) {
        const hash = input.split("/api/assets/")[1]!;
        uploadedHashes.push(hash);
        return new Response(JSON.stringify({ hash }), { status: 200 });
      }
      if (input.endsWith("/api/sources")) {
        pushedPayload = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ ok: true, count: 1 }), { status: 200 });
      }
      return new Response("unexpected", { status: 500 });
    };

    const res = await pushSourcesToStudio("http://127.0.0.1:18475", "tok-123", transported, mockFetch);
    expect(res.ok).toBe(true);
    expect(res.pushedCount).toBe(1);
    expect(res.uploadedAssets).toBe(1);
    expect(uploadedHashes).toHaveLength(1);

    const pushed = pushedPayload as { sources: SourceConversation[] };
    expect(pushed.sources[0]!.document.assets[0]!.assetHash).toBe(uploadedHashes[0]);
    expect(pushed.sources[0]!.document.assets[0]!.content).toBeUndefined();
  });

  it("verifyStudioToken 区分验证成功、凭据无效和接口错误", async () => {
    const okFetch: FetchLike = async (input) => {
      expect(input).toBe("http://127.0.0.1:18475/api/auth/verify");
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    const unauthFetch: FetchLike = async () => new Response("unauthorized", { status: 401 });
    const errorFetch: FetchLike = async () => new Response("not found", { status: 404 });

    expect((await verifyStudioToken("http://127.0.0.1:18475", "rfl_ok", okFetch)).status).toBe("valid");
    expect((await verifyStudioToken("http://127.0.0.1:18475", "rfl_bad", unauthFetch)).status).toBe("unauthorized");
    expect((await verifyStudioToken("http://127.0.0.1:18475", "rfl_ok", errorFetch)).status).toBe("error");
  });
});
