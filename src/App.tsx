/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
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

export default function App() {
  const [route, setRoute] = useState<AppRoute>({ name: 'home' });
  const [user, setUser] = useState<UserDTO | null>(null);
  const [adminClaimAvailable, setAdminClaimAvailable] = useState(false);
  const [adminPasscodeConfigured, setAdminPasscodeConfigured] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [matches, setMatches] = useState<MatchSummaryDTO[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntryDTO[]>([]);
  const [latestCommentary, setLatestCommentary] = useState<CommentaryFeedDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadSession = useCallback(async () => {
    try {
      const data = await apiFetch<{
        user: UserDTO | null;
        adminClaimAvailable: boolean;
        adminPasscodeConfigured: boolean;
      }>('/api/auth/me');
      setUser(data.user);
      setAdminClaimAvailable(data.adminClaimAvailable);
      setAdminPasscodeConfigured(data.adminPasscodeConfigured);
    } catch {
      // unauthenticated or transient error
    }
  }, []);

  const loadDashboardData = useCallback(async () => {
    try {
      const [mRes, lbRes, commRes] = await Promise.all([
        apiFetch<{ matches: MatchSummaryDTO[] }>('/api/matches'),
        apiFetch<{ leaderboard: LeaderboardEntryDTO[] }>('/api/leaderboard'),
        apiFetch<{ commentary: CommentaryFeedDTO[] }>('/api/commentary/latest'),
      ]);
      setMatches(mRes.matches);
      setLeaderboard(lbRes.leaderboard);
      setLatestCommentary(commRes.commentary);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSession();
    void loadDashboardData();
  }, [loadSession, loadDashboardData]);

  // Keep Home Dashboard live scores fresh every 4s when not inside MatchCentre WebSocket view
  useEffect(() => {
    if (route.name === 'match') return;
    const timer = setInterval(() => {
      void loadDashboardData();
    }, 4000);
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
            error={error}
            onRetry={() => {
              setLoading(true);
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
