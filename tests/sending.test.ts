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

describe('writing and sending', () => {
  const write = (s: any, text: string) => {
    s.openCompose('new', undefined, { to: [{ name: '', email: 'ana@example.com' }], subject: 'Hi' });
    s.updateCompose({ html: `<div>${text}</div>` });
  };

  it('a send whose answer is lost is not sent twice, and counts as sent', async () => {
    const g = mailbox();
    const s = await start(g);
    write(s, 'once');
    g.fail((c) => /send$/.test(c.path), 0, { after: true });
    await s.sendCompose();
    expect(g.sent.length).toBe(1);
    expect(s.getState().compose).toBeUndefined();
  });

  it('a send that never reached Google brings the message back', async () => {
    const g = mailbox();
    const s = await start(g);
    write(s, 'try again');
    g.fail((c) => c.method !== 'GET', 0, { times: 99 });
    await s.sendCompose();
    expect(s.getState().compose?.html).toContain('try again');
    g.heal();
    await s.sendCompose();
    expect(g.sent.map(sentText)).toEqual(['try again']);
  });

  it('a draft deleted elsewhere can still be sent', async () => {
    const g = mailbox();
    const s = await start(g);
    write(s, 'still here');
    await s.saveDraft();
    g.drafts.clear();
    s.updateCompose({ html: '<div>still here, edited</div>' });
    await s.sendCompose();
    expect(g.sent.map(sentText)).toEqual(['still here, edited']);
  });

  it('a message nobody touched is not left behind as a draft, nor saved on closing', async () => {
    const g = mailbox();
    const s = await start(g);
    s.openCompose('new', undefined, { to: [{ name: '', email: 'ana@example.com' }] });
    await s.closeCompose();
    await sleep(50);
    expect(g.drafts.size).toBe(0);
  });

  it('an incomplete address is pointed out before sending', async () => {
    const g = mailbox();
    const s = await start(g);
    write(s, 'hello');
    s.updateCompose({ to: [{ name: '', email: 'ana@' }] });
    await s.sendCompose();
    expect(s.getState().compose).toBeDefined();
    expect(s.getState().toasts.some((x) => x.text.includes('ana@'))).toBe(true);
    expect(g.sent.length).toBe(0);
  });

  it('files being read are waited for, and all of them are sent', async () => {
    const g = mailbox();
    const s = await start(g);
    write(s, 'see attached');
    s.addComposeFiles(s.getState().compose!.key, [new File(['one'], 'one.txt', { type: 'text/plain' }), new File(['two'], 'two.txt', { type: 'text/plain' })]);
    await s.sendCompose();
    expect(g.sent.length).toBe(1);
    const mime = g.sent[0];
    expect(mime).toContain('one.txt');
    expect(mime).toContain('two.txt');
  });

  it('a quick reply leaves the message being written alone', async () => {
    const g = mailbox();
    const s = await start(g, { hash: '#/inbox/t/a' });
    await until(() => s.getState().open?.messages.length);
    write(s, 'long one');
    await s.quickReply(s.getState().open!.messages[0], 'Thanks!');
    expect(s.getState().compose?.html).toContain('long one');
    expect(sentText(g.sent[0])).toContain('Thanks!');
  });

  it('starting a reply keeps the unsaved message that was open', async () => {
    const g = mailbox();
    const s = await start(g);
    write(s, 'half written');
    s.openCompose('new');
    await until(() => g.drafts.size === 1);
  });

  it('closing with the connection down does not lose the message', async () => {
    const g = mailbox();
    const s = await start(g);
    write(s, 'do not lose me');
    g.fail((c) => c.path.startsWith('/drafts'), 0, { times: 99 });
    await s.closeCompose();
    await until(() => s.getState().compose?.html.includes('do not lose me'));
  });

  it('undo send does not wipe a message started meanwhile, and survives other toasts', async () => {
    const g = mailbox();
    const s = await start(g, { prefs: { undoSeconds: 5 } });
    write(s, 'first');
    s.sendCompose();
    s.toast('Something else');
    s.toast('And another');
    s.toast('And another');
    const undo = s.getState().toasts.find((t) => t.action);
    expect(undo).toBeDefined();
    write(s, 'second');
    undo!.action!.run();
    expect(s.getState().compose?.html).toContain('second');
    await s.closeCompose();
    await until(() => s.getState().compose?.html.includes('first'));
    expect(g.sent.length).toBe(0);
  });
});
