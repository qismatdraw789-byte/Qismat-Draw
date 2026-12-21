import { Home, ShoppingBag, Ticket, Trophy, Wallet } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import type { AppView } from './TopNav';

interface MobileBottomNavProps {
  currentView: AppView;
  cartCount: number;
  onNavigate: (view: AppView) => void;
}

export function MobileBottomNav({
  currentView,
  cartCount,
  onNavigate,
}: MobileBottomNavProps) {
  const { t } = useLanguage();
  const tabs: Array<{ id: AppView; label: string; icon: typeof Home; badge?: number }> = [
    { id: 'home', label: t('nav.home'), icon: Home },
    { id: 'live-draws', label: t('nav.draws'), icon: Trophy },
    { id: 'dashboard', label: t('nav.entries'), icon: Ticket },
    { id: 'winners', label: t('nav.winners'), icon: Wallet },
    { id: 'cart', label: t('nav.cart'), icon: ShoppingBag, badge: cartCount },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden fixed left-3 right-3 z-40 bottom-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div className="max-w-md mx-auto bg-white/95 backdrop-blur-md rounded-full shadow-[0_8px_28px_rgba(15,23,42,0.12)] border border-zinc-200/70 px-1.5 py-1.5">
        <div className="grid grid-cols-5 items-center gap-0.5">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = currentView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onNavigate(tab.id)}
                className={`relative min-h-[48px] rounded-full flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--qd-accent-soft)] text-[var(--qd-accent)]'
                    : 'text-[var(--qd-text-muted)] hover:text-[var(--qd-text-color)]'
                }`}
              >
                <div className="relative">
                  <Icon
                    className="w-5 h-5"
                    strokeWidth={active ? 2.4 : 1.8}
                    fill={active && tab.id === 'dashboard' ? 'currentColor' : 'none'}
                  />
                  {typeof tab.badge === 'number' && tab.badge > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[#E51B5D] text-white text-[10px] font-bold font-mono-tabular flex items-center justify-center">
                      {tab.badge}
                    </span>
                  )}
                </div>
                <span
                  className={`leading-none ${
                    active ? 'font-extrabold text-[var(--qd-accent)]' : 'font-medium'
                  }`}
                  style={{
                    fontFamily: 'var(--font-body)',
                    letterSpacing: 'var(--qd-letter-spacing)',
                    fontSize:
                      'clamp(9px, calc(var(--qd-nav-size, 14px) * 0.72 * var(--qd-font-scale, 1) * var(--qd-responsive-scale, 1)), 14px)',
                  }}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
