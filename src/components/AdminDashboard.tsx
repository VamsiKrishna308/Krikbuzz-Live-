import React, { useCallback, useEffect, useState } from 'react';
import { Play, Pause, RotateCcw, StepForward, Plus, Trash2, Shield } from 'lucide-react';
import { apiFetch, ApiError, setSessionToken } from '../lib/api';
import type { MatchSummaryDTO, TeamDTO, UserDTO } from '../types';
import { LiveIndicatorText } from './ui';

interface AdminDashboardProps {
  user: UserDTO | null;
  adminClaimAvailable: boolean;
  adminPasscodeConfigured: boolean;
  onUserUpdated: (user: UserDTO) => void;
  onOpenAuth: () => void;
  onMatchesChanged: () => void;
}

interface AdminOverviewData {
  stats: {
    totalMatches: number;
    liveMatches: number;
    registeredUsers: number;
    connectedClients: number;
  };
  matches: MatchSummaryDTO[];
  teams: TeamDTO[];
  users: Array<{ id: number; name: string; email: string; role: string; createdAt: string }>;
  recentBalls: Array<{
    id: number;
    matchId: string;
    seq: number;
    inningsNumber: number;
    overNumber: number;
    ballInOver: number;
    eventCode: string;
    totalRuns: number;
    createdAt: string;
  }>;
  recentChat: Array<{
    id: number;
    matchId: string;
    userName: string;
    text: string;
    createdAt: string;
  }>;
  recentPredictions: Array<{
    id: number;
    matchId: string;
    userName: string;
    inningsNumber: number;
    overNumber: number;
    bucket: string;
    status: string;
    createdAt: string;
  }>;
}

