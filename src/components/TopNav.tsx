import { useState } from 'react';
import { Info, Languages, Menu, ShoppingBag, User, Wallet, X } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import type { UserProfile } from '../types/draw';
import { getInstalledMobileAppVersion } from '../lib/mobileAppConfig';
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
  onOpenProfile?: () => void;
  onOpenAbout?: () => void;
  hasAppUpdate?: boolean;
  latestAppVersion?: string;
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
  onOpenProfile,
  onOpenAbout,
  hasAppUpdate = false,
  latestAppVersion,
  onOpenAuth,
  onSignOut,
}: TopNavProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { lang, setLang, toggleLang, t } = useLanguage();

  const navItems: Array<{ id: AppView; label: string }> = [
    { id: 'home', label: t('nav.win') },
    { id: 'live-draws', label: t('nav.draws') },
    { id: 'winners', label: t('nav.winners') },
    ...(user
      ? [
          {
            id: 'dashboard' as AppView,
            label:
              unreadNotifications > 0
                ? `${t('nav.entries')} (${unreadNotifications})`
                : t('nav.entries'),
          },
        ]
      : []),
    ...(isAdmin
      ? [{ id: 'admin' as AppView, label: t('nav.admin') }]
      : [{ id: 'rules' as AppView, label: t('nav.rules') }]),
  ];

  const handleNavClick = (view: AppView) => {
    onNavigate(view);
    setMobileMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-zinc-200 pt-[env(safe-area-inset-top)]">
      <div className="max-w-7xl mx-auto px-2.5 sm:px-6 lg:px-8 h-14 md:h-16 flex items-center justify-between gap-1.5 sm:gap-4 md:gap-8">
        {/* Zone 1: Brand Logo + Dream-style Segmented Win|Draws Switcher on mobile */}
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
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
              className={`qd-btn-compact px-2 sm:px-3.5 py-1 sm:py-1.5 rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                currentView === 'home'
                  ? 'bg-white text-[var(--qd-text-color)] shadow-xs'
                  : 'text-[var(--qd-text-muted)] hover:text-[var(--qd-text-color)]'
              }`}
            >
              {t('nav.win')}
            </button>
            <button
              onClick={() => handleNavClick('live-draws')}
              className={`qd-btn-compact px-2 sm:px-3.5 py-1 sm:py-1.5 rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                currentView === 'live-draws'
                  ? 'bg-white text-[var(--qd-text-color)] shadow-xs'
                  : 'text-[var(--qd-text-muted)] hover:text-[var(--qd-text-color)]'
              }`}
            >
              {t('nav.draws')}
            </button>
          </div>
        </div>

        {/* Zone 2: Desktop Single-Line Typography Nav Links */}
        <nav className="hidden md:flex items-center gap-7 qd-nav-link text-[var(--qd-text-muted)]">
          {navItems.map((item) => {
            const active = currentView === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleNavClick(item.id)}
                className={`qd-nav-link whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'text-[var(--qd-text-color)] border-[var(--qd-accent)] font-semibold'
                    : 'border-transparent hover:text-[var(--qd-text-color)] hover:border-zinc-300'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          <button
            onClick={() => handleNavClick('cart')}
            className={`qd-nav-link whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              currentView === 'cart'
                ? 'text-[var(--qd-text-color)] border-[var(--qd-accent)] font-semibold'
                : 'border-transparent hover:text-[var(--qd-text-color)] hover:border-zinc-300'
            }`}
          >
            <ShoppingBag className="w-4 h-4" />
            {t('nav.cart')}
            {cartCount > 0 ? ` (${cartCount})` : ''}
          </button>
        </nav>

        {/* Zone 3: Top-Right Language + Wallet + Primary Action + Install App + Mobile Hamburger */}
        <div className="flex items-center gap-1 sm:gap-2.5 shrink-0">
          <div className="hidden md:flex items-center gap-2.5">
            <button
              type="button"
              onClick={toggleLang}
              title="Switch Language (English / اردو)"
              aria-label="Switch Language (English / Urdu)"
              className="qd-btn-compact inline-flex items-center justify-center gap-1.5 px-3 py-2 text-[var(--qd-text-color)] bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Languages className="w-3.5 h-3.5 text-[var(--qd-accent)] shrink-0" />
              <span>{lang === 'ur' ? 'اردو' : 'EN'}</span>
            </button>
            {user && onOpenWallet && (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenWallet();
                }}
                title="Open QismatDraw Wallet"
                className="qd-btn-compact inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-[var(--qd-accent)] bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] border border-[var(--qd-accent-border)] rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Wallet className="w-3.5 h-3.5 shrink-0" />
                <span className="font-mono-tabular">{walletBalanceLabel || t('nav.wallet')}</span>
              </button>
            )}
            {user ? (
              <button
                onClick={onSignOut}
                className="qd-btn-compact inline-flex items-center justify-center px-4 py-2 text-[var(--qd-text-color)] bg-white border border-zinc-300 rounded-full hover:bg-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t('nav.signOut')}
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => onOpenAuth('login')}
                  className="qd-btn-compact inline-flex items-center justify-center px-4 py-2 text-[var(--qd-text-color)] bg-white border border-zinc-300 rounded-full hover:bg-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t('nav.signIn')}
                </button>
                <button
                  onClick={() => onOpenAuth('register')}
                  className="qd-btn-compact inline-flex items-center justify-center px-5 py-2 text-[var(--qd-buy-btn-text)] bg-[var(--qd-buy-btn)] rounded-full hover:bg-[var(--qd-buy-btn-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t('nav.register')}
                </button>
              </div>
            )}
            <PWAInstallButton variant="header" />
          </div>

          <div className="md:hidden flex items-center gap-1 shrink-0">
            {user && onOpenWallet ? (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenWallet();
                }}
                aria-label={`Open My Wallet (${walletBalanceLabel || 'Wallet'})`}
                title="Open My Wallet"
                className="qd-btn-compact inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[var(--qd-accent)] bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] active:bg-[var(--qd-accent-soft-hover)] border border-[var(--qd-accent-border)] rounded-full transition-colors whitespace-nowrap shrink-0 max-w-[126px] cursor-pointer"
              >
                <Wallet className="w-3.5 h-3.5 shrink-0" />
                <span className="font-mono-tabular truncate">
                  {walletBalanceLabel || t('nav.wallet')}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAuth('login');
                }}
                aria-label="Sign in to open Wallet"
                title="Wallet"
                className="qd-btn-compact inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[var(--qd-accent)] bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] border border-[var(--qd-accent-border)] rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Wallet className="w-3.5 h-3.5 shrink-0" />
                <span>{t('nav.wallet')}</span>
              </button>
            )}
            <div className="hidden sm:inline-flex">
              <PWAInstallButton variant="header-mobile" />
            </div>
            <button
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center text-[var(--qd-text-color)] rounded-lg cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Hamburger Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-zinc-200 bg-white px-4 py-4 space-y-2 max-h-[calc(100vh-4rem)] overflow-y-auto">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => handleNavClick(item.id)}
              className={`qd-nav-link block w-full text-left px-3 py-2.5 rounded-lg ${
                currentView === item.id
                  ? 'bg-[var(--qd-accent-soft)] text-[var(--qd-accent)] font-semibold'
                  : 'text-[var(--qd-text-color)] hover:bg-zinc-50'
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
              className="qd-nav-link flex items-center justify-between w-full text-left px-3 py-2.5 rounded-lg text-[var(--qd-accent)] bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Wallet className="w-4 h-4" />
                {t('nav.myWallet')}
              </span>
              {walletBalanceLabel && (
                <span className="qd-label font-mono-tabular text-[var(--qd-accent)]">{walletBalanceLabel}</span>
              )}
            </button>
          )}
          {onOpenProfile && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenProfile();
              }}
              className="qd-nav-link flex items-center justify-between w-full text-left px-3 py-2.5 rounded-lg text-[var(--qd-text-color)] hover:bg-zinc-50 cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <User className="w-4 h-4 text-[var(--qd-text-muted)]" />
                {t('nav.profile')}
              </span>
              {user?.displayName && (
                <span className="qd-label text-[var(--qd-text-muted)] truncate max-w-[140px]">
                  {user.displayName}
                </span>
              )}
            </button>
          )}

          {/* Language Option: English & Urdu */}
          <div className="qd-nav-link flex items-center justify-between gap-2 w-full px-3 py-2 rounded-lg text-[var(--qd-text-color)]">
            <span className="inline-flex items-center gap-2 shrink-0">
              <Languages className="w-4 h-4 text-[var(--qd-text-muted)]" />
              <span>{t('nav.language')}</span>
            </span>
            <div
              role="group"
              aria-label="Select Language"
              className="inline-flex items-center p-0.5 bg-zinc-100 border border-zinc-200/80 rounded-full shrink-0"
            >
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`qd-btn-compact px-3 py-1 rounded-full transition-colors cursor-pointer ${
                  lang === 'en'
                    ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] shadow-xs'
                    : 'text-[var(--qd-text-muted)] hover:text-[var(--qd-text-color)]'
                }`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => setLang('ur')}
                className={`qd-btn-compact px-3 py-1 rounded-full transition-colors cursor-pointer ${
                  lang === 'ur'
                    ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] shadow-xs'
                    : 'text-[var(--qd-text-muted)] hover:text-[var(--qd-text-color)]'
                }`}
              >
                اردو
              </button>
            </div>
          </div>

          <button
            onClick={() => handleNavClick('rules')}
            className={`qd-nav-link block w-full text-left px-3 py-2.5 rounded-lg ${
              currentView === 'rules'
                ? 'bg-[var(--qd-accent-soft)] text-[var(--qd-accent)] font-semibold'
                : 'text-[var(--qd-text-color)] hover:bg-zinc-50'
            }`}
          >
            {t('nav.rulesLegal')}
          </button>
          <button
            onClick={() => handleNavClick('faq')}
            className={`qd-nav-link block w-full text-left px-3 py-2.5 rounded-lg ${
              currentView === 'faq'
                ? 'bg-[var(--qd-accent-soft)] text-[var(--qd-accent)] font-semibold'
                : 'text-[var(--qd-text-color)] hover:bg-zinc-50'
            }`}
          >
            {t('nav.supportFaq')}
          </button>
          {onOpenAbout && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenAbout();
              }}
              className="qd-nav-link flex items-center justify-between w-full text-left px-3 py-2.5 rounded-lg text-[var(--qd-text-color)] hover:bg-zinc-50 cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Info className="w-4 h-4 text-[var(--qd-text-muted)]" />
                {t('nav.about')}
              </span>
              {hasAppUpdate && latestAppVersion ? (
                <span className="px-2 py-0.5 rounded-full bg-[#FF2A6D] text-white text-[11px] font-bold">
                  {t('nav.update')} v{latestAppVersion}
                </span>
              ) : (
                <span className="qd-label font-mono-tabular text-[var(--qd-text-muted)]">
                  v{getInstalledMobileAppVersion()}
                </span>
              )}
            </button>
          )}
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
                className="qd-btn-text w-full py-2.5 text-[var(--qd-text-color)] bg-zinc-100 rounded-full cursor-pointer"
              >
                {t('nav.signOut')} ({user.displayName})
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenAuth('login');
                  }}
                  className="qd-btn-text py-2.5 text-[var(--qd-text-color)] border border-zinc-300 rounded-full cursor-pointer"
                >
                  {t('nav.login')}
                </button>
                <button
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenAuth('register');
                  }}
                  className="qd-btn-text py-2.5 text-[var(--qd-buy-btn-text)] bg-[var(--qd-buy-btn)] rounded-full cursor-pointer"
                >
                  {t('nav.register')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
