import { vi } from 'vitest';

export function createMockHomey(initial: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = { ...initial };
  return {
    settings: {
      _store: store,
      get: vi.fn((key: string) => store[key] ?? null),
      set: vi.fn((key: string, value: unknown) => { store[key] = value; }),
    },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
}
