import React, { useState } from 'react';
import { LogOut, Menu, Shield, User, X } from 'lucide-react';
import type { AppRoute, UserDTO } from '../types';

interface NavbarProps {
  route: AppRoute;
  user: UserDTO | null;
  onNavigate: (route: AppRoute) => void;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export function Navbar({
  route,
  user,
  onNavigate,
  onOpenAuth,
  onLogout,
}: NavbarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const navItems: Array<{ label: string; target: AppRoute; active: boolean }> = [
    { label: 'Home', target: { name: 'home' }, active: route.name === 'home' },
    {
      label: 'Live Matches',
      target: { name: 'matches' },
      active: route.name === 'matches' || route.name === 'match',
    },
    {
      label: 'Predictions',
      target: { name: 'predictions' },
      active: route.name === 'predictions',
    },
    {
      label: 'Leaderboard',
      target: { name: 'leaderboard' },
      active: route.name === 'leaderboard',
    },
    { label: 'Ask AI', target: { name: 'ask' }, active: route.name === 'ask' },
  ];

  const handleNav = (target: AppRoute) => {
    onNavigate(target);
    setMobileMenuOpen(false);
    setProfileMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-40 bg-[#070B14]/92 backdrop-blur-md border-b border-slate-800/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Brand wordmark */}
        <button
          type="button"
          onClick={() => handleNav({ name: 'home' })}
          className="font-display text-lg font-extrabold tracking-tight text-white transition-opacity hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-md px-1"
        >
          KRIKBUZZ <span className="text-emerald-400">LIVE</span>
        </button>

        {/* Zone 2: Primary navigation links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          {navItems.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => handleNav(item.target)}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-sm ${
                item.active
                  ? 'text-white border-emerald-400'
                  : 'text-slate-400 border-transparent hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Account / Primary action */}
        <div className="flex items-center gap-3 shrink-0">
          {user ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                aria-expanded={profileMenuOpen}
                aria-label="Open account menu"
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0D1424] border border-slate-700/80 text-sm text-slate-100 hover:border-slate-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <User className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="max-w-[120px] truncate">{user.name}</span>
              </button>

              {profileMenuOpen && (
                <div
                  className="absolute right-0 mt-2 w-56 rounded-xl bg-[#0D1424] border border-slate-700/80 shadow-xl py-2 z-50"
                  role="menu"
                >
                  <div className="px-4 py-2 border-b border-slate-800">
                    <p className="text-sm font-semibold text-white truncate">{user.name}</p>
                    <p className="text-xs text-slate-400 truncate">{user.email}</p>
                    <p className="text-xs text-emerald-400 mt-0.5 font-medium">
                      Role: {user.role === 'ADMIN' ? 'Administrator' : 'Fan'}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleNav({ name: 'admin' })}
                    className="w-full flex items-center gap-2.5 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800/70 transition-colors text-left cursor-pointer"
                  >
                    <Shield className="w-4 h-4 text-slate-400" aria-hidden="true" />
                    Admin Console
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      onLogout();
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-2 text-sm text-rose-400 hover:bg-slate-800/70 transition-colors text-left cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" aria-hidden="true" />
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
            >
              Sign In
            </button>
          )}

          {/* Mobile menu button */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
            className="md:hidden p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800/70 cursor-pointer"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden bg-[#0B1120] border-t border-slate-800 px-4 py-3 space-y-1"
        >
          {navItems.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => handleNav(item.target)}
              className={`block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                item.active
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => handleNav({ name: 'admin' })}
            className={`block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
              route.name === 'admin'
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
            }`}
          >
            Admin Console
          </button>
        </nav>
      )}
    </header>
  );
}
