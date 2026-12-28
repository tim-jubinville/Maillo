import { describe, expect, it } from 'vitest';
import { FakeGmail, sentText } from './fakeGmail';
import { ids, sleep, start, until } from './start';

function mailbox() {
  const g = new FakeGmail();
  g.add('a', { ago: 1, labels: ['INBOX', 'UNREAD'] });
  g.add('b', { ago: 2 });
  g.add('c', { ago: 3, labels: ['INBOX', 'L1'] });
  return g;
}

const isList = (c: { path: string }) => c.path === '/threads';
const modifies = (id: string) => (c: { path: string }) => c.path === `/threads/${id}/modify`;

describe('changes on screen', () => {
  it('an archived conversation does not come back when a refresh that began earlier lands', async () => {
    const g = mailbox();
    const s = await start(g);
    const release = g.hold(isList);
    s.refresh(true);
    await sleep(20);
    s.actions.archive(['b']);
    await until(() => !g.labelsOf('b').includes('INBOX'));
    release();
    await sleep(100);
    expect(ids(s)).toEqual(['a', 'c']);
  });

  it('nor in a label, where the list still names it', async () => {
    const g = mailbox();
    const s = await start(g, { hash: '#/label/L1' });
    expect(ids(s)).toEqual(['c']);
    const release = g.hold(isList);
    s.refresh(true);
    await sleep(20);
    s.actions.trash(['c']);
    await until(() => g.labelsOf('c').includes('TRASH'));
    release();
    await sleep(100);
    expect(ids(s)).toEqual([]);
  });

  it('a star stays on while Gmail is still being told', async () => {
    const g = mailbox();
    const s = await start(g);
    const release = g.hold(modifies('a'));
    g.fail(modifies('a'), 503, { times: 1 });
    s.actions.star(['a'], true);
    g.add('d', { ago: 0 });
    s.refresh(true);
    await sleep(150);
    expect(s.getState().list.rows.find((r) => r.id === 'a')?.starred).toBe(true);
    release();
    await until(() => g.labelsOf('a').includes('STARRED'), 8000);
  });

  it('quick changes to one conversation reach Gmail in order', async () => {
    const g = mailbox();
    const s = await start(g);
    const release = g.hold((c) => modifies('a')(c) && (c as any).body.addLabelIds.includes('STARRED'));
    s.actions.star(['a'], true);
    s.actions.star(['a'], false);
    await sleep(50);
    expect(g.count('POST', /\/threads\/a\/modify/)).toBe(1);
    release();
    await until(() => g.count('POST', /\/threads\/a\/modify/) === 2);
    expect(g.labelsOf('a')).not.toContain('STARRED');
  });

  it('when one of several is refused, only that one comes back', async () => {
    const g = mailbox();
    const s = await start(g);
    g.fail(modifies('b'), 400, { times: 9 });
    s.actions.archive(['a', 'b', 'c']);
    await until(() => ids(s).includes('b'));
    await sleep(50);
    expect(ids(s)).toEqual(['b']);
    expect(g.labelsOf('a')).not.toContain('INBOX');
  });

  it('undo brings it back, and it stays', async () => {
    const g = mailbox();
    const s = await start(g);
    s.actions.archive(['b']);
    await until(() => s.getState().toasts.some((t) => t.action));
    s.getState().toasts.find((t) => t.action)!.action!.run();
    expect(ids(s)).toEqual(['a', 'b', 'c']);
    await until(() => g.labelsOf('b').includes('INBOX') && g.count('POST', /modify/) === 2);
    await sleep(1500);
    expect(ids(s)).toEqual(['a', 'b', 'c']);
  });

  it('going back to a list just archived from does not flash the conversation', async () => {
    const g = mailbox();
    const s = await start(g);
    s.actions.archive(['b']);
    await until(() => !g.labelsOf('b').includes('INBOX'));
    location.hash = '#/label/L1';
    window.dispatchEvent(new Event('hashchange'));
    await until(() => s.getState().list.key === '#/label/L1' && !s.getState().list.loading);
    const release = g.hold(isList);
    location.hash = '#/inbox';
    window.dispatchEvent(new Event('hashchange'));
    await until(() => s.getState().list.key === '#/inbox');
    expect(ids(s)).toEqual(['a', 'c']);
    release();
  });
});

