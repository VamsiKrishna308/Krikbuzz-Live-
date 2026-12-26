export interface TeamDTO {
  id: string;
  name: string;
  shortName: string;
  city: string;
  primaryColor: string;
  secondaryColor: string;
}

export interface PlayerDTO {
  id: string;
  teamId: string;
  name: string;
  role: string;
  battingStyle: string;
  bowlingStyle: string;
  battingOrder: number;
}

export interface InningsDTO {
  id: number;
  matchId: string;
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
}

export interface MatchStateDTO {
  currentInnings: number;
  lastSeq: number;
  strikerId: string | null;
  nonStrikerId: string | null;
  currentBowlerId: string | null;
  simulatorRunning: boolean;
  simulatorPaused: boolean;
}

export interface MatchSummaryDTO {
  id: string;
  title: string;
  series: string;
  format: string;
  venue: string;
  teamAId: string;
  teamBId: string;
  oversLimit: number;
  status: 'UPCOMING' | 'LIVE' | 'PAUSED' | 'COMPLETED';
  scheduledAt: string;
  tossWinnerId: string | null;
  tossDecision: string | null;
  winnerTeamId: string | null;
  resultSummary: string | null;
  isDemo: boolean;
  teamA: TeamDTO | null;
  teamB: TeamDTO | null;
  innings: InningsDTO[];
  state: MatchStateDTO | null;
}

export interface BallDTO {
  id?: number;
  matchId: string;
  seq: number;
  inningsNumber: number;
  overNumber: number;
  ballInOver: number;
  legalBallsAfter: number;
  batterId: string;
  nonStrikerId: string;
  bowlerId: string;
  runsBatter: number;
  runsExtras: number;
  totalRuns: number;
  extraType: 'WIDE' | 'NO_BALL' | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: 'BOWLED' | 'CAUGHT' | 'LBW' | 'RUN_OUT' | null;
  dismissedPlayerId: string | null;
  isFour: boolean;
  isSix: boolean;
  eventCode: string;
  commentary: string;
  createdAt: string;
}

export interface BatterStatsDTO {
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

export interface BowlerStatsDTO {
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

export interface OverSummaryDTO {
  inningsNumber: number;
  overNumber: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  balls: BallDTO[];
}

export interface InningsScorecardDTO {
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
  batters: BatterStatsDTO[];
  bowlers: BowlerStatsDTO[];
  fallOfWickets: Array<{
    wicketNumber: number;
    runs: number;
    overs: string;
    playerName: string;
    wicketType: string;
  }>;
  overSummaries: OverSummaryDTO[];
}

export interface ChatMessageDTO {
  id: number;
  matchId: string;
  userId: number;
  userName: string;
  text: string;
  moderationStatus: string;
  createdAt: string;
}

export interface MatchDetailDTO {
  match: MatchSummaryDTO;
  teamA: TeamDTO | null;
  teamB: TeamDTO | null;
  players: PlayerDTO[];
  innings: InningsDTO[];
  state: MatchStateDTO | null;
  balls: BallDTO[];
  scorecards: InningsScorecardDTO[];
  chatMessages: ChatMessageDTO[];
}

export interface UserDTO {
  id: number;
  email: string;
  name: string;
  role: 'FAN' | 'ADMIN';
  uid?: string | null;
}

export interface LeaderboardEntryDTO {
  rank: number;
  userId: number;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  totalPredictions: number;
  accuracyPct: number;
}

export interface PredictionDTO {
  id: number;
  matchId: string;
  userId: number;
  inningsNumber: number;
  overNumber: number;
  bucket: '0-5' | '6-10' | '11+';
  status: 'LOCKED' | 'SCORED';
  createdAt: string;
  score: {
    actualRuns: number;
    actualBucket: string;
    points: number;
    outcome: 'EXACT' | 'ADJACENT' | 'MISS';
    scoredAt: string;
  } | null;
}

export interface CommentaryFeedDTO {
  id: number;
  matchId: string;
  seq: number;
  text: string;
  source: string;
  createdAt: string;
  eventCode: string;
  overNumber: number;
  ballInOver: number;
  inningsNumber: number;
}

export type AppRoute =
  | { name: 'home' }
  | { name: 'matches' }
  | { name: 'match'; matchId: string; tab?: MatchTab }
  | { name: 'predictions' }
  | { name: 'leaderboard' }
  | { name: 'ask' }
  | { name: 'admin' };

export interface InningsSummaryDTO {
  inningsNumber: number;
  battingTeam: string;
  summary: string;
  highlights: string[];
  source: 'gemini' | 'deterministic';
  generatedAt: string;
}

export type MatchTab =
  | 'summary'
  | 'commentary'
  | 'scorecard'
  | 'predictions'
  | 'leaderboard'
  | 'chat'
  | 'ask';
