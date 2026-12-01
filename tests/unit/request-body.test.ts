import { describe, expect, it } from "vitest";
import {
  readFormDataWithLimit,
  readJsonWithLimit,
  RequestBodyTooLargeError,
} from "@/lib/request-body";

/**
 * SEC-06: badan JSON/multipart harus berhenti saat streaming, termasuk
 * klien chunked tanpa `Content-Length`.
 */
describe("pembaca badan permintaan terbatas (SEC-06)", () => {
  it("menerima JSON di bawah batas", async () => {
    const request = new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ok: true }),
    });
    await expect(readJsonWithLimit(request, 1024)).resolves.toEqual({ ok: true });
  });

  it("menolak JSON dari header content-length yang terlalu besar", async () => {
    const request = new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": "2048" },
      body: JSON.stringify({ ok: true }),
    });
    await expect(readJsonWithLimit(request, 1024)).rejects.toBeInstanceOf(
      RequestBodyTooLargeError,
    );
  });

  it("menolak streaming JSON tanpa content-length saat melewati batas", async () => {
    const payload = JSON.stringify({ value: "x".repeat(4096) });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(payload));
        controller.close();
      },
    });
    const request = new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: stream,
      // @ts-expect-error Node fetch membutuhkan duplex untuk body stream.
      duplex: "half",
    });
    await expect(readJsonWithLimit(request, 1024)).rejects.toBeInstanceOf(
      RequestBodyTooLargeError,
    );
  });

  it("menolak multipart tanpa content-length saat melewati batas", async () => {
    const form = new FormData();
    form.set("file", new File([new Uint8Array(4096)], "besar.bin"));
    const request = new Request("http://localhost/api", { method: "POST", body: form });
    await expect(readFormDataWithLimit(request, 1024)).rejects.toBeInstanceOf(
      RequestBodyTooLargeError,
    );
  });

  it("menerima multipart kecil", async () => {
    const form = new FormData();
    form.set("entityType", "expense");
    const request = new Request("http://localhost/api", { method: "POST", body: form });
    const parsed = await readFormDataWithLimit(request, 4096);
    expect(parsed.get("entityType")).toBe("expense");
  });
});
