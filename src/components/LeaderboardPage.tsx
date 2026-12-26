import React, { useState } from 'react';
import type { MatchSummaryDTO } from '../types';
import { LeaderboardPanel } from './LeaderboardPanel';

export function LeaderboardPage({ matches }: { matches: MatchSummaryDTO[] }) {
  const [scope, setScope] = useState<string>('ALL');

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-white">Leaderboard</h1>
          <p className="text-sm text-slate-400 mt-1">
            Live rankings calculated from verified prediction scores in PostgreSQL.
          </p>
        </div>

        <select
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          aria-label="Filter leaderboard by match"
          className="px-3.5 py-2.5 rounded-lg bg-[#0D1424] border border-slate-700 text-sm text-white"
        >
          <option value="ALL">Overall Leaderboard</option>
          {matches.map((m) => (
            <option key={m.id} value={m.id}>
              {m.title}
            </option>
          ))}
        </select>
      </div>

      <LeaderboardPanel
        matchId={scope === 'ALL' ? undefined : scope}
        title={scope === 'ALL' ? 'Overall Predictor Rankings' : 'Match Predictor Rankings'}
      />
    </div>
  );
}
