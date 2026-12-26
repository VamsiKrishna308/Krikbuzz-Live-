import crypto from 'node:crypto';
import { and, asc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { db, isTransientDbError } from '../db/index.ts';
import {
  aiCommentary,
  ballEvents,
  innings,
  matches,
  matchState,
  players,
  predictions,
  predictionScores,
} from '../db/schema.ts';
import {
  buildEventCode,
  calculateRunRate,
  computeNextBallPosition,
  formatOvers,
  generateDeterministicCommentary,
  nextSeededDelivery,
  scorePrediction,
  type PredictionBucket,
} from '../shared/cricket.ts';
import {
  generateBallCommentary,
  generateInningsSummary,
  type InningsSummaryResult,
} from './ai.ts';
import { getMatchDetail, mapBallRow } from './matchService.ts';
import { sendWicketPushNotification } from './push.ts';

const INSTANCE_ID = `kb-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
const LEASE_DURATION_MS = 10_000;
const TICK_INTERVAL_MS = 3_000;

const MAX_BACKOFF_MS = 15_000;

type BroadcastFn = (matchId: string, payload: Record<string, unknown>) => void;
type HasViewersFn = (matchId: string) => boolean;

let broadcastFn: BroadcastFn = () => {};
let hasViewersFn: HasViewersFn = () => false;
let loopTimer: NodeJS.Timeout | null = null;
let loopActive = false;
let ticking = false;
let consecutiveDbErrors = 0;

const lastCommentaryAiAt = new Map<string, number>();
const ROUTINE_AI_COOLDOWN_MS = 12_000;
const inningsSummaryCache = new Map<string, InningsSummaryResult>();

export function setBroadcastHandler(fn: BroadcastFn) {
  broadcastFn = fn;
}

export function setHasViewersHandler(fn: HasViewersFn) {
  hasViewersFn = fn;
}

export function getCachedInningsSummaries(matchId: string): InningsSummaryResult[] {
  const out: InningsSummaryResult[] = [];
  for (const inn of [1, 2]) {
    const found = inningsSummaryCache.get(`${matchId}:${inn}`);
    if (found) out.push(found);
  }
  return out;
}

export function setCachedInningsSummary(matchId: string, summary: InningsSummaryResult): void {
  inningsSummaryCache.set(`${matchId}:${summary.inningsNumber}`, summary);
}

async function generateAndBroadcastInningsSummary(matchId: string, inningsNumber: number): Promise<void> {
  try {
    const detail = await getMatchDetail(matchId);
    if (!detail) return;
    const card = detail.scorecards.find((s) => s.inningsNumber === inningsNumber);
    if (!card || card.legalBalls === 0) return;

    const battingTeam = card.battingTeamId === detail.teamA?.id ? detail.teamA : detail.teamB;
    const bowlingTeam = card.bowlingTeamId === detail.teamA?.id ? detail.teamA : detail.teamB;
    const topBatter =
      card.batters.length > 0 ? [...card.batters].sort((a, b) => b.runs - a.runs)[0] : null;
    const topBowler =
      card.bowlers.length > 0
        ? [...card.bowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0]
        : null;
    const fours = detail.balls.filter((b) => b.inningsNumber === inningsNumber && b.isFour).length;
    const sixes = detail.balls.filter((b) => b.inningsNumber === inningsNumber && b.isSix).length;

    const summary = await generateInningsSummary({
      matchTitle: detail.match.title,
      inningsNumber,
      battingTeam: battingTeam?.name ?? card.battingTeamId,
      bowlingTeam: bowlingTeam?.name ?? card.bowlingTeamId,
      runs: card.runs,
      wickets: card.wickets,
      overs: card.overs,
      runRate: card.runRate,
      extras: card.extras,
      target: card.target,
      fours,
      sixes,
      topBatter,
      topBowler,
    });

    inningsSummaryCache.set(`${matchId}:${inningsNumber}`, summary);
    broadcastFn(matchId, {
      type: 'innings_summary',
      matchId,
      summary,
    });
  } catch (err) {
    console.warn(
      'Innings summary generation skipped:',
      err instanceof Error ? err.message.split('\n')[0] : err,
    );
  }
}

export async function generateSingleBallForMatch(matchId: string): Promise<boolean> {
  // Check & acquire lease atomically so multiple instances never duplicate ticks
  const now = new Date();
  const leaseExpiry = new Date(now.getTime() + LEASE_DURATION_MS);

  const leased = await db
    .update(matchState)
    .set({
      leaseOwner: INSTANCE_ID,
      leaseExpiresAt: leaseExpiry,
      updatedAt: now,
    })
    .where(
      and(
        eq(matchState.matchId, matchId),
        eq(matchState.simulatorRunning, true),
        eq(matchState.simulatorPaused, false),
        or(
          isNull(matchState.leaseOwner),
          eq(matchState.leaseOwner, INSTANCE_ID),
          lt(matchState.leaseExpiresAt, now),
        ),
      ),
    )
    .returning();

  if (leased.length === 0) {
    return false;
  }

  interface PostCommitInfo {
    matchTitle: string;
    ballEventId: number;
    seq: number;
    overNumber: number;
    ballInOver: number;
    batterName: string;
    bowlerName: string;
    runsBatter: number;
    runsExtras: number;
    extraType: 'WIDE' | 'NO_BALL' | null;
    isWicket: boolean;
    wicketType: 'BOWLED' | 'CAUGHT' | 'LBW' | 'RUN_OUT' | null;
    isFour: boolean;
    isSix: boolean;
    scoreSummary: string;
    completedInningsNumber: number | null;
  }

  let postCommitData: PostCommitInfo | null = null;
  let wsPayload: Record<string, unknown> | null = null;
  const scoredOverEvents: Array<Record<string, unknown>> = [];

  const txResult = await db.transaction(async (tx): Promise<{
    postCommitData: PostCommitInfo | null;
    wsPayload: Record<string, unknown> | null;
    demoResetOccurred: boolean;
  }> => {
    let localPostCommit: PostCommitInfo | null = null;
    let localWsPayload: Record<string, unknown> | null = null;
    let demoResetOccurred = false;
    const [match] = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);
    if (!match) return { postCommitData: null, wsPayload: null, demoResetOccurred: false };

    const [state] = await tx
      .select()
      .from(matchState)
      .where(eq(matchState.matchId, matchId))
      .limit(1);
    if (!state) return { postCommitData: null, wsPayload: null, demoResetOccurred: false };

    let [currentInnings] = await tx
      .select()
      .from(innings)
      .where(
        and(
          eq(innings.matchId, matchId),
          eq(innings.inningsNumber, state.currentInnings),
        ),
      )
      .limit(1);

    if (!currentInnings) return { postCommitData: null, wsPayload: null, demoResetOccurred: false };

    // Fetch rosters for batting & bowling teams
    const battingRoster = await tx
      .select()
      .from(players)
      .where(eq(players.teamId, currentInnings.battingTeamId))
      .orderBy(asc(players.battingOrder));
    const bowlingRoster = await tx
      .select()
      .from(players)
      .where(eq(players.teamId, currentInnings.bowlingTeamId))
      .orderBy(asc(players.battingOrder));

    const bowlersPool = bowlingRoster.filter(
      (p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER',
    );
    const activeBowlers = bowlersPool.length > 0 ? bowlersPool : bowlingRoster.slice(-5);

    const strikerId = state.strikerId ?? battingRoster[0]?.id;
    const nonStrikerId = state.nonStrikerId ?? battingRoster[1]?.id;
    const currentBowlerId = state.currentBowlerId ?? activeBowlers[0]?.id;

    if (!strikerId || !nonStrikerId || !currentBowlerId) {
      return { postCommitData: null, wsPayload: null, demoResetOccurred: false };
    }

    const batter = battingRoster.find((p) => p.id === strikerId) ?? battingRoster[0];
    const bowler = activeBowlers.find((p) => p.id === currentBowlerId) ?? activeBowlers[0];

    // Roll deterministic delivery
    const outcome = nextSeededDelivery(
      state.simSeed,
      currentInnings.legalBalls,
      match.oversLimit,
      currentInnings.wickets,
    );

    const pos = computeNextBallPosition(currentInnings.legalBalls, outcome.isLegal);
    const nextSeq = state.lastSeq + 1;
    const eventCode = buildEventCode(
      outcome.runsBatter,
      outcome.extraType,
      outcome.isWicket,
    );

    const initialCommentary = generateDeterministicCommentary({
      overNumber: pos.overNumber,
      ballInOver: pos.ballInOver,
      batterName: batter.name,
      bowlerName: bowler.name,
      runsBatter: outcome.runsBatter,
      runsExtras: outcome.runsExtras,
      extraType: outcome.extraType,
      isWicket: outcome.isWicket,
      wicketType: outcome.wicketType,
      isFour: outcome.isFour,
      isSix: outcome.isSix,
    });

    const [insertedBall] = await tx
      .insert(ballEvents)
      .values({
        matchId,
        seq: nextSeq,
        inningsNumber: currentInnings.inningsNumber,
        overNumber: pos.overNumber,
        ballInOver: pos.ballInOver,
        legalBallsAfter: pos.legalBallsAfter,
        batterId: strikerId,
        nonStrikerId,
        bowlerId: currentBowlerId,
        runsBatter: outcome.runsBatter,
        runsExtras: outcome.runsExtras,
        totalRuns: outcome.totalRuns,
        extraType: outcome.extraType,
        isLegal: outcome.isLegal,
        isWicket: outcome.isWicket,
        wicketType: outcome.wicketType,
        dismissedPlayerId: outcome.isWicket ? strikerId : null,
        isFour: outcome.isFour,
        isSix: outcome.isSix,
        eventCode,
        commentary: initialCommentary,
      })
      .returning();

    await tx
      .insert(aiCommentary)
      .values({
        matchId,
        ballEventId: insertedBall.id,
        seq: nextSeq,
        text: initialCommentary,
        source: 'deterministic',
      })
      .onConflictDoNothing();

    // Update innings totals
    const newRuns = currentInnings.runs + outcome.totalRuns;
    const newWickets = currentInnings.wickets + (outcome.isWicket ? 1 : 0);
    const newExtras = currentInnings.extras + outcome.runsExtras;
    const newWides = currentInnings.wides + (outcome.extraType === 'WIDE' ? 1 : 0);
    const newNoBalls = currentInnings.noBalls + (outcome.extraType === 'NO_BALL' ? 1 : 0);

    const targetReached =
      currentInnings.target !== null && newRuns >= currentInnings.target;
    const allOut = newWickets >= 10;
    const oversDone = pos.legalBallsAfter >= match.oversLimit * 6;
    const inningsComplete = targetReached || allOut || oversDone;

    const [updatedInnings] = await tx
      .update(innings)
      .set({
        runs: newRuns,
        wickets: newWickets,
        legalBalls: pos.legalBallsAfter,
        extras: newExtras,
        wides: newWides,
        noBalls: newNoBalls,
        status: inningsComplete ? 'COMPLETED' : 'IN_PROGRESS',
        updatedAt: new Date(),
      })
      .where(eq(innings.id, currentInnings.id))
      .returning();

    // Score predictions when an over completes (or innings ends inside an over)
    if (pos.overCompleted || inningsComplete) {
      const overSumRows = await tx
        .select({
          total: sql<number>`COALESCE(SUM(${ballEvents.totalRuns}), 0)::int`,
        })
        .from(ballEvents)
        .where(
          and(
            eq(ballEvents.matchId, matchId),
            eq(ballEvents.inningsNumber, currentInnings.inningsNumber),
            eq(ballEvents.overNumber, pos.overNumber),
          ),
        );
      const actualOverRuns = overSumRows[0]?.total ?? 0;

      const pendingPreds = await tx
        .select()
        .from(predictions)
        .where(
          and(
            eq(predictions.matchId, matchId),
            eq(predictions.inningsNumber, currentInnings.inningsNumber),
            eq(predictions.overNumber, pos.overNumber),
            eq(predictions.status, 'LOCKED'),
          ),
        );

      for (const pred of pendingPreds) {
        const result = scorePrediction(pred.bucket as PredictionBucket, actualOverRuns);
        await tx
          .insert(predictionScores)
          .values({
            predictionId: pred.id,
            matchId,
            userId: pred.userId,
            inningsNumber: pred.inningsNumber,
            overNumber: pred.overNumber,
            predictedBucket: pred.bucket,
            actualRuns: actualOverRuns,
            actualBucket: result.actualBucket,
            points: result.points,
            outcome: result.outcome,
          })
          .onConflictDoNothing();

        await tx
          .update(predictions)
          .set({ status: 'SCORED' })
          .where(eq(predictions.id, pred.id));
      }

      if (pendingPreds.length > 0) {
        scoredOverEvents.push({
          type: 'leaderboard_update',
          matchId,
          inningsNumber: currentInnings.inningsNumber,
          overNumber: pos.overNumber,
          actualRuns: actualOverRuns,
        });
      }
    }

    // Determine next striker, non-striker, bowler, innings transitions
    let nextStrikerId = strikerId;
    let nextNonStrikerId = nonStrikerId;
    let nextBowlerId = currentBowlerId;
    let nextInningsNum = currentInnings.inningsNumber;
    let nextMatchStatus = 'LIVE';

    if (inningsComplete) {
      if (currentInnings.inningsNumber === 1) {
        // Transition to 2nd innings automatically
        nextInningsNum = 2;
        const nextBatRoster = bowlingRoster;
        const nextBowlRoster = battingRoster;
        const nextBowlPool = nextBowlRoster.filter(
          (p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER',
        );
        nextStrikerId = nextBatRoster[0]?.id ?? strikerId;
        nextNonStrikerId = nextBatRoster[1]?.id ?? nonStrikerId;
        nextBowlerId = (nextBowlPool[0] ?? nextBowlRoster[nextBowlRoster.length - 1])?.id ?? currentBowlerId;

        await tx
          .update(innings)
          .set({
            status: 'IN_PROGRESS',
            target: newRuns + 1,
            updatedAt: new Date(),
          })
          .where(
            and(eq(innings.matchId, matchId), eq(innings.inningsNumber, 2)),
          );
      } else {
        // Match finished! For permanent demo match, reset gracefully on next cycle
        if (match.isDemo) {
          // Reset demo match to fresh exciting innings after brief summary
          await tx.delete(ballEvents).where(eq(ballEvents.matchId, matchId));
          await tx.delete(aiCommentary).where(eq(aiCommentary.matchId, matchId));
          await tx
            .update(innings)
            .set({
              runs: 0,
              wickets: 0,
              legalBalls: 0,
              extras: 0,
              wides: 0,
              noBalls: 0,
              target: null,
              status: 'IN_PROGRESS',
              updatedAt: new Date(),
            })
            .where(and(eq(innings.matchId, matchId), eq(innings.inningsNumber, 1)));
          await tx
            .update(innings)
            .set({
              runs: 0,
              wickets: 0,
              legalBalls: 0,
              extras: 0,
              wides: 0,
              noBalls: 0,
              target: null,
              status: 'NOT_STARTED',
              updatedAt: new Date(),
            })
            .where(and(eq(innings.matchId, matchId), eq(innings.inningsNumber, 2)));
          nextInningsNum = 1;
          nextStrikerId = `${match.teamAId}_p1`;
          nextNonStrikerId = `${match.teamAId}_p2`;
          nextBowlerId = `${match.teamBId}_p8`;
          demoResetOccurred = true;
        } else {
          nextMatchStatus = 'COMPLETED';
          await tx
            .update(matches)
            .set({
              status: 'COMPLETED',
              updatedAt: new Date(),
            })
            .where(eq(matches.id, matchId));
        }
      }
    } else {
      if (outcome.isWicket) {
        const nextBatIndex = Math.min(battingRoster.length - 1, newWickets + 1);
        nextStrikerId = battingRoster[nextBatIndex]?.id ?? strikerId;
      } else if (outcome.runsBatter % 2 === 1) {
        // Rotate strike on odd batter runs
        const tmp = nextStrikerId;
        nextStrikerId = nextNonStrikerId;
        nextNonStrikerId = tmp;
      }

      if (pos.overCompleted) {
        // Rotate strike and switch bowler at end of over
        const tmp = nextStrikerId;
        nextStrikerId = nextNonStrikerId;
        nextNonStrikerId = tmp;
        const currIdx = activeBowlers.findIndex((b) => b.id === currentBowlerId);
        nextBowlerId = activeBowlers[(currIdx + 1) % activeBowlers.length]?.id ?? currentBowlerId;
      }
    }

    const updatedState = await tx
      .update(matchState)
      .set({
        currentInnings: nextInningsNum,
        lastSeq: nextSeq,
        strikerId: nextStrikerId,
        nonStrikerId: nextNonStrikerId,
        currentBowlerId: nextBowlerId,
        simulatorRunning: nextMatchStatus !== 'COMPLETED',
        simSeed: outcome.nextSeed,
        updatedAt: new Date(),
      })
      .where(eq(matchState.matchId, matchId))
      .returning();

    const mappedBall = mapBallRow(insertedBall);

    localWsPayload = {
      type: 'ball',
      matchId,
      seq: nextSeq,
      ball: mappedBall,
      innings: {
        ...updatedInnings,
        overs: formatOvers(updatedInnings.legalBalls),
        runRate: calculateRunRate(updatedInnings.runs, updatedInnings.legalBalls),
      },
      state: {
        currentInnings: updatedState[0].currentInnings,
        lastSeq: updatedState[0].lastSeq,
        strikerId: updatedState[0].strikerId,
        nonStrikerId: updatedState[0].nonStrikerId,
        currentBowlerId: updatedState[0].currentBowlerId,
        simulatorRunning: updatedState[0].simulatorRunning,
        simulatorPaused: updatedState[0].simulatorPaused,
      },
    };

    localPostCommit = {
      matchTitle: match.title,
      ballEventId: insertedBall.id,
      seq: nextSeq,
      overNumber: pos.overNumber,
      ballInOver: pos.ballInOver,
      batterName: batter.name,
      bowlerName: bowler.name,
      runsBatter: outcome.runsBatter,
      runsExtras: outcome.runsExtras,
      extraType: outcome.extraType,
      isWicket: outcome.isWicket,
      wicketType: outcome.wicketType,
      isFour: outcome.isFour,
      isSix: outcome.isSix,
      scoreSummary: `${updatedInnings.runs}/${updatedInnings.wickets} (${formatOvers(updatedInnings.legalBalls)} ov)`,
      completedInningsNumber: inningsComplete && !demoResetOccurred ? currentInnings.inningsNumber : null,
    };

    return { postCommitData: localPostCommit, wsPayload: localWsPayload, demoResetOccurred };
  });

  postCommitData = txResult.postCommitData;
  wsPayload = txResult.wsPayload;

  if (txResult.demoResetOccurred) {
    inningsSummaryCache.delete(`${matchId}:1`);
    inningsSummaryCache.delete(`${matchId}:2`);
    broadcastFn(matchId, { type: 'match_reset', matchId });
  } else if (wsPayload) {
    // 1. Broadcast scoreboard update IMMEDIATELY (never delayed by AI!)
    broadcastFn(matchId, wsPayload);
    for (const ev of scoredOverEvents) {
      broadcastFn(matchId, ev);
    }
  }

  if (!txResult.demoResetOccurred && postCommitData?.completedInningsNumber) {
    void generateAndBroadcastInningsSummary(matchId, postCommitData.completedInningsNumber);
  }

  if (!txResult.demoResetOccurred && postCommitData?.isWicket) {
    const wInfo = postCommitData;
    void sendWicketPushNotification(matchId, {
      title: `WICKET! ${wInfo.matchTitle}`,
      body: `${wInfo.batterName} out (${wInfo.wicketType ?? 'OUT'}) off ${wInfo.bowlerName} · ${wInfo.scoreSummary}`,
      url: `/`,
    });
  }

  if (!txResult.demoResetOccurred && postCommitData) {
    // 2. Asynchronously enrich commentary via Gemini while protecting quota:
    //    only call Gemini when viewers are connected (or on key events when viewers exist)
    const info = postCommitData;
    const isKeyMoment = info.isWicket || info.isSix || info.isFour || info.ballInOver === 6;
    const viewersConnected = hasViewersFn(matchId);
    const forceAll = process.env['GEMINI_COMMENTARY_MODE'] === 'all';
    const lastAiMs = lastCommentaryAiAt.get(matchId) ?? 0;
    const shouldCallGemini =
      forceAll || (viewersConnected && (isKeyMoment || Date.now() - lastAiMs >= ROUTINE_AI_COOLDOWN_MS));

    if (!shouldCallGemini) {
      return Boolean(wsPayload);
    }
    lastCommentaryAiAt.set(matchId, Date.now());

    void generateBallCommentary(info)
      .then(async (result) => {
        if (result.source !== 'gemini') {
          return;
        }

        const persistCommentary = async () =>
          db.transaction(async (tx) => {
            const updated = await tx
              .update(ballEvents)
              .set({ commentary: result.text })
              .where(eq(ballEvents.id, info.ballEventId))
              .returning({ id: ballEvents.id });
            if (updated.length === 0) {
              return false;
            }
            await tx
              .update(aiCommentary)
              .set({ text: result.text, source: result.source })
              .where(eq(aiCommentary.ballEventId, info.ballEventId));
            return true;
          });

        let saved = false;
        try {
          saved = await persistCommentary();
        } catch (err) {
          if (!isTransientDbError(err)) throw err;
          await new Promise((resolve) => setTimeout(resolve, 250));
          saved = await persistCommentary();
        }

        if (!saved) {
          return;
        }

        broadcastFn(matchId, {
          type: 'commentary',
          matchId,
          seq: info.seq,
          text: result.text,
          source: result.source,
        });
      })
      .catch((err) => {
        if (isTransientDbError(err)) {
          return;
        }
        console.warn('Async commentary update skipped:', err instanceof Error ? err.message.split('\n')[0] : err);
      });
  }

  return Boolean(wsPayload);
}

export async function controlSimulator(
  matchId: string,
  action: 'start' | 'pause' | 'resume' | 'step' | 'reset',
): Promise<{ status: string; running: boolean; paused: boolean }> {
  const [match] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!match) throw new Error('Match not found');

  if (action === 'start' || action === 'resume') {
    await db
      .update(matchState)
      .set({ simulatorRunning: true, simulatorPaused: false, updatedAt: new Date() })
      .where(eq(matchState.matchId, matchId));
    await db
      .update(matches)
      .set({ status: 'LIVE', updatedAt: new Date() })
      .where(eq(matches.id, matchId));
    broadcastFn(matchId, { type: 'match_status', matchId, status: 'LIVE', paused: false });
    return { status: 'LIVE', running: true, paused: false };
  }

  if (action === 'pause') {
    await db
      .update(matchState)
      .set({ simulatorPaused: true, updatedAt: new Date() })
      .where(eq(matchState.matchId, matchId));
    await db
      .update(matches)
      .set({ status: 'PAUSED', updatedAt: new Date() })
      .where(eq(matches.id, matchId));
    broadcastFn(matchId, { type: 'match_status', matchId, status: 'PAUSED', paused: true });
    return { status: 'PAUSED', running: true, paused: true };
  }

  if (action === 'step') {
    await db
      .update(matchState)
      .set({ simulatorRunning: true, simulatorPaused: false, updatedAt: new Date() })
      .where(eq(matchState.matchId, matchId));
    await generateSingleBallForMatch(matchId);
    await db
      .update(matchState)
      .set({ simulatorPaused: true, updatedAt: new Date() })
      .where(eq(matchState.matchId, matchId));
    return { status: 'PAUSED', running: true, paused: true };
  }

  if (action === 'reset') {
    await db.transaction(async (tx) => {
      await tx.delete(ballEvents).where(eq(ballEvents.matchId, matchId));
      await tx.delete(aiCommentary).where(eq(aiCommentary.matchId, matchId));
      await tx
        .update(innings)
        .set({
          runs: 0,
          wickets: 0,
          legalBalls: 0,
          extras: 0,
          wides: 0,
          noBalls: 0,
          target: null,
          status: 'IN_PROGRESS',
          updatedAt: new Date(),
        })
        .where(and(eq(innings.matchId, matchId), eq(innings.inningsNumber, 1)));
      await tx
        .update(innings)
        .set({
          runs: 0,
          wickets: 0,
          legalBalls: 0,
          extras: 0,
          wides: 0,
          noBalls: 0,
          target: null,
          status: 'NOT_STARTED',
          updatedAt: new Date(),
        })
        .where(and(eq(innings.matchId, matchId), eq(innings.inningsNumber, 2)));
      await tx
        .update(matchState)
        .set({
          currentInnings: 1,
          lastSeq: 0,
          strikerId: `${match.teamAId}_p1`,
          nonStrikerId: `${match.teamAId}_p2`,
          currentBowlerId: `${match.teamBId}_p8`,
          simulatorRunning: true,
          simulatorPaused: false,
          simSeed: 42079,
          updatedAt: new Date(),
        })
        .where(eq(matchState.matchId, matchId));
      await tx
        .update(matches)
        .set({ status: 'LIVE', updatedAt: new Date() })
        .where(eq(matches.id, matchId));
    });
    broadcastFn(matchId, { type: 'match_reset', matchId });
    return { status: 'LIVE', running: true, paused: false };
  }

  return { status: match.status, running: false, paused: false };
}

function scheduleNextTick(delayMs: number): void {
  if (!loopActive) return;
  if (loopTimer) clearTimeout(loopTimer);
  loopTimer = setTimeout(() => {
    void runSimulatorTick();
  }, delayMs);
}

async function runSimulatorTick(): Promise<void> {
  if (!loopActive || ticking) return;
  ticking = true;
  let nextDelayMs = TICK_INTERVAL_MS;

  try {
    const active = await db
      .select({ matchId: matchState.matchId })
      .from(matchState)
      .where(
        and(
          eq(matchState.simulatorRunning, true),
          eq(matchState.simulatorPaused, false),
        ),
      );
    consecutiveDbErrors = 0;

    for (const row of active) {
      try {
        await generateSingleBallForMatch(row.matchId);
      } catch (err) {
        if (isTransientDbError(err)) {
          consecutiveDbErrors += 1;
          nextDelayMs = Math.min(
            MAX_BACKOFF_MS,
            TICK_INTERVAL_MS * Math.pow(2, Math.min(consecutiveDbErrors, 3)),
          );
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(
            `Simulator skipped tick for match ${row.matchId} after transient DB disconnect (retry in ${nextDelayMs}ms): ${msg.split('\n')[0]}`,
          );
          break;
        }
        console.error(
          `Simulator error for match ${row.matchId}:`,
          err instanceof Error ? err.message : err,
        );
      }
    }
  } catch (err) {
    if (isTransientDbError(err)) {
      consecutiveDbErrors += 1;
      nextDelayMs = Math.min(
        MAX_BACKOFF_MS,
        TICK_INTERVAL_MS * Math.pow(2, Math.min(consecutiveDbErrors, 3)),
      );
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(
        `Simulator skipped tick after transient DB disconnect (retry in ${nextDelayMs}ms): ${msg.split('\n')[0]}`,
      );
    } else {
      console.error('Simulator tick error:', err instanceof Error ? err.message : err);
    }
  } finally {
    ticking = false;
    scheduleNextTick(nextDelayMs);
  }
}

export function startSimulatorLoop(): void {
  if (loopActive) return;
  loopActive = true;
  scheduleNextTick(TICK_INTERVAL_MS);
}

export function stopSimulatorLoop(): void {
  loopActive = false;
  if (loopTimer) {
    clearTimeout(loopTimer);
    loopTimer = null;
  }
}
