import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Globe, Search, X } from 'lucide-react';
import {
  buildInternationalCallingNumber,
  COUNTRY_BY_ISO,
  COUNTRY_CALLING_CODES,
  parsePhoneToCountryAndNational,
} from '../lib/callingCodes';

interface CallingNumberInputProps {
  countryIso: string;
  nationalNumber: string;
  onChangeCountryIso: (iso: string) => void;
  onChangeNationalNumber: (nextNational: string) => void;
  required?: boolean;
  disabled?: boolean;
  id?: string;
  focusBorderClass?: string;
}

export function CallingNumberInput({
  countryIso,
  nationalNumber,
  onChangeCountryIso,
  onChangeNationalNumber,
  required = true,
  disabled = false,
  id,
  focusBorderClass = 'focus:border-[var(--qd-accent)]',
}: CallingNumberInputProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selected = COUNTRY_BY_ISO[countryIso] || COUNTRY_CALLING_CODES[0];

  const filteredCountries = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^\+/, '');
    if (!q) return COUNTRY_CALLING_CODES;
    return COUNTRY_CALLING_CODES.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.iso.toLowerCase().includes(q) ||
        c.dialCode.includes(q)
    );
  }, [search]);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKey);
    window.setTimeout(() => searchInputRef.current?.focus(), 0);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [dropdownOpen]);

  const preview = useMemo(
    () => buildInternationalCallingNumber(selected.iso, nationalNumber),
    [selected.iso, nationalNumber]
  );

  const handleTelChange = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.startsWith('+') || trimmed.startsWith('00')) {
      const parsed = parsePhoneToCountryAndNational(trimmed, selected.iso);
      if (parsed.iso !== selected.iso) {
        onChangeCountryIso(parsed.iso);
      }
      onChangeNationalNumber(parsed.national);
      return;
    }
    // Keep digits, spaces, and dashes only for clean input
    onChangeNationalNumber(raw.replace(/[^\d\s()-]/g, '').slice(0, 20));
  };

  return (
    <div ref={containerRef} className="relative space-y-1.5">
      <div className="flex items-stretch gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setSearch('');
            setDropdownOpen((prev) => !prev);
          }}
          aria-haspopup="listbox"
          aria-expanded={dropdownOpen}
          aria-label={`Country calling code ${selected.name} +${selected.dialCode}`}
          className="inline-flex items-center gap-1.5 px-3 py-2.5 bg-zinc-50 hover:bg-zinc-100 disabled:opacity-60 border border-zinc-300 rounded-lg text-xs font-bold text-zinc-900 shrink-0 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Globe className="w-3.5 h-3.5 text-[var(--qd-accent)] shrink-0" />
          <span className="font-mono-tabular">
            {selected.iso} +{selected.dialCode}
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-zinc-500 transition-transform ${
              dropdownOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        <input
          id={id}
          type="tel"
          required={required}
          disabled={disabled}
          minLength={5}
          maxLength={24}
          autoComplete="tel-national"
          value={nationalNumber}
          onChange={(e) => handleTelChange(e.target.value)}
          placeholder={selected.example}
          className={`flex-1 min-w-0 px-3.5 py-2.5 text-sm font-mono-tabular border border-zinc-300 rounded-lg focus:outline-none ${focusBorderClass}`}
        />
      </div>

      {dropdownOpen && (
        <div
          role="listbox"
          aria-label="Select country calling code"
          className="absolute left-0 right-0 top-full mt-1 z-40 bg-white border border-zinc-200 rounded-xl shadow-xl overflow-hidden"
        >
          <div className="p-2 border-b border-zinc-100 flex items-center gap-2 bg-zinc-50">
            <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search country or code (+971, UK, USA, 92...)"
              className="flex-1 min-w-0 text-xs bg-transparent text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="max-h-52 overflow-y-auto divide-y divide-zinc-100">
            {filteredCountries.length === 0 ? (
              <div className="px-3 py-4 text-xs text-zinc-500 text-center">
                No matching country found.
              </div>
            ) : (
              filteredCountries.map((country) => {
                const isSelected = country.iso === selected.iso;
                return (
                  <button
                    key={country.iso}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onChangeCountryIso(country.iso);
                      setDropdownOpen(false);
                    }}
                    className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[var(--qd-accent-soft)] text-[var(--qd-accent)] font-bold'
                        : 'text-zinc-800 hover:bg-zinc-50'
                    }`}
                  >
                    <span className="truncate">
                      {country.name}{' '}
                      <span className="text-zinc-400 font-mono-tabular">({country.iso})</span>
                    </span>
                    <span className="font-mono-tabular font-semibold shrink-0">
                      +{country.dialCode}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {preview.e164 && (
        <div className="text-[11px] text-zinc-500 font-mono-tabular">
          {selected.name} · Full number: <strong className="text-zinc-700">{preview.e164}</strong>
        </div>
      )}
    </div>
  );
}
