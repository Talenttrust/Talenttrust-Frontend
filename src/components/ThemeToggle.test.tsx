import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeToggle } from './ThemeToggle';

type ChangeListener = (event: { matches: boolean }) => void;

let changeListeners: ChangeListener[] = [];

function stubMatchMedia() {
  const mql = {
    matches: false,
    media: '(prefers-color-scheme: dark)',
    addEventListener: vi.fn((event: string, listener: ChangeListener) => {
      if (event === 'change') changeListeners.push(listener);
    }),
    removeEventListener: vi.fn((event: string, listener: ChangeListener) => {
      if (event === 'change') {
        changeListeners = changeListeners.filter((l) => l !== listener);
      }
    }),
  };

  // jsdom has no matchMedia; stub it so system mode works.
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockReturnValue(mql),
  });
}

beforeEach(() => {
  changeListeners = [];
  stubMatchMedia();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

describe('ThemeToggle', () => {
  it('renders System, Light and Dark buttons in a labelled group', () => {
    render(<ThemeToggle />);

    expect(screen.getByRole('group', { name: /theme/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'System' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Light' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dark' })).toBeInTheDocument();
  });

  it('marks System as pressed by default', () => {
    render(<ThemeToggle />);

    expect(screen.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('reflects a stored dark theme on mount', () => {
    localStorage.setItem('tt.theme', 'dark');
    render(<ThemeToggle />);

    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'false');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('reflects a stored light theme on mount', () => {
    localStorage.setItem('tt.theme', 'light');
    render(<ThemeToggle />);

    expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('updates the pressed button and data-theme when clicked', async () => {
    const user = userEvent.setup();
    render(<ThemeToggle />);

    await user.click(screen.getByRole('button', { name: 'Dark' }));
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('tt.theme')).toBe('dark');

    await user.click(screen.getByRole('button', { name: 'Light' }));
    expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'false');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    await user.click(screen.getByRole('button', { name: 'System' }));
    expect(screen.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(localStorage.getItem('tt.theme')).toBe('system');
  });

  it('is reachable by keyboard and activates with Enter', async () => {
    const user = userEvent.setup();
    render(<ThemeToggle />);

    await user.tab();
    const systemButton = screen.getByRole('button', { name: 'System' });
    expect(systemButton).toHaveFocus();

    await user.tab();
    const lightButton = screen.getByRole('button', { name: 'Light' });
    expect(lightButton).toHaveFocus();

    await user.tab();
    const darkButton = screen.getByRole('button', { name: 'Dark' });
    expect(darkButton).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(darkButton).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('activates a focused button with Space', async () => {
    const user = userEvent.setup();
    render(<ThemeToggle />);

    await user.tab();
    await user.tab();
    const lightButton = screen.getByRole('button', { name: 'Light' });
    expect(lightButton).toHaveFocus();

    await user.keyboard(' ');
    expect(lightButton).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('tt.theme')).toBe('light');
  });
});
