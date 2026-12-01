import { PageSkeleton } from "@/components/blocks/page-skeleton";

/** Opname memuat ribuan baris hitung; skeleton tabel penuh menjaga
 *  posisi baca saat pindah dari daftar ke lembar hitung. */
export default function Loading() {
  return <PageSkeleton stats={0} rows={12} />;
}
