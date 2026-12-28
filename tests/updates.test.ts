import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeGmail } from './fakeGmail';
import { start } from './start';

/** update.php, answering every check with whatever `reply` holds. */
function fakeUpdater(reply: { now: object }) {
  let asked = 0;
  vi.stubGlobal('XMLHttpRequest', class {
    upload = {};
    responseText = '';
    onload = () => {};
    open() {}
    send() {
      asked++;
      this.responseText = JSON.stringify(reply.now);
      queueMicrotask(() => this.onload());
    }
  });
  return () => asked;
}

const release = { ok: true, enabled: true, available: true, latest: '9.9.9', url: 'https://github.com/' };

describe('updates', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a release whose zip is not attached yet is checked again, and announced once it can be installed', async () => {
    const s = await start(new FakeGmail());
    vi.useFakeTimers();
    const reply = { now: { ...release, canInstall: false, preparing: true } as object };
    const asked = fakeUpdater(reply);
    s.applyUpdateCheck(reply.now as never);
    expect(s.getState().update).toBeUndefined();

    await vi.advanceTimersByTimeAsync(66_000);
    expect(asked()).toBe(1);
    expect(s.getState().update).toBeUndefined();

    reply.now = { ...release, canInstall: true, preparing: false };
    await vi.advanceTimersByTimeAsync(66_000);
    expect(asked()).toBe(2);
    expect(s.getState().update).toMatchObject({ version: '9.9.9', canInstall: true });

    await vi.advanceTimersByTimeAsync(300_000);
    expect(asked()).toBe(2);
  });
});
