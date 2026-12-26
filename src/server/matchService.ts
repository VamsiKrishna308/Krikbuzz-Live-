import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  aiCommentary,
  ballEvents,
  chatMessages,
  innings,
  matches,
  matchState,
  players,
  predictions,
  predictionScores,
  profiles,
  teams,
} from '../db/schema.ts';
import {
  calculateRunRate,
  computeScorecard,
  formatOvers,
  type BallEventDTO,
  type PlayerInfo,
} from '../shared/cricket.ts';

export function mapBallRow(row: typeof ballEvents.$inferSelect): BallEventDTO {
  return {
    id: row.id,
    matchId: row.matchId,
    seq: row.seq,
    inningsNumber: row.inningsNumber,
    overNumber: row.overNumber,
    ballInOver: row.ballInOver,
    legalBallsAfter: row.legalBallsAfter,
    batterId: row.batterId,
    nonStrikerId: row.nonStrikerId,
    bowlerId: row.bowlerId,
    runsBatter: row.runsBatter,
    runsExtras: row.runsExtras,
    totalRuns: row.totalRuns,
    extraType: (row.extraType as 'WIDE' | 'NO_BALL' | null) ?? null,
    isLegal: row.isLegal,
    isWicket: row.isWicket,
    wicketType: (row.wicketType as 'BOWLED' | 'CAUGHT' | 'LBW' | 'RUN_OUT' | null) ?? null,
    dismissedPlayerId: row.dismissedPlayerId ?? null,
    isFour: row.isFour,
    isSix: row.isSix,
    eventCode: row.eventCode,
    commentary: row.commentary,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function getAllMatchesWithSummary() {
  const allMatches = await db.select().from(matches).orderBy(desc(matches.isDemo), asc(matches.scheduledAt));
  const allTeams = await db.select().from(teams);
  const teamMap = new Map(allTeams.map((t) => [t.id, t]));
  const allInnings = await db.select().from(innings).orderBy(asc(innings.inningsNumber));
  const allStates = await db.select().from(matchState);
  const stateMap = new Map(allStates.map((s) => [s.matchId, s]));

  const inningsByMatch = new Map<string, Array<typeof innings.$inferSelect>>();
  for (const inn of allInnings) {
    const arr = inningsByMatch.get(inn.matchId) ?? [];
    arr.push(inn);
    inningsByMatch.set(inn.matchId, arr);
  }

  return allMatches.map((m) => {
    const mInnings = (inningsByMatch.get(m.id) ?? []).map((inn) => ({
      ...inn,
      overs: formatOvers(inn.legalBalls),
      runRate: calculateRunRate(inn.runs, inn.legalBalls),
    }));
    const state = stateMap.get(m.id) ?? null;
    return {
      ...m,
      scheduledAt: m.scheduledAt.toISOString(),
      teamA: teamMap.get(m.teamAId) ?? null,
      teamB: teamMap.get(m.teamBId) ?? null,
      innings: mInnings,
      state: state
        ? {
            currentInnings: state.currentInnings,
            lastSeq: state.lastSeq,
            strikerId: state.strikerId,
            nonStrikerId: state.nonStrikerId,
            currentBowlerId: state.currentBowlerId,
            simulatorRunning: state.simulatorRunning,
            simulatorPaused: state.simulatorPaused,
          }
        : null,
    };
  });
}

export async function getMatchDetail(matchId: string) {
  const [match] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!match) return null;

  const [teamA, teamB] = await Promise.all([
    db.select().from(teams).where(eq(teams.id, match.teamAId)).limit(1),
    db.select().from(teams).where(eq(teams.id, match.teamBId)).limit(1),
  ]);

  const matchPlayers = await db
    .select()
    .from(players)
    .where(sql`${players.teamId} IN (${match.teamAId}, ${match.teamBId})`)
    .orderBy(asc(players.battingOrder));

  const playerMap = new Map<string, PlayerInfo>(
    matchPlayers.map((p) => [p.id, p]),
  );

  const matchInnings = await db
    .select()
    .from(innings)
    .where(eq(innings.matchId, matchId))
    .orderBy(asc(innings.inningsNumber));

  const [state] = await db
    .select()
    .from(matchState)
    .where(eq(matchState.matchId, matchId))
    .limit(1);

  const ballRows = await db
    .select()
    .from(ballEvents)
    .where(eq(ballEvents.matchId, matchId))
    .orderBy(asc(ballEvents.seq));

  const balls = ballRows.map(mapBallRow);

  const scorecards = matchInnings.map((inn) => computeScorecard(inn, balls, playerMap));

  const recentChat = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.matchId, matchId))
    .orderBy(desc(chatMessages.createdAt))
    .limit(60);

  return {
    match: {
      ...match,
      scheduledAt: match.scheduledAt.toISOString(),
    },
    teamA: teamA[0] ?? null,
    teamB: teamB[0] ?? null,
    players: matchPlayers,
    innings: matchInnings.map((inn) => ({
      ...inn,
      overs: formatOvers(inn.legalBalls),
      runRate: calculateRunRate(inn.runs, inn.legalBalls),
    })),
    state: state
      ? {
          currentInnings: state.currentInnings,
          lastSeq: state.lastSeq,
          strikerId: state.strikerId,
          nonStrikerId: state.nonStrikerId,
          currentBowlerId: state.currentBowlerId,
          simulatorRunning: state.simulatorRunning,
          simulatorPaused: state.simulatorPaused,
        }
      : null,
    balls,
    scorecards,
    chatMessages: recentChat.reverse().map((c) => ({
      ...c,
      createdAt: c.createdAt.toISOString(),
    })),
  };
}

