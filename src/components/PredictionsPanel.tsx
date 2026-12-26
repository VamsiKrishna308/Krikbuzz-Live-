import React, { useCallback, useEffect, useState } from 'react';
import { Lock, CheckCircle2, Clock } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import type { PredictionDTO, UserDTO } from '../types';

interface PredictionsPanelProps {
  matchId: string;
  currentInnings: number;
  legalBalls: number;
  oversLimit: number;
  matchStatus: string;
  user: UserDTO | null;
  onOpenAuth: () => void;
  refreshSignal?: number;
}

const BUCKETS: Array<{ value: '0-5' | '6-10' | '11+'; label: string; desc: string }> = [
  { value: '0-5', label: '0–5 runs', desc: 'Quiet over or wickets' },
  { value: '6-10', label: '6–10 runs', desc: 'Steady scoring over' },
  { value: '11+', label: '11+ runs', desc: 'Big boundary over' },
];

export function PredictionsPanel({
  matchId,
  currentInnings,
  legalBalls,
  oversLimit,
  matchStatus,
  user,
  onOpenAuth,
  refreshSignal = 0,
}: PredictionsPanelProps) {
  const [predictions, setPredictions] = useState<PredictionDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedBucket, setSelectedBucket] = useState<'0-5' | '6-10' | '11+'>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );

  // Target the next unstarted over
  const currentOverNum = Math.floor(legalBalls / 6) + 1;
  const ballsInCurrentOver = legalBalls % 6;
  const targetOver = ballsInCurrentOver === 0 ? currentOverNum : currentOverNum + 1;
  const canPredict = matchStatus !== 'COMPLETED' && targetOver <= oversLimit;

  const existingForTarget = predictions.find(
    (p) => p.inningsNumber === currentInnings && p.overNumber === targetOver,
  );

  const loadPredictions = useCallback(async () => {
    if (!user) {
      setPredictions([]);
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch<{ predictions: PredictionDTO[] }>(
        `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      );
      setPredictions(data.predictions);
    } catch {
      // ignore transient errors
    } finally {
      setLoading(false);
    }
  }, [matchId, user]);

  useEffect(() => {
    void loadPredictions();
  }, [loadPredictions, refreshSignal]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    if (!canPredict || existingForTarget) return;

    setSubmitting(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
        method: 'POST',
        body: JSON.stringify({
          innings: currentInnings,
          over: targetOver,
          bucket: selectedBucket,
        }),
      });
      setFeedback({
        type: 'success',
        text: `Prediction locked: ${selectedBucket} runs for Innings ${currentInnings}, Over ${targetOver}.`,
      });
      await loadPredictions();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to submit prediction.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const totalPoints = predictions.reduce((sum, p) => sum + (p.score?.points ?? 0), 0);

  return (
    <div className="space-y-6">
      {/* Prediction Card */}
      <div className="rounded-xl bg-[#0D1424] border border-slate-800 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-xl font-bold text-white">
              Predict Over {targetOver} Runs
            </h3>
            <p className="text-sm text-slate-400 mt-0.5">
              Innings {currentInnings} · Exact match: 10 pts · Adjacent bucket: 3 pts · Miss: 0 pts
            </p>
          </div>
          {user && (
            <div className="text-left sm:text-right">
              <p className="text-xs text-slate-400">Your match points</p>
              <p className="font-mono text-2xl font-bold text-emerald-400 tabular-nums">
                {totalPoints}
              </p>
            </div>
          )}
        </div>

        {!user ? (
          <div className="rounded-lg bg-[#070B14] border border-slate-800 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <p className="text-sm text-slate-300">
              Sign in to submit your prediction before Over {targetOver} begins and earn leaderboard points.
            </p>
            <button
              type="button"
              onClick={onOpenAuth}
              className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In to Predict
            </button>
          </div>
        ) : !canPredict ? (
          <div className="rounded-lg bg-[#070B14] border border-slate-800 p-4 text-sm text-slate-400">
            Predictions are closed because this innings or match has completed.
          </div>
        ) : existingForTarget ? (
          <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/35 p-4 flex items-center gap-3 text-sm text-emerald-200">
            <Lock className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span>
              Your prediction of <strong className="font-mono">{existingForTarget.bucket} runs</strong> for
              Innings {currentInnings}, Over {targetOver} is locked. Points are scored automatically once the over completes.
            </span>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" role="radiogroup" aria-label="Select run bucket">
              {BUCKETS.map((b) => {
                const active = selectedBucket === b.value;
                return (
                  <button
                    key={b.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setSelectedBucket(b.value)}
                    className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-500/15 border-emerald-400 text-white'
                        : 'bg-[#070B14] border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <p className="font-mono text-lg font-bold tabular-nums">{b.label}</p>
                    <p className="text-xs text-slate-400 mt-1">{b.desc}</p>
                  </button>
                );
              })}
            </div>

            {feedback && (
              <div
                role="status"
                className={`rounded-lg px-3.5 py-2.5 text-xs border ${
                  feedback.type === 'success'
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/40 text-rose-300'
                }`}
              >
                {feedback.text}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-400 inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                Current over status: {currentOverNum}.{ballsInCurrentOver} bowled · Locks at start of Over {targetOver}
              </p>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {submitting ? 'Locking...' : `Lock ${selectedBucket} Prediction`}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Prediction History */}
      <div className="rounded-xl bg-[#0D1424] border border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800">
          <h4 className="font-display text-base font-bold text-white">Your Prediction History</h4>
        </div>

        {loading && predictions.length === 0 ? (
          <div className="p-6 text-sm text-slate-400">Loading predictions...</div>
        ) : predictions.length === 0 ? (
          <div className="p-6 text-sm text-slate-400">
            {user
              ? 'No predictions submitted for this match yet.'
              : 'Sign in to view your prediction history.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#070B14] text-xs text-slate-400">
                <tr>
                  <th className="text-left font-medium px-5 py-3">Innings / Over</th>
                  <th className="text-left font-medium px-5 py-3">Predicted</th>
                  <th className="text-left font-medium px-5 py-3">Actual</th>
                  <th className="text-left font-medium px-5 py-3">Status</th>
                  <th className="text-right font-medium px-5 py-3">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {predictions.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-800/30">
                    <td className="px-5 py-3 font-mono tabular-nums text-slate-200">
                      Inn {p.inningsNumber} · Ov {p.overNumber}
                    </td>
                    <td className="px-5 py-3 font-mono tabular-nums text-white font-semibold">
                      {p.bucket}
                    </td>
                    <td className="px-5 py-3 font-mono tabular-nums text-slate-300">
                      {p.score ? `${p.score.actualRuns} (${p.score.actualBucket})` : 'Pending'}
                    </td>
                    <td className="px-5 py-3 text-xs">
                      {p.score ? (
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            p.score.outcome === 'EXACT'
                              ? 'text-emerald-400'
                              : p.score.outcome === 'ADJACENT'
                                ? 'text-amber-400'
                                : 'text-slate-400'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          {p.score.outcome === 'EXACT'
                            ? 'Exact'
                            : p.score.outcome === 'ADJACENT'
                              ? 'Adjacent'
                              : 'Missed'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-sky-400 font-medium">
                          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                          Locked
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right font-mono font-bold tabular-nums text-emerald-400">
                      {p.score ? `+${p.score.points}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
