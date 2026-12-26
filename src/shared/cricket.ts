export type PredictionBucket = '0-5' | '6-10' | '11+';

export type ExtraType = 'WIDE' | 'NO_BALL' | null;
export type WicketType = 'BOWLED' | 'CAUGHT' | 'LBW' | 'RUN_OUT' | null;

export interface PlayerInfo {
  id: string;
  teamId: string;
  name: string;
  role: string;
  battingStyle: string;
  bowlingStyle: string;
  battingOrder: number;
}

export interface BallEventDTO {
  id?: number;
  matchId: string;
  seq: number;
  inningsNumber: number;
  overNumber: number; // 1-indexed
  ballInOver: number; // 1-6 for legal balls, 0+ for extra
  legalBallsAfter: number;
  batterId: string;
  nonStrikerId: string;
  bowlerId: string;
  runsBatter: number;
  runsExtras: number;
  totalRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType;
  dismissedPlayerId: string | null;
  isFour: boolean;
  isSix: boolean;
  eventCode: string;
  commentary: string;
  createdAt: string;
}

export interface InningsInfo {
  inningsNumber: number;
  battingTeamId: string;
  bowlingTeamId: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  wides: number;
  noBalls: number;
  target: number | null;
  status: string;
}

export interface BatterStats {
  playerId: string;
  name: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  strikeRate: string;
  isOut: boolean;
  dismissalText: string;
  battingOrder: number;
}

export interface BowlerStats {
  playerId: string;
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: string;
}

export interface FallOfWicket {
  wicketNumber: number;
  runs: number;
  overs: string;
  playerName: string;
  wicketType: string;
}

export interface OverSummary {
  inningsNumber: number;
  overNumber: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  balls: BallEventDTO[];
}

export interface InningsScorecard {
  inningsNumber: number;
  battingTeamId: string;
  bowlingTeamId: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: string;
  extras: number;
  wides: number;
  noBalls: number;
  target: number | null;
  status: string;
  batters: BatterStats[];
  bowlers: BowlerStats[];
  fallOfWickets: FallOfWicket[];
  overSummaries: OverSummary[];
}

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const balls = safeBalls % 6;
  return `${completedOvers}.${balls}`;
}

export function calculateRunRate(runs: number, legalBalls: number): string {
  if (legalBalls <= 0) return '0.00';
  const oversFloat = legalBalls / 6;
  return (runs / oversFloat).toFixed(2);
}

export function calculateStrikeRate(runs: number, ballsFaced: number): string {
  if (ballsFaced <= 0) return '0.0';
  return ((runs / ballsFaced) * 100).toFixed(1);
}

export function calculateEconomy(runsConceded: number, legalBalls: number): string {
  if (legalBalls <= 0) return '0.00';
  return (runsConceded / (legalBalls / 6)).toFixed(2);
}

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

const BUCKET_ORDER: PredictionBucket[] = ['0-5', '6-10', '11+'];

export function isValidBucket(bucket: string): bucket is PredictionBucket {
  return BUCKET_ORDER.includes(bucket as PredictionBucket);
}

export function scorePrediction(
  predictedBucket: PredictionBucket,
  actualRuns: number,
): {
  actualBucket: PredictionBucket;
  points: number;
  outcome: 'EXACT' | 'ADJACENT' | 'MISS';
} {
  const actualBucket = getBucketForRuns(actualRuns);
  if (predictedBucket === actualBucket) {
    return { actualBucket, points: 10, outcome: 'EXACT' };
  }
  const diff = Math.abs(
    BUCKET_ORDER.indexOf(predictedBucket) - BUCKET_ORDER.indexOf(actualBucket),
  );
  if (diff === 1) {
    return { actualBucket, points: 3, outcome: 'ADJACENT' };
  }
  return { actualBucket, points: 0, outcome: 'MISS' };
}