export async function getBallsSince(matchId: string, sinceSeq: number): Promise<BallEventDTO[]> {
  const rows = await db
    .select()
    .from(ballEvents)
    .where(and(eq(ballEvents.matchId, matchId), gt(ballEvents.seq, sinceSeq)))
    .orderBy(asc(ballEvents.seq));
  return rows.map(mapBallRow);
}

export async function getLatestCommentary(limit = 10) {
  const rows = await db
    .select({
      id: aiCommentary.id,
      matchId: aiCommentary.matchId,
      seq: aiCommentary.seq,
      text: aiCommentary.text,
      source: aiCommentary.source,
      createdAt: aiCommentary.createdAt,
      eventCode: ballEvents.eventCode,
      overNumber: ballEvents.overNumber,
      ballInOver: ballEvents.ballInOver,
      inningsNumber: ballEvents.inningsNumber,
    })
    .from(aiCommentary)
    .innerJoin(ballEvents, eq(aiCommentary.ballEventId, ballEvents.id))
    .orderBy(desc(aiCommentary.id))
    .limit(limit);

  return rows.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function getLeaderboard(matchId?: string) {
  const rows = matchId
    ? await db
        .select({
          userId: profiles.id,
          name: profiles.name,
          totalPoints: sql<number>`COALESCE(SUM(${predictionScores.points}), 0)::int`,
          correctPredictions: sql<number>`COALESCE(SUM(CASE WHEN ${predictionScores.outcome} = 'EXACT' THEN 1 ELSE 0 END), 0)::int`,
          totalPredictions: sql<number>`COUNT(${predictionScores.id})::int`,
        })
        .from(predictionScores)
        .innerJoin(profiles, eq(predictionScores.userId, profiles.id))
        .where(eq(predictionScores.matchId, matchId))
        .groupBy(profiles.id, profiles.name)
        .orderBy(
          sql`COALESCE(SUM(${predictionScores.points}), 0) DESC`,
          sql`COALESCE(SUM(CASE WHEN ${predictionScores.outcome} = 'EXACT' THEN 1 ELSE 0 END), 0) DESC`,
          asc(profiles.name),
        )
    : await db
        .select({
          userId: profiles.id,
          name: profiles.name,
          totalPoints: sql<number>`COALESCE(SUM(${predictionScores.points}), 0)::int`,
          correctPredictions: sql<number>`COALESCE(SUM(CASE WHEN ${predictionScores.outcome} = 'EXACT' THEN 1 ELSE 0 END), 0)::int`,
          totalPredictions: sql<number>`COUNT(${predictionScores.id})::int`,
        })
        .from(predictionScores)
        .innerJoin(profiles, eq(predictionScores.userId, profiles.id))
        .groupBy(profiles.id, profiles.name)
        .orderBy(
          sql`COALESCE(SUM(${predictionScores.points}), 0) DESC`,
          sql`COALESCE(SUM(CASE WHEN ${predictionScores.outcome} = 'EXACT' THEN 1 ELSE 0 END), 0) DESC`,
          asc(profiles.name),
        );

  return rows.map((r, index) => ({
    rank: index + 1,
    userId: r.userId,
    name: r.name,
    totalPoints: r.totalPoints,
    correctPredictions: r.correctPredictions,
    totalPredictions: r.totalPredictions,
    accuracyPct:
      r.totalPredictions > 0
        ? Math.round((r.correctPredictions / r.totalPredictions) * 100)
        : 0,
  }));
}

export async function getUserPredictions(userId: number, matchId?: string) {
  const preds = matchId
    ? await db
        .select()
        .from(predictions)
        .where(and(eq(predictions.userId, userId), eq(predictions.matchId, matchId)))
        .orderBy(desc(predictions.createdAt))
    : await db
        .select()
        .from(predictions)
        .where(eq(predictions.userId, userId))
        .orderBy(desc(predictions.createdAt));

  const scores = await db
    .select()
    .from(predictionScores)
    .where(eq(predictionScores.userId, userId));
  const scoreMap = new Map(scores.map((s) => [s.predictionId, s]));

  return preds.map((p) => {
    const s = scoreMap.get(p.id);
    return {
      ...p,
      createdAt: p.createdAt.toISOString(),
      score: s
        ? {
            actualRuns: s.actualRuns,
            actualBucket: s.actualBucket,
            points: s.points,
            outcome: s.outcome,
            scoredAt: s.scoredAt.toISOString(),
          }
        : null,
    };
  });
}

export async function buildVerifiedFactsForAI(matchId: string): Promise<string | null> {
  const detail = await getMatchDetail(matchId);
  if (!detail) return null;

  const currentInningsNumber = detail.state?.currentInnings ?? 1;
  const currentCard =
    detail.scorecards.find((s) => s.inningsNumber === currentInningsNumber) ??
    detail.scorecards[0];

  const battingTeam =
    currentCard?.battingTeamId === detail.teamA?.id ? detail.teamA : detail.teamB;
  const bowlingTeam =
    currentCard?.bowlingTeamId === detail.teamA?.id ? detail.teamA : detail.teamB;

  const striker = currentCard?.batters.find((b) => b.playerId === detail.state?.strikerId) ?? null;
  const nonStriker =
    currentCard?.batters.find((b) => b.playerId === detail.state?.nonStrikerId) ?? null;
  const bowler =
    currentCard?.bowlers.find((b) => b.playerId === detail.state?.currentBowlerId) ?? null;

  const topBatter =
    currentCard && currentCard.batters.length > 0
      ? [...currentCard.batters].sort((a, b) => b.runs - a.runs)[0]
      : null;
  const topBowler =
    currentCard && currentCard.bowlers.length > 0
      ? [...currentCard.bowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0]
      : null;

  const completedOvers =
    currentCard?.overSummaries.filter((o) => o.legalBalls === 6) ?? [];
  const lastCompletedOver = completedOvers[0] ?? currentCard?.overSummaries[0] ?? null;

  const facts = {
    title: detail.match.title,
    series: detail.match.series,
    format: detail.match.format,
    venue: detail.match.venue,
    status: detail.match.status,
    oversLimit: detail.match.oversLimit,
    resultSummary: detail.match.resultSummary,
    currentInnings: currentCard
      ? {
          inningsNumber: currentCard.inningsNumber,
          battingTeam: battingTeam?.name ?? currentCard.battingTeamId,
          bowlingTeam: bowlingTeam?.name ?? currentCard.bowlingTeamId,
          runs: currentCard.runs,
          wickets: currentCard.wickets,
          legalBalls: currentCard.legalBalls,
          overs: currentCard.overs,
          runRate: currentCard.runRate,
          extras: currentCard.extras,
          wides: currentCard.wides,
          noBalls: currentCard.noBalls,
          target: currentCard.target,
          runsNeeded:
            currentCard.target !== null ? Math.max(0, currentCard.target - currentCard.runs) : null,
          ballsRemaining: Math.max(0, detail.match.oversLimit * 6 - currentCard.legalBalls),
        }
      : null,
    striker,
    nonStriker,
    currentBowler: bowler,
    topBatter,
    topBowler,
    lastOverSummary: lastCompletedOver
      ? {
          overNumber: lastCompletedOver.overNumber,
          runs: lastCompletedOver.runs,
          wickets: lastCompletedOver.wickets,
          balls: lastCompletedOver.balls.map((b) => b.eventCode),
        }
      : null,
    recentBalls: detail.balls.slice(-6).map((b) => ({
      seq: b.seq,
      over: `${b.overNumber}.${b.ballInOver}`,
      eventCode: b.eventCode,
      runs: b.totalRuns,
      commentary: b.commentary,
    })),
    inningsSummary: detail.scorecards.map((sc) => ({
      inningsNumber: sc.inningsNumber,
      battingTeam: sc.battingTeamId === detail.teamA?.id ? detail.teamA?.name : detail.teamB?.name,
      runs: sc.runs,
      wickets: sc.wickets,
      overs: sc.overs,
      runRate: sc.runRate,
      target: sc.target,
    })),
  };

  return JSON.stringify(facts);
}
