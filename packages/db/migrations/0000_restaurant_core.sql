CREATE TYPE "public"."fulfillment" AS ENUM('pickup', 'delivery');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('pending', 'accepted', 'preparing', 'ready', 'completed', 'cancelled', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."proposal_kind" AS ENUM('settings_patch', 'order_action');--> statement-breakpoint
CREATE TYPE "public"."proposal_status" AS ENUM('pending', 'confirmed', 'cancelled');--> statement-breakpoint
CREATE TABLE "api_tokens" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"restaurant_id" text NOT NULL,
	CONSTRAINT "token_digest" CHECK ("api_tokens"."token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"restaurant_id" text NOT NULL,
	"id" text NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "customers_restaurant_id_id_pk" PRIMARY KEY("restaurant_id","id"),
	CONSTRAINT "customer_name_present" CHECK (length(trim("customers"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "menu_items" (
	"restaurant_id" text NOT NULL,
	"id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"price_cents" integer NOT NULL,
	"available" boolean DEFAULT true NOT NULL,
	CONSTRAINT "menu_items_restaurant_id_id_pk" PRIMARY KEY("restaurant_id","id"),
	CONSTRAINT "menu_price_nonnegative" CHECK ("menu_items"."price_cents" >= 0),
	CONSTRAINT "menu_name_present" CHECK (length(trim("menu_items"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "opening_hours" (
	"restaurant_id" text NOT NULL,
	"weekday" integer NOT NULL,
	"opens" integer NOT NULL,
	"closes" integer NOT NULL,
	CONSTRAINT "opening_hours_restaurant_id_weekday_pk" PRIMARY KEY("restaurant_id","weekday"),
	CONSTRAINT "valid_weekday" CHECK ("opening_hours"."weekday" between 1 and 7),
	CONSTRAINT "valid_window" CHECK ("opening_hours"."opens" between 0 and 1439 and "opening_hours"."closes" between 0 and 1439 and "opening_hours"."opens" <> "opening_hours"."closes")
);
--> statement-breakpoint
CREATE TABLE "order_events" (
	"restaurant_id" text NOT NULL,
	"order_id" text NOT NULL,
	"version" integer NOT NULL,
	"from_status" "order_status",
	"to_status" "order_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_events_restaurant_id_order_id_version_pk" PRIMARY KEY("restaurant_id","order_id","version"),
	CONSTRAINT "valid_event" CHECK (("order_events"."version" = 1 and "order_events"."from_status" is null and "order_events"."to_status" in ('pending', 'accepted'))
    or ("order_events"."version" > 1 and "order_events"."from_status" is not null and "order_events"."from_status" <> "order_events"."to_status"))
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"restaurant_id" text NOT NULL,
	"menu_item_id" text NOT NULL,
	"item_name" text NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"quantity" integer NOT NULL,
	"order_id" text NOT NULL,
	CONSTRAINT "order_items_restaurant_id_order_id_menu_item_id_pk" PRIMARY KEY("restaurant_id","order_id","menu_item_id"),
	CONSTRAINT "valid_order_line" CHECK ("order_items"."quantity" > 0 and "order_items"."unit_price_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"restaurant_id" text NOT NULL,
	"id" text NOT NULL,
	"customer_id" text NOT NULL,
	"fulfillment" "fulfillment" NOT NULL,
	"subtotal_cents" integer NOT NULL,
	"delivery_fee_cents" integer NOT NULL,
	"total_cents" integer NOT NULL,
	"fulfill_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"quote_id" text NOT NULL,
	"status" "order_status" NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_fingerprint" text NOT NULL,
	CONSTRAINT "orders_restaurant_id_id_pk" PRIMARY KEY("restaurant_id","id"),
	CONSTRAINT "order_per_quote" UNIQUE("restaurant_id","quote_id"),
	CONSTRAINT "order_per_retry_key" UNIQUE("restaurant_id","idempotency_key"),
	CONSTRAINT "order_retry_fields" CHECK (length(trim("orders"."idempotency_key")) > 0 and length("orders"."request_fingerprint") > 0),
	CONSTRAINT "order_version_positive" CHECK ("orders"."version" > 0),
	CONSTRAINT "order_total" CHECK ("orders"."subtotal_cents" >= 0 and "orders"."delivery_fee_cents" >= 0 and "orders"."total_cents" = "orders"."subtotal_cents" + "orders"."delivery_fee_cents"),
	CONSTRAINT "order_pickup_no_fee" CHECK ("orders"."fulfillment" = 'delivery' or "orders"."delivery_fee_cents" = 0),
	CONSTRAINT "order_time" CHECK ("orders"."fulfill_at" >= "orders"."created_at")
);
--> statement-breakpoint
CREATE TABLE "agent_proposals" (
	"restaurant_id" text NOT NULL,
	"id" text NOT NULL,
	"kind" "proposal_kind" NOT NULL,
	"order_id" text,
	"changes" jsonb NOT NULL,
	"expected_version" integer NOT NULL,
	"status" "proposal_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_proposals_restaurant_id_id_pk" PRIMARY KEY("restaurant_id","id"),
	CONSTRAINT "proposal_version_positive" CHECK ("agent_proposals"."expected_version" > 0),
	CONSTRAINT "proposal_target" CHECK (("agent_proposals"."kind" = 'order_action') = ("agent_proposals"."order_id" is not null)),
	CONSTRAINT "proposal_object" CHECK (jsonb_typeof("agent_proposals"."changes") = 'object' and "agent_proposals"."changes" <> '{}'::jsonb)
);
--> statement-breakpoint
CREATE TABLE "quote_items" (
	"restaurant_id" text NOT NULL,
	"menu_item_id" text NOT NULL,
	"item_name" text NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"quantity" integer NOT NULL,
	"quote_id" text NOT NULL,
	CONSTRAINT "quote_items_restaurant_id_quote_id_menu_item_id_pk" PRIMARY KEY("restaurant_id","quote_id","menu_item_id"),
	CONSTRAINT "valid_quote_line" CHECK ("quote_items"."quantity" > 0 and "quote_items"."unit_price_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"restaurant_id" text NOT NULL,
	"id" text NOT NULL,
	"customer_id" text NOT NULL,
	"fulfillment" "fulfillment" NOT NULL,
	"subtotal_cents" integer NOT NULL,
	"delivery_fee_cents" integer NOT NULL,
	"total_cents" integer NOT NULL,
	"fulfill_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotes_restaurant_id_id_pk" PRIMARY KEY("restaurant_id","id"),
	CONSTRAINT "quote_total" CHECK ("quotes"."subtotal_cents" >= 0 and "quotes"."delivery_fee_cents" >= 0 and "quotes"."total_cents" = "quotes"."subtotal_cents" + "quotes"."delivery_fee_cents"),
	CONSTRAINT "quote_pickup_no_fee" CHECK ("quotes"."fulfillment" = 'delivery' or "quotes"."delivery_fee_cents" = 0),
	CONSTRAINT "quote_time" CHECK ("quotes"."fulfill_at" >= "quotes"."created_at")
);
--> statement-breakpoint
CREATE TABLE "restaurants" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "restaurant_name_present" CHECK (length(trim("restaurants"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "restaurant_settings" (
	"restaurant_id" text PRIMARY KEY NOT NULL,
	"accepting_orders" boolean NOT NULL,
	"pickup_enabled" boolean NOT NULL,
	"delivery_enabled" boolean NOT NULL,
	"timezone" text NOT NULL,
	"preparation_minutes" integer NOT NULL,
	"pickup_minimum_cents" integer NOT NULL,
	"delivery_minimum_cents" integer NOT NULL,
	"delivery_fee_cents" integer NOT NULL,
	"auto_accept" boolean NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "settings_version_positive" CHECK ("restaurant_settings"."version" > 0),
	CONSTRAINT "timezone_present" CHECK (length(trim("restaurant_settings"."timezone")) > 0),
	CONSTRAINT "preparation_nonnegative" CHECK ("restaurant_settings"."preparation_minutes" >= 0),
	CONSTRAINT "settings_money_nonnegative" CHECK ("restaurant_settings"."pickup_minimum_cents" >= 0 and "restaurant_settings"."delivery_minimum_cents" >= 0 and "restaurant_settings"."delivery_fee_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_hours" ADD CONSTRAINT "opening_settings_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurant_settings"("restaurant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_restaurant_id_order_id_orders_restaurant_id_id_fk" FOREIGN KEY ("restaurant_id","order_id") REFERENCES "public"."orders"("restaurant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_restaurant_id_order_id_orders_restaurant_id_id_fk" FOREIGN KEY ("restaurant_id","order_id") REFERENCES "public"."orders"("restaurant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_line_menu_fk" FOREIGN KEY ("restaurant_id","menu_item_id") REFERENCES "public"."menu_items"("restaurant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_customer_id_customers_restaurant_id_id_fk" FOREIGN KEY ("restaurant_id","customer_id") REFERENCES "public"."customers"("restaurant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_quote_id_quotes_restaurant_id_id_fk" FOREIGN KEY ("restaurant_id","quote_id") REFERENCES "public"."quotes"("restaurant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_proposals" ADD CONSTRAINT "agent_proposals_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_proposals" ADD CONSTRAINT "proposal_order_fk" FOREIGN KEY ("restaurant_id","order_id") REFERENCES "public"."orders"("restaurant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_restaurant_id_quote_id_quotes_restaurant_id_id_fk" FOREIGN KEY ("restaurant_id","quote_id") REFERENCES "public"."quotes"("restaurant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_line_menu_fk" FOREIGN KEY ("restaurant_id","menu_item_id") REFERENCES "public"."menu_items"("restaurant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_restaurant_id_customer_id_customers_restaurant_id_id_fk" FOREIGN KEY ("restaurant_id","customer_id") REFERENCES "public"."customers"("restaurant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "restaurant_settings" ADD CONSTRAINT "restaurant_settings_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_history" ON "orders" USING btree ("restaurant_id","created_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "customer_orders" ON "orders" USING btree ("restaurant_id","customer_id","created_at" DESC NULLS LAST);