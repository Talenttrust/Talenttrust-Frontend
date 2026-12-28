'use client';

import { useI18n, type Locale } from './I18nProvider';

const OPTIONS: { value: Locale; label: string }[] = [
  { value: 'en', label: 'EN' },
  { value: 'es', label: 'ES' },
];

export function LanguageSwitcher() {
  const { locale, setLocale, t } = useI18n();

  return (
    <div
      className="theme-toggle"
      role="group"
      aria-label={t('langSwitcher.ariaLabel')}
    >
      {OPTIONS.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          className="theme-btn"
          aria-pressed={locale === value}
          aria-label={label}
          onClick={() => setLocale(value)}
        >
          <span className="theme-btn-label">{label}</span>
        </button>
      ))}
    </div>
  );
}
