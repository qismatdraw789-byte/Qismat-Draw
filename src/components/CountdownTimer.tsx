import { useEffect, useRef, useState } from 'react';
import { getSyncedNowMs } from '../lib/liveBroadcastClient';

interface CountdownTimerProps {
  targetIso: string;
  compact?: boolean;
  variant?: 'default' | 'highlight' | 'stage' | 'refined';
  expiredLabel?: string;
  onComplete?: () => void;
}

interface TimeParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  expired: boolean;
}

function getRemainingParts(targetIso: string, nowMs = getSyncedNowMs()): TimeParts {
  const targetMs = new Date(targetIso).getTime();
  if (Number.isNaN(targetMs)) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: true };
  }
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: true };
  }
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return { days, hours, minutes, seconds, expired: false };
}

export function CountdownTimer({
  targetIso,
  compact = false,
  variant = 'default',
  expiredLabel,
  onComplete,
}: CountdownTimerProps) {
  const [parts, setParts] = useState<TimeParts>(() => getRemainingParts(targetIso));
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const completedTargetRef = useRef('');

  useEffect(() => {
    const initial = getRemainingParts(targetIso);
    setParts(initial);
    const interval = window.setInterval(() => {
      const next = getRemainingParts(targetIso);
      setParts((prev) => {
        if (!prev.expired && next.expired && completedTargetRef.current !== targetIso) {
          completedTargetRef.current = targetIso;
          window.setTimeout(() => {
            onCompleteRef.current?.();
          }, 0);
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [targetIso]);

  if (parts.expired) {
    const labelText = expiredLabel || (compact ? 'LIVE NOW' : 'LIVE NOW · Draw Window Open');
    if (variant === 'highlight' || variant === 'refined') {
      return (
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white font-mono-tabular text-xs font-bold uppercase tracking-wider shadow-xs">
          <span className="w-2 h-2 rounded-full bg-amber-300 animate-pulse" />
          <span>{labelText}</span>
        </div>
      );
    }
    if (variant === 'stage') {
      return (
        <div className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 font-mono-tabular text-xs sm:text-sm font-extrabold uppercase tracking-wider">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
          <span>{labelText}</span>
        </div>
      );
    }
    return (
      <span
        className={`font-mono-tabular text-xs font-semibold ${
          compact ? 'text-current' : 'text-emerald-700'
        }`}
      >
        {labelText}
      </span>
    );
  }

  const pad = (n: number) => String(n).padStart(2, '0');

  if (compact) {
    return (
      <span className="font-mono-tabular text-xs font-extrabold text-current tracking-tight">
        {parts.days > 0 ? `${parts.days}d ` : ''}
        {pad(parts.hours)}h : {pad(parts.minutes)}m : {pad(parts.seconds)}s
      </span>
    );
  }

  const units = [
    { label: 'Days', value: pad(parts.days), isSeconds: false },
    { label: 'Hours', value: pad(parts.hours), isSeconds: false },
    { label: 'Mins', value: pad(parts.minutes), isSeconds: false },
    { label: 'Secs', value: pad(parts.seconds), isSeconds: true },
  ];

  if (variant === 'refined') {
    return (
      <div className="grid grid-cols-4 gap-1.5 sm:gap-2 font-mono-tabular">
        {units.map((item) => (
          <div
            key={item.label}
            className={`rounded-xl py-2 px-1 text-center shadow-xs transition-colors ${
              item.isSeconds
                ? 'bg-[#F43F5E] border border-[#E11D48] text-white shadow-rose-500/20'
                : 'bg-zinc-950 border border-zinc-800 text-white'
            }`}
          >
            <div
              className={`text-lg sm:text-xl font-extrabold leading-none tracking-tight ${
                item.isSeconds ? 'text-white' : 'text-amber-300'
              }`}
            >
              {item.value}
            </div>
            <div
              className={`text-[9px] sm:text-[10px] font-bold uppercase tracking-wider mt-1 ${
                item.isSeconds ? 'text-rose-100' : 'text-zinc-400'
              }`}
            >
              {item.label}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'highlight') {
    return (
      <div className="grid grid-cols-4 gap-2 sm:gap-3 font-mono-tabular">
        {units.map((item) => (
          <div
            key={item.label}
            className={`rounded-xl py-2.5 sm:py-3 px-1.5 text-center shadow-sm transition-colors ${
              item.isSeconds
                ? 'bg-[#F43F5E] border border-[#E11D48] text-white shadow-rose-500/25'
                : 'bg-zinc-950 border border-zinc-800 text-white'
            }`}
          >
            <div
              className={`text-xl sm:text-3xl font-extrabold leading-none tracking-tight ${
                item.isSeconds ? 'text-white' : 'text-amber-300'
              }`}
            >
              {item.value}
            </div>
            <div
              className={`text-[10px] sm:text-[11px] font-bold uppercase tracking-wider mt-1.5 ${
                item.isSeconds ? 'text-rose-100' : 'text-zinc-400'
              }`}
            >
              {item.label}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'stage') {
    return (
      <div className="grid grid-cols-4 gap-2.5 sm:gap-3 font-mono-tabular">
        {units.map((item) => (
          <div
            key={item.label}
            className={`rounded-xl py-3 px-2 text-center border backdrop-blur-xs ${
              item.isSeconds
                ? 'bg-[#F43F5E]/90 border-rose-300/60 text-white shadow-lg shadow-rose-500/25'
                : 'bg-white/10 border-amber-400/40 text-white'
            }`}
          >
            <div
              className={`text-2xl sm:text-3xl font-extrabold leading-none tracking-tight ${
                item.isSeconds ? 'text-white' : 'text-amber-300'
              }`}
            >
              {item.value}
            </div>
            <div
              className={`text-[10px] sm:text-[11px] font-bold uppercase tracking-wider mt-1.5 ${
                item.isSeconds ? 'text-rose-100' : 'text-zinc-300'
              }`}
            >
              {item.label}
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-4 gap-2 font-mono-tabular">
      {units.map((item) => (
        <div
          key={item.label}
          className="bg-zinc-100 border border-zinc-200 rounded-lg py-2 px-1 text-center"
        >
          <div className="text-lg font-bold text-zinc-900 leading-none">{item.value}</div>
          <div className="text-[11px] text-zinc-500 mt-1">{item.label}</div>
        </div>
      ))}
    </div>
  );
}
