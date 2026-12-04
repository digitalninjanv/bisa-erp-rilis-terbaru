import Link from "next/link";
import { formatDate, journalSourceLabel } from "@/lib/format";
import { StatusBadge } from "@/components/blocks/status-badge";
import type { LinkedJournal } from "@/server/catalog";

/**
 * FIX-GDG Tahap 4 (GDG2-02) — seksi "Jurnal terkait" pada halaman
 * detail dokumen: jurnal posting dokumen ini beserta jurnal
 * pembaliknya, tertaut ke detail jurnal akuntansi (drill-through yang
 * sama seperti FIX-P1 Tahap 5 dari sisi laporan).
 *
 * A-24 T4: dipindah dari components/gudang ke components/blocks agar
 * menjadi SATU komponen pola "Rincian Jurnal" Accurate untuk semua
 * modul (gudang, akuntansi, HR) — bukan salinan per modul. Teks
 * keadaan kosong dapat disesuaikan per dokumen lewat `emptyNote`.
 */
export function DocumentJournals({
  journals,
  emptyNote = "Dokumen ini tidak memiliki jurnal (mis. transfer antar gudang tidak menjurnal, atau selisih opname neto nol).",
}: {
  journals: LinkedJournal[];
  emptyNote?: string;
}) {
  if (journals.length === 0) {
    return (
      <section className="mt-4 rounded-lg border border-border bg-card px-4 py-3">
        <h2 className="text-[13px] font-semibold">Jurnal terkait</h2>
        <p className="mt-1 text-[12px] text-muted-foreground">{emptyNote}</p>
      </section>
    );
  }
  return (
    <section className="mt-4 overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 className="text-[13px] font-semibold">Jurnal terkait</h2>
        <span className="num text-[11px] text-muted-foreground">{journals.length} jurnal</span>
      </div>
      <ul className="divide-y divide-border/70">
        {journals.map((journal) => (
          <li key={journal.id} className="space-y-1 px-4 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <Link
                  href={`/app/akuntansi/jurnal/${journal.id}`}
                  className="num text-[12px] font-semibold text-primary hover:underline"
                >
                  {journal.number}
                </Link>
                {journal.reversalOfId ? (
                  <span className="ml-1.5 text-[11px] text-muted-foreground">(pembalik)</span>
                ) : null}
              </div>
              <StatusBadge status={journal.status} />
            </div>
            {journal.description ? (
              <p className="line-clamp-2 text-[12px] leading-snug text-foreground/85">
                {journal.description}
              </p>
            ) : null}
            <p className="text-[11px] text-muted-foreground">
              <span className="num">{formatDate(journal.date)}</span> · {journalSourceLabel(journal.sourceType)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
