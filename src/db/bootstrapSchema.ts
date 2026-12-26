import { sql } from 'drizzle-orm';
import { db } from './index.ts';

let schemaReady = false;

/**
 * Ensures all required PostgreSQL tables and unique indexes exist on brand-new
 * external databases (Neon, Supabase, Render PostgreSQL) without manual CLI steps.
 * Completely idempotent (`IF NOT EXISTS`) on already-provisioned Cloud SQL instances.
 */
export async function ensureDatabaseSchema(): Promise<void> {
  if (schemaReady) return;

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "profiles" (
      "id" serial PRIMARY KEY NOT NULL,
      "uid" text UNIQUE,
      "email" text NOT NULL UNIQUE,
      "name" text NOT NULL,
      "password_hash" text,
      "role" text DEFAULT 'FAN' NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS "profiles_email_idx" ON "profiles" ("email")`);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "teams" (
      "id" text PRIMARY KEY NOT NULL,
      "name" text NOT NULL,
      "short_name" text NOT NULL,
      "city" text NOT NULL,
      "primary_color" text NOT NULL,
      "secondary_color" text NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "players" (
      "id" text PRIMARY KEY NOT NULL,
      "team_id" text NOT NULL REFERENCES "teams"("id") ON DELETE cascade,
      "name" text NOT NULL,
      "role" text NOT NULL,
      "batting_style" text NOT NULL,
      "bowling_style" text NOT NULL,
      "batting_order" integer DEFAULT 1 NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "players_team_idx" ON "players" ("team_id")`);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "matches" (
      "id" text PRIMARY KEY NOT NULL,
      "title" text NOT NULL,
      "series" text NOT NULL,
      "format" text NOT NULL,
      "venue" text NOT NULL,
      "team_a_id" text NOT NULL REFERENCES "teams"("id"),
      "team_b_id" text NOT NULL REFERENCES "teams"("id"),
      "overs_limit" integer DEFAULT 20 NOT NULL,
      "status" text DEFAULT 'UPCOMING' NOT NULL,
      "scheduled_at" timestamp NOT NULL,
      "toss_winner_id" text REFERENCES "teams"("id"),
      "toss_decision" text,
      "winner_team_id" text REFERENCES "teams"("id"),
      "result_summary" text,
      "is_demo" boolean DEFAULT false NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "innings" (
      "id" serial PRIMARY KEY NOT NULL,
      "match_id" text NOT NULL REFERENCES "matches"("id") ON DELETE cascade,
      "innings_number" integer NOT NULL,
      "batting_team_id" text NOT NULL REFERENCES "teams"("id"),
      "bowling_team_id" text NOT NULL REFERENCES "teams"("id"),
      "runs" integer DEFAULT 0 NOT NULL,
      "wickets" integer DEFAULT 0 NOT NULL,
      "legal_balls" integer DEFAULT 0 NOT NULL,
      "extras" integer DEFAULT 0 NOT NULL,
      "wides" integer DEFAULT 0 NOT NULL,
      "no_balls" integer DEFAULT 0 NOT NULL,
      "target" integer,
      "status" text DEFAULT 'NOT_STARTED' NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    )
  `);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS "innings_match_number_idx"
    ON "innings" ("match_id", "innings_number")
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "match_state" (
      "match_id" text PRIMARY KEY NOT NULL REFERENCES "matches"("id") ON DELETE cascade,
      "current_innings" integer DEFAULT 1 NOT NULL,
      "last_seq" integer DEFAULT 0 NOT NULL,
      "striker_id" text REFERENCES "players"("id"),
      "non_striker_id" text REFERENCES "players"("id"),
      "current_bowler_id" text REFERENCES "players"("id"),
      "simulator_running" boolean DEFAULT false NOT NULL,
      "simulator_paused" boolean DEFAULT false NOT NULL,
      "lease_owner" text,
      "lease_expires_at" timestamp,
      "sim_seed" integer DEFAULT 42079 NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "ball_events" (
      "id" serial PRIMARY KEY NOT NULL,
      "match_id" text NOT NULL REFERENCES "matches"("id") ON DELETE cascade,
      "seq" integer NOT NULL,
      "innings_number" integer NOT NULL,
      "over_number" integer NOT NULL,
      "ball_in_over" integer NOT NULL,
      "legal_balls_after" integer NOT NULL,
      "batter_id" text NOT NULL REFERENCES "players"("id"),
      "non_striker_id" text NOT NULL REFERENCES "players"("id"),
      "bowler_id" text NOT NULL REFERENCES "players"("id"),
      "runs_batter" integer DEFAULT 0 NOT NULL,
      "runs_extras" integer DEFAULT 0 NOT NULL,
      "total_runs" integer DEFAULT 0 NOT NULL,
      "extra_type" text,
      "is_legal" boolean DEFAULT true NOT NULL,
      "is_wicket" boolean DEFAULT false NOT NULL,
      "wicket_type" text,
      "dismissed_player_id" text REFERENCES "players"("id"),
      "is_four" boolean DEFAULT false NOT NULL,
      "is_six" boolean DEFAULT false NOT NULL,
      "event_code" text NOT NULL,
      "commentary" text NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL
    )
  `);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS "ball_events_match_seq_idx"
    ON "ball_events" ("match_id", "seq")
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "ball_events_match_innings_over_idx"
    ON "ball_events" ("match_id", "innings_number", "over_number")
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "ai_commentary" (
      "id" serial PRIMARY KEY NOT NULL,
      "match_id" text NOT NULL REFERENCES "matches"("id") ON DELETE cascade,
      "ball_event_id" integer NOT NULL UNIQUE REFERENCES "ball_events"("id") ON DELETE cascade,
      "seq" integer NOT NULL,
      "text" text NOT NULL,
      "source" text DEFAULT 'deterministic' NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL
    )
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "ai_commentary_match_seq_idx"
    ON "ai_commentary" ("match_id", "seq")
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "predictions" (
      "id" serial PRIMARY KEY NOT NULL,
      "match_id" text NOT NULL REFERENCES "matches"("id") ON DELETE cascade,
      "user_id" integer NOT NULL REFERENCES "profiles"("id") ON DELETE cascade,
      "innings_number" integer NOT NULL,
      "over_number" integer NOT NULL,
      "bucket" text NOT NULL,
      "status" text DEFAULT 'LOCKED' NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL
    )
  `);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS "predictions_unique_user_over_idx"
    ON "predictions" ("match_id", "user_id", "innings_number", "over_number")
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "predictions_match_over_idx"
    ON "predictions" ("match_id", "innings_number", "over_number")
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "prediction_scores" (
      "id" serial PRIMARY KEY NOT NULL,
      "prediction_id" integer NOT NULL UNIQUE REFERENCES "predictions"("id") ON DELETE cascade,
      "match_id" text NOT NULL REFERENCES "matches"("id") ON DELETE cascade,
      "user_id" integer NOT NULL REFERENCES "profiles"("id") ON DELETE cascade,
      "innings_number" integer NOT NULL,
      "over_number" integer NOT NULL,
      "predicted_bucket" text NOT NULL,
      "actual_runs" integer NOT NULL,
      "actual_bucket" text NOT NULL,
      "points" integer NOT NULL,
      "outcome" text NOT NULL,
      "scored_at" timestamp DEFAULT now() NOT NULL
    )
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "prediction_scores_match_user_idx"
    ON "prediction_scores" ("match_id", "user_id")
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "chat_messages" (
      "id" serial PRIMARY KEY NOT NULL,
      "match_id" text NOT NULL REFERENCES "matches"("id") ON DELETE cascade,
      "user_id" integer NOT NULL REFERENCES "profiles"("id") ON DELETE cascade,
      "user_name" text NOT NULL,
      "text" text NOT NULL,
      "moderation_status" text DEFAULT 'APPROVED' NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL
    )
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "chat_messages_match_created_idx"
    ON "chat_messages" ("match_id", "created_at")
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "push_subscriptions" (
      "id" serial PRIMARY KEY NOT NULL,
      "match_id" text NOT NULL,
      "endpoint" text NOT NULL UNIQUE,
      "p256dh" text NOT NULL,
      "auth" text NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL
    )
  `);

  schemaReady = true;
}
