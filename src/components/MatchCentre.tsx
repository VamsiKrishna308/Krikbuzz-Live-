import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bell, BellOff, Sparkles, Wifi, WifiOff } from 'lucide-react';
import { apiFetch, buildWsUrl } from '../lib/api';
import {
  computeScorecard,
  type BallEventDTO,
  type PlayerInfo,
} from '../shared/cricket';
import type {
  BallDTO,
  ChatMessageDTO,
  InningsDTO,
  InningsSummaryDTO,
  MatchDetailDTO,
  MatchStateDTO,
  MatchTab,
  UserDTO,
} from '../types';
import { AskAIPanel } from './AskAIPanel';
import { ChatPanel } from './ChatPanel';
import { LeaderboardPanel } from './LeaderboardPanel';
import { PredictionsPanel } from './PredictionsPanel';
import { BallOutcomeCell, LiveIndicatorText, TeamBadge } from './ui';

interface MatchCentreProps {
  matchId: string;
  initialTab?: MatchTab;
  user: UserDTO | null;
  onBack: () => void;
  onOpenAuth: () => void;
  onMatchMutated?: () => void;
}

const MATCH_TABS: Array<{ key: MatchTab; label: string }> = [
  { key: 'summary', label: 'Summary' },
  { key: 'commentary', label: 'Commentary' },
  { key: 'scorecard', label: 'Scorecard' },
  { key: 'predictions', label: 'Predictions' },
  { key: 'leaderboard', label: 'Leaderboard' },
  { key: 'chat', label: 'Fan Chat' },
  { key: 'ask', label: 'Ask AI' },
];

