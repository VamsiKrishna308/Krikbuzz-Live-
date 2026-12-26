import WebSocket from 'ws';

const BASE_WS_URL = (process.env['TEST_WS_URL'] || 'ws://localhost:3000').replace(/\/+$/, '');
const MATCH_ID = process.env['TEST_MATCH_ID'] || 'demo';
const CLIENT_COUNT = Number(process.env['TEST_CLIENTS'] || 50);
const WAIT_MS = Number(process.env['TEST_WAIT_MS'] || 8000);

interface ClientStats {
  id: number;
  connected: boolean;
  replayedSeqs: number[];
  liveBalls: Array<{ seq: number; receivedAt: number }>;
  duplicates: number;
  outOfOrder: boolean;
  error?: string;
}

async function run() {
  // Fetch current seq so clients connect near live edge (plus 5 clients test replay from seq - 5)
  const httpBase = BASE_WS_URL.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:');
  const detailRes = await fetch(`${httpBase}/api/matches/${encodeURIComponent(MATCH_ID)}`);
  const detail = (await detailRes.json()) as { state?: { lastSeq?: number } };
  const currentSeq = detail.state?.lastSeq ?? 0;

  console.log(
    `Launching ${CLIENT_COUNT} WebSocket clients on ${BASE_WS_URL}/ws?matchId=${MATCH_ID} (current seq=${currentSeq})`,
  );

  const stats: ClientStats[] = [];
  const sockets: WebSocket[] = [];

  await Promise.all(
    Array.from({ length: CLIENT_COUNT }, (_, i) => {
      return new Promise<void>((resolve) => {
        const since = i < 5 ? Math.max(0, currentSeq - 5) : currentSeq;
        const st: ClientStats = {
          id: i,
          connected: false,
          replayedSeqs: [],
          liveBalls: [],
          duplicates: 0,
          outOfOrder: false,
        };
        stats.push(st);
        const seen = new Set<number>();
        let lastSeq = 0;

        const ws = new WebSocket(`${BASE_WS_URL}/ws?matchId=${encodeURIComponent(MATCH_ID)}&since=${since}`);
        sockets.push(ws);

        const openTimer = setTimeout(() => resolve(), 3000);
        ws.on('open', () => {
          st.connected = true;
          clearTimeout(openTimer);
          resolve();
        });
        ws.on('error', (err) => {
          st.error = err.message;
          clearTimeout(openTimer);
          resolve();
        });
        ws.on('message', (raw) => {
          const now = Date.now();
          try {
            const msg = JSON.parse(String(raw)) as { type?: string; seq?: number; replay?: boolean };
            if (msg.type === 'ball' && typeof msg.seq === 'number') {
              if (seen.has(msg.seq)) {
                st.duplicates += 1;
                return;
              }
              seen.add(msg.seq);
              if (msg.seq <= lastSeq) {
                st.outOfOrder = true;
              }
              lastSeq = msg.seq;
              if (msg.replay) {
                st.replayedSeqs.push(msg.seq);
              } else {
                st.liveBalls.push({ seq: msg.seq, receivedAt: now });
              }
            }
          } catch {
            // ignore malformed
          }
        });
      });
    }),
  );

  const connectedCount = stats.filter((s) => s.connected).length;
  console.log(`Connected: ${connectedCount}/${CLIENT_COUNT}. Waiting ${WAIT_MS}ms for live balls...`);

  await new Promise((r) => setTimeout(r, WAIT_MS));

  for (const ws of sockets) {
    try {
      ws.close();
    } catch {
      // ignore
    }
  }

  // Analyze fan-out spread per live seq across all connected clients
  const seqTimes = new Map<number, number[]>();
  for (const s of stats) {
    for (const b of s.liveBalls) {
      const list = seqTimes.get(b.seq) ?? [];
      list.push(b.receivedAt);
      seqTimes.set(b.seq, list);
    }
  }

  let maxSpreadMs = 0;
  let fullDeliverySeqs = 0;
  for (const [seq, times] of seqTimes.entries()) {
    times.sort((a, b) => a - b);
    const spread = times[times.length - 1] - times[0];
    if (spread > maxSpreadMs) maxSpreadMs = spread;
    if (times.length === connectedCount) fullDeliverySeqs += 1;
    console.log(
      `  seq=${seq}: delivered to ${times.length}/${connectedCount} clients | fan-out spread=${spread}ms`,
    );
  }

  const totalDuplicates = stats.reduce((sum, s) => sum + s.duplicates, 0);
  const outOfOrderCount = stats.filter((s) => s.outOfOrder).length;
  const replayOkCount = stats.slice(0, 5).filter((s) => s.replayedSeqs.length > 0 || currentSeq === 0).length;

  console.log('\nSummary:');
  console.log(`  Connected clients: ${connectedCount}/${CLIENT_COUNT}`);
  console.log(`  Live seqs delivered to 100% of clients: ${fullDeliverySeqs}/${seqTimes.size}`);
  console.log(`  Max fan-out spread: ${maxSpreadMs}ms (target < 1000ms)`);
  console.log(`  Duplicates: ${totalDuplicates}`);
  console.log(`  Out-of-order clients: ${outOfOrderCount}`);
  console.log(`  Replay clients receiving missed balls: ${replayOkCount}/5`);

  const passed =
    connectedCount === CLIENT_COUNT &&
    totalDuplicates === 0 &&
    outOfOrderCount === 0 &&
    seqTimes.size > 0 &&
    fullDeliverySeqs === seqTimes.size &&
    maxSpreadMs < 1000 &&
    replayOkCount === 5;

  if (!passed) {
    process.exit(1);
  }
  console.log('PASS: 50-client real-time WebSocket fan-out & replay test passed!');
}

run().catch((err) => {
  console.error('WS LOAD TEST FAILED:', err);
  process.exit(1);
});
