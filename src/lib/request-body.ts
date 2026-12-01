/**
 * SEC-06 — pembaca badan permintaan dengan batas byte.
 *
 * `request.json()` dan `request.formData()` membaca seluruh badan
 * sebelum validasi apa pun. Endpoint anonim (login/pair POS) serta
 * unggahan lampiran harus menolak badan besar saat streaming, bukan
 * hanya mengandalkan header `Content-Length` yang dapat dipalsukan
 * atau dihilangkan pada permintaan chunked.
 *
 * `readFormDataWithLimit` di-re-export dari modul validasi impor agar
 * hanya ada satu implementasi streaming multipart di aplikasi ini.
 */

import { readFormDataWithLimit as readImportFormDataWithLimit } from "@/lib/import-file-validation";

export class RequestBodyTooLargeError extends Error {
  constructor(public readonly maxBytes: number) {
    super(`Badan permintaan melebihi ${Math.ceil(maxBytes / 1024)} KB.`);
    this.name = "RequestBodyTooLargeError";
  }
}

function declaredTooLarge(request: Request, maxBytes: number): boolean {
  const raw = request.headers.get("content-length");
  if (!raw) return false;
  const value = Number(raw);
  return Number.isFinite(value) && value > maxBytes;
}

function limitedStream(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): { stream: ReadableStream<Uint8Array>; total: () => number } {
  let total = 0;
  const stream = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > maxBytes) {
          controller.error(new RequestBodyTooLargeError(maxBytes));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
  return { stream, total: () => total };
}

export async function readJsonWithLimit(
  request: Request,
  maxBytes: number,
): Promise<unknown> {
  if (declaredTooLarge(request, maxBytes)) throw new RequestBodyTooLargeError(maxBytes);
  const body = request.body;
  if (!body) return request.json();

  const limited = limitedStream(body, maxBytes);
  let text: string;
  try {
    text = await new Response(limited.stream).text();
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError || limited.total() > maxBytes) {
      throw new RequestBodyTooLargeError(maxBytes);
    }
    throw error;
  }
  if (limited.total() > maxBytes) throw new RequestBodyTooLargeError(maxBytes);
  return JSON.parse(text) as unknown;
}

export async function readFormDataWithLimit(
  request: Request,
  maxBytes: number,
): Promise<FormData> {
  if (declaredTooLarge(request, maxBytes)) throw new RequestBodyTooLargeError(maxBytes);
  try {
    return await readImportFormDataWithLimit(request, maxBytes);
  } catch (error) {
    // Modul impor melempar error dengan pesan 20 MB; samakan dengan
    // batas permintaan ini agar route dapat menjawab 413 yang benar.
    if (error instanceof Error && error.name === "ImportFileTooLargeError") {
      throw new RequestBodyTooLargeError(maxBytes);
    }
    throw error;
  }
}
