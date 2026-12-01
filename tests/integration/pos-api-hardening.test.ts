import { describe, expect, it } from "vitest";
import { POST as loginPOST } from "@/app/api/pos/desktop/login/route";
import { POST as pairPOST } from "@/app/api/pos/pair/route";
import { GET as snapshotGET } from "@/app/api/pos/snapshot/route";
import { POST as syncPOST } from "@/app/api/pos/sync/route";

/**
 * SEC-06: endpoint POS anonim tidak boleh mem-buffer body tanpa batas,
 * dan respons yang memuat token/snapshot tidak boleh di-cache.
 */
describe("pengerasan API POS native", () => {
  it("menolak body login di atas batas dengan 413", async () => {
    const payload = JSON.stringify({ email: "a@b.c", password: "x".repeat(16_384) });
    const response = await loginPOST(
      new Request("http://localhost/api/pos/desktop/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": String(payload.length),
        },
        body: payload,
      }),
    );
    expect(response.status).toBe(413);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("menolak body pair di atas batas dengan 413", async () => {
    const payload = JSON.stringify({ code: "x".repeat(8192) });
    const response = await pairPOST(
      new Request("http://localhost/api/pos/pair", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": String(payload.length),
        },
        body: payload,
      }),
    );
    expect(response.status).toBe(413);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("snapshot tanpa token tetap 401 dan tidak di-cache", async () => {
    const response = await snapshotGET(
      new Request("http://localhost/api/pos/snapshot"),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("sync tanpa token 401 dan tidak di-cache", async () => {
    const response = await syncPOST(
      new Request("http://localhost/api/pos/sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ items: [] }),
      }),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
