import React from 'react';
import type { TeamDTO } from '../types';

export const TEAM_IMAGES = {
  stadiumHero: '/src/assets/images/stadium_hero_night_1798193079240.jpg',
  battingAction: '/src/assets/images/cricket_batting_action_1798193077319.jpg',
  bowlingAction: '/src/assets/images/cricket_bowling_action_1798193077461.jpg',
  ballPitch: '/src/assets/images/cricket_ball_pitch_1798193077076.jpg',
};

export function TeamBadge({
  team,
  size = 'md',
}: {
  team: TeamDTO | null;
  size?: 'sm' | 'md' | 'lg';
}) {
  const dims =
    size === 'sm'
      ? 'w-7 h-7 text-[10px]'
      : size === 'lg'
        ? 'w-12 h-12 text-sm'
        : 'w-9 h-9 text-xs';
  const bg = team?.primaryColor ?? '#1E293B';
  const border = team?.secondaryColor ?? '#475569';
  const label = team?.shortName ?? 'TM';

  return (
    <div
      className={`${dims} rounded-lg flex items-center justify-center font-display font-bold tracking-wide text-white shrink-0 select-none border`}
      style={{
        backgroundColor: `${bg}CC`,
        borderColor: `${border}66`,
      }}
      aria-hidden="true"
    >
      {label}
    </div>
  );
}

export function BallOutcomeCell({
  eventCode,
  isWicket,
  isFour,
  isSix,
  extraType,
}: {
  eventCode: string;
  isWicket?: boolean;
  isFour?: boolean;
  isSix?: boolean;
  extraType?: string | null;
}) {
  let classes =
    'bg-slate-800/90 text-slate-200 border-slate-700/80';
  if (isWicket || eventCode === 'W') {
    classes = 'bg-rose-600 text-white border-rose-500';
  } else if (isSix || eventCode === '6') {
    classes = 'bg-emerald-500 text-slate-950 border-emerald-400 font-bold';
  } else if (isFour || eventCode === '4') {
    classes = 'bg-sky-500 text-slate-950 border-sky-400 font-bold';
  } else if (extraType || eventCode.includes('WD') || eventCode.includes('NB')) {
    classes = 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  } else if (eventCode === '0') {
    classes = 'bg-slate-900 text-slate-400 border-slate-800';
  }

  return (
    <span
      className={`inline-flex items-center justify-center min-w-[30px] h-[30px] px-1.5 rounded-md border font-mono text-xs font-semibold tabular-nums shrink-0 ${classes}`}
      title={
        isWicket
          ? 'Wicket'
          : isSix
            ? 'Six'
            : isFour
              ? 'Four'
              : extraType === 'WIDE'
                ? 'Wide'
                : extraType === 'NO_BALL'
                  ? 'No Ball'
                  : `${eventCode} runs`
      }
    >
      {eventCode}
    </span>
  );
}

export function LiveIndicatorText({
  status,
  compact = false,
}: {
  status: string;
  compact?: boolean;
}) {
  if (status === 'LIVE') {
    return (
      <span className="inline-flex items-center gap-1.5 text-emerald-400 font-semibold text-xs whitespace-nowrap shrink-0">
        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-live-dot" aria-hidden="true" />
        {compact ? 'Live' : 'Live now'}
      </span>
    );
  }
  if (status === 'PAUSED') {
    return (
      <span className="text-amber-400 font-semibold text-xs whitespace-nowrap shrink-0">
        Paused
      </span>
    );
  }
  if (status === 'COMPLETED') {
    return (
      <span className="text-slate-400 font-medium text-xs whitespace-nowrap shrink-0">
        Completed
      </span>
    );
  }
  return (
    <span className="text-sky-400 font-medium text-xs whitespace-nowrap shrink-0">
      Upcoming
    </span>
  );
}

export function SafeImage({
  src,
  alt,
  className = '',
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = React.useState(false);
  if (failed) {
    return (
      <div
        className={`bg-gradient-to-br from-[#0F172A] via-[#0B1120] to-[#064E3B]/40 flex items-center justify-center ${className}`}
        role="img"
        aria-label={alt}
      />
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
