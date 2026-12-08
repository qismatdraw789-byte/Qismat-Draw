import { Clock, Lock, LogOut, Mail, Phone, RefreshCw, ShieldCheck, Wrench } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import {
  SUPPORT_EMAIL,
  SUPPORT_EMAIL_HREF,
  SUPPORT_PHONE_DISPLAY,
  SUPPORT_PHONE_HREF,
} from '../lib/supportConfig';
import type { MaintenanceSettings, UserProfile } from '../types/draw';

interface MaintenanceScreenProps {
  settings: MaintenanceSettings;
  user: UserProfile | null;
  onRefresh: () => void;
  onOpenAdminLogin: () => void;
  onSignOut?: () => void;
}

export function MaintenanceScreen({
  settings,
  user,
  onRefresh,
  onOpenAdminLogin,
  onSignOut,
}: MaintenanceScreenProps) {
  return (
    <div className="min-h-screen bg-[#F4F4F7] text-zinc-900 flex flex-col justify-between px-4 py-8 sm:py-12">
      {/* Top Brand Header */}
      <header className="max-w-2xl w-full mx-auto flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <BrandLogo className="w-9 h-9 rounded-xl shadow-sm shrink-0" />
          <span className="text-xl font-extrabold tracking-tight text-zinc-900 font-display whitespace-nowrap">
            Qismat Draw
          </span>
        </div>
        {user && onSignOut && (
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 text-xs font-semibold text-zinc-600 hover:text-zinc-900 hover:bg-white rounded-xl transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        )}
      </header>

      {/* Main Maintenance Notice Card */}
      <main className="max-w-xl w-full mx-auto my-8">
        <div className="bg-white border border-zinc-200 rounded-2xl p-6 sm:p-10 shadow-sm space-y-6">
          <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-800">
            <Wrench className="w-6 h-6" />
          </div>

          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-amber-800 tracking-wide">
              Application Maintenance
            </p>
            <h1
              className="text-2xl sm:text-3xl font-bold text-zinc-900 font-display leading-tight"
              style={{ textWrap: 'balance' }}
            >
              {settings.title || 'Scheduled Maintenance'}
            </h1>
            <p className="text-sm sm:text-base text-zinc-600 leading-relaxed whitespace-pre-line">
              {settings.message}
            </p>
          </div>

          {settings.estimatedReturn && (
            <div className="flex items-start gap-3 p-4 rounded-xl bg-zinc-50 border border-zinc-200">
              <Clock className="w-4 h-4 text-zinc-700 shrink-0 mt-0.5" />
              <div className="text-xs sm:text-sm text-zinc-700">
                <span className="font-semibold text-zinc-900">Expected Return: </span>
                <span>{settings.estimatedReturn}</span>
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-zinc-100 flex items-start gap-2.5 text-xs text-zinc-600">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              All purchased tickets, draw entries, winner records, and wallet balances remain safe
              and unchanged during maintenance.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Check Status
            </button>

            <div className="flex flex-wrap items-center gap-4 sm:ml-auto text-xs text-zinc-500">
              <a
                href={SUPPORT_PHONE_HREF}
                className="inline-flex items-center gap-1.5 hover:text-zinc-900 transition-colors"
              >
                <Phone className="w-3.5 h-3.5" />
                {SUPPORT_PHONE_DISPLAY}
              </a>
              <a
                href={SUPPORT_EMAIL_HREF}
                className="inline-flex items-center gap-1.5 hover:text-zinc-900 transition-colors"
              >
                <Mail className="w-3.5 h-3.5" />
                {SUPPORT_EMAIL}
              </a>
            </div>
          </div>
        </div>
      </main>

      {/* Footer with Discreet Admin Access Escape Hatch */}
      <footer className="max-w-2xl w-full mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-zinc-500">
        <span>&copy; {new Date().getFullYear()} Qismat Draw</span>
        <button
          type="button"
          onClick={onOpenAdminLogin}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 rounded-lg transition-colors cursor-pointer"
        >
          <Lock className="w-3.5 h-3.5" />
          Admin Sign In
        </button>
      </footer>
    </div>
  );
}
