import assert from 'node:assert/strict';

const BASE_URL = (process.env['TEST_BASE_URL'] || 'http://localhost:3000').replace(/\/+$/, '');

interface JsonResponse {
  status: number;
  body: Record<string, unknown>;
}

async function req(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<JsonResponse> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'krikbuzz-live',
  };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    body = { raw: text };
  }
  return { status: res.status, body };
}

async function main() {
  console.log(`Running KRIKBUZZ LIVE API contract tests against ${BASE_URL}`);

  // 1. Health contract
  const health = await req('/api/health');
  assert.equal(health.status, 200, 'GET /api/health must return 200');
  assert.equal(health.body.status, 'ok', 'health.status must be "ok"');
  console.log('PASS: GET /api/health');

  // 2. Match list & detail contract
  const matchesRes = await req('/api/matches');
  assert.equal(matchesRes.status, 200, 'GET /api/matches must return 200');
  const matchesList = matchesRes.body.matches as Array<{ id: string }>;
  assert.ok(Array.isArray(matchesList) && matchesList.some((m) => m.id === 'demo'), 'demo match must exist');
  console.log('PASS: GET /api/matches');

  const detail = await req('/api/matches/demo');
  assert.equal(detail.status, 200, 'GET /api/matches/demo must return 200');
  assert.ok(detail.body.match && detail.body.state && Array.isArray(detail.body.balls), 'detail shape must be complete');
  console.log('PASS: GET /api/matches/demo');

  // 3. Balls replay contract
  const ballsRes = await req('/api/matches/demo/balls?since=0');
  assert.equal(ballsRes.status, 200, 'GET /api/matches/demo/balls must return 200');
  const balls = ballsRes.body.balls as Array<{ seq: number }>;
  assert.ok(Array.isArray(balls), 'balls must be an array');
  for (let i = 1; i < balls.length; i++) {
    assert.ok(balls[i].seq > balls[i - 1].seq, 'balls must be strictly ascending by seq');
  }
  console.log(`PASS: GET /api/matches/demo/balls?since=0 (${balls.length} sequenced deliveries)`);

  // 4. Auth signup -> FAN role enforced (never trusts frontend role: "ADMIN")
  const testEmail = `contract_${Date.now()}@krikbuzz.test`;
  const signup = await req('/api/auth/signup', {
    method: 'POST',
    body: {
      name: 'Contract Runner',
      email: testEmail,
      password: 'TestPassword123!',
      role: 'ADMIN',
    },
  });
  assert.equal(signup.status, 201, 'POST /api/auth/signup must return 201');
  const token = String(signup.body.token || '');
  const user = signup.body.user as { role: string };
  assert.ok(token.length > 10, 'signup must return a token');
  assert.equal(user.role, 'FAN', 'signup must ignore client-supplied role and enforce FAN');
  console.log('PASS: POST /api/auth/signup enforces FAN role');

  // 5. FAN blocked from admin endpoints (403)
  const simDenied = await req('/api/matches/demo/simulate', {
    method: 'POST',
    token,
    body: { action: 'pause' },
  });
  assert.equal(simDenied.status, 403, 'FAN must receive 403 on /simulate');
  const adminDenied = await req('/api/admin/overview', { token });
  assert.equal(adminDenied.status, 403, 'FAN must receive 403 on /api/admin/overview');
  console.log('PASS: Server-side RBAC blocks FAN with 403');

  // 6. Predictions: create future over -> duplicate rejected (409)
  const state = detail.body.state as { currentInnings: number };
  const inningsList = detail.body.innings as Array<{ inningsNumber: number; legalBalls: number }>;
  const currInn = inningsList.find((i) => i.inningsNumber === state.currentInnings) ?? inningsList[0];
  const nextOpenOver = Math.min(20, Math.floor((currInn?.legalBalls ?? 0) / 6) + 2);
  if (nextOpenOver <= 20) {
    const p1 = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token,
      body: { innings: state.currentInnings, over: nextOpenOver, bucket: '6-10' },
    });
    assert.equal(p1.status, 201, `first prediction for over ${nextOpenOver} must return 201 (got ${p1.status})`);
    const pDup = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token,
      body: { innings: state.currentInnings, over: nextOpenOver, bucket: '11+' },
    });
    assert.equal(pDup.status, 409, 'duplicate prediction for same over must return 409');
    console.log(`PASS: Predictions created (201) & duplicate blocked (409) for over ${nextOpenOver}`);
  }

  // 7. Fan chat: AI/conservative moderation blocks abuse (422) & rate limit returns 429
  const abusive = await req('/api/matches/demo/chat', {
    method: 'POST',
    token,
    body: { text: 'you are a fucking idiot loser go die' },
  });
  assert.equal(abusive.status, 422, `abusive chat message must return 422 (got ${abusive.status})`);
  console.log('PASS: Chat moderation rejects abuse with HTTP 422');

  const burstResponses = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      req('/api/matches/demo/chat', {
        method: 'POST',
        token,
        body: { text: `Great bowling spell #${i + 1}!` },
      }),
    ),
  );
  const statuses = burstResponses.map((r) => r.status);
  const hitRateLimit = statuses.includes(429);
  assert.ok(hitRateLimit, `sending 6 concurrent chat messages must trigger HTTP 429 (got ${statuses.join(',')})`);
  console.log(`PASS: Chat rate limiter enforces 5 msgs / 10s with HTTP 429 (${statuses.join(', ')})`);

  // 8. Ask the Match AI: grounded answer + out-of-scope refusal
  const askScore = await req('/api/matches/demo/ask', {
    method: 'POST',
    body: { question: 'What is the current score?' },
  });
  assert.equal(askScore.status, 200, 'POST /api/matches/demo/ask must return 200');
  assert.ok(typeof askScore.body.answer === 'string' && askScore.body.answer.length > 5, 'answer must be non-empty');
  console.log(`PASS: Ask the Match grounded (${askScore.body.source}): "${askScore.body.answer}"`);

  const askRefuse = await req('/api/matches/demo/ask', {
    method: 'POST',
    body: { question: 'What is the bitcoin price and weather forecast?' },
  });
  assert.equal(askRefuse.status, 200, 'out-of-scope ask must return 200');
  assert.match(
    String(askRefuse.body.answer || '').toLowerCase(),
    /not available|cannot|only answer/,
    'out-of-scope question must explicitly refuse unsupported info',
  );
  console.log(`PASS: Ask the Match refuses out-of-scope (${askRefuse.body.source})`);

  // 9. G2: AI Innings summary endpoint (3 highlights)
  const summaryRes = await req('/api/matches/demo/summary?live=1');
  assert.equal(summaryRes.status, 200, 'GET /api/matches/demo/summary?live=1 must return 200');
  const summaries = summaryRes.body.summaries as Array<{ highlights: string[]; source: string }>;
  assert.ok(Array.isArray(summaries), 'summaries must be an array');
  if (summaries.length > 0) {
    assert.equal(summaries[0].highlights.length, 3, 'innings summary must contain exactly 3 highlights');
    console.log(`PASS: G2 Innings summary returned 3 highlights (${summaries[0].source})`);
  }

  // 10. Leaderboard contract
  const lb = await req('/api/leaderboard');
  assert.equal(lb.status, 200, 'GET /api/leaderboard must return 200');
  assert.ok(Array.isArray(lb.body.leaderboard), 'leaderboard must be an array');
  console.log('PASS: GET /api/leaderboard');

  console.log('\nALL CONTRACT TESTS PASSED!');
}

main().catch((err) => {
  console.error('CONTRACT TEST FAILED:', err);
  process.exit(1);
});
