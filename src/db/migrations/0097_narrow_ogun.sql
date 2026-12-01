ALTER TABLE "company_settings" ADD COLUMN "po_approval_threshold" numeric(19, 4);--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "approved_by" text;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "approved_at" timestamp with time zone;