import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTheme, type Theme } from './useTheme';

type ChangeListener = (event: { matches: boolean }) => void;

let changeListeners: ChangeListener[] = [];
let darkMatches = false;
let addEventListenerMock: ReturnType<typeof vi.fn>;
let removeEventListenerMock: ReturnType<typeof vi.fn>;
let matchMediaMock: ReturnType<typeof vi.fn>;

function makeMediaQueryList() {
  return {
    get matches() {
      return darkMatches;
    },
    media: '(prefers-color-scheme: dark)',
    addEventListener: addEventListenerMock,
    removeEventListener: removeEventListenerMock,
  };
}

beforeEach(() => {
  changeListeners = [];
  darkMatches = false;
  addEventListenerMock = vi.fn((event: string, listener: ChangeListener) => {
    if (event === 'change') changeListeners.push(listener);
  });
  removeEventListenerMock = vi.fn((event: string, listener: ChangeListener) => {
    if (event === 'change') {
      changeListeners = changeListeners.filter((l) => l !== listener);
    }
  });
  matchMediaMock = vi.fn().mockImplementation(() => makeMediaQueryList());

  // jsdom has no matchMedia; stub it for the hook's system mode listener.
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: matchMediaMock,
  });

  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

describe('useTheme – initial state', () => {
  it('starts as "system" before effects run', () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current[0]).toBe('system');
  });

  it('defaults to "system" when nothing is stored', () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current[0]).toBe('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it.each<Theme>(['light', 'dark', 'system'])(
    'reads stored "%s" on mount and applies it',
    (stored) => {
      localStorage.setItem('tt.theme', stored);
      const { result } = renderHook(() => useTheme());

      expect(result.current[0]).toBe(stored);
      if (stored === 'system') {
        expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
      } else {
        expect(document.documentElement.getAttribute('data-theme')).toBe(stored);
      }
    },
  );

  it('ignores unknown stored values and falls back to "system"', () => {
    localStorage.setItem('tt.theme', 'neon');
    const { result } = renderHook(() => useTheme());

    expect(result.current[0]).toBe('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('does not crash when localStorage.getItem throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });

    const { result } = renderHook(() => useTheme());

    expect(result.current[0]).toBe('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});

describe('useTheme – setTheme persistence and data-theme', () => {
  it.each<Theme>(['light', 'dark'])(
    'setTheme("%s") stores tt.theme and sets data-theme',
    (theme) => {
      const { result } = renderHook(() => useTheme());

      act(() => {
        result.current[1](theme);
      });

      expect(result.current[0]).toBe(theme);
      expect(localStorage.getItem('tt.theme')).toBe(theme);
      expect(document.documentElement.getAttribute('data-theme')).toBe(theme);
    },
  );

  it('setTheme("system") stores tt.theme and removes data-theme', () => {
    localStorage.setItem('tt.theme', 'dark');
    document.documentElement.setAttribute('data-theme', 'dark');
    const { result } = renderHook(() => useTheme());

    act(() => {
      result.current[1]('system');
    });

    expect(result.current[0]).toBe('system');
    expect(localStorage.getItem('tt.theme')).toBe('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('still applies the theme in memory when localStorage.setItem throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const { result } = renderHook(() => useTheme());

    act(() => {
      result.current[1]('dark');
    });

    expect(result.current[0]).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});

describe('useTheme – system matchMedia listener', () => {
  it('subscribes to prefers-color-scheme in system mode', () => {
    renderHook(() => useTheme());

    expect(matchMediaMock).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
    expect(addEventListenerMock).toHaveBeenCalledWith('change', expect.any(Function));
    expect(changeListeners).toHaveLength(1);
  });

  it('removes the listener on unmount', () => {
    const { unmount } = renderHook(() => useTheme());
    expect(changeListeners).toHaveLength(1);

    unmount();

    expect(removeEventListenerMock).toHaveBeenCalledWith('change', expect.any(Function));
    expect(changeListeners).toHaveLength(0);
  });

  it('removes the listener when the theme changes away from system', () => {
    const { result } = renderHook(() => useTheme());
    expect(changeListeners).toHaveLength(1);

    act(() => {
      result.current[1]('dark');
    });

    expect(removeEventListenerMock).toHaveBeenCalledWith('change', expect.any(Function));
    expect(changeListeners).toHaveLength(0);
  });

  it('does not subscribe to matchMedia when a manual theme is active', () => {
    localStorage.setItem('tt.theme', 'dark');
    renderHook(() => useTheme());

    expect(changeListeners).toHaveLength(0);
  });

  it('re-applies system mode on OS change without setting data-theme', () => {
    const { result } = renderHook(() => useTheme());
    expect(changeListeners).toHaveLength(1);

    act(() => {
      darkMatches = true;
      changeListeners.forEach((listener) => listener({ matches: true }));
    });

    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(result.current[0]).toBe('system');
  });
});
