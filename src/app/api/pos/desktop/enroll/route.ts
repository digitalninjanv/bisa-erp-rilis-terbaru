import { z } from "zod";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { readJsonWithLimit, RequestBodyTooLargeError } from "@/lib/request-body";
import { auth } from "@/lib/auth";
import { resolvePosDevice } from "@/server/pos-device";
import { enrollPosDesktopTerminal } from "@/server/pos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** SEC-06: enrollment hanya berisi dua identifier pendek. */
const POS_ENROLL_MAX_BODY_BYTES = 4 * 1024;

const inputSchema = z.object({
  companyId: z.string().min(1).max(128),
  installationId: z.string().uuid(),
});

const STATUS_BY_CODE: Record<string, number> = {
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VALIDATION: 400,
  INVALID_STATE: 409,
};

function jsonError(message: string, status: number) {
  return Response.json({ ok: false, message }, { status, headers: { "Cache-Control": "no-store" } });
}

/** Auto-enrol after Better Auth login; only Rust receives the device token. */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return jsonError("Asal permintaan tidak diizinkan.", 403);

  let body: unknown;
  try {
    body = await readJsonWithLimit(request, POS_ENROLL_MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return jsonError("Permintaan pendaftaran terminal terlalu besar.", 413);
    }
    return jsonError("Permintaan pendaftaran terminal tidak valid.", 400);
  }
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) return jsonError("Perusahaan atau identitas instalasi tidak valid.", 400);

  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return jsonError("Sesi masuk sudah berakhir. Masuk kembali.", 401);

  const currentDevice = await resolvePosDevice(request);
  if (currentDevice && currentDevice.companyId !== parsed.data.companyId) {
    return jsonError("Terminal ini sudah terikat ke perusahaan lain. Hubungi supervisor untuk mengganti perusahaan terminal.", 409);
  }

  try {
    const enrolled = await enrollPosDesktopTerminal({
      companyId: parsed.data.companyId,
      userId: session.user.id,
      installationId: parsed.data.installationId,
      currentTerminalId: currentDevice?.terminalId ?? null,
    });
    return Response.json({ ok: true, data: enrolled }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AppError) {
      return jsonError(error.message, STATUS_BY_CODE[error.code] ?? 400);
    }
    // Jangan kembalikan pesan mentah (SQL/stack) ke klien native.
    log.error("pos_device.enroll_failed", { companyId: parsed.data.companyId }, error);
    return jsonError("Terminal POS tidak dapat didaftarkan.", 500);
  }
}
