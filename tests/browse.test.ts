import { describe, expect, it } from 'vitest';
import { FakeGmail } from './fakeGmail';
import { ids, sleep, start, until } from './start';

/** 50 conversations in the Inbox and in each of 12 labels, with Google's real limit. */
function busyMailbox() {
  const g = new FakeGmail();
  g.quota = 6000;
  for (let i = 0; i < 50; i++) g.add(`in${i}`, { ago: i });
  for (let l = 0; l < 12; l++) {
    g.labels.push({ id: `B${l}`, name: `Label ${l}`, type: 'user' });
    for (let i = 0; i < 50; i++) g.add(`b${l}-${i}`, { ago: 1000 + i, labels: [`B${l}`] });
  }
  return g;
}

describe('going from label to label', () => {
  it('each one shows, and the message tapped at its top opens', async () => {
    const g = busyMailbox();
    const s = await start(g);
    const waits: number[] = [];
    for (let l = 0; l < 6; l++) {
      const t0 = Date.now();
      location.hash = `#/label/B${l}`;
      await until(() => ids(s)[0] === `b${l}-0`, 2000);
      location.hash = `#/label/B${l}/t/b${l}-0`;
      await until(() => s.getState().open?.messages.length || s.getState().open?.error, 2000);
      expect(s.getState().open?.error).toBeUndefined();
      waits.push(Date.now() - t0);
      await sleep(300);
    }
    expect(Math.max(...waits)).toBeLessThan(1500);
  });

  it('a message opened while Google is at its limit opens by itself once there is room', async () => {
    const g = busyMailbox();
    const s = await start(g);
    g.quota = 0;
    location.hash = '#/inbox/t/in1';
    await sleep(14_000);
    expect(s.getState().open?.error).toBeUndefined();
    g.quota = 6000;
    await until(() => s.getState().open?.messages.length, 16_000);
  }, 40_000);
});

describe('a list longer than the screen', () => {
  it('reads the first screenful, then the rest when scrolled to, in order', async () => {
    const s = await start(busyMailbox());
    expect(ids(s)).toEqual(Array.from({ length: 12 }, (_, i) => `in${i}`));
    expect(s.getState().list.rest).toBe(38);
    for (let i = 0; i < 4; i++) await s.fillList();
    expect(ids(s)).toEqual(Array.from({ length: 50 }, (_, i) => `in${i}`));
    expect(s.getState().list.rest).toBe(0);
  });

  it('new mail joins at the top, and older mail that changed waits for its place', async () => {
    const g = busyMailbox();
    const s = await start(g);
    g.add('new', { ago: 0 });
    g.relabel('in30', ['STARRED'], []);
    s.checkNow();
    await until(() => ids(s).includes('new'));
    expect(ids(s)).not.toContain('in30');
    while (s.getState().list.rest) await s.fillList();
    expect(ids(s).indexOf('in30')).toBeGreaterThan(ids(s).indexOf('in29'));
    expect(new Set(ids(s)).size).toBe(ids(s).length);
  });
});

describe('coming back', () => {
  /** Leaves Maillo open long enough for what it read, and how far it followed Gmail, to be on this device. */
  async function visit() {
    const g = busyMailbox();
    // The history ids don't settle it: only the change log can tell what's still right.
    g.listAhead = 1;
    await start(g);
    await sleep(6500);
    g.read = [];
    return g;
  }

  it('only what changed meanwhile is read again', async () => {
    const g = await visit();
    g.relabel('in3', ['UNREAD'], []);
    g.relabel('in5', ['TRASH'], ['INBOX']);
    const s = await start(g, { keep: true });
    expect(ids(s)).not.toContain('in5');
    expect(s.getState().list.rows.find((r) => r.id === 'in3')?.unread).toBe(true);
    expect(g.read).toContain('in3');
    expect(['in0', 'in1', 'in2', 'in4', 'in6'].filter((id) => g.read.includes(id))).toEqual([]);
  }, 15_000);

  it('after too long for Gmail to say what changed, nothing kept is taken for granted', async () => {
    const g = await visit();
    g.fail((c) => c.path === '/history', 404, { times: 1 });
    g.relabel('in5', ['TRASH'], ['INBOX']);
    g.relabel('in3', ['UNREAD'], []);
    const s = await start(g, { keep: true });
    expect(ids(s)).not.toContain('in5');
    expect(s.getState().list.rows.find((r) => r.id === 'in3')?.unread).toBe(true);
  }, 15_000);
});
