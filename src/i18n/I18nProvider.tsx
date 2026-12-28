'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { safeGet, safeSet } from '@/lib/safeStorage';
import en, { type Messages } from './en';
import es from './es';

// ── Types ─────────────────────────────────────────────────────────────────

export type Locale = 'en' | 'es';

/** Flattened dot-path key of the Messages tree, e.g. "header.launchApp". */
type DotPath<T, Prefix extends string = ''> = {
  [K in keyof T]: K extends string
    ? T[K] extends Record<string, unknown>
      ? DotPath<T[K], `${Prefix}${K}.`>
      : `${Prefix}${K}`
    : never;
}[keyof T];

export type MessageKey = DotPath<Messages>;

export interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
  formatNumber: (value: number, opts?: Intl.NumberFormatOptions) => string;
  formatDate: (value: string | number | Date, opts?: Intl.DateTimeFormatOptions) => string;
}

// ── Catalog map ───────────────────────────────────────────────────────────

const CATALOGS: Record<Locale, Messages> = { en, es };

const SUPPORTED_LOCALES: Locale[] = ['en', 'es'];

const STORAGE_KEY = 'tt.locale.v1';

// ── Helpers ───────────────────────────────────────────────────────────────

function resolveDefault(): Locale {
  if (typeof navigator === 'undefined') return 'en';
  const lang = navigator.language ?? '';
  if (lang.startsWith('es')) return 'es';
  return 'en';
}

function readStored(): Locale | null {
  const v = safeGet(STORAGE_KEY);
  if (v === 'en' || v === 'es') return v;
  return null;
}

/**
 * Retrieve a deeply nested string value by dot-separated key.
 * Returns the key itself when the path cannot be resolved (safe fallback).
 */
function resolve(catalog: Messages, key: string): string {
  const parts = key.split('.');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let node: any = catalog;
  for (const part of parts) {
    if (node == null || typeof node !== 'object') return key;
    node = node[part];
  }
  return typeof node === 'string' ? node : key;
}

/**
 * Replace `{name}` placeholders in a string.
 * Example: interpolate("Hello {name}!", { name: "world" }) → "Hello world!"
 */
function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, k) => {
    const v = vars[k];
    return v !== undefined ? String(v) : `{${k}}`;
  });
}

// ── Context ───────────────────────────────────────────────────────────────

const I18nContext = createContext<I18nContextValue | null>(null);

/** English-only fallback used when there is no <I18nProvider> ancestor. */
function makeFallback(): I18nContextValue {
  const catalog = CATALOGS['en'];
  const t = (key: MessageKey, vars?: Record<string, string | number>) =>
    interpolate(resolve(catalog, key as string), vars);
  const formatNumber = (value: number, opts?: Intl.NumberFormatOptions) => {
    try { return new Intl.NumberFormat('en', opts).format(value); } catch { return String(value); }
  };
  const formatDate = (value: string | number | Date, opts?: Intl.DateTimeFormatOptions) => {
    try {
      return new Intl.DateTimeFormat('en', opts).format(
        typeof value === 'string' ? new Date(value) : value,
      );
    } catch { return String(value); }
  };
  return { locale: 'en', setLocale: () => undefined, t, formatNumber, formatDate };
}

// ── Provider ──────────────────────────────────────────────────────────────

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>('en');

  // On mount: read stored preference, then fall back to navigator.language.
  useEffect(() => {
    const stored = readStored();
    const resolved = stored ?? resolveDefault();
    setLocaleState(resolved);
    document.documentElement.lang = resolved;
  }, []);

  const setLocale = useCallback((next: Locale) => {
    if (!SUPPORTED_LOCALES.includes(next)) return;
    safeSet(STORAGE_KEY, next);
    setLocaleState(next);
    document.documentElement.lang = next;
  }, []);

  const catalog = CATALOGS[locale];

  const t = useCallback(
    (key: MessageKey, vars?: Record<string, string | number>): string => {
      const raw = resolve(catalog, key as string);
      return interpolate(raw, vars);
    },
    [catalog],
  );

  const formatNumber = useCallback(
    (value: number, opts?: Intl.NumberFormatOptions): string => {
      try {
        return new Intl.NumberFormat(locale, opts).format(value);
      } catch {
        return String(value);
      }
    },
    [locale],
  );

  const formatDate = useCallback(
    (value: string | number | Date, opts?: Intl.DateTimeFormatOptions): string => {
      try {
        return new Intl.DateTimeFormat(locale, opts).format(
          typeof value === 'string' ? new Date(value) : value,
        );
      } catch {
        return String(value);
      }
    },
    [locale],
  );

  const contextValue = useMemo<I18nContextValue>(
    () => ({ locale, setLocale, t, formatNumber, formatDate }),
    [locale, setLocale, t, formatNumber, formatDate],
  );

  return <I18nContext.Provider value={contextValue}>{children}</I18nContext.Provider>;
}

// ── Hooks ─────────────────────────────────────────────────────────────────

/**
 * Access the full i18n context (locale, setLocale, t, formatNumber, formatDate).
 * Falls back to the English catalog when used outside <I18nProvider>
 * (e.g. in unit tests that render components in isolation).
 */
export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) return makeFallback();
  return ctx;
}

/**
 * Convenience shorthand that returns only the `t` translator function.
 */
export function useT(): I18nContextValue['t'] {
  return useI18n().t;
}
