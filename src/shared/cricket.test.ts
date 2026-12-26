import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEventCode,
  calculateEconomy,
  calculateRunRate,
  computeNextBallPosition,
  computeScorecard,
  formatOvers,
  getBucketForRuns,
  moderateMessageConservative,
  nextSeededDelivery,
  scorePrediction,
  type BallEventDTO,
  type PlayerInfo,
} from './cricket';

test('formatOvers uses legal ball counts, not decimal arithmetic', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(1), '0.1');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(13), '2.1');
  assert.equal(formatOvers(120), '20.0');
});

test('calculateRunRate and calculateEconomy handle zero and fractional overs', () => {
  assert.equal(calculateRunRate(0, 0), '0.00');
  assert.equal(calculateRunRate(12, 6), '12.00');
  assert.equal(calculateRunRate(9, 3), '18.00');
  assert.equal(calculateEconomy(15, 12), '7.50');
  assert.equal(calculateEconomy(10, 0), '0.00');
});

test('computeNextBallPosition excludes wides and no-balls from legal count', () => {
  const wide = computeNextBallPosition(5, false);
  assert.equal(wide.overNumber, 1);
  assert.equal(wide.legalBallsAfter, 5);
  assert.equal(wide.overCompleted, false);

  const legal6 = computeNextBallPosition(5, true);
  assert.equal(legal6.overNumber, 1);
  assert.equal(legal6.ballInOver, 6);
  assert.equal(legal6.legalBallsAfter, 6);
  assert.equal(legal6.overCompleted, true);

  const nextOverBall1 = computeNextBallPosition(6, true);
  assert.equal(nextOverBall1.overNumber, 2);
  assert.equal(nextOverBall1.ballInOver, 1);
  assert.equal(nextOverBall1.legalBallsAfter, 7);
});

test('prediction buckets and scoring award 10 / 3 / 0 points correctly', () => {
  assert.equal(getBucketForRuns(0), '0-5');
  assert.equal(getBucketForRuns(5), '0-5');
  assert.equal(getBucketForRuns(6), '6-10');
  assert.equal(getBucketForRuns(10), '6-10');
  assert.equal(getBucketForRuns(11), '11+');
  assert.equal(getBucketForRuns(24), '11+');

  assert.deepEqual(scorePrediction('6-10', 8), {
    actualBucket: '6-10',
    points: 10,
    outcome: 'EXACT',
  });
  assert.deepEqual(scorePrediction('0-5', 7), {
    actualBucket: '6-10',
    points: 3,
    outcome: 'ADJACENT',
  });
  assert.deepEqual(scorePrediction('11+', 9), {
    actualBucket: '6-10',
    points: 3,
    outcome: 'ADJACENT',
  });
  assert.deepEqual(scorePrediction('0-5', 14), {
    actualBucket: '11+',
    points: 0,
    outcome: 'MISS',
  });
  assert.deepEqual(scorePrediction('11+', 2), {
    actualBucket: '0-5',
    points: 0,
    outcome: 'MISS',
  });
});

