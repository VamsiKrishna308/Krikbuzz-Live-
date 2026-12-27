/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { AskAIPage } from './components/AskAIPage';
import { AuthModal } from './components/AuthModal';
import { HomePage } from './components/HomePage';
import { LeaderboardPage } from './components/LeaderboardPage';
import { MatchCentre } from './components/MatchCentre';
import { MatchesPage } from './components/MatchesPage';
import { Navbar } from './components/Navbar';
import { PredictionsHub } from './components/PredictionsHub';
import { apiFetch, setSessionToken } from './lib/api';
import { signOutFirebase } from './lib/firebase';
import type {
  AppRoute,
  CommentaryFeedDTO,
  LeaderboardEntryDTO,
  MatchSummaryDTO,
  UserDTO,
} from './types';

const DASHBOARD_CACHE_KEY = 'kb_dashboard_cache_v1';

interface DashboardCache {
  matches: MatchSummaryDTO[];
  leaderboard: LeaderboardEntryDTO[];
  latestCommentary: CommentaryFeedDTO[];
}

function readDashboardCache(): DashboardCache | null {
  try {
    const raw = window.localStorage.getItem(DASHBOARD_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DashboardCache>;
    if (!Array.isArray(parsed.matches) || parsed.matches.length === 0) return null;
    return {
      matches: parsed.matches,
      leaderboard: Array.isArray(parsed.leaderboard) ? parsed.leaderboard : [],
      latestCommentary: Array.isArray(parsed.latestCommentary) ? parsed.latestCommentary : [],
    };
  } catch {
    return null;
  }
}

function writeDashboardCache(data: DashboardCache): void {
  try {
    window.localStorage.setItem(DASHBOARD_CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignore storage quota errors
  }
}

export default function App() {
  const initialCache = useRef<DashboardCache | null>(
    typeof window !== 'undefined' ? readDashboardCache() : null,
  );
  const [route, setRoute] = useState<AppRoute>({ name: 'home' });
  const [user, setUser] = useState<UserDTO | null>(null);
  const [adminClaimAvailable, setAdminClaimAvailable] = useState(false);
  const [adminPasscodeConfigured, setAdminPasscodeConfigured] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [matches, setMatches] = useState<MatchSummaryDTO[]>(initialCache.current?.matches ?? []);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntryDTO[]>(
    initialCache.current?.leaderboard ?? [],
  );
  const [latestCommentary, setLatestCommentary] = useState<CommentaryFeedDTO[]>(
    initialCache.current?.latestCommentary ?? [],
  );
  const [loading, setLoading] = useState(!initialCache.current);
  const [slowLoad, setSlowLoad] = useState(false);
  const [error, setError] = useState('');

  const inFlightRef = useRef(false);
  const hasMatchesRef = useRef(Boolean(initialCache.current?.matches.length));
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadSession = useCallback(async () => {
    try {
      const data = await apiFetch<{
        user: UserDTO | null;
        adminClaimAvailable: boolean;
        adminPasscodeConfigured: boolean;
      }>('/api/auth/me', { timeoutMs: 12000 });
      setUser(data.user);
      setAdminClaimAvailable(data.adminClaimAvailable);
      setAdminPasscodeConfigured(data.adminPasscodeConfigured);
    } catch {
      // unauthenticated or transient error
    }
  }, []);

  const loadDashboardData = useCallback(async (isRetry = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const [mRes, lbRes, commRes] = await Promise.allSettled([
        apiFetch<{ matches: MatchSummaryDTO[] }>('/api/matches', { timeoutMs: 15000 }),
        apiFetch<{ leaderboard: LeaderboardEntryDTO[] }>('/api/leaderboard', { timeoutMs: 12000 }),
        apiFetch<{ commentary: CommentaryFeedDTO[] }>('/api/commentary/latest', { timeoutMs: 12000 }),
      ]);

      let nextMatches: MatchSummaryDTO[] | null = null;
      let nextLb: LeaderboardEntryDTO[] | null = null;
      let nextComm: CommentaryFeedDTO[] | null = null;

      if (mRes.status === 'fulfilled') {
        nextMatches = mRes.value.matches;
        hasMatchesRef.current = nextMatches.length > 0;
        setMatches(nextMatches);
        setError('');
      } else if (!hasMatchesRef.current) {
        const msg =
          mRes.reason instanceof Error ? mRes.reason.message : 'Unable to reach server.';
        setError(msg);
        if (!isRetry) {
          retryTimerRef.current = setTimeout(() => {
            void loadDashboardData(true);
          }, 1500);
        }
      }

      if (lbRes.status === 'fulfilled') {
        nextLb = lbRes.value.leaderboard;
        setLeaderboard(nextLb);
      }

      if (commRes.status === 'fulfilled') {
        nextComm = commRes.value.commentary;
        setLatestCommentary(nextComm);
      }

      if (nextMatches && nextMatches.length > 0) {
        writeDashboardCache({
          matches: nextMatches,
          leaderboard: nextLb ?? readDashboardCache()?.leaderboard ?? [],
          latestCommentary: nextComm ?? readDashboardCache()?.latestCommentary ?? [],
        });
      }
    } finally {
      inFlightRef.current = false;
      setLoading(false);
      setSlowLoad(false);
    }
  }, []);

  useEffect(() => {
    void loadSession();
    void loadDashboardData();
    const slowTimer = setTimeout(() => {
      if (!hasMatchesRef.current) {
        setSlowLoad(true);
      }
    }, 2500);
    return () => {
      clearTimeout(slowTimer);
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
      }
    };
  }, [loadSession, loadDashboardData]);

  // Keep Home Dashboard live scores fresh every 5s when not inside MatchCentre WebSocket view
  useEffect(() => {
    if (route.name === 'match') return;
    const timer = setInterval(() => {
      void loadDashboardData();
    }, 5000);
    return () => clearInterval(timer);
  }, [route.name, loadDashboardData]);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    try {
      await signOutFirebase();
    } catch {
      // ignore
    }
    setSessionToken(null);
    setUser(null);
    void loadSession();
  };

  const handleNavigate = (next: AppRoute) => {
    setRoute(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#070B14] text-slate-100">
      <Navbar
        route={route}
        user={user}
        onNavigate={handleNavigate}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={() => void handleLogout()}
      />

      <main className="flex-1">
        {route.name === 'home' && (
          <HomePage
            matches={matches}
            leaderboard={leaderboard}
            latestCommentary={latestCommentary}
            loading={loading}
            slowLoad={slowLoad}
            error={error}
            onRetry={() => {
              setError('');
              setLoading(true);
              setSlowLoad(false);
              void loadDashboardData();
            }}
            onNavigate={handleNavigate}
          />
        )}

        {route.name === 'matches' && (
          <MatchesPage matches={matches} loading={loading} onNavigate={handleNavigate} />
        )}

        {route.name === 'match' && (
          <MatchCentre
            matchId={route.matchId}
            initialTab={route.tab}
            user={user}
            onBack={() => handleNavigate({ name: 'matches' })}
            onOpenAuth={() => setAuthModalOpen(true)}
            onMatchMutated={() => void loadDashboardData()}
          />
        )}

        {route.name === 'predictions' && (
          <PredictionsHub
            matches={matches}
            user={user}
            onOpenAuth={() => setAuthModalOpen(true)}
          />
        )}

        {route.name === 'leaderboard' && <LeaderboardPage matches={matches} />}

        {route.name === 'ask' && <AskAIPage matches={matches} />}

        {route.name === 'admin' && (
          <AdminDashboard
            user={user}
            adminClaimAvailable={adminClaimAvailable}
            adminPasscodeConfigured={adminPasscodeConfigured}
            onUserUpdated={(updated) => {
              setUser(updated);
              void loadSession();
            }}
            onOpenAuth={() => setAuthModalOpen(true)}
            onMatchesChanged={() => void loadDashboardData()}
          />
        )}
      </main>

      <footer className="border-t border-slate-800/80 bg-[#070B14] mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <span className="font-display font-bold text-slate-200">KRIKBUZZ LIVE</span>
            <span aria-hidden="true">·</span>
            <span>Real-time cricket scores, predictions &amp; match AI</span>
          </div>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => handleNavigate({ name: 'match', matchId: 'demo', tab: 'summary' })}
              className="hover:text-white cursor-pointer"
            >
              Demo Match
            </button>
            <button
              type="button"
              onClick={() => handleNavigate({ name: 'leaderboard' })}
              className="hover:text-white cursor-pointer"
            >
              Leaderboard
            </button>
            <button
              type="button"
              onClick={() => handleNavigate({ name: 'admin' })}
              className="hover:text-white cursor-pointer"
            >
              Admin Console
            </button>
          </div>
        </div>
      </footer>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={(signedInUser) => {
          setUser(signedInUser);
          void loadSession();
        }}
      />
    </div>
  );
}