export function buildEventCode(
  runsBatter: number,
  extraType: ExtraType,
  isWicket: boolean,
): string {
  if (isWicket) return 'W';
  if (extraType === 'WIDE') {
    return runsBatter > 0 ? `${runsBatter + 1}WD` : 'WD';
  }
  if (extraType === 'NO_BALL') {
    return runsBatter > 0 ? `${runsBatter}NB` : 'NB';
  }
  return String(runsBatter);
}

export function computeNextBallPosition(legalBallsBefore: number, isLegal: boolean): {
  overNumber: number;
  ballInOver: number;
  legalBallsAfter: number;
  overCompleted: boolean;
} {
  const overNumber = Math.floor(legalBallsBefore / 6) + 1;
  if (!isLegal) {
    return {
      overNumber,
      ballInOver: legalBallsBefore % 6,
      legalBallsAfter: legalBallsBefore,
      overCompleted: false,
    };
  }
  const legalBallsAfter = legalBallsBefore + 1;
  const ballInOver = ((legalBallsAfter - 1) % 6) + 1;
  return {
    overNumber,
    ballInOver,
    legalBallsAfter,
    overCompleted: legalBallsAfter % 6 === 0,
  };
}

export function computeScorecard(
  inningsInfo: InningsInfo,
  balls: BallEventDTO[],
  playerMap: Map<string, PlayerInfo>,
): InningsScorecard {
  const relevantBalls = balls
    .filter((b) => b.inningsNumber === inningsInfo.inningsNumber)
    .sort((a, b) => a.seq - b.seq);

  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();
  const fallOfWickets: FallOfWicket[] = [];
  const overBuckets = new Map<number, OverSummary>();

  const ensureBatter = (playerId: string): BatterStats => {
    let entry = batterMap.get(playerId);
    if (!entry) {
      const p = playerMap.get(playerId);
      entry = {
        playerId,
        name: p?.name ?? 'Unknown Batter',
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        strikeRate: '0.0',
        isOut: false,
        dismissalText: 'not out',
        battingOrder: p?.battingOrder ?? 99,
      };
      batterMap.set(playerId, entry);
    }
    return entry;
  };

  const ensureBowler = (playerId: string): BowlerStats => {
    let entry = bowlerMap.get(playerId);
    if (!entry) {
      const p = playerMap.get(playerId);
      entry = {
        playerId,
        name: p?.name ?? 'Unknown Bowler',
        legalBalls: 0,
        overs: '0.0',
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        economy: '0.00',
      };
      bowlerMap.set(playerId, entry);
    }
    return entry;
  };

  let runningRuns = 0;
  let runningWickets = 0;

  for (const ball of relevantBalls) {
    runningRuns += ball.totalRuns;

    const batter = ensureBatter(ball.batterId);
    ensureBatter(ball.nonStrikerId);
    const bowler = ensureBowler(ball.bowlerId);

    // Wides do not count as a ball faced by the batter; no-balls DO count as ball faced in T20 scoring rules (commonly tracked as faced)
    if (ball.extraType !== 'WIDE') {
      batter.ballsFaced += 1;
    }
    batter.runs += ball.runsBatter;
    if (ball.isFour) batter.fours += 1;
    if (ball.isSix) batter.sixes += 1;

    bowler.runsConceded += ball.totalRuns;
    if (ball.isLegal) bowler.legalBalls += 1;
    if (ball.extraType === 'WIDE') bowler.wides += 1;
    if (ball.extraType === 'NO_BALL') bowler.noBalls += 1;

    if (ball.isWicket) {
      runningWickets += 1;
      const dismissedId = ball.dismissedPlayerId ?? ball.batterId;
      const dismissedBatter = ensureBatter(dismissedId);
      dismissedBatter.isOut = true;
      const kind = (ball.wicketType ?? 'OUT').toLowerCase();
      dismissedBatter.dismissalText =
        kind === 'run_out'
          ? 'run out'
          : `${kind} b ${bowler.name.split(' ').slice(-1)[0]}`;

      if (ball.wicketType !== 'RUN_OUT') {
        bowler.wickets += 1;
      }

      fallOfWickets.push({
        wicketNumber: runningWickets,
        runs: runningRuns,
        overs: formatOvers(ball.legalBallsAfter),
        playerName: dismissedBatter.name,
        wicketType: ball.wicketType ?? 'OUT',
      });
    }

    let ov = overBuckets.get(ball.overNumber);
    if (!ov) {
      ov = {
        inningsNumber: ball.inningsNumber,
        overNumber: ball.overNumber,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        balls: [],
      };
      overBuckets.set(ball.overNumber, ov);
    }
    ov.runs += ball.totalRuns;
    if (ball.isWicket) ov.wickets += 1;
    if (ball.isLegal) ov.legalBalls += 1;
    ov.balls.push(ball);
  }

  const batters = Array.from(batterMap.values())
    .map((b) => ({
      ...b,
      strikeRate: calculateStrikeRate(b.runs, b.ballsFaced),
    }))
    .sort((a, b) => a.battingOrder - b.battingOrder);

  const bowlers = Array.from(bowlerMap.values()).map((bw) => ({
    ...bw,
    overs: formatOvers(bw.legalBalls),
    economy: calculateEconomy(bw.runsConceded, bw.legalBalls),
  }));

  const overSummaries = Array.from(overBuckets.values()).sort(
    (a, b) => b.overNumber - a.overNumber,
  );

  return {
    inningsNumber: inningsInfo.inningsNumber,
    battingTeamId: inningsInfo.battingTeamId,
    bowlingTeamId: inningsInfo.bowlingTeamId,
    runs: inningsInfo.runs,
    wickets: inningsInfo.wickets,
    legalBalls: inningsInfo.legalBalls,
    overs: formatOvers(inningsInfo.legalBalls),
    runRate: calculateRunRate(inningsInfo.runs, inningsInfo.legalBalls),
    extras: inningsInfo.extras,
    wides: inningsInfo.wides,
    noBalls: inningsInfo.noBalls,
    target: inningsInfo.target,
    status: inningsInfo.status,
    batters,
    bowlers,
    fallOfWickets,
    overSummaries,
  };
}

