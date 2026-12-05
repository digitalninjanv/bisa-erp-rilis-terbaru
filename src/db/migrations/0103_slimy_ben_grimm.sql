ALTER TABLE "ai_settings" ALTER COLUMN "model" SET DEFAULT 'gemini-3.5-flash-lite';--> statement-breakpoint
ALTER TABLE "ai_settings" ALTER COLUMN "features" SET DEFAULT '{"gudang_receipt":true,"gudang_catalog":true,"gudang_opname":true,"akuntansi_expense":true,"akuntansi_bank":true,"akuntansi_journal":true,"hr_claim":true,"hr_employee_id":true,"analisa_summary":true}'::jsonb;--> statement-breakpoint
ALTER TABLE "member" ADD COLUMN "pos_pin_hash" text;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD COLUMN "manual_reconciled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD COLUMN "manual_reconciled_by" uuid;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD COLUMN "manual_reconciliation_note" text;