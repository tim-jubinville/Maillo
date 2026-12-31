import { describe, expect, it } from 'vitest';
import { FakeGmail } from './fakeGmail';
import { ids, sleep, start, until } from './start';

/** A full mailbox: 50 conversations in the Inbox, 20 labels with 50 of their own each. */
function busyMailbox() {
  const g = new FakeGmail();
  for (let i = 0; i < 50; i++) g.add(`in${i}`, { ago: i });
  for (let l = 0; l < 20; l++) {
    g.labels.push({ id: `B${l}`, name: `Label ${l}`, type: 'user' });
    for (let i = 0; i < 50; i++) g.add(`b${l}-${i}`, { ago: 1000 + i, labels: [`B${l}`] });
  }
  return g;
}

describe("Google's quota", () => {
  it('is not used up in the background after opening', async () => {
    const g = busyMailbox();
    await start(g);
    await sleep(13_000);
    expect(g.used).toBeLessThan(4000);
  });

  it('running out leaves the list on what is known, and it fills in by itself', async () => {
    const g = busyMailbox();
    g.quota = 1300;
    g.quotaWindow = 3000;
    const s = await start(g, { boot: false });
    s.boot();
    await until(() => ids(s).length >= 12, 3000);
    // Scrolling down, a screenful at a time.
    const scroll = setInterval(() => s.fillList(), 200);
    await until(() => ids(s).length === 50 && !s.getState().list.loading, 14_000);
    clearInterval(scroll);
    expect(s.getState().list.error).toBeUndefined();
  });
});

describe('a change is not lost', () => {
  it('when Google is at its limit: it goes through once there is room', async () => {
    const g = new FakeGmail();
    g.add('a', { ago: 1 });
    g.add('b', { ago: 2 });
    const s = await start(g);
    g.quota = 0;
    s.actions.trash(['a']);
    await sleep(14_000);
    expect(ids(s)).toEqual(['b']);
    g.quota = Infinity;
    await until(() => g.labelsOf('a').includes('TRASH'), 14_000);
    expect(ids(s)).toEqual(['b']);
  }, 32_000);

  it('when Gmail still describes it as before, a moment after confirming it', async () => {
    const g = new FakeGmail();
    g.add('a', { ago: 1 });
    g.add('b', { ago: 2 });
    const s = await start(g);
    s.actions.trash(['a']);
    await until(() => g.labelsOf('a').includes('TRASH'));
    await sleep(50);
    g.relabel('a', ['INBOX'], ['TRASH']);
    await s.loadList(false, true);
    expect(ids(s)).toEqual(['b']);
    // Really back (a reply, say): it shows once the lag can't explain it.
    await until(() => ids(s).includes('a'), 15_000);
  }, 20_000);

  for (const [name, act, done] of [
    ['deleted', (s: any) => s.actions.trash(['a']), (l: string[]) => l.includes('TRASH')],
    ['archived', (s: any) => s.actions.archive(['a']), (l: string[]) => !l.includes('INBOX')],
    ['read', (s: any) => s.actions.read(['a'], true), (l: string[]) => !l.includes('UNREAD')],
    ['labelled', (s: any) => s.actions.label(['a'], ['L1'], []), (l: string[]) => l.includes('L1')]
  ] as const)
    it(`when the page is reloaded before Gmail was told (${name})`, async () => {
      const g = new FakeGmail();
      g.add('a', { ago: 1, labels: ['INBOX', 'UNREAD'] });
      g.add('b', { ago: 2 });
      const first = await start(g);
      await sleep(1400);
      g.fail((c) => /^\/threads\/a\/(trash|modify)$/.test(c.path), 429, { times: 99 });
      act(first);
      await sleep(300);
      expect(done(g.labelsOf('a'))).toBe(false);
      g.heal();
      const s = await start(g, { keep: true });
      await until(() => done(g.labelsOf('a')), 4000);
      if (name === 'deleted' || name === 'archived') expect(ids(s)).toEqual(['b']);
    });
});
