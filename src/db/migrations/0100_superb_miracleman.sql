ALTER TABLE "journal_entries" ADD COLUMN "posted_by" text;--> statement-breakpoint
-- ACC-14: guard aditif nilai baris jurnal. Migrasi 0073 sudah memasang
-- journal_lines_amounts_check (debit/credit >= 0, tidak keduanya > 0)
-- sebagai NOT VALID; dua constraint eksplisit berikut menambah penjaga
-- yang sama per sisi tanpa memvalidasi ulang data lama yang mungkin
-- sudah terlanjur negatif. Baris baru/updated selalu ditolak bila negatif.
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_debit_nonnegative" CHECK (debit >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_credit_nonnegative" CHECK (credit >= 0) NOT VALID;
