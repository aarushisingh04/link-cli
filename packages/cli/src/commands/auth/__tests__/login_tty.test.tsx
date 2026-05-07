import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createAuthCli } from '../index';
import { storage } from '@stripe/link-sdk';
import { render } from 'ink';
import { Cli } from 'incur';
import React from 'react';

vi.mock('@stripe/link-sdk', () => ({
  storage: {
    getAuth: vi.fn(),
    isAuthenticated: vi.fn(),
    setPendingDeviceAuth: vi.fn(),
    clearAuth: vi.fn(),
    clearPendingDeviceAuth: vi.fn(),
    deleteConfig: vi.fn(),
    getPath: vi.fn(),
  },
}));

vi.mock('ink', () => ({
  render: vi.fn(),
}));

// Helper: collect all yielded values + the final return from an async generator
async function collect<T>(gen: AsyncGenerator<T>): Promise<{ yields: T[]; returned: T | undefined }> {
  const yields: T[] = [];
  let result = await gen.next();
  while (!result.done) {
    yields.push(result.value);
    result = await gen.next();
  }
  return { yields, returned: result.value };
}

describe('auth login TTY mode', () => {
  const authResource = {
    initiateDeviceAuth: vi.fn(),
    pollDeviceAuth: vi.fn(),
    refreshToken: vi.fn(),
    revokeToken: vi.fn(),
  } as any;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  const getLoginCommand = (authCli: any) => {
    // Reaching into incur internals to get the command instance for a surgical unit test.
    // While this relies on implementation details, it allows testing the 'run' handler
    // directly without the overhead of mocking the entire CLI lifecycle (serve/fetch).
    // incur ^0.4.1 exports toCommands WeakMap from its Cli module.
    const commands = (Cli as any).toCommands.get(authCli);
    return commands.get('login');
  };

  function setupInkMock() {
    let resolveExit!: () => void;
    const exitPromise = new Promise<void>((resolve) => { resolveExit = resolve; });
    (render as any).mockReturnValue({ waitUntilExit: () => exitPromise });
    return { resolveExit };
  }

  it('resolves authenticated: false when storage is empty after exit', async () => {
    const { resolveExit } = setupInkMock();
    (storage.getAuth as any).mockReturnValue(null);

    const authCli = createAuthCli(authResource);
    const loginCommand = getLoginCommand(authCli);

    const context = {
      options: { clientName: 'test' },
      agent: false,
      formatExplicit: false,
    };

    const gen = loginCommand.run(context);
    const collecting = collect(gen);

    resolveExit();

    const { yields, returned } = await collecting;
    expect(yields).toHaveLength(0);
    // login returns (not yields) its result in TTY mode
    expect(returned).toEqual({ authenticated: false });
  });

  it('resolves authenticated: true with token_type when storage has auth', async () => {
    const { resolveExit } = setupInkMock();
    (storage.getAuth as any).mockReturnValue({ token_type: 'Bearer', access_token: 'abc123' });

    const authCli = createAuthCli(authResource);
    const loginCommand = getLoginCommand(authCli);

    const context = {
      options: { clientName: 'test' },
      agent: false,
      formatExplicit: false,
    };

    const gen = loginCommand.run(context);
    const collecting = collect(gen);

    resolveExit();

    const { yields, returned } = await collecting;
    expect(yields).toHaveLength(0);
    // login returns (not yields) its result in TTY mode
    expect(returned).toEqual({ authenticated: true, token_type: 'Bearer' });
  });

  it('returns an error when clientName is empty', async () => {
    const authCli = createAuthCli(authResource);
    const loginCommand = getLoginCommand(authCli);

    const errorFn = vi.fn();
    const context = {
      options: { clientName: '   ' }, // whitespace-only, trims to empty
      agent: false,
      formatExplicit: false,
      error: errorFn,
    };

    const gen = loginCommand.run(context);
    const { yields, returned } = await collect(gen);

    expect(yields).toHaveLength(0);
    expect(returned).toBeUndefined(); // c.error() returns, doesn't throw
    expect(errorFn).toHaveBeenCalledWith({
      code: 'INVALID_INPUT',
      message: 'client-name must be a non-empty string',
    });
  });
});
