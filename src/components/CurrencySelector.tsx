import { Globe } from 'lucide-react';
import { getCurrencyOption, WORLD_CURRENCIES } from '../lib/currencies';

interface CurrencySelectorProps {
  value: string;
  adminDefaultCode: string;
  hasCustomerOverride: boolean;
  onChange: (code: string) => void;
  onResetToDefault?: () => void;
  compact?: boolean;
}

export function CurrencySelector({
  value,
  adminDefaultCode,
  hasCustomerOverride,
  onChange,
  onResetToDefault,
  compact = false,
}: CurrencySelectorProps) {
  const activeOption = getCurrencyOption(value);

  return (
    <div className="inline-flex items-center gap-1.5 bg-white border border-zinc-200 rounded-full px-3 py-1.5 shadow-2xs">
      <Globe className="w-3.5 h-3.5 text-[var(--qd-accent)] shrink-0" />
      {!compact && (
        <span className="qd-label text-[var(--qd-text-muted)] whitespace-nowrap hidden sm:inline">
          Currency:
        </span>
      )}
      <select
        aria-label="Select country currency"
        value={activeOption.code}
        onChange={(e) => onChange(e.target.value)}
        className="qd-btn-compact text-[var(--qd-text-color)] bg-transparent focus:outline-none cursor-pointer max-w-[190px] sm:max-w-[230px] truncate pr-1"
      >
        {WORLD_CURRENCIES.map((c) => (
          <option key={c.code} value={c.code}>
            {c.code} — {c.country} ({c.name})
          </option>
        ))}
      </select>
      {hasCustomerOverride && onResetToDefault && activeOption.code !== adminDefaultCode && (
        <button
          type="button"
          onClick={onResetToDefault}
          title={`Reset to default (${adminDefaultCode})`}
          className="qd-label text-[var(--qd-accent)] hover:underline pl-1 border-l border-zinc-200 whitespace-nowrap cursor-pointer"
        >
          Reset
        </button>
      )}
    </div>
  );
}
