CREATE TABLE "ai_document_jobs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"company_id" text NOT NULL,
	"user_id" text NOT NULL,
	"module" text NOT NULL,
	"doc_type" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"model_used" text NOT NULL,
	"status" text DEFAULT 'needs_review' NOT NULL,
	"prompt_tokens" integer,
	"output_tokens" integer,
	"latency_ms" integer,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_settings" (
	"company_id" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"api_key_encrypted" text,
	"api_key_last4" text,
	"model" text DEFAULT 'gemini-2.5-flash' NOT NULL,
	"fallback_model" text,
	"daily_limit" integer DEFAULT 100 NOT NULL,
	"features" jsonb DEFAULT '{"gudang_receipt":true,"gudang_catalog":false,"gudang_opname":false,"akuntansi_expense":true,"akuntansi_bank":false,"akuntansi_journal":false}'::jsonb NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ai_document_jobs_company_created_idx" ON "ai_document_jobs" USING btree ("company_id","created_at");