export interface DeterministicDeliveryOutcome {
  runsBatter: number;
  runsExtras: number;
  totalRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType;
  isFour: boolean;
  isSix: boolean;
  nextSeed: number;
}

/**
 * Deterministic LCG-seeded cricket ball generator.
 * Guarantees reproducible outcomes while feeling authentic for T20 cricket.
 */
export function nextSeededDelivery(
  seed: number,
  legalBallsInInnings: number,
  oversLimit: number,
  wickets: number,
): DeterministicDeliveryOutcome {
  const nextSeed = ((Math.imul(seed, 1664525) + 1013904223) >>> 0) & 0x7fffffff;
  const r = (nextSeed % 1000) / 1000;
  const isPowerplay = legalBallsInInnings < 36;
  const isDeathOvers = legalBallsInInnings >= Math.max(6, (oversLimit - 4) * 6);
  const canTakeWicket = wickets < 10;

  let runsBatter = 0;
  let runsExtras = 0;
  let extraType: ExtraType = null;
  let isLegal = true;
  let isWicket = false;
  let wicketType: WicketType = null;

  if (r < 0.045) {
    extraType = 'WIDE';
    runsExtras = 1;
    isLegal = false;
  } else if (r < 0.07) {
    extraType = 'NO_BALL';
    runsExtras = 1;
    isLegal = false;
    if (r > 0.06) {
      runsBatter = 4;
    } else if (r > 0.055) {
      runsBatter = 1;
    }
  } else if (canTakeWicket && r < (isDeathOvers ? 0.145 : 0.125)) {
    isWicket = true;
    const wkRoll = nextSeed % 4;
    wicketType =
      wkRoll === 0
        ? 'CAUGHT'
        : wkRoll === 1
          ? 'BOWLED'
          : wkRoll === 2
            ? 'LBW'
            : 'RUN_OUT';
  } else if (r < 0.36) {
    runsBatter = 0;
  } else if (r < 0.65) {
    runsBatter = 1;
  } else if (r < 0.77) {
    runsBatter = 2;
  } else if (r < 0.79) {
    runsBatter = 3;
  } else if (r < (isPowerplay || isDeathOvers ? 0.93 : 0.91)) {
    runsBatter = 4;
  } else {
    runsBatter = 6;
  }

  return {
    runsBatter,
    runsExtras,
    totalRuns: runsBatter + runsExtras,
    extraType,
    isLegal,
    isWicket,
    wicketType,
    isFour: runsBatter === 4,
    isSix: runsBatter === 6,
    nextSeed,
  };
}

