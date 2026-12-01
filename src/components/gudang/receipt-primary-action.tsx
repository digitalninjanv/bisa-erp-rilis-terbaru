import Link from "next/link";
import { BookOpen, Plus } from "lucide-react";

/**
 * UX-20 (audit 2026-11-30): aksi primer detail penerimaan mengikuti
 * pekerjaan berikutnya, bukan "Cetak GRN". Penerimaan terposting yang
 * sudah punya jurnal mengarahkan ke jurnal terkait (drill-through
 * akuntansi); selain itu aksi primer adalah membuat penerimaan baru
 * (mis. dokumen batal). Cetak GRN tetap tersedia sebagai aksi sekunder
 * di halaman.
 */
export function ReceiptPrimaryAction({
  status,
  journalId,
}: {
  status: string;
  journalId?: string | null;
}) {
  if (status === "posted" && journalId) {
    return (
      <Link
        href={`/app/akuntansi/jurnal/${journalId}`}
        className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
      >
        <BookOpen className="size-3.5" /> Lihat jurnal
      </Link>
    );
  }
  return (
    <Link
      href="/app/gudang/penerimaan"
      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
    >
      <Plus className="size-3.5" /> Buat penerimaan baru
    </Link>
  );
}