test('computeScorecard calculates batter, bowler, extras, and fall of wickets accurately', () => {
  const players = new Map<string, PlayerInfo>([
    ['b1', { id: 'b1', teamId: 't1', name: 'Aarav Sharma', role: 'BATTER', battingStyle: 'RHB', bowlingStyle: 'None', battingOrder: 1 }],
    ['b2', { id: 'b2', teamId: 't1', name: 'Kabir Mehta', role: 'BATTER', battingStyle: 'LHB', bowlingStyle: 'None', battingOrder: 2 }],
    ['bw1', { id: 'bw1', teamId: 't2', name: 'Liam Brooks', role: 'BOWLER', battingStyle: 'RHB', bowlingStyle: 'RF', battingOrder: 8 }],
  ]);

  const balls: BallEventDTO[] = [
    {
      matchId: 'demo', seq: 1, inningsNumber: 1, overNumber: 1, ballInOver: 1, legalBallsAfter: 1,
      batterId: 'b1', nonStrikerId: 'b2', bowlerId: 'bw1',
      runsBatter: 4, runsExtras: 0, totalRuns: 4, extraType: null, isLegal: true,
      isWicket: false, wicketType: null, dismissedPlayerId: null, isFour: true, isSix: false,
      eventCode: '4', commentary: 'Four', createdAt: new Date().toISOString(),
    },
    {
      matchId: 'demo', seq: 2, inningsNumber: 1, overNumber: 1, ballInOver: 1, legalBallsAfter: 1,
      batterId: 'b1', nonStrikerId: 'b2', bowlerId: 'bw1',
      runsBatter: 0, runsExtras: 1, totalRuns: 1, extraType: 'WIDE', isLegal: false,
      isWicket: false, wicketType: null, dismissedPlayerId: null, isFour: false, isSix: false,
      eventCode: 'WD', commentary: 'Wide', createdAt: new Date().toISOString(),
    },
    {
      matchId: 'demo', seq: 3, inningsNumber: 1, overNumber: 1, ballInOver: 2, legalBallsAfter: 2,
      batterId: 'b1', nonStrikerId: 'b2', bowlerId: 'bw1',
      runsBatter: 0, runsExtras: 0, totalRuns: 0, extraType: null, isLegal: true,
      isWicket: true, wicketType: 'BOWLED', dismissedPlayerId: 'b1', isFour: false, isSix: false,
      eventCode: 'W', commentary: 'Wicket', createdAt: new Date().toISOString(),
    },
  ];

  const card = computeScorecard(
    {
      inningsNumber: 1, battingTeamId: 't1', bowlingTeamId: 't2',
      runs: 5, wickets: 1, legalBalls: 2, extras: 1, wides: 1, noBalls: 0,
      target: null, status: 'IN_PROGRESS',
    },
    balls,
    players,
  );

  const b1 = card.batters.find((b) => b.playerId === 'b1')!;
  assert.equal(b1.runs, 4);
  assert.equal(b1.ballsFaced, 2); // wide ignored
  assert.equal(b1.fours, 1);
  assert.equal(b1.isOut, true);
  assert.equal(b1.dismissalText, 'bowled b Brooks');

  const bw1 = card.bowlers[0];
  assert.equal(bw1.legalBalls, 2);
  assert.equal(bw1.overs, '0.2');
  assert.equal(bw1.runsConceded, 5);
  assert.equal(bw1.wides, 1);
  assert.equal(bw1.wickets, 1);

  assert.equal(card.fallOfWickets.length, 1);
  assert.equal(card.fallOfWickets[0].runs, 5);
  assert.equal(card.overSummaries[0].runs, 5);
});

test('nextSeededDelivery is deterministic and obeys cricket extra and INT4 invariants', () => {
  const d1 = nextSeededDelivery(42079, 0, 20, 0);
  const d2 = nextSeededDelivery(42079, 0, 20, 0);
  assert.deepEqual(d1, d2);
  assert.equal(d1.totalRuns, d1.runsBatter + d1.runsExtras);
  assert.equal(buildEventCode(0, 'WIDE', false), 'WD');
  assert.equal(buildEventCode(4, null, false), '4');
  assert.equal(buildEventCode(0, null, true), 'W');

  let seed = 42079;
  for (let i = 0; i < 200; i++) {
    const step = nextSeededDelivery(seed, i % 120, 20, 0);
    assert.ok(step.nextSeed >= 0 && step.nextSeed <= 2147483647, `seed out of INT4 range: ${step.nextSeed}`);
    seed = step.nextSeed;
  }
});

test('moderateMessageConservative allows normal cricket banter and blocks abuse', () => {
  assert.equal(moderateMessageConservative('What a cracking cover drive!').allowed, true);
  assert.equal(moderateMessageConservative('You are a fucking idiot').allowed, false);
  assert.equal(moderateMessageConservative('   ').allowed, false);
  assert.equal(moderateMessageConservative('go die you loser').allowed, false);
});
