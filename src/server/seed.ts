import { eq } from 'drizzle-orm';
import { ensureDatabaseSchema } from '../db/bootstrapSchema.ts';
import { db, isTransientDbError } from '../db/index.ts';
import { innings, matches, matchState, players, teams } from '../db/schema.ts';

export const SEED_TEAMS = [
  {
    id: 'ind',
    name: 'India Blues',
    shortName: 'IND',
    city: 'Mumbai',
    primaryColor: '#1D4ED8',
    secondaryColor: '#38BDF8',
  },
  {
    id: 'aus',
    name: 'Aussie Thunder',
    shortName: 'AUS',
    city: 'Melbourne',
    primaryColor: '#CA8A04',
    secondaryColor: '#FACC15',
  },
  {
    id: 'eng',
    name: 'London Royals',
    shortName: 'ENG',
    city: 'London',
    primaryColor: '#BE123C',
    secondaryColor: '#FB7185',
  },
  {
    id: 'rsa',
    name: 'Cape Proteas',
    shortName: 'RSA',
    city: 'Cape Town',
    primaryColor: '#059669',
    secondaryColor: '#34D399',
  },
  {
    id: 'nzl',
    name: 'Auckland Blackcaps',
    shortName: 'NZL',
    city: 'Auckland',
    primaryColor: '#334155',
    secondaryColor: '#94A3B8',
  },
  {
    id: 'pak',
    name: 'Lahore Falcons',
    shortName: 'PAK',
    city: 'Lahore',
    primaryColor: '#15803D',
    secondaryColor: '#4ADE80',
  },
];

