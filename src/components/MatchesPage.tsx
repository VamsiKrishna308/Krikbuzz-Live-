import React, { useState } from 'react';
import { Calendar, MapPin, ArrowRight } from 'lucide-react';
import type { AppRoute, MatchSummaryDTO } from '../types';
import { LiveIndicatorText, TeamBadge } from './ui';

interface MatchesPageProps {
  matches: MatchSummaryDTO[];
  loading: boolean;
  onNavigate: (route: AppRoute) => void;
}

export function MatchesPage({ matches, loading, onNavigate }: MatchesPageProps) {
  const [filter, setFilter] = useState<'ALL' | 'LIVE' | 'UPCOMING' | 'COMPLETED'>('ALL');

  const filtered = matches.filter((m) => {
    if (filter === 'ALL') return true;
    if (filter === 'LIVE') return m.status === 'LIVE' || m.status === 'PAUSED';
    return m.status === filter;
  });

  const tabs: Array<{ key: typeof filter; label: string }> = [
    { key: 'ALL', label: `All (${matches.length})` },
    {
      key: 'LIVE',
      label: `Live (${matches.filter((m) => m.status === 'LIVE' || m.status === 'PAUSED').length})`,
    },
    {
      key: 'UPCOMING',
      label: `Upcoming (${matches.filter((m) => m.status === 'UPCOMING').length})`,
    },
    {
      key: 'COMPLETED',
      label: `Completed (${matches.filter((m) => m.status === 'COMPLETED').length})`,
    },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-white">Live Matches &amp; Fixtures</h1>
          <p className="text-sm text-slate-400 mt-1">
            Follow live ball-by-ball updates, upcoming series, and completed results.
          </p>
        </div>

        <div
          className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#0D1424] border border-slate-800 self-start sm:self-auto"
          role="tablist"
          aria-label="Filter matches by status"
        >
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={filter === tab.key}
              onClick={() => setFilter(tab.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === tab.key
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {loading && matches.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[1, 2, 3, 4].map((k) => (
            <div key={k} className="h-44 rounded-xl bg-[#0D1424] border border-slate-800 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl bg-[#0D1424] border border-slate-800 p-12 text-center">
          <p className="text-base font-medium text-white">No matches in this category</p>
          <p className="text-sm text-slate-400 mt-1">Try switching the filter to view all fixtures.</p>
          <button
            type="button"
            onClick={() => setFilter('ALL')}
            className="mt-4 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-white cursor-pointer"
          >
            Show All Matches
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filtered.map((m) => {
            const inn1 = m.innings.find((i) => i.inningsNumber === 1);
            const inn2 = m.innings.find((i) => i.inningsNumber === 2);
            return (
              <div
                key={m.id}
                className="rounded-xl bg-[#0D1424] border border-slate-800 hover:border-slate-700 transition-colors p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                    <div className="flex items-center gap-2 min-w-0">
                      <LiveIndicatorText status={m.status} />
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{m.series}</span>
                    </div>
                    <span className="shrink-0">{m.format} · {m.oversLimit} ov</span>
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <TeamBadge team={m.teamA} />
                        <span className="text-base font-semibold text-white truncate">
                          {m.teamA?.name ?? m.teamAId}
                        </span>
                      </div>
                      <span className="font-mono text-base font-bold text-white tabular-nums shrink-0">
                        {inn1 && inn1.status !== 'NOT_STARTED'
                          ? `${inn1.runs}/${inn1.wickets} (${inn1.overs})`
                          : '—'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <TeamBadge team={m.teamB} />
                        <span className="text-base font-semibold text-white truncate">
                          {m.teamB?.name ?? m.teamBId}
                        </span>
                      </div>
                      <span className="font-mono text-base font-bold text-slate-300 tabular-nums shrink-0">
                        {inn2 && inn2.status !== 'NOT_STARTED'
                          ? `${inn2.runs}/${inn2.wickets} (${inn2.overs})`
                          : '—'}
                      </span>
                    </div>
                  </div>

                  {m.resultSummary && (
                    <p className="text-sm font-medium text-emerald-400">{m.resultSummary}</p>
                  )}
                </div>

                <div className="pt-4 border-t border-slate-800/80 flex items-center justify-between gap-3 text-xs text-slate-400">
                  <div className="flex flex-wrap items-center gap-3 min-w-0">
                    <span className="inline-flex items-center gap-1 truncate">
                      <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      {m.venue}
                    </span>
                    <span className="inline-flex items-center gap-1 shrink-0">
                      <Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      {new Date(m.scheduledAt).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate({ name: 'match', matchId: m.id, tab: 'summary' })}
                    className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Open Match
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