export function MatchCentre({
  matchId,
  initialTab = 'summary',
  user,
  onBack,
  onOpenAuth,
  onMatchMutated,
}: MatchCentreProps) {
  const [activeTab, setActiveTab] = useState<MatchTab>(initialTab);
  const [detail, setDetail] = useState<MatchDetailDTO | null>(null);
  const [balls, setBalls] = useState<BallDTO[]>([]);
  const [inningsList, setInningsList] = useState<InningsDTO[]>([]);
  const [matchState, setMatchState] = useState<MatchStateDTO | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessageDTO[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [leaderboardTick, setLeaderboardTick] = useState(0);
  const [selectedScorecardInn, setSelectedScorecardInn] = useState<number>(1);
  const [offlineCached, setOfflineCached] = useState(false);
  const [wicketAlertsEnabled, setWicketAlertsEnabled] = useState(false);
  const [wicketBanner, setWicketBanner] = useState<string | null>(null);
  const [inningsSummaries, setInningsSummaries] = useState<InningsSummaryDTO[]>([]);
  const [summaryLoading, setSummaryLoading] = useState(false);

  const lastSeqRef = useRef<number>(0);
  const seenSeqsRef = useRef<Set<number>>(new Set());
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wicketAlertsRef = useRef(false);
  const wicketBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    wicketAlertsRef.current = wicketAlertsEnabled;
  }, [wicketAlertsEnabled]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const cacheKey = `krikbuzz_scorecard_${matchId}`;

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<MatchDetailDTO>(`/api/matches/${encodeURIComponent(matchId)}`);
      setDetail(data);
      setBalls(data.balls);
      setInningsList(data.innings);
      setMatchState(data.state);
      setChatMessages(data.chatMessages);
      setSelectedScorecardInn(data.state?.currentInnings ?? 1);
      setOfflineCached(false);
      try {
        localStorage.setItem(cacheKey, JSON.stringify(data));
      } catch {
        // ignore storage quota errors
      }

      const seen = new Set<number>();
      let maxSeq = 0;
      for (const b of data.balls) {
        seen.add(b.seq);
        if (b.seq > maxSeq) maxSeq = b.seq;
      }
      seenSeqsRef.current = seen;
      lastSeqRef.current = Math.max(maxSeq, data.state?.lastSeq ?? 0);
    } catch (err) {
      // Offline PWA fallback: serve last cached scorecard snapshot
      try {
        const cachedRaw = localStorage.getItem(cacheKey);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw) as MatchDetailDTO;
          setDetail(cached);
          setBalls(cached.balls);
          setInningsList(cached.innings);
          setMatchState(cached.state);
          setChatMessages(cached.chatMessages);
          setSelectedScorecardInn(cached.state?.currentInnings ?? 1);
          setOfflineCached(true);
          setLoading(false);
          return;
        }
      } catch {
        // fall through to error state
      }
      setError(err instanceof Error ? err.message : 'Unable to load match centre.');
    } finally {
      setLoading(false);
    }
  }, [matchId, cacheKey]);

  const fetchSummaries = useCallback(
    async (includeLive = false) => {
      setSummaryLoading(true);
      try {
        const data = await apiFetch<{ summaries: InningsSummaryDTO[] }>(
          `/api/matches/${encodeURIComponent(matchId)}/summary${includeLive ? '?live=1' : ''}`,
        );
        setInningsSummaries(data.summaries);
      } catch {
        // ignore summary fetch errors silently
      } finally {
        setSummaryLoading(false);
      }
    },
    [matchId],
  );

  useEffect(() => {
    void loadDetail();
    void fetchSummaries(false);
  }, [loadDetail, fetchSummaries]);

  const urlBase64ToUint8Array = (base64String: string): Uint8Array => {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    return Uint8Array.from([...rawData].map((c) => c.charCodeAt(0)));
  };

  const toggleWicketAlerts = async () => {
    if (wicketAlertsEnabled) {
      setWicketAlertsEnabled(false);
      if ('serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          const sub = await reg?.pushManager?.getSubscription();
          if (sub) {
            await apiFetch('/api/push/unsubscribe', {
              method: 'POST',
              body: JSON.stringify({ endpoint: sub.endpoint }),
            }).catch(() => {});
            await sub.unsubscribe().catch(() => {});
          }
        } catch {
          // ignore unsubscribe errors
        }
      }
      return;
    }

    let permission: NotificationPermission = 'default';
    if (typeof window !== 'undefined' && 'Notification' in window) {
      permission = Notification.permission;
      if (permission === 'default') {
        try {
          permission = await Notification.requestPermission();
        } catch {
          // fall back to in-app alert banner
        }
      }
    }

    // Attempt background VAPID Web Push subscription if server keys are configured
    if (permission === 'granted' && 'serviceWorker' in navigator && 'PushManager' in window) {
      try {
        const cfg = await apiFetch<{ enabled: boolean; publicKey: string | null }>('/api/push/config');
        if (cfg.enabled && cfg.publicKey) {
          const reg = await navigator.serviceWorker.ready;
          const existing = await reg.pushManager.getSubscription();
          const subscription =
            existing ||
            (await reg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(cfg.publicKey) as unknown as BufferSource,
            }));
          await apiFetch('/api/push/subscribe', {
            method: 'POST',
            body: JSON.stringify({ matchId, subscription: subscription.toJSON() }),
          });
        }
      } catch {
        // gracefully keep foreground wicket alerts active
      }
    }

    setWicketAlertsEnabled(true);
  };

  // WebSocket live connection with automatic reconnect and `since=<seq>` replay
  useEffect(() => {
    if (!detail) return;
    let cancelled = false;

    const connect = () => {
      if (cancelled) return;
      const ws = new WebSocket(buildWsUrl(matchId, lastSeqRef.current));
      wsRef.current = ws;

      ws.onopen = () => {
        if (!cancelled) setWsConnected(true);
      };

      ws.onmessage = (event) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse(event.data) as Record<string, unknown>;
          if (msg.type === 'ball' && msg.ball) {
            const incoming = msg.ball as BallDTO;
            if (seenSeqsRef.current.has(incoming.seq)) return;
            seenSeqsRef.current.add(incoming.seq);
            if (incoming.seq > lastSeqRef.current) {
              lastSeqRef.current = incoming.seq;
            }
            setBalls((prev) => {
              const next = [...prev, incoming];
              next.sort((a, b) => a.seq - b.seq);
              return next;
            });

            if (msg.innings) {
              const updatedInn = msg.innings as InningsDTO;
              setInningsList((prev) => {
                const exists = prev.some((i) => i.inningsNumber === updatedInn.inningsNumber);
                if (!exists) return [...prev, updatedInn];
                return prev.map((i) =>
                  i.inningsNumber === updatedInn.inningsNumber ? updatedInn : i,
                );
              });
            }
            if (msg.state) {
              setMatchState(msg.state as MatchStateDTO);
            }
            if (incoming.isWicket && !msg.replay && wicketAlertsRef.current) {
              const label = `WICKET! Ov ${incoming.overNumber}.${incoming.ballInOver} — ${incoming.commentary}`;
              setWicketBanner(label);
              if (wicketBannerTimerRef.current) clearTimeout(wicketBannerTimerRef.current);
              wicketBannerTimerRef.current = setTimeout(() => setWicketBanner(null), 6000);
              if (
                typeof window !== 'undefined' &&
                'Notification' in window &&
                Notification.permission === 'granted'
              ) {
                try {
                  new Notification('WICKET · KRIKBUZZ LIVE', {
                    body: incoming.commentary,
                    icon: '/pwa-192x192.png',
                  });
                } catch {
                  // ignore notification failure inside restricted iframes
                }
              }
            }
            onMatchMutated?.();
          } else if (msg.type === 'commentary') {
            const seq = msg.seq as number;
            const text = msg.text as string;
            setBalls((prev) =>
              prev.map((b) => (b.seq === seq ? { ...b, commentary: text } : b)),
            );
          } else if (msg.type === 'innings_summary' && msg.summary) {
            const incomingSum = msg.summary as InningsSummaryDTO;
            setInningsSummaries((prev) => {
              const exists = prev.some((s) => s.inningsNumber === incomingSum.inningsNumber);
              const next = exists
                ? prev.map((s) => (s.inningsNumber === incomingSum.inningsNumber ? incomingSum : s))
                : [...prev, incomingSum];
              return next.sort((a, b) => a.inningsNumber - b.inningsNumber);
            });
          } else if (msg.type === 'chat' && msg.message) {
            const chat = msg.message as ChatMessageDTO;
            setChatMessages((prev) => {
              if (prev.some((c) => c.id === chat.id)) return prev;
              return [...prev, chat];
            });
          } else if (msg.type === 'leaderboard_update') {
            setLeaderboardTick((t) => t + 1);
          } else if (msg.type === 'match_reset') {
            seenSeqsRef.current.clear();
            lastSeqRef.current = 0;
            setInningsSummaries([]);
            void loadDetail();
          } else if (msg.type === 'match_status') {
            setDetail((prev) =>
              prev
                ? {
                    ...prev,
                    match: {
                      ...prev.match,
                      status: (msg.status as MatchDetailDTO['match']['status']) ?? prev.match.status,
                    },
                  }
                : prev,
            );
          }
        } catch {
          // ignore malformed WS frames
        }
      };

      ws.onclose = () => {
        if (!cancelled) {
          setWsConnected(false);
          reconnectTimerRef.current = setTimeout(connect, 2500);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [matchId, detail?.match.id, loadDetail, onMatchMutated]);

  const playerMap = useMemo(() => {
    const map = new Map<string, PlayerInfo>();
    if (detail) {
      for (const p of detail.players) map.set(p.id, p);
    }
    return map;
  }, [detail]);

  const scorecards = useMemo(() => {
    if (!detail) return [];
    const castBalls = balls as unknown as BallEventDTO[];
    return inningsList.map((inn) => computeScorecard(inn, castBalls, playerMap));
  }, [detail, inningsList, balls, playerMap]);

  if (loading && !detail) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="h-48 rounded-2xl bg-[#0D1424] border border-slate-800 animate-pulse" />
        <div className="h-96 rounded-2xl bg-[#0D1424] border border-slate-800 animate-pulse" />
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <h2 className="font-display text-2xl font-bold text-white">Match unavailable</h2>
        <p className="text-sm text-slate-400">{error || 'Match not found.'}</p>
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-white cursor-pointer"
        >
          Back to Matches
        </button>
      </div>
    );
  }

  const currentInningsNum = matchState?.currentInnings ?? 1;
  const activeCard =
    scorecards.find((s) => s.inningsNumber === currentInningsNum) ?? scorecards[0] ?? null;
  const battingTeam =
    activeCard?.battingTeamId === detail.teamA?.id ? detail.teamA : detail.teamB;
  const bowlingTeam =
    activeCard?.bowlingTeamId === detail.teamA?.id ? detail.teamA : detail.teamB;

  const striker = activeCard?.batters.find((b) => b.playerId === matchState?.strikerId) ?? null;
  const nonStriker =
    activeCard?.batters.find((b) => b.playerId === matchState?.nonStrikerId) ?? null;
  const bowler = activeCard?.bowlers.find((b) => b.playerId === matchState?.currentBowlerId) ?? null;

  const recentDeliveries = balls
    .filter((b) => b.inningsNumber === currentInningsNum)
    .slice(-12);

  const lastCompletedOver = activeCard?.overSummaries.find((o) => o.legalBalls === 6) ?? null;
  const lastOverSummary = lastCompletedOver ?? activeCard?.overSummaries[0] ?? null;
  const isLastOverInProgress = Boolean(lastOverSummary && lastOverSummary.legalBalls < 6);
  const scorecardToView =
    scorecards.find((s) => s.inningsNumber === selectedScorecardInn) ?? scorecards[0] ?? null;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Top breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          All Matches
        </button>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void toggleWicketAlerts()}
            aria-pressed={wicketAlertsEnabled}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
              wicketAlertsEnabled
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-[#0D1424] border-slate-700 text-slate-300 hover:border-slate-600'
            }`}
          >
            {wicketAlertsEnabled ? (
              <Bell className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <BellOff className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {wicketAlertsEnabled ? 'Wicket alerts on' : 'Wicket alerts'}
          </button>
          <div className="inline-flex items-center gap-2 text-xs text-slate-400">
            {offlineCached ? (
              <>
                <WifiOff className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                <span className="text-amber-400 font-medium">Offline scorecard</span>
              </>
            ) : wsConnected ? (
              <>
                <Wifi className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                <span className="text-emerald-400 font-medium">Real-time connected</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                <span className="text-amber-400 font-medium">Reconnecting...</span>
              </>
            )}
          </div>
        </div>
      </div>

      {wicketBanner && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-4 py-3 text-sm font-medium text-rose-200 animate-ball-enter"
        >
          {wicketBanner}
        </div>
      )}

      {/* Live Scoreboard Header */}
      <section
        aria-label="Live scoreboard"
        className="rounded-2xl bg-[#0D1424] border border-slate-800 p-5 sm:p-7 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-2">
            <LiveIndicatorText status={detail.match.status} />
            <span aria-hidden="true">·</span>
            <span>{detail.match.series}</span>
            <span aria-hidden="true">·</span>
            <span>{detail.match.format}</span>
            <span aria-hidden="true">·</span>
            <span>{detail.match.venue}</span>
          </div>
          <span className="font-mono tabular-nums text-slate-400">
            Innings {currentInningsNum} · {detail.match.oversLimit} overs
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-6 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <TeamBadge team={battingTeam} size="lg" />
                <div className="min-w-0">
                  <p className="font-display text-xl sm:text-2xl font-bold text-white truncate">
                    {battingTeam?.name ?? detail.teamA?.name}
                  </p>
                  <p className="text-xs text-slate-400">Batting now</p>
                </div>
              </div>
              <div className="text-right shrink-0">
                <p className="font-mono text-3xl sm:text-4xl font-bold text-white tabular-nums">
                  {activeCard ? `${activeCard.runs}/${activeCard.wickets}` : '0/0'}
                </p>
                <p className="font-mono text-xs text-slate-400 tabular-nums">
                  Overs {activeCard?.overs ?? '0.0'} · RR {activeCard?.runRate ?? '0.00'}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800/80 text-sm">
              <div className="flex items-center gap-2.5 text-slate-300">
                <TeamBadge team={bowlingTeam} size="sm" />
                <span>{bowlingTeam?.name ?? detail.teamB?.name}</span>
              </div>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {activeCard?.target
                  ? `Target ${activeCard.target} · Need ${Math.max(0, activeCard.target - activeCard.runs)}`
                  : `Extras ${activeCard?.extras ?? 0} (wd ${activeCard?.wides ?? 0}, nb ${activeCard?.noBalls ?? 0})`}
              </span>
            </div>
          </div>

          {/* Current batters & bowler */}
          <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl bg-[#070B14] border border-slate-800 p-3.5">
              <p className="text-[11px] text-emerald-400 font-medium">Striker</p>
              <p className="text-sm font-semibold text-white truncate mt-0.5">
                {striker?.name ?? playerMap.get(matchState?.strikerId ?? '')?.name ?? '—'}
              </p>
              <p className="font-mono text-xs text-slate-400 tabular-nums mt-1">
                {striker ? `${striker.runs} (${striker.ballsFaced}) · SR ${striker.strikeRate}` : '0 (0)'}
              </p>
            </div>
            <div className="rounded-xl bg-[#070B14] border border-slate-800 p-3.5">
              <p className="text-[11px] text-slate-400 font-medium">Non-Striker</p>
              <p className="text-sm font-semibold text-white truncate mt-0.5">
                {nonStriker?.name ?? playerMap.get(matchState?.nonStrikerId ?? '')?.name ?? '—'}
              </p>
              <p className="font-mono text-xs text-slate-400 tabular-nums mt-1">
                {nonStriker
                  ? `${nonStriker.runs} (${nonStriker.ballsFaced}) · SR ${nonStriker.strikeRate}`
                  : '0 (0)'}
              </p>
            </div>
            <div className="rounded-xl bg-[#070B14] border border-slate-800 p-3.5">
              <p className="text-[11px] text-sky-400 font-medium">Current Bowler</p>
              <p className="text-sm font-semibold text-white truncate mt-0.5">
                {bowler?.name ?? playerMap.get(matchState?.currentBowlerId ?? '')?.name ?? '—'}
              </p>
              <p className="font-mono text-xs text-slate-400 tabular-nums mt-1">
                {bowler ? `${bowler.wickets}/${bowler.runsConceded} (${bowler.overs})` : '0/0 (0.0)'}
              </p>
            </div>
          </div>
        </div>

        {/* Recent deliveries ribbon */}
        <div className="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0">
            <span className="text-xs text-slate-400 whitespace-nowrap shrink-0 mr-1">
              Recent balls:
            </span>
            {recentDeliveries.length === 0 ? (
              <span className="text-xs text-slate-500">Waiting for first delivery...</span>
            ) : (
              recentDeliveries.map((b) => (
                <BallOutcomeCell
                  key={b.seq}
                  eventCode={b.eventCode}
                  isWicket={b.isWicket}
                  isFour={b.isFour}
                  isSix={b.isSix}
                  extraType={b.extraType}
                />
              ))
            )}
          </div>
          {lastOverSummary && (
            <span className="text-xs text-slate-300 font-mono tabular-nums whitespace-nowrap shrink-0">
              {isLastOverInProgress ? 'This over' : 'Last over'} (Ov {lastOverSummary.overNumber}): {lastOverSummary.runs} runs · {lastOverSummary.wickets} wkt
            </span>
          )}
        </div>
      </section>

      {/* Tabs navigation */}
      <div
        role="tablist"
        aria-label="Match centre sections"
        className="flex items-center gap-1 overflow-x-auto border-b border-slate-800 pb-px"
      >
        {MATCH_TABS.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.key)}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'border-emerald-400 text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Active Tab Content */}
      {activeTab === 'summary' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-5">
            <div className="rounded-xl bg-[#0D1424] border border-slate-800 p-5 space-y-4">
              <h3 className="font-display text-lg font-bold text-white">Live Ball Feed</h3>
              {balls.length === 0 ? (
                <p className="text-sm text-slate-400">
                  Deliveries will stream in automatically as the match progresses.
                </p>
              ) : (
                <div className="divide-y divide-slate-800/80">
                  {[...balls]
                    .reverse()
                    .slice(0, 8)
                    .map((b) => (
                      <div key={b.seq} className="py-3 flex items-start gap-3 animate-ball-enter">
                        <BallOutcomeCell
                          eventCode={b.eventCode}
                          isWicket={b.isWicket}
                          isFour={b.isFour}
                          isSix={b.isSix}
                          extraType={b.extraType}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs text-slate-400 font-mono tabular-nums">
                            {b.overNumber}.{b.ballInOver} · {playerMap.get(b.bowlerId)?.name ?? 'Bowler'} to{' '}
                            {playerMap.get(b.batterId)?.name ?? 'Batter'}
                          </div>
                          <p className="text-sm text-slate-200 mt-0.5">{b.commentary}</p>
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 space-y-5">
            {/* G2: AI Innings Summary with 3 Highlights */}
            <div className="rounded-xl bg-[#0D1424] border border-slate-800 p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="inline-flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                  <h3 className="font-display text-lg font-bold text-white">Innings Highlights</h3>
                </div>
                <button
                  type="button"
                  disabled={summaryLoading || balls.length === 0}
                  onClick={() => void fetchSummaries(true)}
                  className="px-3 py-1 rounded-lg bg-[#070B14] hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {summaryLoading ? 'Generating...' : 'Summarize'}
                </button>
              </div>
              {inningsSummaries.length === 0 ? (
                <p className="text-sm text-slate-400">
                  Generated automatically with 3 key highlights when an innings ends—or click Summarize anytime.
                </p>
              ) : (
                <div className="space-y-4">
                  {inningsSummaries.map((sum) => (
                    <div
                      key={sum.inningsNumber}
                      className="rounded-lg bg-[#070B14] border border-slate-800/80 p-3.5 space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs text-slate-400">
                        <span className="font-semibold text-emerald-400">
                          Innings {sum.inningsNumber} · {sum.battingTeam}
                        </span>
                        <span>{sum.source === 'gemini' ? 'Gemini AI' : 'Verified stats'}</span>
                      </div>
                      <p className="text-sm text-slate-200">{sum.summary}</p>
                      <ul className="list-disc pl-4 space-y-1 text-xs text-slate-300">
                        {sum.highlights.map((h, idx) => (
                          <li key={idx}>{h}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl bg-[#0D1424] border border-slate-800 p-5 space-y-3">
              <h3 className="font-display text-lg font-bold text-white">Over-by-Over Summary</h3>
              {!activeCard || activeCard.overSummaries.length === 0 ? (
                <p className="text-sm text-slate-400">No overs bowled yet.</p>
              ) : (
                <div className="space-y-3">
                  {activeCard.overSummaries.slice(0, 5).map((ov) => (
                    <div
                      key={`${ov.inningsNumber}-${ov.overNumber}`}
                      className="rounded-lg bg-[#070B14] border border-slate-800/80 p-3 flex items-center justify-between gap-3"
                    >
                      <div>
                        <p className="font-mono text-sm font-semibold text-white tabular-nums">
                          Over {ov.overNumber}
                        </p>
                        <p className="text-xs text-slate-400 tabular-nums">
                          {ov.runs} runs · {ov.wickets} wkt
                        </p>
                      </div>
                      <div className="flex items-center gap-1 overflow-x-auto">
                        {ov.balls.map((b) => (
                          <BallOutcomeCell
                            key={b.seq}
                            eventCode={b.eventCode}
                            isWicket={b.isWicket}
                            isFour={b.isFour}
                            isSix={b.isSix}
                            extraType={b.extraType}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'commentary' && (
        <div className="rounded-xl bg-[#0D1424] border border-slate-800 divide-y divide-slate-800/80">
          <div className="px-5 py-4">
            <h3 className="font-display text-lg font-bold text-white">Ball-by-Ball Commentary</h3>
          </div>
          {balls.length === 0 ? (
            <div className="p-6 text-sm text-slate-400">No commentary recorded yet.</div>
          ) : (
            [...balls].reverse().map((b) => (
              <div key={b.seq} className="px-5 py-4 flex items-start gap-4 animate-ball-enter">
                <div className="w-12 text-right font-mono text-xs text-slate-400 tabular-nums pt-1 shrink-0">
                  {b.overNumber}.{b.ballInOver}
                </div>
                <BallOutcomeCell
                  eventCode={b.eventCode}
                  isWicket={b.isWicket}
                  isFour={b.isFour}
                  isSix={b.isSix}
                  extraType={b.extraType}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-slate-400">
                    Innings {b.inningsNumber} · {playerMap.get(b.bowlerId)?.name} to{' '}
                    {playerMap.get(b.batterId)?.name}
                  </p>
                  <p className="text-sm text-slate-100 mt-1 leading-relaxed">{b.commentary}</p>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === 'scorecard' && (
        <div className="space-y-6">
          <div className="flex items-center gap-2">
            {scorecards.map((sc) => {
              const t = sc.battingTeamId === detail.teamA?.id ? detail.teamA : detail.teamB;
              const active = scorecardToView?.inningsNumber === sc.inningsNumber;
              return (
                <button
                  key={sc.inningsNumber}
                  type="button"
                  onClick={() => setSelectedScorecardInn(sc.inningsNumber)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium border transition-colors cursor-pointer ${
                    active
                      ? 'bg-emerald-500/15 border-emerald-400 text-white'
                      : 'bg-[#0D1424] border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {t?.shortName ?? `Inn ${sc.inningsNumber}`} · {sc.runs}/{sc.wickets} ({sc.overs})
                </button>
              );
            })}
          </div>

          {scorecardToView && (
            <div className="space-y-6">
              {/* Batting Table */}
              <div className="rounded-xl bg-[#0D1424] border border-slate-800 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
                  <h3 className="font-display text-base font-bold text-white">Batting Scorecard</h3>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    Extras: {scorecardToView.extras} (wd {scorecardToView.wides}, nb{' '}
                    {scorecardToView.noBalls})
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-[#070B14] text-xs text-slate-400">
                      <tr>
                        <th className="text-left font-medium px-5 py-3">Batter</th>
                        <th className="text-left font-medium px-5 py-3">Dismissal</th>
                        <th className="text-right font-medium px-5 py-3">R</th>
                        <th className="text-right font-medium px-5 py-3">B</th>
                        <th className="text-right font-medium px-5 py-3">4s</th>
                        <th className="text-right font-medium px-5 py-3">6s</th>
                        <th className="text-right font-medium px-5 py-3">SR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {scorecardToView.batters.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-5 py-6 text-slate-400 text-center">
                            Innings has not started yet.
                          </td>
                        </tr>
                      ) : (
                        scorecardToView.batters.map((b) => (
                          <tr key={b.playerId} className="hover:bg-slate-800/30">
                            <td className="px-5 py-3 font-medium text-white">{b.name}</td>
                            <td className="px-5 py-3 text-xs text-slate-400">{b.dismissalText}</td>
                            <td className="px-5 py-3 text-right font-mono font-bold tabular-nums text-white">
                              {b.runs}
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-300">
                              {b.ballsFaced}
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-300">
                              {b.fours}
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-300">
                              {b.sixes}
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-300">
                              {b.strikeRate}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Bowling Table */}
              <div className="rounded-xl bg-[#0D1424] border border-slate-800 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-800">
                  <h3 className="font-display text-base font-bold text-white">Bowling Figures</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-[#070B14] text-xs text-slate-400">
                      <tr>
                        <th className="text-left font-medium px-5 py-3">Bowler</th>
                        <th className="text-right font-medium px-5 py-3">O</th>
                        <th className="text-right font-medium px-5 py-3">R</th>
                        <th className="text-right font-medium px-5 py-3">W</th>
                        <th className="text-right font-medium px-5 py-3">WD</th>
                        <th className="text-right font-medium px-5 py-3">NB</th>
                        <th className="text-right font-medium px-5 py-3">Econ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {scorecardToView.bowlers.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-5 py-6 text-slate-400 text-center">
                            No deliveries bowled yet.
                          </td>
                        </tr>
                      ) : (
                        scorecardToView.bowlers.map((bw) => (
                          <tr key={bw.playerId} className="hover:bg-slate-800/30">
                            <td className="px-5 py-3 font-medium text-white">{bw.name}</td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-300">
                              {bw.overs}
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-300">
                              {bw.runsConceded}
                            </td>
                            <td className="px-5 py-3 text-right font-mono font-bold tabular-nums text-emerald-400">
                              {bw.wickets}
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-400">
                              {bw.wides}
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-400">
                              {bw.noBalls}
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-300">
                              {bw.economy}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'predictions' && (
        <PredictionsPanel
          matchId={matchId}
          currentInnings={currentInningsNum}
          legalBalls={activeCard?.legalBalls ?? 0}
          oversLimit={detail.match.oversLimit}
          matchStatus={detail.match.status}
          user={user}
          onOpenAuth={onOpenAuth}
          refreshSignal={leaderboardTick}
        />
      )}

      {activeTab === 'leaderboard' && (
        <LeaderboardPanel
          matchId={matchId}
          refreshSignal={leaderboardTick}
          title={`${detail.match.title} Leaderboard`}
        />
      )}

      {activeTab === 'chat' && (
        <ChatPanel
          matchId={matchId}
          messages={chatMessages}
          user={user}
          onOpenAuth={onOpenAuth}
          onMessageAccepted={(msg) =>
            setChatMessages((prev) =>
              prev.some((c) => c.id === msg.id) ? prev : [...prev, msg],
            )
          }
        />
      )}

      {activeTab === 'ask' && (
        <AskAIPanel matchId={matchId} matchTitle={detail.match.title} />
      )}
    </div>
  );
}
