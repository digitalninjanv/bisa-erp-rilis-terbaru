import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/session", () => ({
  requireAuth: async () => ({
    user: { id: "user-tanpa-izin", name: "Viewer", email: "viewer@uji.local" },
    company: { id: "company-uji" },
    permissions: [],
    modules: [],
    enabledModules: [],
  }),
}));

import { POST } from "@/app/api/attachments/route";

/**
 * SEC-06: izin lampiran diperiksa dari query SEBELUM multipart
 * dibuffer. Request tanpa izin harus 403 — bukan 400 karena badan
 * multipart tidak valid (itu berarti server sudah memparse body).
 */
describe("gerbang izin lampiran sebelum buffer (SEC-06)", () => {
  it("menolak viewer sebelum menyentuh badan multipart", async () => {
    const request = new NextRequest(
      "http://localhost/api/attachments?entityType=journal_entry&entityId=01900000-0000-7000-8000-000000000001",
      {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=tidak-valid" },
        body: "bukan multipart yang valid",
      },
    );
    const response = await POST(request);
    expect(response.status).toBe(403);
  });

  it("menolak jenis entitas yang tidak dikenal sebelum buffer", async () => {
    const request = new NextRequest(
      "http://localhost/api/attachments?entityType=sale&entityId=01900000-0000-7000-8000-000000000001",
      {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=tidak-valid" },
        body: "bukan multipart yang valid",
      },
    );
    const response = await POST(request);
    expect(response.status).toBe(400);
  });
});
