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

describe('new mail', () => {
  it('shows from the change log at once, before the list is fetched again', async () => {
    const g = mailbox();
    const s = await start(g);
    g.add('new', { ago: 0, labels: ['INBOX', 'UNREAD'] });
    const release = g.hold(isList);
    s.checkNow();
    await until(() => ids(s)[0] === 'new', 1500);
    expect(s.getState().list.rows[0].unread).toBe(true);
    release();
  });

  it('is still picked up when the first try after waking fails', async () => {
    const g = mailbox();
    const s = await start(g);
    g.add('new', { ago: 0, labels: ['INBOX', 'UNREAD'] });
    g.fail((c) => c.path === '/history' || isList(c) || c.path.startsWith('/batch'), 0, { times: 12 });
    s.checkNow();
    await sleep(100);
    // The list stays on screen, without an error in its place.
    expect(ids(s)).toEqual(['a', 'b', 'c']);
    expect(s.getState().list.error).toBeUndefined();
    await sleep(3500);
    g.heal();
    s.checkNow();
    await until(() => ids(s)[0] === 'new');
  });

  it('a reply to the open conversation appears in it', async () => {
    const g = mailbox();
    const s = await start(g, { hash: '#/inbox/t/b' });
    await until(() => s.getState().open?.messages.length === 1);
    g.add('b', { ago: 0, labels: ['INBOX', 'UNREAD'] });
    s.checkNow();
    await until(() => s.getState().open?.messages.length === 2, 3000);
  });
});

describe('unread', () => {
  it('mail read elsewhere, and mail marked unread elsewhere, follow at the next look', async () => {
    const g = mailbox();
    const s = await start(g);
    await sleep(400);
    g.relabel('a', [], ['UNREAD']);
    g.relabel('b', ['UNREAD'], []);
    s.checkNow();
    await until(() => s.getState().list.rows.find((x) => x.id === 'b')?.unread);
    expect(s.getState().list.rows.find((x) => x.id === 'a')?.unread).toBe(false);
  });

  it('new mail joins the label it was filed under, and the unread count follows', async () => {
    const g = mailbox();
    const s = await start(g, { hash: '#/label/L1' });
    await sleep(400);
    g.add('new', { ago: 0, labels: ['INBOX', 'UNREAD', 'L1'] });
    s.checkNow();
    await until(() => ids(s)[0] === 'new');
    await until(() => s.getState().counts.L1 === 1);
  });
});

describe('lists', () => {
  it('a label opened for the first time shows what is already known while it loads', async () => {
    const g = mailbox();
    const s = await start(g);
    const release = g.hold(isList);
    location.hash = '#/label/L1';
    window.dispatchEvent(new Event('hashchange'));
    await until(() => ids(s).join() === 'c', 500);
    release();
  });

  it('one conversation Gmail cannot give does not take the list down', async () => {
    const g = mailbox();
    g.fail((c) => c.path === '/threads/b', 500, { times: 99 });
    const real = g.fetch;
    // The batch refuses it too, as Gmail does.
    g.fetch = async (u, i) => {
      const r = await real(u, i);
      if (!String(u).includes('/batch/')) return r;
      const t = await r.text();
      return new Response(t.replace(/HTTP\/1\.1 200 X(?=[^{]*\{"id":"b")/, 'HTTP/1.1 500 X'), { status: 200 });
    };
    const s = await start(g, { boot: false });
    s.boot();
    await until(() => s.getState().list.rows.length === 2 && !s.getState().list.loading, 14_000);
    expect(s.getState().list.error).toBeUndefined();
  });
});

describe('mail deleted elsewhere', () => {
  it('is not brought back from what this device remembers when the page opens', async () => {
    const g = mailbox();
    const first = await start(g);
    // Gone from the list before its own change was read: this device still remembers it as in the Inbox.
    g.relabel('a', ['TRASH'], ['INBOX']);
    await first.loadList(false, true);
    expect(ids(first)).toEqual(['b', 'c']);
    await sleep(1400);
    const release = g.hold(isList);
    const s = await start(g, { keep: true, boot: false });
    s.boot();
    await until(() => ids(s).length > 0);
    expect(ids(s)).toEqual(['b', 'c']);
    release();
  });

  it('nor in a label opened for the first time', async () => {
    const g = mailbox();
    await start(g);
    await sleep(1400);
    g.relabel('c', ['TRASH'], ['INBOX', 'L1']);
    const s = await start(g, { keep: true });
    const release = g.hold(isList);
    location.hash = '#/label/L1';
    await until(() => s.getState().list.key.includes('L1'));
    expect(ids(s)).toEqual([]);
    release();
  });

  it('while Maillo was closed goes as soon as Gmail lists the Inbox, before the rest is read', async () => {
    const g = mailbox();
    await start(g);
    await sleep(1400);
    g.relabel('a', ['TRASH'], ['INBOX']);
    g.relabel('b', ['UNREAD'], []);
    const release = g.hold((c) => c.path.includes('/batch/') || c.path === '/threads/b');
    const s = await start(g, { keep: true, boot: false });
    s.boot();
    await until(() => ids(s).length === 2, 2000);
    expect(ids(s)).toEqual(['b', 'c']);
    release();
  });
});

describe('signing in and out of range', () => {
  it('the kept inbox shows when Google cannot be reached at start, and catches up later', async () => {
    const g = mailbox();
    const first = await start(g);
    await sleep(1400);
    expect(ids(first)).toEqual(['a', 'b', 'c']);
    g.fail((c) => c.path === '/profile', 0, { times: 4 });
    const s = await start(g, { keep: true, boot: false });
    s.boot();
    await until(() => ids(s).length === 3);
    await sleep(3500);
    expect(s.getState().phase).toBe('ready');
    g.heal();
    g.add('new', { ago: 0 });
    await until(() => ids(s).includes('new'), 8000);
  });

  it('an old token refused by several calls at once is renewed once', async () => {
    const g = mailbox();
    const s = await start(g);
    const before = g.count('POST', /session\.php/);
    g.tokens = ['t2'];
    s.refresh(true);
    s.openThread('a');
    await until(() => s.getState().open?.messages.length === 1);
    await sleep(500);
    expect(g.count('POST', /session\.php/) - before).toBe(1);
    expect(s.getState().sessionExpired).toBe(false);
  });
});

