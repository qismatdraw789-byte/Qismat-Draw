import { useState } from 'react';
import { Menu, ShoppingBag, Wallet, X } from 'lucide-react';
import type { UserProfile } from '../types/draw';
import { BrandLogo } from './BrandLogo';
import { PWAInstallButton } from './PWAInstallButton';

export type AppView =
  | 'home'
  | 'live-draws'
  | 'winners'
  | 'dashboard'
  | 'admin'
  | 'rules'
  | 'faq'
  | 'cart'
  | 'download';

interface TopNavProps {
  currentView: AppView;
  onNavigate: (view: AppView) => void;
  user: UserProfile | null;
  isAdmin: boolean;
  unreadNotifications: number;
  cartCount: number;
  walletBalanceLabel?: string;
  onOpenWallet?: () => void;
  onOpenAuth: (mode: 'login' | 'register') => void;
  onSignOut: () => void;
}

export function TopNav({
  currentView,
  onNavigate,
  user,
  isAdmin,
  unreadNotifications,
  cartCount,
  walletBalanceLabel,
  onOpenWallet,
  onOpenAuth,
  onSignOut,
}: TopNavProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems: Array<{ id: AppView; label: string }> = [
    { id: 'home', label: 'Win' },
    { id: 'live-draws', label: 'Draws' },
    { id: 'winners', label: 'Winners' },
    ...(user
      ? [
          {
            id: 'dashboard' as AppView,
            label: unreadNotifications > 0 ? `Entries (${unreadNotifications})` : 'Entries',
          },
        ]
      : []),
    ...(isAdmin
      ? [{ id: 'admin' as AppView, label: 'Admin' }]
      : [{ id: 'rules' as AppView, label: 'Rules' }]),
  ];

  const handleNavClick = (view: AppView) => {
    onNavigate(view);
    setMobileMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-zinc-200 pt-[env(safe-area-inset-top)]">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-14 md:h-16 flex items-center justify-between gap-2 sm:gap-4 md:gap-8">
        {/* Zone 1: Brand Logo + Dream-style Segmented Win|Draws Switcher on mobile */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={() => handleNavClick('home')}
            aria-label="QismatDraw Home"
            className="hidden md:inline-flex items-center whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity cursor-pointer"
          >
            <BrandLogo size="md" showWordmark />
          </button>

          <button
            type="button"
            onClick={() => handleNavClick('home')}
            aria-label="QismatDraw Home"
            className="md:hidden inline-flex items-center shrink-0 cursor-pointer"
          >
            <BrandLogo size="sm" showWordmark />
          </button>

          {/* Mobile Dream Dubai style Win | Draws Toggle */}
          <div className="md:hidden flex items-center p-0.5 sm:p-1 bg-zinc-100 rounded-full shrink-0">
            <button
              onClick={() => handleNavClick('home')}
              className={`px-2.5 sm:px-3.5 py-1 sm:py-1.5 text-[11px] sm:text-xs font-bold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                currentView === 'home'
                  ? 'bg-white text-zinc-900 shadow-xs'
                  : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              Win
            </button>
            <button
              onClick={() => handleNavClick('live-draws')}
              className={`px-2.5 sm:px-3.5 py-1 sm:py-1.5 text-[11px] sm:text-xs font-bold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                currentView === 'live-draws'
                  ? 'bg-white text-zinc-900 shadow-xs'
                  : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              Draws
            </button>
          </div>
        </div>

        {/* Zone 2: Desktop Single-Line Typography Nav Links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-600">
          {navItems.map((item) => {
            const active = currentView === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleNavClick(item.id)}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'text-zinc-900 border-[#312ECB] font-semibold'
                    : 'border-transparent hover:text-zinc-900 hover:border-zinc-300'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          {user && onOpenWallet && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenWallet();
              }}
              title="Open QismatDraw Wallet"
              className="whitespace-nowrap shrink-0 py-1 border-b-2 border-transparent hover:text-zinc-900 hover:border-zinc-300 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Wallet className="w-4 h-4 text-[#312ECB]" />
              <span className="font-mono-tabular">{walletBalanceLabel || 'Wallet'}</span>
            </button>
          )}
          <button
            onClick={() => handleNavClick('cart')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              currentView === 'cart'
                ? 'text-zinc-900 border-[#312ECB] font-semibold'
                : 'border-transparent hover:text-zinc-900 hover:border-zinc-300'
            }`}
          >
            <ShoppingBag className="w-4 h-4" />
            Cart{cartCount > 0 ? ` (${cartCount})` : ''}
          </button>
        </nav>

        {/* Zone 3: Single Primary Action + Top-Right Install App + Mobile Hamburger */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <div className="hidden md:flex items-center gap-2.5">
            {user ? (
              <button
                onClick={onSignOut}
                className="inline-flex items-center justify-center px-4 py-2 text-xs font-semibold text-zinc-900 bg-white border border-zinc-300 rounded-full hover:bg-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign Out
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => onOpenAuth('login')}
                  className="inline-flex items-center justify-center px-4 py-2 text-xs font-semibold text-zinc-900 bg-white border border-zinc-300 rounded-full hover:bg-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Sign In
                </button>
                <button
                  onClick={() => onOpenAuth('register')}
                  className="inline-flex items-center justify-center px-5 py-2 text-xs font-bold text-white bg-[#312ECB] rounded-full hover:bg-[#2522B4] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Register
                </button>
              </div>
            )}
            <PWAInstallButton variant="header" />
          </div>

          <div className="md:hidden flex items-center gap-1 shrink-0">
            <PWAInstallButton variant="header-mobile" />
            <button
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center text-zinc-800 hover:text-zinc-900 rounded-lg cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Hamburger Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-zinc-200 bg-white px-4 py-4 space-y-2">
          <div className="px-3 pb-2">
            <BrandLogo size="sm" showWordmark />
          </div>
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => handleNavClick(item.id)}
              className={`block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium ${
                currentView === item.id
                  ? 'bg-indigo-50 text-[#312ECB] font-semibold'
                  : 'text-zinc-700 hover:bg-zinc-50'
              }`}
            >
              {item.label}
            </button>
          ))}
          {user && onOpenWallet && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenWallet();
              }}
              className="flex items-center justify-between w-full text-left px-3 py-2.5 rounded-lg text-sm font-semibold text-[#312ECB] bg-indigo-50/70 hover:bg-indigo-100/70"
            >
              <span className="inline-flex items-center gap-2">
                <Wallet className="w-4 h-4" />
                My Wallet
              </span>
              {walletBalanceLabel && (
                <span className="font-mono-tabular text-xs font-bold">{walletBalanceLabel}</span>
              )}
            </button>
          )}
          <button
            onClick={() => handleNavClick('rules')}
            className={`block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium ${
              currentView === 'rules'
                ? 'bg-indigo-50 text-[#312ECB] font-semibold'
                : 'text-zinc-700 hover:bg-zinc-50'
            }`}
          >
            Rules &amp; Legal
          </button>
          <button
            onClick={() => handleNavClick('faq')}
            className={`block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium ${
              currentView === 'faq'
                ? 'bg-indigo-50 text-[#312ECB] font-semibold'
                : 'text-zinc-700 hover:bg-zinc-50'
            }`}
          >
            Support &amp; FAQ
          </button>
          <div className="pt-1">
            <PWAInstallButton
              variant="drawer"
              onAfterClick={() => setMobileMenuOpen(false)}
            />
          </div>
          <div className="pt-2 border-t border-zinc-200">
            {user ? (
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  onSignOut();
                }}
                className="w-full py-2.5 text-sm font-semibold text-zinc-900 bg-zinc-100 rounded-full"
              >
                Sign Out ({user.displayName})
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenAuth('login');
                  }}
                  className="py-2.5 text-sm font-semibold text-zinc-900 border border-zinc-300 rounded-full"
                >
                  Login
                </button>
                <button
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenAuth('register');
                  }}
                  className="py-2.5 text-sm font-bold text-white bg-[#312ECB] rounded-full"
                >
                  Register
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
