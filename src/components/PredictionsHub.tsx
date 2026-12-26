import React, { useState } from 'react';
import type { MatchSummaryDTO, UserDTO } from '../types';
import { PredictionsPanel } from './PredictionsPanel';

interface PredictionsHubProps {
  matches: MatchSummaryDTO[];
  user: UserDTO | null;
  onOpenAuth: () => void;
}

export function PredictionsHub({ matches, user, onOpenAuth }: PredictionsHubProps) {
  const selectable = matches.filter((m) => m.status !== 'COMPLETED');
  const [selectedMatchId, setSelectedMatchId] = useState(
    selectable.find((m) => m.id === 'demo')?.id ?? selectable[0]?.id ?? 'demo',
  );

  const active = matches.find((m) => m.id === selectedMatchId) ?? matches[0];
  const currentInn = active?.innings.find(
    (i) => i.inningsNumber === (active.state?.currentInnings ?? 1),
  );

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-white">Over Predictions</h1>
          <p className="text-sm text-slate-400 mt-1">
            Call the run total before each over starts. Exact hits earn 10 points, adjacent earn 3.
          </p>
        </div>

        {matches.length > 0 && (
          <select
            value={selectedMatchId}
            onChange={(e) => setSelectedMatchId(e.target.value)}
            aria-label="Select match for predictions"
            className="px-3.5 py-2.5 rounded-lg bg-[#0D1424] border border-slate-700 text-sm text-white"
          >
            {matches.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title} ({m.status})
              </option>
            ))}
          </select>
        )}
      </div>

      {active && (
        <PredictionsPanel
          matchId={active.id}
          currentInnings={active.state?.currentInnings ?? 1}
          legalBalls={currentInn?.legalBalls ?? 0}
          oversLimit={active.oversLimit}
          matchStatus={active.status}
          user={user}
          onOpenAuth={onOpenAuth}
        />
      )}
    </div>
  );
}
