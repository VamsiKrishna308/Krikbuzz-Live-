import React from 'react';
import { ArrowRight, Calendar, MapPin, Trophy } from 'lucide-react';
import type {
  AppRoute,
  CommentaryFeedDTO,
  LeaderboardEntryDTO,
  MatchSummaryDTO,
} from '../types';
import {
  BallOutcomeCell,
  LiveIndicatorText,
  SafeImage,
  TEAM_IMAGES,
  TeamBadge,
} from './ui';

interface HomePageProps {
  matches: MatchSummaryDTO[];
  leaderboard: LeaderboardEntryDTO[];
  latestCommentary: CommentaryFeedDTO[];
  loading: boolean;
  slowLoad?: boolean;
  error: string;
  onRetry: () => void;
  onNavigate: (route: AppRoute) => void;
}

export function HomePage({
  matches,
  leaderboard,
  latestCommentary,
  loading,
  slowLoad = false,
  error,
  onRetry,
  onNavigate,
}: HomePageProps) {
  const featured =
    matches.find((m) => m.id === 'demo') ??
    matches.find((m) => m.status === 'LIVE') ??
    matches[0] ??
    null;

  const liveMatches = matches.filter((m) => m.status === 'LIVE' || m.status === 'PAUSED');
  const upcomingMatches = matches.filter((m) => m.status === 'UPCOMING');
  const completedMatches = matches.filter((m) => m.status === 'COMPLETED');

  if (loading && matches.length === 0) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
        {slowLoad && (
          <div className="rounded-xl bg-[#0D1424] border border-slate-800 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-300">
              Waking up the live match server—first load can take a few seconds.
            </p>
            <button
              type="button"
              onClick={onRetry}
              className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium text-xs cursor-pointer"
            >
              Retry Now
            </button>
          </div>
        )}
        <div className="h-[340px] rounded-2xl bg-[#0D1424] border border-slate-800 animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {[1, 2, 3].map((k) => (
            <div key={k} className="h-44 rounded-xl bg-[#0D1424] border border-slate-800 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error && matches.length === 0) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="rounded-2xl bg-[#0D1424] border border-rose-500/40 p-8 text-center max-w-lg mx-auto">
          <h2 className="font-display text-xl font-bold text-white">Unable to load live matches</h2>
          <p className="text-sm text-slate-400 mt-2">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-5 px-5 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm cursor-pointer"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  const featuredCurrentInn = featured
    ? featured.innings.find((i) => i.inningsNumber === (featured.state?.currentInnings ?? 1)) ??
      featured.innings[0]
    : null;
  const featuredBattingTeam =
    featured && featuredCurrentInn
      ? featuredCurrentInn.battingTeamId === featured.teamA?.id
        ? featured.teamA
        : featured.teamB
      : featured?.teamA ?? null;
  const featuredBowlingTeam =
    featured && featuredCurrentInn
      ? featuredCurrentInn.bowlingTeamId === featured.teamA?.id
        ? featured.teamA
        : featured.teamB
      : featured?.teamB ?? null;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-12">
      {/* Featured Live Match Hero */}
      {featured && (
        <section
          aria-label="Featured live match"
          className="relative rounded-2xl overflow-hidden border border-slate-800/90 bg-[#0D1424]"
        >
          <div className="absolute inset-0">
            <SafeImage
              src={TEAM_IMAGES.stadiumHero}
              alt="Floodlit international cricket stadium at night"
              className="w-full h-full object-cover opacity-55"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#070B14]/95 via-[#070B14]/82 to-[#070B14]/45" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#070B14] via-transparent to-transparent" />
          </div>

          <div className="relative z-10 p-6 sm:p-10 lg:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-end">
            <div className="lg:col-span-8 space-y-5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                <LiveIndicatorText status={featured.status} />
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>{featured.series}</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>{featured.format}</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                  {featured.venue}
                </span>
              </div>

              <h1 className="font-display text-3xl sm:text-5xl font-extrabold text-white tracking-tight leading-tight">
                {featured.title}
              </h1>

              {/* Primary Live Score Strip */}
              <div className="flex flex-wrap items-center gap-8 pt-2">
                <div className="flex items-center gap-4">
                  <TeamBadge team={featuredBattingTeam} size="lg" />
                  <div>
                    <p className="text-xs font-medium text-slate-300">
                      {featuredBattingTeam?.name ?? 'Batting Team'}
                      {featuredCurrentInn
                        ? ` · Innings ${featuredCurrentInn.inningsNumber}`
                        : ''}
                    </p>
                    <div className="flex items-baseline gap-3">
                      <span className="font-mono text-4xl sm:text-5xl font-bold text-white tabular-nums">
                        {featuredCurrentInn
                          ? `${featuredCurrentInn.runs}/${featuredCurrentInn.wickets}`
                          : '0/0'}
                      </span>
                      <span className="font-mono text-lg text-slate-300 tabular-nums">
                        ({featuredCurrentInn?.overs ?? '0.0'} ov)
                      </span>
                    </div>
                  </div>
                </div>

                <div className="hidden sm:block h-12 w-px bg-slate-700/80" />

                <div className="flex items-center gap-6">
                  <div>
                    <p className="text-xs text-slate-400">Run Rate</p>
                    <p className="font-mono text-xl font-semibold text-emerald-400 tabular-nums">
                      {featuredCurrentInn?.runRate ?? '0.00'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">Bowling</p>
                    <p className="text-sm font-semibold text-white">
                      {featuredBowlingTeam?.shortName ?? 'BOWL'}
                    </p>
                  </div>
                  {featuredCurrentInn?.target && (
                    <div>
                      <p className="text-xs text-slate-400">Target</p>
                      <p className="font-mono text-xl font-semibold text-amber-400 tabular-nums">
                        {featuredCurrentInn.target}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="lg:col-span-4 flex flex-col sm:flex-row lg:flex-col gap-3 lg:items-end">
              <button
                type="button"
                onClick={() => onNavigate({ name: 'match', matchId: featured.id, tab: 'summary' })}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Match Centre
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onNavigate({ name: 'match', matchId: featured.id, tab: 'predictions' })
                }
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#0D1424]/90 hover:bg-slate-800 text-slate-100 border border-slate-700 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Predict Next Over
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Live Scorecards + Quick Action Grid */}
      <section aria-label="Live scorecards and upcoming fixtures" className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-xl sm:text-2xl font-bold text-white whitespace-nowrap">Live &amp; Featured</h2>
          <button
            type="button"
            onClick={() => onNavigate({ name: 'matches' })}
            className="text-sm font-medium text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            View all
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {liveMatches.map((m) => {
            const inn1 = m.innings.find((i) => i.inningsNumber === 1);
            const inn2 = m.innings.find((i) => i.inningsNumber === 2);
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onNavigate({ name: 'match', matchId: m.id, tab: 'summary' })}
                className="text-left rounded-xl bg-[#0D1424] border border-slate-800 hover:border-emerald-500/50 transition-colors overflow-hidden flex flex-col cursor-pointer group"
              >
                <div className="h-32 relative overflow-hidden">
                  <SafeImage
                    src={TEAM_IMAGES.battingAction}
                    alt={`${m.title} live cricket match`}
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300 opacity-75"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0D1424] via-[#0D1424]/45 to-transparent" />
                  <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-xs">
                    <LiveIndicatorText status={m.status} />
                    <span className="text-slate-300">{m.format} · {m.oversLimit} ov</span>
                  </div>
                </div>
                <div className="p-5 space-y-4 flex-1 flex flex-col justify-between">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <TeamBadge team={m.teamA} size="sm" />
                        <span className="text-sm font-semibold text-white truncate">
                          {m.teamA?.name ?? m.teamAId}
                        </span>
                      </div>
                      <span className="font-mono text-sm font-bold text-white tabular-nums">
                        {inn1 ? `${inn1.runs}/${inn1.wickets} (${inn1.overs})` : 'Yet to bat'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <TeamBadge team={m.teamB} size="sm" />
                        <span className="text-sm font-semibold text-white truncate">
                          {m.teamB?.name ?? m.teamBId}
                        </span>
                      </div>
                      <span className="font-mono text-sm font-bold text-slate-300 tabular-nums">
                        {inn2 && inn2.status !== 'NOT_STARTED'
                          ? `${inn2.runs}/${inn2.wickets} (${inn2.overs})`
                          : 'Yet to bat'}
                      </span>
                    </div>
                  </div>
                  <div className="text-xs text-slate-400 flex items-center justify-between pt-3 border-t border-slate-800/80">
                    <span className="truncate">{m.venue}</span>
                    <span className="text-emerald-400 font-medium shrink-0 ml-2">Match Centre</span>
                  </div>
                </div>
              </button>
            );
          })}

          {upcomingMatches.slice(0, 2).map((m, idx) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onNavigate({ name: 'match', matchId: m.id, tab: 'summary' })}
              className="text-left rounded-xl bg-[#0D1424] border border-slate-800 hover:border-slate-700 transition-colors overflow-hidden flex flex-col cursor-pointer group"
            >
              <div className="h-32 relative overflow-hidden">
                <SafeImage
                  src={idx === 0 ? TEAM_IMAGES.bowlingAction : TEAM_IMAGES.ballPitch}
                  alt={`${m.title} upcoming fixture`}
                  className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300 opacity-65"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#0D1424] via-[#0D1424]/45 to-transparent" />
                <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-xs">
                  <LiveIndicatorText status={m.status} />
                  <span className="text-slate-300">{m.format} · {m.oversLimit} ov</span>
                </div>
              </div>
              <div className="p-5 space-y-3 flex-1 flex flex-col justify-between">
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2.5">
                    <TeamBadge team={m.teamA} size="sm" />
                    <span className="text-sm font-semibold text-white truncate">
                      {m.teamA?.name ?? m.teamAId}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <TeamBadge team={m.teamB} size="sm" />
                    <span className="text-sm font-semibold text-white truncate">
                      {m.teamB?.name ?? m.teamBId}
                    </span>
                  </div>
                </div>
                <div className="text-xs text-slate-400 flex items-center justify-between pt-3 border-t border-slate-800/80">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    {new Date(m.scheduledAt).toLocaleString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                  <span className="text-slate-300 font-medium shrink-0 ml-2">Preview</span>
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Main Split: Latest AI Commentary + Top Predictors */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Latest AI Commentary */}
        <section aria-label="Latest AI commentary" className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-bold text-white">Latest AI Ball Commentary</h2>
            <button
              type="button"
              onClick={() => onNavigate({ name: 'match', matchId: 'demo', tab: 'commentary' })}
              className="text-xs font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer"
            >
              Full commentary feed
            </button>
          </div>

          <div className="rounded-xl bg-[#0D1424] border border-slate-800 divide-y divide-slate-800/80">
            {latestCommentary.length === 0 ? (
              <div className="p-6 text-sm text-slate-400">
                Deliveries are starting — live AI commentary will appear here automatically.
              </div>
            ) : (
              latestCommentary.slice(0, 6).map((item) => (
                <div key={item.id} className="p-4 flex items-start gap-3.5">
                  <BallOutcomeCell eventCode={item.eventCode} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-slate-400 mb-1">
                      <span className="font-mono tabular-nums text-slate-300">
                        {item.overNumber}.{item.ballInOver}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Innings {item.inningsNumber}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.source === 'gemini' ? 'Gemini AI' : 'Match Feed'}</span>
                    </div>
                    <p className="text-sm text-slate-200 leading-relaxed">{item.text}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Right rail: Top Predictors + Recent Results */}
        <div className="lg:col-span-5 space-y-8">
          <section aria-label="Top predictors" className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold text-white inline-flex items-center gap-2">
                <Trophy className="w-5 h-5 text-amber-400" aria-hidden="true" />
                Top Predictors
              </h2>
              <button
                type="button"
                onClick={() => onNavigate({ name: 'leaderboard' })}
                className="text-xs font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer"
              >
                Full leaderboard
              </button>
            </div>

            <div className="rounded-xl bg-[#0D1424] border border-slate-800 divide-y divide-slate-800/80">
              {leaderboard.length === 0 ? (
                <div className="p-6 text-sm text-slate-400">
                  No scored predictions yet. Sign in and predict the next over in the demo match to claim rank #1.
                </div>
              ) : (
                leaderboard.slice(0, 5).map((entry) => (
                  <div
                    key={entry.userId}
                    className="px-4 py-3 flex items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-xs font-semibold text-slate-400 w-5 tabular-nums">
                        #{entry.rank}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">{entry.name}</p>
                        <p className="text-xs text-slate-400 tabular-nums">
                          {entry.correctPredictions}/{entry.totalPredictions} exact · {entry.accuracyPct}%
                        </p>
                      </div>
                    </div>
                    <span className="font-mono text-sm font-bold text-emerald-400 tabular-nums shrink-0">
                      {entry.totalPoints} pts
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Recent Results */}
          <section aria-label="Recent results" className="space-y-4">
            <h2 className="font-display text-xl font-bold text-white">Recent Results</h2>
            <div className="rounded-xl bg-[#0D1424] border border-slate-800 divide-y divide-slate-800/80">
              {completedMatches.length === 0 ? (
                <div className="p-5 text-sm text-slate-400">No completed matches yet.</div>
              ) : (
                completedMatches.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onNavigate({ name: 'match', matchId: m.id, tab: 'scorecard' })}
                    className="w-full text-left p-4 hover:bg-slate-800/40 transition-colors space-y-2 cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>{m.series}</span>
                      <span>{m.format}</span>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-medium text-white">{m.teamA?.shortName} vs {m.teamB?.shortName}</span>
                      <span className="font-mono text-xs text-slate-300 tabular-nums">
                        {m.innings.map((i) => `${i.runs}/${i.wickets}`).join(' · ')}
                      </span>
                    </div>
                    {m.resultSummary && (
                      <p className="text-xs font-medium text-emerald-400">{m.resultSummary}</p>
                    )}
                  </button>
                ))
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
