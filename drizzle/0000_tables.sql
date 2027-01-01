CREATE TABLE "ai_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"model" text NOT NULL,
	"status" text DEFAULT 'reserved' NOT NULL,
	"reserved_micros" bigint NOT NULL,
	"actual_micros" bigint,
	"input_tokens" integer,
	"output_tokens" integer,
	"price" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_calls_status" CHECK ("ai_calls"."status" in ('reserved', 'settled', 'unknown')),
	CONSTRAINT "ai_calls_amounts" CHECK ("ai_calls"."reserved_micros" >= 0 and "ai_calls"."actual_micros" >= 0),
	CONSTRAINT "ai_calls_settled" CHECK (("ai_calls"."status" = 'settled') = ("ai_calls"."actual_micros" is not null))
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"request_id" uuid NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auth_account_provider" UNIQUE("provider_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "auth_rate_limit" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"count" integer NOT NULL,
	"last_request" bigint NOT NULL,
	CONSTRAINT "auth_rate_limit_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "auth_session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auth_session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "auth_user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auth_user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "auth_verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "board_columns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "board_columns_id_kind" UNIQUE("id","kind"),
	CONSTRAINT "board_columns_kind" CHECK ("board_columns"."kind" in ('this_sprint', 'doing', 'custom', 'done')),
	CONSTRAINT "board_columns_name" CHECK (btrim("board_columns"."name") <> '' and char_length("board_columns"."name") <= 40),
	CONSTRAINT "board_columns_core_kept" CHECK ("board_columns"."kind" = 'custom' or "board_columns"."archived_at" is null)
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"role" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_messages_role" CHECK ("chat_messages"."role" in ('owner', 'claude')),
	CONSTRAINT "chat_messages_length" CHECK (char_length("chat_messages"."body") <= 20000)
);
--> statement-breakpoint
CREATE TABLE "draft_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"cause" text NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "draft_versions_number" UNIQUE("session_id","number"),
	CONSTRAINT "draft_versions_cause" CHECK ("draft_versions"."cause" in ('owner', 'claude'))
);
--> statement-breakpoint
CREATE TABLE "ideas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'parked' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ideas_body" CHECK (btrim("ideas"."body") <> ''),
	CONSTRAINT "ideas_status" CHECK ("ideas"."status" in ('parked', 'promoted', 'discarded'))
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"key" uuid PRIMARY KEY NOT NULL,
	"action" text NOT NULL,
	"request_hash" text NOT NULL,
	"status" text NOT NULL,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_keys_status" CHECK ("idempotency_keys"."status" in ('in_progress', 'complete'))
);
--> statement-breakpoint
CREATE TABLE "notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"estimate_minutes" integer,
	"done_test" text,
	"state" text DEFAULT 'backlog' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notes_state" CHECK ("notes"."state" in ('backlog', 'to_carry', 'in_sprint', 'archived')),
	CONSTRAINT "notes_title" CHECK (btrim("notes"."title") <> ''),
	CONSTRAINT "notes_estimate" CHECK ("notes"."estimate_minutes" between 15 and 240)
);
--> statement-breakpoint
CREATE TABLE "planner" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"timezone" text DEFAULT 'Europe/London' NOT NULL,
	"session_cap_micros" bigint DEFAULT 1000000 NOT NULL,
	"month_cap_micros" bigint DEFAULT 5000000 NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "planner_one_row" CHECK ("planner"."id" = 1),
	CONSTRAINT "planner_caps" CHECK ("planner"."session_cap_micros" >= 0 and "planner"."month_cap_micros" >= 0)
);
--> statement-breakpoint
CREATE TABLE "planning_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"head_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "planning_sessions_status" CHECK ("planning_sessions"."status" in ('open', 'committed', 'abandoned'))
);
--> statement-breakpoint
CREATE TABLE "proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"ai_call_id" uuid NOT NULL,
	"base_version" integer NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposals_ai_call_id_unique" UNIQUE("ai_call_id")
);
--> statement-breakpoint
CREATE TABLE "quarterly_outcomes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"year_goal_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"quarter" smallint NOT NULL,
	"title" text NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quarterly_outcomes_quarter" CHECK ("quarterly_outcomes"."quarter" between 1 and 4),
	CONSTRAINT "quarterly_outcomes_text" CHECK (btrim("quarterly_outcomes"."title") <> '')
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"bucket" text PRIMARY KEY NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sprint_commits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sprint_id" uuid NOT NULL,
	"draft_version_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sprint_commits_draft_version_id_unique" UNIQUE("draft_version_id")
);
--> statement-breakpoint
CREATE TABLE "sprint_goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sprint_id" uuid NOT NULL,
	"outcome_id" uuid NOT NULL,
	"slot" smallint NOT NULL,
	"title" text NOT NULL,
	"done_statement" text NOT NULL,
	"met" boolean,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sprint_goals_three_per_sprint" UNIQUE("sprint_id","slot"),
	CONSTRAINT "sprint_goals_id_sprint" UNIQUE("id","sprint_id"),
	CONSTRAINT "sprint_goals_slot" CHECK ("sprint_goals"."slot" between 1 and 3),
	CONSTRAINT "sprint_goals_text" CHECK (btrim("sprint_goals"."title") <> '' and btrim("sprint_goals"."done_statement") <> '')
);
--> statement-breakpoint
CREATE TABLE "sprint_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"note_id" uuid NOT NULL,
	"sprint_id" uuid NOT NULL,
	"goal_id" uuid NOT NULL,
	"column_id" uuid NOT NULL,
	"column_kind" text NOT NULL,
	"doing_slot" smallint,
	"position" integer DEFAULT 0 NOT NULL,
	"estimate_minutes" integer NOT NULL,
	"done_test" text NOT NULL,
	"blocked_reason" text,
	"outcome" text,
	"carry_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sprint_notes_estimate" CHECK ("sprint_notes"."estimate_minutes" between 15 and 240),
	CONSTRAINT "sprint_notes_done_test" CHECK (btrim("sprint_notes"."done_test") <> ''),
	CONSTRAINT "sprint_notes_blocked" CHECK ("sprint_notes"."blocked_reason" is null or btrim("sprint_notes"."blocked_reason") <> ''),
	CONSTRAINT "sprint_notes_outcome" CHECK ("sprint_notes"."outcome" in ('done', 'carried', 'returned', 'dropped', 'removed')),
	CONSTRAINT "sprint_notes_doing_slot" CHECK ("sprint_notes"."doing_slot" between 1 and 3),
	CONSTRAINT "sprint_notes_doing_has_slot" CHECK (("sprint_notes"."column_kind" = 'doing') = ("sprint_notes"."doing_slot" is not null))
);
--> statement-breakpoint
CREATE TABLE "sprint_reviews" (
	"sprint_id" uuid PRIMARY KEY NOT NULL,
	"slipped" text NOT NULL,
	"why" text NOT NULL,
	"next_change" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sprint_reviews_change" CHECK (btrim("sprint_reviews"."next_change") <> '')
);
--> statement-breakpoint
CREATE TABLE "sprints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date GENERATED ALWAYS AS (starts_on + 13) STORED NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"available_minutes" integer NOT NULL,
	"life_admin_minutes" integer DEFAULT 0 NOT NULL,
	"activated_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sprints_status" CHECK ("sprints"."status" in ('planned', 'active', 'closed')),
	CONSTRAINT "sprints_monday" CHECK (extract(isodow from "sprints"."starts_on") = 1),
	CONSTRAINT "sprints_available" CHECK ("sprints"."available_minutes" between 0 and 20160),
	CONSTRAINT "sprints_life_admin" CHECK ("sprints"."life_admin_minutes" between 0 and "sprints"."available_minutes")
);
--> statement-breakpoint
CREATE TABLE "todos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"due_on" date,
	"done_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"note_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "todos_note_id_unique" UNIQUE("note_id"),
	CONSTRAINT "todos_title" CHECK (btrim("todos"."title") <> ''),
	CONSTRAINT "todos_linked_is_archived" CHECK ("todos"."note_id" is null or "todos"."archived_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "year_goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"year" smallint NOT NULL,
	"title" text NOT NULL,
	"why" text NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "year_goals_text" CHECK (btrim("year_goals"."title") <> '' and btrim("year_goals"."why") <> '')
);
--> statement-breakpoint
ALTER TABLE "ai_calls" ADD CONSTRAINT "ai_calls_session_id_planning_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."planning_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_account" ADD CONSTRAINT "auth_account_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_session_id_planning_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."planning_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_versions" ADD CONSTRAINT "draft_versions_session_id_planning_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."planning_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_session_id_planning_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."planning_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_ai_call_id_ai_calls_id_fk" FOREIGN KEY ("ai_call_id") REFERENCES "public"."ai_calls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quarterly_outcomes" ADD CONSTRAINT "quarterly_outcomes_year_goal_id_year_goals_id_fk" FOREIGN KEY ("year_goal_id") REFERENCES "public"."year_goals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sprint_commits" ADD CONSTRAINT "sprint_commits_sprint_id_sprints_id_fk" FOREIGN KEY ("sprint_id") REFERENCES "public"."sprints"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sprint_commits" ADD CONSTRAINT "sprint_commits_draft_version_id_draft_versions_id_fk" FOREIGN KEY ("draft_version_id") REFERENCES "public"."draft_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sprint_goals" ADD CONSTRAINT "sprint_goals_sprint_id_sprints_id_fk" FOREIGN KEY ("sprint_id") REFERENCES "public"."sprints"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sprint_goals" ADD CONSTRAINT "sprint_goals_outcome_id_quarterly_outcomes_id_fk" FOREIGN KEY ("outcome_id") REFERENCES "public"."quarterly_outcomes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sprint_notes" ADD CONSTRAINT "sprint_notes_note_id_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sprint_notes" ADD CONSTRAINT "sprint_notes_sprint_id_sprints_id_fk" FOREIGN KEY ("sprint_id") REFERENCES "public"."sprints"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sprint_notes" ADD CONSTRAINT "sprint_notes_goal_in_sprint" FOREIGN KEY ("goal_id","sprint_id") REFERENCES "public"."sprint_goals"("id","sprint_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sprint_notes" ADD CONSTRAINT "sprint_notes_column" FOREIGN KEY ("column_id","column_kind") REFERENCES "public"."board_columns"("id","kind") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sprint_reviews" ADD CONSTRAINT "sprint_reviews_sprint_id_sprints_id_fk" FOREIGN KEY ("sprint_id") REFERENCES "public"."sprints"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "todos" ADD CONSTRAINT "todos_note_id_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_calls_created" ON "ai_calls" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "audit_events_entity" ON "audit_events" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "board_columns_one_core" ON "board_columns" USING btree ("kind") WHERE "board_columns"."kind" <> 'custom';--> statement-breakpoint
CREATE UNIQUE INDEX "board_columns_live_name" ON "board_columns" USING btree (lower("name")) WHERE "board_columns"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "chat_messages_session" ON "chat_messages" USING btree ("session_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "planning_sessions_one_open" ON "planning_sessions" USING btree ("status") WHERE "planning_sessions"."status" = 'open';--> statement-breakpoint
CREATE INDEX "proposals_session" ON "proposals" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "quarterly_outcomes_goal" ON "quarterly_outcomes" USING btree ("year_goal_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sprint_notes_doing_limit" ON "sprint_notes" USING btree ("sprint_id","doing_slot") WHERE "sprint_notes"."outcome" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "sprint_notes_one_open" ON "sprint_notes" USING btree ("note_id") WHERE "sprint_notes"."outcome" is null;--> statement-breakpoint
CREATE INDEX "sprint_notes_sprint" ON "sprint_notes" USING btree ("sprint_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sprints_one_active" ON "sprints" USING btree ("status") WHERE "sprints"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "sprints_one_planned" ON "sprints" USING btree ("status") WHERE "sprints"."status" = 'planned';