export function AdminDashboard({
  user,
  adminClaimAvailable,
  adminPasscodeConfigured,
  onUserUpdated,
  onOpenAuth,
  onMatchesChanged,
}: AdminDashboardProps) {
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [activeTab, setActiveTab] = useState<'matches' | 'balls' | 'users' | 'chat' | 'predictions'>('matches');
  const [passcode, setPasscode] = useState('');
  const [claiming, setClaiming] = useState(false);

  // Create match form state
  const [showCreate, setShowCreate] = useState(false);
  const [newId, setNewId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newFormat, setNewFormat] = useState<'T20' | 'ODI'>('T20');
  const [newVenue, setNewVenue] = useState('');
  const [newTeamA, setNewTeamA] = useState('ind');
  const [newTeamB, setNewTeamB] = useState('eng');
  const [newOvers, setNewOvers] = useState(20);

  const loadOverview = useCallback(async () => {
    if (user?.role !== 'ADMIN') return;
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<AdminOverviewData>('/api/admin/overview');
      setOverview(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load admin console.');
    } finally {
      setLoading(false);
    }
  }, [user?.role]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setClaiming(true);
    setError('');
    try {
      const data = await apiFetch<{ token: string; user: UserDTO }>('/api/auth/claim-admin', {
        method: 'POST',
        body: JSON.stringify({ passcode }),
      });
      setSessionToken(data.token);
      onUserUpdated(data.user);
      setPasscode('');
      setFeedback('Administrator access granted.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not grant admin access.');
    } finally {
      setClaiming(false);
    }
  };

  const handleSimAction = async (
    matchId: string,
    action: 'start' | 'pause' | 'resume' | 'step' | 'reset',
  ) => {
    setError('');
    setFeedback('');
    try {
      await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setFeedback(`Action "${action}" executed for match "${matchId}".`);
      await loadOverview();
      onMatchesChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Simulator command failed.');
    }
  };

  const handleCreateMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');
    try {
      await apiFetch('/api/admin/matches', {
        method: 'POST',
        body: JSON.stringify({
          id: newId,
          title: newTitle,
          format: newFormat,
          venue: newVenue || 'International Cricket Ground',
          teamAId: newTeamA,
          teamBId: newTeamB,
          oversLimit: newOvers,
        }),
      });
      setFeedback('Match created successfully.');
      setShowCreate(false);
      setNewId('');
      setNewTitle('');
      setNewVenue('');
      await loadOverview();
      onMatchesChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create match.');
    }
  };

  const handleDeleteMatch = async (matchId: string) => {
    setError('');
    try {
      await apiFetch(`/api/admin/matches/${encodeURIComponent(matchId)}`, {
        method: 'DELETE',
      });
      setFeedback(`Deleted match "${matchId}".`);
      await loadOverview();
      onMatchesChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete match.');
    }
  };

  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16">
        <div className="rounded-2xl bg-[#0D1424] border border-slate-800 p-8 text-center space-y-4">
          <Shield className="w-8 h-8 text-emerald-400 mx-auto" aria-hidden="true" />
          <h1 className="font-display text-2xl font-bold text-white">Administrator Console</h1>
          <p className="text-sm text-slate-400">
            Sign in with an administrator account to control live simulations, manage fixtures, and inspect activity.
          </p>
          <button
            type="button"
            onClick={onOpenAuth}
            className="px-5 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm cursor-pointer"
          >
            Sign In
          </button>
        </div>
      </div>
    );
  }

  if (user.role !== 'ADMIN') {
    return (
      <div className="max-w-lg mx-auto px-4 py-16">
        <div className="rounded-2xl bg-[#0D1424] border border-slate-800 p-8 space-y-4">
          <h1 className="font-display text-2xl font-bold text-white">Administrator Access Required</h1>
          <p className="text-sm text-slate-400">
            Your account ({user.email}) currently has the <strong>Fan</strong> role.
          </p>

          {(adminClaimAvailable || adminPasscodeConfigured) ? (
            <form onSubmit={handleClaimAdmin} className="space-y-3 pt-2 border-t border-slate-800">
              <p className="text-xs text-slate-300">
                {adminPasscodeConfigured
                  ? 'Enter your configured administrator setup passcode to elevate this account.'
                  : 'No administrator account exists yet. Complete one-time setup to claim administrator access for this account.'}
              </p>
              {adminPasscodeConfigured && (
                <input
                  type="password"
                  required
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Administrator setup passcode"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#070B14] border border-slate-700 text-sm text-white"
                />
              )}
              {error && (
                <div role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/40 rounded-lg px-3 py-2">
                  {error}
                </div>
              )}
              <button
                type="submit"
                disabled={claiming}
                className="w-full py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm cursor-pointer disabled:opacity-50"
              >
                {claiming ? 'Verifying...' : 'Claim Administrator Role'}
              </button>
            </form>
          ) : (
            <p className="text-xs text-slate-500 pt-2 border-t border-slate-800">
              Administrator access has already been assigned. Contact the existing administrator to update roles.
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-white">Admin Console</h1>
          <p className="text-sm text-slate-400 mt-1">
            Control live match simulators, create fixtures, and monitor fan activity.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            New Match
          </button>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-4 py-2 rounded-lg bg-[#0D1424] border border-slate-700 text-sm text-slate-200 hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            Refresh
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/35 px-4 py-2.5 text-sm text-emerald-300">
          {feedback}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-lg bg-rose-500/10 border border-rose-500/35 px-4 py-2.5 text-sm text-rose-300">
          {error}
        </div>
      )}

      {/* Summary metrics */}
      {overview && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { label: 'Total Matches', value: overview.stats.totalMatches },
            { label: 'Live Matches', value: overview.stats.liveMatches },
            { label: 'Registered Users', value: overview.stats.registeredUsers },
            { label: 'Active Streams', value: overview.stats.connectedClients },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl bg-[#0D1424] border border-slate-800 p-5"
            >
              <p className="text-xs text-slate-400">{stat.label}</p>
              <p className="font-mono text-3xl font-bold text-white tabular-nums mt-1">
                {stat.value}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Create Match Panel */}
      {showCreate && overview && (
        <form
          onSubmit={handleCreateMatch}
          className="rounded-xl bg-[#0D1424] border border-slate-700 p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          <div className="sm:col-span-2">
            <label className="block text-xs text-slate-400 mb-1">Match Title</label>
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="India Blues vs London Royals"
              className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Match Slug ID</label>
            <input
              type="text"
              required
              value={newId}
              onChange={(e) => setNewId(e.target.value)}
              placeholder="ind-eng-night"
              className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Format / Overs</label>
            <div className="flex gap-2">
              <select
                value={newFormat}
                onChange={(e) => setNewFormat(e.target.value as 'T20' | 'ODI')}
                className="flex-1 px-2.5 py-2 rounded-lg bg-[#070B14] border border-slate-700 text-sm text-white"
              >
                <option value="T20">T20</option>
                <option value="ODI">ODI</option>
              </select>
              <input
                type="number"
                min={1}
                max={50}
                value={newOvers}
                onChange={(e) => setNewOvers(Number(e.target.value))}
                className="w-20 px-2.5 py-2 rounded-lg bg-[#070B14] border border-slate-700 text-sm text-white font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Team A</label>
            <select
              value={newTeamA}
              onChange={(e) => setNewTeamA(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700 text-sm text-white"
            >
              {overview.teams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Team B</label>
            <select
              value={newTeamB}
              onChange={(e) => setNewTeamB(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700 text-sm text-white"
            >
              {overview.teams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Venue</label>
            <input
              type="text"
              value={newVenue}
              onChange={(e) => setNewVenue(e.target.value)}
              placeholder="Eden Gardens, Kolkata"
              className="w-full px-3 py-2 rounded-lg bg-[#070B14] border border-slate-700 text-sm text-white"
            />
          </div>
          <div className="flex items-end gap-2">
            <button
              type="submit"
              className="flex-1 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm cursor-pointer"
            >
              Create Match
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-3 py-2 rounded-lg bg-slate-800 text-slate-300 text-sm cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-800">
        {(['matches', 'balls', 'users', 'chat', 'predictions'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 capitalize transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === tab
                ? 'border-emerald-400 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {tab === 'balls' ? 'Ball Events' : tab}
          </button>
        ))}
      </div>

      {loading && !overview ? (
        <div className="h-60 rounded-xl bg-[#0D1424] border border-slate-800 animate-pulse" />
      ) : !overview ? null : (
        <div className="rounded-xl bg-[#0D1424] border border-slate-800 overflow-hidden">
          {activeTab === 'matches' && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#070B14] text-xs text-slate-400">
                  <tr>
                    <th className="text-left font-medium px-5 py-3">Match</th>
                    <th className="text-left font-medium px-5 py-3">Status</th>
                    <th className="text-left font-medium px-5 py-3">Score</th>
                    <th className="text-right font-medium px-5 py-3">Simulator Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {overview.matches.map((m) => {
                    const currInn =
                      m.innings.find((i) => i.inningsNumber === (m.state?.currentInnings ?? 1)) ??
                      m.innings[0];
                    return (
                      <tr key={m.id} className="hover:bg-slate-800/30">
                        <td className="px-5 py-3.5">
                          <p className="font-medium text-white">{m.title}</p>
                          <p className="text-xs text-slate-400 font-mono">ID: {m.id}</p>
                        </td>
                        <td className="px-5 py-3.5">
                          <LiveIndicatorText status={m.status} compact />
                        </td>
                        <td className="px-5 py-3.5 font-mono tabular-nums text-slate-200">
                          {currInn ? `${currInn.runs}/${currInn.wickets} (${currInn.overs})` : '—'}
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="flex items-center justify-end gap-1.5">
                            {m.status === 'LIVE' && !m.state?.simulatorPaused ? (
                              <button
                                type="button"
                                onClick={() => void handleSimAction(m.id, 'pause')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-amber-500/20 text-amber-300 text-xs font-medium hover:bg-amber-500/30 cursor-pointer"
                              >
                                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                                Pause
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleSimAction(m.id, m.state?.simulatorRunning ? 'resume' : 'start')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-500/20 text-emerald-300 text-xs font-medium hover:bg-emerald-500/30 cursor-pointer"
                              >
                                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                                {m.state?.simulatorRunning ? 'Resume' : 'Start'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleSimAction(m.id, 'step')}
                              title="Simulate 1 ball"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-slate-800 text-slate-200 text-xs hover:bg-slate-700 cursor-pointer"
                            >
                              <StepForward className="w-3.5 h-3.5" aria-hidden="true" />
                              +1 Ball
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSimAction(m.id, 'reset')}
                              title="Reset match"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-slate-800 text-slate-300 text-xs hover:bg-slate-700 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                              Reset
                            </button>
                            {!m.isDemo && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteMatch(m.id)}
                                aria-label={`Delete match ${m.title}`}
                                className="p-1.5 rounded-md text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'balls' && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#070B14] text-xs text-slate-400">
                  <tr>
                    <th className="text-left font-medium px-5 py-3">Match</th>
                    <th className="text-right font-medium px-5 py-3">Seq</th>
                    <th className="text-left font-medium px-5 py-3">Over</th>
                    <th className="text-left font-medium px-5 py-3">Event</th>
                    <th className="text-right font-medium px-5 py-3">Runs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {overview.recentBalls.map((b) => (
                    <tr key={b.id}>
                      <td className="px-5 py-2.5 font-mono text-xs text-slate-300">{b.matchId}</td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-400">{b.seq}</td>
                      <td className="px-5 py-2.5 font-mono tabular-nums text-slate-200">
                        Inn {b.inningsNumber} · {b.overNumber}.{b.ballInOver}
                      </td>
                      <td className="px-5 py-2.5 font-mono font-semibold text-emerald-400">{b.eventCode}</td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums text-white">{b.totalRuns}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'users' && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#070B14] text-xs text-slate-400">
                  <tr>
                    <th className="text-left font-medium px-5 py-3">Name</th>
                    <th className="text-left font-medium px-5 py-3">Email</th>
                    <th className="text-left font-medium px-5 py-3">Role</th>
                    <th className="text-right font-medium px-5 py-3">Joined</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {overview.users.map((u) => (
                    <tr key={u.id}>
                      <td className="px-5 py-3 font-medium text-white">{u.name}</td>
                      <td className="px-5 py-3 text-slate-300">{u.email}</td>
                      <td className="px-5 py-3 text-xs font-medium text-emerald-400">{u.role}</td>
                      <td className="px-5 py-3 text-right font-mono text-xs text-slate-400 tabular-nums">
                        {new Date(u.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'chat' && (
            <div className="divide-y divide-slate-800/80">
              {overview.recentChat.length === 0 ? (
                <div className="p-6 text-sm text-slate-400">No chat messages yet.</div>
              ) : (
                overview.recentChat.map((c) => (
                  <div key={c.id} className="px-5 py-3 flex items-start justify-between gap-4">
                    <div>
                      <p className="text-xs text-slate-400">
                        <span className="text-white font-medium">{c.userName}</span> · {c.matchId}
                      </p>
                      <p className="text-sm text-slate-200 mt-0.5">{c.text}</p>
                    </div>
                    <span className="text-xs font-mono text-slate-500 shrink-0 tabular-nums">
                      {new Date(c.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === 'predictions' && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#070B14] text-xs text-slate-400">
                  <tr>
                    <th className="text-left font-medium px-5 py-3">User</th>
                    <th className="text-left font-medium px-5 py-3">Match</th>
                    <th className="text-left font-medium px-5 py-3">Over</th>
                    <th className="text-left font-medium px-5 py-3">Bucket</th>
                    <th className="text-left font-medium px-5 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {overview.recentPredictions.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-6 text-center text-slate-400">
                        No predictions recorded yet.
                      </td>
                    </tr>
                  ) : (
                    overview.recentPredictions.map((p) => (
                      <tr key={p.id}>
                        <td className="px-5 py-3 text-white">{p.userName}</td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-400">{p.matchId}</td>
                        <td className="px-5 py-3 font-mono tabular-nums text-slate-300">
                          Inn {p.inningsNumber} · Ov {p.overNumber}
                        </td>
                        <td className="px-5 py-3 font-mono font-semibold text-white">{p.bucket}</td>
                        <td className="px-5 py-3 text-xs text-emerald-400">{p.status}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
