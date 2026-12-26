import React, { useState } from 'react';
import type { MatchSummaryDTO } from '../types';
import { AskAIPanel } from './AskAIPanel';

export function AskAIPage({ matches }: { matches: MatchSummaryDTO[] }) {
  const [matchId, setMatchId] = useState(
    matches.find((m) => m.id === 'demo')?.id ?? matches[0]?.id ?? 'demo',
  );
  const active = matches.find((m) => m.id === matchId);

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-white">Ask the Match AI</h1>
          <p className="text-sm text-slate-400 mt-1">
            Ask natural-language questions about live scores, batters, run rates, wickets, and recent overs.
          </p>
        </div>

        {matches.length > 0 && (
          <select
            value={matchId}
            onChange={(e) => setMatchId(e.target.value)}
            aria-label="Select match for AI assistant"
            className="px-3.5 py-2.5 rounded-lg bg-[#0D1424] border border-slate-700 text-sm text-white"
          >
            {matches.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>
        )}
      </div>

      <AskAIPanel matchId={matchId} matchTitle={active?.title} />
    </div>
  );
}
