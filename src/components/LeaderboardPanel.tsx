import React, { useCallback, useEffect, useState } from 'react';
import { Trophy } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { LeaderboardEntryDTO } from '../types';

interface LeaderboardPanelProps {
  matchId?: string;
  refreshSignal?: number;
  title?: string;
}

export function LeaderboardPanel({
  matchId,
  refreshSignal = 0,
  title = 'Prediction Leaderboard',
}: LeaderboardPanelProps) {
  const [entries, setEntries] = useState<LeaderboardEntryDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const url = matchId
        ? `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
        : '/api/leaderboard';
      const data = await apiFetch<{ leaderboard: LeaderboardEntryDTO[] }>(url);
      setEntries(data.leaderboard);
    } catch {
      setError('Failed to load leaderboard rankings.');
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  return (
    <div className="rounded-xl bg-[#0D1424] border border-slate-800 overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
        <h3 className="font-display text-lg font-bold text-white inline-flex items-center gap-2">
          <Trophy className="w-5 h-5 text-amber-400" aria-hidden="true" />
          {title}
        </h3>
        <button
          type="button"
          onClick={() => void load()}
          className="text-xs font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer"
        >
          Refresh
        </button>
      </div>

      {error ? (
        <div className="p-6 text-sm text-rose-300">{error}</div>
      ) : loading && entries.length === 0 ? (
        <div className="p-6 text-sm text-slate-400">Loading rankings...</div>
      ) : entries.length === 0 ? (
        <div className="p-8 text-center">
          <p className="text-sm font-medium text-white">No rankings yet</p>
          <p className="text-xs text-slate-400 mt-1">
            Rankings update automatically from the database when overs finish and fan predictions are scored.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-[#070B14] text-xs text-slate-400">
              <tr>
                <th className="text-left font-medium px-5 py-3">Rank</th>
                <th className="text-left font-medium px-5 py-3">Player</th>
                <th className="text-right font-medium px-5 py-3">Exact</th>
                <th className="text-right font-medium px-5 py-3">Total</th>
                <th className="text-right font-medium px-5 py-3">Accuracy</th>
                <th className="text-right font-medium px-5 py-3">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {entries.map((entry) => (
                <tr key={entry.userId} className="hover:bg-slate-800/30">
                  <td className="px-5 py-3.5 font-mono tabular-nums font-semibold text-slate-300">
                    #{entry.rank}
                  </td>
                  <td className="px-5 py-3.5 font-medium text-white">{entry.name}</td>
                  <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-300">
                    {entry.correctPredictions}
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-400">
                    {entry.totalPredictions}
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-300">
                    {entry.accuracyPct}%
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono font-bold tabular-nums text-emerald-400">
                    {entry.totalPoints}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