export function generateDeterministicCommentary(input: {
  overNumber: number;
  ballInOver: number;
  batterName: string;
  bowlerName: string;
  runsBatter: number;
  runsExtras: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: WicketType;
  isFour: boolean;
  isSix: boolean;
}): string {
  const bName = input.batterName;
  const bwName = input.bowlerName;

  if (input.isWicket) {
    const how =
      input.wicketType === 'BOWLED'
        ? 'clean bowled'
        : input.wicketType === 'LBW'
          ? 'trapped LBW'
          : input.wicketType === 'RUN_OUT'
            ? 'run out in a tight single'
            : 'caught in the deep';
    return `Wicket! ${bName} is ${how} off ${bwName}. Huge moment in the innings.`;
  }
  if (input.extraType === 'WIDE') {
    return `Wide ball from ${bwName}, drifting down the line for ${input.runsExtras} extra run${input.runsExtras === 1 ? '' : 's'}.`;
  }
  if (input.extraType === 'NO_BALL') {
    return input.runsBatter > 0
      ? `No-ball by ${bwName}! ${bName} takes advantage and scores ${input.runsBatter} off the bat.`
      : `No-ball called against ${bwName}. Extra run added and delivery to be re-bowled.`;
  }
  if (input.isSix) {
    return `Six! ${bName} sends ${bwName} soaring over the boundary rope for a maximum.`;
  }
  if (input.isFour) {
    return `Four! Crisp stroke from ${bName} off ${bwName}, racing across the turf to the fence.`;
  }
  if (input.runsBatter === 0) {
    return `Dot ball. Tight line from ${bwName}, ${bName} defends watchfully with no run.`;
  }
  if (input.runsBatter === 1) {
    return `${bName} taps ${bwName} into the gap and rotates the strike for a single.`;
  }
  if (input.runsBatter === 2) {
    return `Well placed by ${bName} off ${bwName}, they hustle back comfortably for two runs.`;
  }
  return `${bName} drives ${bwName} into the deep outfield and comes back for ${input.runsBatter} runs.`;
}

const CONSERVATIVE_BLOCK_PATTERNS: RegExp[] = [
  /\b(fuck|fucking|fucked|shit|shitty|bitch|asshole|bastard|dickhead|cunt|whore|slut|retard)\b/i,
  /\b(kill yourself|kys|die you|i will kill|go die)\b/i,
  /\b(nigger|faggot|chink|spic|kike)\b/i,
  /\b(scam link|free crypto|click here to win)\b/i,
];

export function moderateMessageConservative(text: string): {
  allowed: boolean;
  reason?: string;
} {
  const trimmed = text.trim();
  if (!trimmed) {
    return { allowed: false, reason: 'Message cannot be empty.' };
  }
  if (trimmed.length > 400) {
    return { allowed: false, reason: 'Message exceeds 400 character limit.' };
  }
  const normalized = trimmed.replace(/[*@$!_]/g, '').replace(/\s+/g, ' ');
  for (const pattern of CONSERVATIVE_BLOCK_PATTERNS) {
    if (pattern.test(trimmed) || pattern.test(normalized)) {
      return {
        allowed: false,
        reason: 'Message blocked by moderation policy for abusive or inappropriate language.',
      };
    }
  }
  // Check excessive spam shouting/links
  if (/https?:\/\/\S+/i.test(trimmed) && /(free|claim|crypto|bet|casino)/i.test(trimmed)) {
    return {
      allowed: false,
      reason: 'Promotional or spam links are not allowed in fan chat.',
    };
  }
  return { allowed: true };
}