const TEAM_ROSTERS: Record<string, Array<{ name: string; role: string; bat: string; bowl: string }>> = {
  ind: [
    { name: 'Aarav Sharma', role: 'BATTER', bat: 'RHB', bowl: 'Right-arm offbreak' },
    { name: 'Kabir Verma', role: 'BATTER', bat: 'RHB', bowl: 'None' },
    { name: 'Vihaan Nair', role: 'BATTER', bat: 'LHB', bowl: 'Right-arm medium' },
    { name: 'Rohan Iyer', role: 'WICKET_KEEPER', bat: 'RHB', bowl: 'None' },
    { name: 'Dev Patel', role: 'ALL_ROUNDER', bat: 'LHB', bowl: 'Left-arm orthodox' },
    { name: 'Arjun Kulkarni', role: 'ALL_ROUNDER', bat: 'RHB', bowl: 'Right-arm fast-medium' },
    { name: 'Siddharth Rao', role: 'ALL_ROUNDER', bat: 'RHB', bowl: 'Right-arm legbreak' },
    { name: 'Ishaan Gupta', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm fast' },
    { name: 'Pranav Menon', role: 'BOWLER', bat: 'LHB', bowl: 'Left-arm fast' },
    { name: 'Nikhil Joshi', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm fast' },
    { name: 'Tarun Desai', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm legbreak' },
  ],
  aus: [
    { name: 'Liam Brooks', role: 'BATTER', bat: 'RHB', bowl: 'Right-arm medium' },
    { name: 'Noah Mitchell', role: 'BATTER', bat: 'LHB', bowl: 'Right-arm offbreak' },
    { name: 'Ethan Clarke', role: 'BATTER', bat: 'RHB', bowl: 'None' },
    { name: 'Oliver Hayes', role: 'WICKET_KEEPER', bat: 'LHB', bowl: 'None' },
    { name: 'Jack Thornton', role: 'ALL_ROUNDER', bat: 'RHB', bowl: 'Right-arm fast-medium' },
    { name: 'Lucas Reid', role: 'ALL_ROUNDER', bat: 'LHB', bowl: 'Right-arm fast-medium' },
    { name: 'Mason Kelly', role: 'ALL_ROUNDER', bat: 'RHB', bowl: 'Right-arm offbreak' },
    { name: 'Henry Walsh', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm fast' },
    { name: 'Leo Bennett', role: 'BOWLER', bat: 'LHB', bowl: 'Left-arm fast' },
    { name: 'Charlie Foster', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm fast' },
    { name: 'Oscar Hughes', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm legbreak' },
  ],
  eng: [
    { name: 'Harry Archer', role: 'BATTER', bat: 'RHB', bowl: 'None' },
    { name: 'George Bell', role: 'BATTER', bat: 'LHB', bowl: 'Right-arm medium' },
    { name: 'Alfie Carter', role: 'BATTER', bat: 'RHB', bowl: 'Right-arm offbreak' },
    { name: 'Theo Morgan', role: 'WICKET_KEEPER', bat: 'RHB', bowl: 'None' },
    { name: 'Freddie Ward', role: 'ALL_ROUNDER', bat: 'LHB', bowl: 'Left-arm fast-medium' },
    { name: 'Arthur Cole', role: 'ALL_ROUNDER', bat: 'RHB', bowl: 'Right-arm fast-medium' },
    { name: 'Sam Turner', role: 'ALL_ROUNDER', bat: 'RHB', bowl: 'Right-arm legbreak' },
    { name: 'Toby Evans', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm fast' },
    { name: 'Jude Price', role: 'BOWLER', bat: 'LHB', bowl: 'Left-arm fast' },
    { name: 'Max Shaw', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm fast' },
    { name: 'Finley Wood', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm legbreak' },
  ],
  rsa: [
    { name: 'Kagiso Mokoena', role: 'BATTER', bat: 'RHB', bowl: 'None' },
    { name: 'Dylan Botha', role: 'BATTER', bat: 'LHB', bowl: 'Right-arm offbreak' },
    { name: 'Luka Pretorius', role: 'BATTER', bat: 'RHB', bowl: 'Right-arm medium' },
    { name: 'Riaan Coetzee', role: 'WICKET_KEEPER', bat: 'LHB', bowl: 'None' },
    { name: 'Thabo Ndlovu', role: 'ALL_ROUNDER', bat: 'RHB', bowl: 'Right-arm fast-medium' },
    { name: 'Marco Jansen', role: 'ALL_ROUNDER', bat: 'LHB', bowl: 'Left-arm fast' },
    { name: 'Siyabonga Dube', role: 'ALL_ROUNDER', bat: 'RHB', bowl: 'Right-arm fast-medium' },
    { name: 'Pieter Nel', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm fast' },
    { name: 'Kwame Molefe', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm fast' },
    { name: 'Hendrik Vos', role: 'BOWLER', bat: 'LHB', bowl: 'Left-arm orthodox' },
    { name: 'Bongani Khumalo', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm legbreak' },
  ],
  nzl: [
    { name: 'Finn Cooper', role: 'BATTER', bat: 'RHB', bowl: 'None' },
    { name: 'Kane Mercer', role: 'BATTER', bat: 'RHB', bowl: 'Right-arm offbreak' },
    { name: 'Blake Harper', role: 'BATTER', bat: 'LHB', bowl: 'None' },
    { name: 'Benji Young', role: 'WICKET_KEEPER', bat: 'RHB', bowl: 'None' },
    { name: 'Will Fletcher', role: 'ALL_ROUNDER', bat: 'LHB', bowl: 'Left-arm orthodox' },
    { name: 'Caleb Ross', role: 'ALL_ROUNDER', bat: 'RHB', bowl: 'Right-arm fast-medium' },
    { name: 'Tane Williams', role: 'ALL_ROUNDER', bat: 'RHB', bowl: 'Right-arm medium' },
    { name: 'Logan Grant', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm fast' },
    { name: 'Ryan Scott', role: 'BOWLER', bat: 'LHB', bowl: 'Left-arm fast' },
    { name: 'Hamish Reid', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm fast' },
    { name: 'Soren Patel', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm legbreak' },
  ],
  pak: [
    { name: 'Zain Afridi', role: 'BATTER', bat: 'RHB', bowl: 'None' },
    { name: 'Bilal Qureshi', role: 'BATTER', bat: 'LHB', bowl: 'Right-arm offbreak' },
    { name: 'Hamza Siddiqui', role: 'BATTER', bat: 'RHB', bowl: 'None' },
    { name: 'Usman Tariq', role: 'WICKET_KEEPER', bat: 'RHB', bowl: 'None' },
    { name: 'Saad Malik', role: 'ALL_ROUNDER', bat: 'LHB', bowl: 'Left-arm orthodox' },
    { name: 'Faisal Nadeem', role: 'ALL_ROUNDER', bat: 'RHB', bowl: 'Right-arm fast-medium' },
    { name: 'Imran Raza', role: 'ALL_ROUNDER', bat: 'RHB', bowl: 'Right-arm legbreak' },
    { name: 'Shaheen Mir', role: 'BOWLER', bat: 'LHB', bowl: 'Left-arm fast' },
    { name: 'Haris Mahmood', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm fast' },
    { name: 'Salman Akhtar', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm fast' },
    { name: 'Kamran Bhatti', role: 'BOWLER', bat: 'RHB', bowl: 'Right-arm legbreak' },
  ],
};

let seededOnce = false;
let seedInFlight: Promise<void> | null = null;

function isUndefinedTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } };
  const code = typeof e.code === 'string' ? e.code : typeof e.cause?.code === 'string' ? e.cause.code : '';
  if (code === '42P01') return true;
  const message = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.cause?.message === 'string' ? e.cause.message : ''}`;
  return /relation\s+".+"\s+does not exist/i.test(message);
}

async function runSeedWithRetry(): Promise<void> {
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      // Fast path: check existing schema first (no DDL needed when tables already exist,
      // which also avoids permission denied errors on restricted runtime DB users).
      let existingDemo: { matchId: string; simulatorRunning: boolean } | undefined;
      try {
        [existingDemo] = await db
          .select({
            matchId: matchState.matchId,
            simulatorRunning: matchState.simulatorRunning,
          })
          .from(matchState)
          .where(eq(matchState.matchId, 'demo'))
          .limit(1);
      } catch (lookupErr) {
        if (isUndefinedTableError(lookupErr)) {
          await ensureDatabaseSchema();
        } else {
          throw lookupErr;
        }
      }

      if (existingDemo) {
        if (!existingDemo.simulatorRunning) {
          await db
            .update(matchState)
            .set({ simulatorRunning: true })
            .where(eq(matchState.matchId, 'demo'));
        }
        seededOnce = true;
        return;
      }

      // 1. Teams (batched)
      await db
        .insert(teams)
        .values(SEED_TEAMS)
        .onConflictDoNothing({ target: teams.id });

      // 2. Players (batched)
      const allPlayers = Object.entries(TEAM_ROSTERS).flatMap(([teamId, roster]) =>
        roster.map((p, i) => ({
          id: `${teamId}_p${i + 1}`,
          teamId,
          name: p.name,
          role: p.role,
          battingStyle: p.bat,
          bowlingStyle: p.bowl,
          battingOrder: i + 1,
        })),
      );
      await db
        .insert(players)
        .values(allPlayers)
        .onConflictDoNothing({ target: players.id });

      const now = Date.now();

      // 3. Permanent Live Demo Match (`demo`)
      await db
        .insert(matches)
        .values({
          id: 'demo',
          title: 'India Blues vs Aussie Thunder',
          series: 'Krikbuzz Champions T20 Series',
          format: 'T20',
          venue: 'Wankhede Arena, Mumbai',
          teamAId: 'ind',
          teamBId: 'aus',
          oversLimit: 20,
          status: 'LIVE',
          scheduledAt: new Date(now - 10 * 60 * 1000),
          tossWinnerId: 'ind',
          tossDecision: 'BAT',
          isDemo: true,
        })
        .onConflictDoNothing({ target: matches.id });

      await db
        .insert(innings)
        .values([
          {
            matchId: 'demo',
            inningsNumber: 1,
            battingTeamId: 'ind',
            bowlingTeamId: 'aus',
            status: 'IN_PROGRESS',
          },
          {
            matchId: 'demo',
            inningsNumber: 2,
            battingTeamId: 'aus',
            bowlingTeamId: 'ind',
            status: 'NOT_STARTED',
          },
        ])
        .onConflictDoNothing();

      await db
        .insert(matchState)
        .values({
          matchId: 'demo',
          currentInnings: 1,
          lastSeq: 0,
          strikerId: 'ind_p1',
          nonStrikerId: 'ind_p2',
          currentBowlerId: 'aus_p8',
          simulatorRunning: true,
          simulatorPaused: false,
          simSeed: 42079,
        })
        .onConflictDoNothing({ target: matchState.matchId });

  // 4. Upcoming Matches
  await db
    .insert(matches)
    .values([
      {
        id: 'eng-rsa-t20',
        title: 'London Royals vs Cape Proteas',
        series: 'Global Super T20 Cup',
        format: 'T20',
        venue: "Lord's Ground, London",
        teamAId: 'eng',
        teamBId: 'rsa',
        oversLimit: 20,
        status: 'UPCOMING',
        scheduledAt: new Date(now + 2 * 60 * 60 * 1000),
        isDemo: false,
      },
      {
        id: 'nzl-pak-odi',
        title: 'Auckland Blackcaps vs Lahore Falcons',
        series: 'Southern Hemisphere ODI Trophy',
        format: 'ODI',
        venue: 'Eden Park, Auckland',
        teamAId: 'nzl',
        teamBId: 'pak',
        oversLimit: 50,
        status: 'UPCOMING',
        scheduledAt: new Date(now + 26 * 60 * 60 * 1000),
        isDemo: false,
      },
    ])
    .onConflictDoNothing({ target: matches.id });

  // 5. Completed Recent Result Match
  await db
    .insert(matches)
    .values({
      id: 'ind-eng-recap',
      title: 'India Blues vs London Royals',
      series: 'Krikbuzz Champions T20 Series',
      format: 'T20',
      venue: 'M. Chinnaswamy Stadium, Bengaluru',
      teamAId: 'ind',
      teamBId: 'eng',
      oversLimit: 20,
      status: 'COMPLETED',
      scheduledAt: new Date(now - 24 * 60 * 60 * 1000),
      tossWinnerId: 'eng',
      tossDecision: 'BOWL',
      winnerTeamId: 'ind',
      resultSummary: 'India Blues won by 14 runs',
      isDemo: false,
    })
    .onConflictDoNothing({ target: matches.id });

  await db
    .insert(innings)
    .values([
      {
        matchId: 'ind-eng-recap',
        inningsNumber: 1,
        battingTeamId: 'ind',
        bowlingTeamId: 'eng',
        runs: 186,
        wickets: 5,
        legalBalls: 120,
        extras: 9,
        wides: 6,
        noBalls: 3,
        status: 'COMPLETED',
      },
      {
        matchId: 'ind-eng-recap',
        inningsNumber: 2,
        battingTeamId: 'eng',
        bowlingTeamId: 'ind',
        runs: 172,
        wickets: 8,
        legalBalls: 120,
        extras: 7,
        wides: 5,
        noBalls: 2,
        target: 187,
        status: 'COMPLETED',
      },
    ])
    .onConflictDoNothing();

      seededOnce = true;
      return;
    } catch (err) {
      if (!isTransientDbError(err) || attempt === maxAttempts) {
        throw err;
      }
      const delayMs = attempt * 600;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

export async function ensureSeedData(): Promise<void> {
  if (seededOnce) return;
  if (!seedInFlight) {
    seedInFlight = runSeedWithRetry().finally(() => {
      seedInFlight = null;
    });
  }
  await seedInFlight;
}
