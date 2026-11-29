/**
 * SIM-2 S6 (SEC-07): netralisasi injeksi formula spreadsheet. Sel teks
 * yang diawali `=`, `+`, `-`, atau `@` (sesudah spasi/tab di awal —
 * spreadsheet mengabaikannya) dapat dieksekusi sebagai formula saat
 * berkas hasil ekspor dibuka. Awali dengan tanda kutip tunggal agar
 * dibaca sebagai teks. Angka murni (termasuk negatif, mis. saldo
 * kredit dari moneyCsv) BUKAN formula dan dibiarkan apa adanya agar
 * tetap terparse sebagai angka oleh pembaca CSV.
 */
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

function neutralizeFormula(text: string): string {
  const stripped = text.replace(/^[\s\t]+/, "");
  if (/^[=+@-]/.test(stripped) && !PLAIN_NUMBER.test(stripped)) {
    return `'${text}`;
  }
  return text;
}

/** Serialisasi satu baris CSV dengan aturan escaping yang sama dengan toCsv. */
export function csvRow(row: (string | number | null | undefined)[]): string {
  const escape = (value: string | number | null | undefined) => {
    if (value === null || value === undefined) return "";
    const text = neutralizeFormula(String(value));
    return /[",\n\r;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return row.map(escape).join(",");
}

export function toCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  return [headers, ...rows].map(csvRow).join("\r\n");
}

const CSV_RESPONSE_HEADERS = {
  "Content-Type": "text/csv; charset=utf-8",
  "Cache-Control": "no-store",
};

export function safeDownloadFilename(filename: string, fallback = "export"): string {
  const base = filename
    .split(/[\\/]/)
    .pop()
    ?.replace(/[\x00-\x1f\x7f"';]+/g, "")
    .replace(/\s+/g, "-")
    .replace(/\.{2,}/g, ".")
    .trim();
  return base && base.length > 0 ? base.slice(0, 160) : fallback;
}

export function csvResponse(filename: string, content: string): Response {
  const safeName = safeDownloadFilename(filename, "export.csv");
  return new Response(`\uFEFF${content}`, {
    status: 200,
    headers: {
      ...CSV_RESPONSE_HEADERS,
      "Content-Disposition": `attachment; filename="${safeName}"`,
    },
  });
}

export function csvStreamResponse(filename: string, body: ReadableStream<Uint8Array>): Response {
  const safeName = safeDownloadFilename(filename, "export.csv");
  return new Response(body, {
    status: 200,
    headers: {
      ...CSV_RESPONSE_HEADERS,
      "Content-Disposition": `attachment; filename="${safeName}"`,
    },
  });
}

/**
 * Stream CSV dari halaman keyset. Setiap `pull` hanya memuat satu
 * halaman (transaksi tenant milik pemanggil), jadi ekspor besar tidak
 * pernah menahan seluruh hasil di memori — pola yang sama dengan
 * `/api/export/inventory`.
 */
export function csvPageStreamResponse<TCursor>(
  filename: string,
  options: {
    headers: string[];
    loadPage: (
      cursor: TCursor | null,
    ) => Promise<{
      rows: (string | number | null | undefined)[][];
      nextCursor: TCursor | null;
    }>;
  },
): Response {
  const encoder = new TextEncoder();
  let headerSent = false;
  let cursor: TCursor | null = null;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cancelled) return;
      if (!headerSent) {
        controller.enqueue(encoder.encode(`\uFEFF${csvRow(options.headers)}`));
        headerSent = true;
        return;
      }

      const page = await options.loadPage(cursor);
      if (cancelled) return;
      if (page.rows.length > 0) {
        controller.enqueue(encoder.encode(`\r\n${page.rows.map(csvRow).join("\r\n")}`));
      }
      cursor = page.nextCursor;
      if (!cursor) controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });

  return csvStreamResponse(filename, body);
}

export function moneyCsv(value: unknown): string {
  const number = Number(value ?? 0);
  return number.toFixed(2);
}
