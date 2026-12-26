import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const profiles = pgTable(
  'profiles',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').unique(),
    email: text('email').notNull().unique(),
    name: text('name').notNull(),
    passwordHash: text('password_hash'),
    role: text('role').notNull().default('FAN'), // 'FAN' | 'ADMIN'
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('profiles_email_idx').on(table.email)],
);

export const teams = pgTable('teams', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  shortName: text('short_name').notNull(),
  city: text('city').notNull(),
  primaryColor: text('primary_color').notNull(),
  secondaryColor: text('secondary_color').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const players = pgTable(
  'players',
  {
    id: text('id').primaryKey(),
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    role: text('role').notNull(), // 'BATTER' | 'BOWLER' | 'ALL_ROUNDER' | 'WICKET_KEEPER'
    battingStyle: text('batting_style').notNull(),
    bowlingStyle: text('bowling_style').notNull(),
    battingOrder: integer('batting_order').notNull().default(1),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('players_team_idx').on(table.teamId)],
);

export const matches = pgTable('matches', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  series: text('series').notNull(),
  format: text('format').notNull(), // 'T20' | 'ODI'
  venue: text('venue').notNull(),
  teamAId: text('team_a_id')
    .notNull()
    .references(() => teams.id),
  teamBId: text('team_b_id')
    .notNull()
    .references(() => teams.id),
  oversLimit: integer('overs_limit').notNull().default(20),
  status: text('status').notNull().default('UPCOMING'), // 'UPCOMING' | 'LIVE' | 'PAUSED' | 'COMPLETED'
  scheduledAt: timestamp('scheduled_at').notNull(),
  tossWinnerId: text('toss_winner_id').references(() => teams.id),
  tossDecision: text('toss_decision'), // 'BAT' | 'BOWL'
  winnerTeamId: text('winner_team_id').references(() => teams.id),
  resultSummary: text('result_summary'),
  isDemo: boolean('is_demo').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const innings = pgTable(
  'innings',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    inningsNumber: integer('innings_number').notNull(), // 1 | 2
    battingTeamId: text('batting_team_id')
      .notNull()
      .references(() => teams.id),
    bowlingTeamId: text('bowling_team_id')
      .notNull()
      .references(() => teams.id),
    runs: integer('runs').notNull().default(0),
    wickets: integer('wickets').notNull().default(0),
    legalBalls: integer('legal_balls').notNull().default(0),
    extras: integer('extras').notNull().default(0),
    wides: integer('wides').notNull().default(0),
    noBalls: integer('no_balls').notNull().default(0),
    target: integer('target'),
    status: text('status').notNull().default('NOT_STARTED'), // 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED'
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('innings_match_number_idx').on(table.matchId, table.inningsNumber),
  ],
);

export const matchState = pgTable('match_state', {
  matchId: text('match_id')
    .primaryKey()
    .references(() => matches.id, { onDelete: 'cascade' }),
  currentInnings: integer('current_innings').notNull().default(1),
  lastSeq: integer('last_seq').notNull().default(0),
  strikerId: text('striker_id').references(() => players.id),
  nonStrikerId: text('non_striker_id').references(() => players.id),
  currentBowlerId: text('current_bowler_id').references(() => players.id),
  simulatorRunning: boolean('simulator_running').notNull().default(false),
  simulatorPaused: boolean('simulator_paused').notNull().default(false),
  leaseOwner: text('lease_owner'),
  leaseExpiresAt: timestamp('lease_expires_at'),
  simSeed: integer('sim_seed').notNull().default(42079),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const ballEvents = pgTable(
  'ball_events',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    inningsNumber: integer('innings_number').notNull(),
    overNumber: integer('over_number').notNull(), // 1-indexed over number
    ballInOver: integer('ball_in_over').notNull(), // 1-6 for legal balls, 0+ current count for extras
    legalBallsAfter: integer('legal_balls_after').notNull(),
    batterId: text('batter_id')
      .notNull()
      .references(() => players.id),
    nonStrikerId: text('non_striker_id')
      .notNull()
      .references(() => players.id),
    bowlerId: text('bowler_id')
      .notNull()
      .references(() => players.id),
    runsBatter: integer('runs_batter').notNull().default(0),
    runsExtras: integer('runs_extras').notNull().default(0),
    totalRuns: integer('total_runs').notNull().default(0),
    extraType: text('extra_type'), // 'WIDE' | 'NO_BALL' | null
    isLegal: boolean('is_legal').notNull().default(true),
    isWicket: boolean('is_wicket').notNull().default(false),
    wicketType: text('wicket_type'), // 'BOWLED' | 'CAUGHT' | 'LBW' | 'RUN_OUT' | null
    dismissedPlayerId: text('dismissed_player_id').references(() => players.id),
    isFour: boolean('is_four').notNull().default(false),
    isSix: boolean('is_six').notNull().default(false),
    eventCode: text('event_code').notNull(), // '0','1','2','3','4','6','W','WD','NB','1WD','4NB'
    commentary: text('commentary').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('ball_events_match_seq_idx').on(table.matchId, table.seq),
    index('ball_events_match_innings_over_idx').on(
      table.matchId,
      table.inningsNumber,
      table.overNumber,
    ),
  ],
);

export const aiCommentary = pgTable(
  'ai_commentary',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    ballEventId: integer('ball_event_id')
      .notNull()
      .unique()
      .references(() => ballEvents.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    text: text('text').notNull(),
    source: text('source').notNull().default('deterministic'), // 'gemini' | 'deterministic'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('ai_commentary_match_seq_idx').on(table.matchId, table.seq)],
);

export const predictions = pgTable(
  'predictions',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    inningsNumber: integer('innings_number').notNull(),
    overNumber: integer('over_number').notNull(),
    bucket: text('bucket').notNull(), // '0-5' | '6-10' | '11+'
    status: text('status').notNull().default('LOCKED'), // 'LOCKED' | 'SCORED'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('predictions_unique_user_over_idx').on(
      table.matchId,
      table.userId,
      table.inningsNumber,
      table.overNumber,
    ),
    index('predictions_match_over_idx').on(
      table.matchId,
      table.inningsNumber,
      table.overNumber,
    ),
  ],
);

export const predictionScores = pgTable(
  'prediction_scores',
  {
    id: serial('id').primaryKey(),
    predictionId: integer('prediction_id')
      .notNull()
      .unique()
      .references(() => predictions.id, { onDelete: 'cascade' }),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    inningsNumber: integer('innings_number').notNull(),
    overNumber: integer('over_number').notNull(),
    predictedBucket: text('predicted_bucket').notNull(),
    actualRuns: integer('actual_runs').notNull(),
    actualBucket: text('actual_bucket').notNull(),
    points: integer('points').notNull(),
    outcome: text('outcome').notNull(), // 'EXACT' | 'ADJACENT' | 'MISS'
    scoredAt: timestamp('scored_at').defaultNow().notNull(),
  },
  (table) => [
    index('prediction_scores_match_user_idx').on(table.matchId, table.userId),
  ],
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    userName: text('user_name').notNull(),
    text: text('text').notNull(),
    moderationStatus: text('moderation_status').notNull().default('APPROVED'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('chat_messages_match_created_idx').on(table.matchId, table.createdAt)],
);

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: serial('id').primaryKey(),
  matchId: text('match_id').notNull(),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
