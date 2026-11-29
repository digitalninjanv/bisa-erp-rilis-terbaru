import { describe, expect, it, vi } from "vitest";
import { csvPageStreamResponse } from "@/lib/csv";

describe("csvPageStreamResponse", () => {
  it("men-stream beberapa halaman keyset dengan header dan escaping yang sama", async () => {
    const loadPage = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          ["Beras, Premium", 10],
          ["=SUM(A1)", 2],
        ],
        nextCursor: 2,
      })
      .mockResolvedValueOnce({
        rows: [["Gula", 3]],
        nextCursor: null,
      });

    const response = csvPageStreamResponse<number>("uji.csv", {
      headers: ["Produk", "Qty"],
      loadPage,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    const text = await response.text();

    expect(text).toContain('"Beras, Premium",10');
    expect(text).toContain("'=SUM(A1),2");
    expect(text).toContain("Gula,3");
    expect(loadPage).toHaveBeenNthCalledWith(1, null);
    expect(loadPage).toHaveBeenNthCalledWith(2, 2);
    expect(loadPage).toHaveBeenCalledTimes(2);
  });

  it("halaman kosong tetap mengirim header lalu menutup stream", async () => {
    const loadPage = vi.fn().mockResolvedValue({ rows: [], nextCursor: null });
    const response = csvPageStreamResponse<number>("kosong.csv", {
      headers: ["Produk"],
      loadPage,
    });
    const text = await response.text();
    expect(text.replace(/^\uFEFF/, "")).toBe("Produk");
    expect(loadPage).toHaveBeenCalledTimes(1);
  });
});
