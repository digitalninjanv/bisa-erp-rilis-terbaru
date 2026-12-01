ALTER TABLE "stock_documents" ADD COLUMN "count_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "stock_receipts" ADD COLUMN "supplier_tax_invoice_number" text;--> statement-breakpoint
ALTER TABLE "stock_receipts" ADD COLUMN "supplier_tax_invoice_date" date;--> statement-breakpoint
ALTER TABLE "stock_receipts" ADD COLUMN "tax_period" text;