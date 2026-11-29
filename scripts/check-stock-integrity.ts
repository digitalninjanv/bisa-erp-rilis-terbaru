/**
 * F-29 (Batch 1 Gudang): pemeriksaan integritas stok untuk cron.
 *
 * Membandingkan `stock_on_hand` dengan Σ `stock_movements` (dan Σ batch
 * untuk produk lacak batch). Hanya membaca — tidak ada repair otomatis.
 *
 * Pemakaian:
 *   BISA_COMPANY_ID=<uuid> pnpm check:stock-integrity
 *   pnpm check:stock-integrity <uuid-perusahaan>
 *
 * Keluar dengan kode 1 bila ada drift, 0 bila bersih, 2 bila argumen
 * perusahaan tidak diberikan.
 */
import { sqlClient } from "../src/db";
import { withCompanyReadOnly } from "../src/db/tenant";
import { getStockIntegrity } from "../src/server/reports";
import { d } from "../src/lib/money";

const PAGE_SIZE = 200;

async function main() {
  const companyId = (process.argv[2] ?? process.env.BISA_COMPANY_ID ?? "").trim();
  if (!companyId) {
    console.error(
      "[check-stock-integrity] Perusahaan wajib diisi: argumen pertama atau BISA_COMPANY_ID.",
    );
    process.exitCode = 2;
    return;
  }

  let page = 1;
  let total = 0;
  let onHand = d(0);
  let ledger = d(0);
  let absoluteDifference = d(0);
  let batchMismatch = 0;
  const sample: string[] = [];

  for (;;) {
    const result = await withCompanyReadOnly(companyId, (tx) =>
      getStockIntegrity(tx, companyId, { page, pageSize: PAGE_SIZE }),
    );
    total = result.total;
    for (const row of result.items) {
      onHand = onHand.plus(row.onHandQty);
      ledger = ledger.plus(row.ledgerQty);
      absoluteDifference = absoluteDifference.plus(d(row.qtyDifference).abs());
      if (row.batchDifference !== null && !d(row.batchDifference).isZero()) batchMismatch += 1;
      if (sample.length < 20) {
        sample.push(
          `${row.sku} @ ${row.warehouseName ?? row.warehouseId}: on-hand ${row.onHandQty}, ` +
            `ledger ${row.ledgerQty}, selisih ${row.qtyDifference}` +
            (row.batchDifference !== null ? `, selisih batch ${row.batchDifference}` : ""),
        );
      }
    }
    if (page * PAGE_SIZE >= result.total) break;
    page += 1;
  }

  console.log(`[check-stock-integrity] Perusahaan: ${companyId}`);
  console.log(
    `[check-stock-integrity] Baris drift: ${total}; Σ on-hand ${onHand.toString()}; ` +
      `Σ ledger ${ledger.toString()}; Σ |selisih| ${absoluteDifference.toString()}; ` +
      `baris batch tidak cocok: ${batchMismatch}.`,
  );
  for (const line of sample) console.log(`[check-stock-integrity]   ${line}`);
  if (total > sample.length) {
    console.log(`[check-stock-integrity]   … ${total - sample.length} baris lain tidak dicetak.`);
  }

  if (total > 0) {
    console.error("[check-stock-integrity] DRIFT TERDETEKSI — periksa halaman Diagnostik stok.");
    process.exitCode = 1;
  } else {
    console.log("[check-stock-integrity] Tidak ada drift.");
    process.exitCode = 0;
  }
}

main()
  .catch((error) => {
    console.error("[check-stock-integrity] gagal", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sqlClient.end();
  });
