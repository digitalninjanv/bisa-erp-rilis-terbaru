import { AppError } from "@/lib/errors";

/**
 * Menentukan apakah pengguna boleh menyetujui atau menolak draf jurnalnya
 * sendiri. Pengguna biasa dilarang (prinsip maker-checker), sedangkan
 * `owner` dan `admin` dikecualikan agar operasional toko tunggal tidak
 * mengalami deadlock — selaras dengan `disposeFixedAsset` (WF-024).
 */
export function canActorSelfApproveJournal(
  role: string | null | undefined,
  actorUserId: string,
  creatorUserId: string | null | undefined,
): boolean {
  if (!creatorUserId || creatorUserId !== actorUserId) return true;
  return role === "owner" || role === "admin";
}

/**
 * Memastikan akun aset tetap aktif, dapat diposting, dan bertipe sesuai
 * peruntukannya (`asset` untuk aset/akumulasi, `expense` untuk beban penyusutan).
 */
export function assertFixedAssetAccountType(
  account:
    | {
        code: string;
        name: string;
        type: string;
        isPostable: boolean;
        isActive: boolean;
      }
    | null
    | undefined,
  label: string,
  expectedType?: "asset" | "expense",
): void {
  if (!account || !account.isPostable || !account.isActive) {
    throw new AppError("VALIDATION", `${label} harus akun aktif yang dapat diposting.`);
  }
  if (expectedType && account.type !== expectedType) {
    const expectedLabel = expectedType === "asset" ? "aset (asset)" : "beban (expense)";
    throw new AppError(
      "VALIDATION",
      `${label} (${account.code} — ${account.name}) harus bertipe ${expectedLabel}.`,
    );
  }
}
