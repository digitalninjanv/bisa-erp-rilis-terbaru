CREATE TABLE "opname_count_sessions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"company_id" text NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"category_id" uuid,
	"user_id" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"document_id" uuid,
	"status" text DEFAULT 'open' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "opname_count_snapshot" (
	"company_id" text NOT NULL,
	"session_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"system_qty" numeric(19, 4) DEFAULT '0' NOT NULL,
	CONSTRAINT "opname_count_snapshot_session_id_product_id_pk" PRIMARY KEY("session_id","product_id")
);
--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "opname_approval_threshold" numeric(19, 4) DEFAULT '1000000';--> statement-breakpoint
ALTER TABLE "stock_documents" ADD COLUMN "count_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stock_documents" ADD COLUMN "count_exceptions" jsonb;--> statement-breakpoint
ALTER TABLE "opname_count_sessions" ADD CONSTRAINT "opname_count_sessions_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opname_count_sessions" ADD CONSTRAINT "opname_count_sessions_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opname_count_sessions" ADD CONSTRAINT "opname_count_sessions_document_id_stock_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."stock_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opname_count_snapshot" ADD CONSTRAINT "opname_count_snapshot_session_id_opname_count_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."opname_count_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opname_count_snapshot" ADD CONSTRAINT "opname_count_snapshot_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "opname_count_sessions_company_status_idx" ON "opname_count_sessions" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "opname_count_sessions_company_warehouse_idx" ON "opname_count_sessions" USING btree ("company_id","warehouse_id");--> statement-breakpoint
CREATE INDEX "opname_count_snapshot_company_product_idx" ON "opname_count_snapshot" USING btree ("company_id","product_id");--> statement-breakpoint
ALTER TABLE "opname_count_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "opname_count_sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "opname_count_sessions"
  USING ("company_id" = (select nullif(current_setting('app.company_id', true), '')))
  WITH CHECK ("company_id" = (select nullif(current_setting('app.company_id', true), '')));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "opname_count_sessions" TO "app_user";--> statement-breakpoint
ALTER TABLE "opname_count_snapshot" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "opname_count_snapshot" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "opname_count_snapshot"
  USING ("company_id" = (select nullif(current_setting('app.company_id', true), '')))
  WITH CHECK ("company_id" = (select nullif(current_setting('app.company_id', true), '')));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "opname_count_snapshot" TO "app_user";
