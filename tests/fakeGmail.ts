/**
 * A small Gmail, for tests: threads with labels, history, drafts, the batch endpoint, and session.php.
 * It answers `fetch`, so the app's own API code runs unchanged. Answers can be held back (`hold`), refused
 * (`fail`), or lost after the work is done (`fail` with `after`), to replay what a real connection does.
 */
interface Msg {
  id: string;
  threadId: string;
  labelIds: string[];
  internalDate: string;
  snippet: string;
  payload: { mimeType: string; headers: { name: string; value: string }[]; body: { size: number; data?: string } };
}

interface Thread {
  id: string;
  historyId: string;
  messages: Msg[];
}

type Match = (call: Call) => boolean;

export interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: any;
  /** The access token it carried. */
  token: string;
}

export const ME = 'me@example.com';

export class FakeGmail {
  threads = new Map<string, Thread>();
  labels = [
    ...['INBOX', 'SENT', 'DRAFT', 'SPAM', 'TRASH', 'UNREAD', 'STARRED'].map((id) => ({ id, name: id, type: 'system' })),
    { id: 'L1', name: 'Clients', type: 'user' },
    { id: 'P1', name: 'Set aside', type: 'user' }
  ];
  drafts = new Map<string, { id: string; message: Msg }>();
  sent: string[] = [];
  history: { id: number; threadId: string; kind: string }[] = [];
  calls: Call[] = [];
  /** Conversations whose headers were read, batched or not. */
  read: string[] = [];
  /** Lists give a later history id than the conversation itself does. */
  listAhead = 0;
  /** Tokens Google accepts; session.php hands out the last one. */
  tokens = ['t1'];
  session = true;
  /** Units one account may spend per `quotaWindow`, as Google counts them (developers.google.com, Gmail API quota). */
  quota = Infinity;
  quotaWindow = 60_000;
  spent: { at: number; units: number }[] = [];
  now = Date.parse('2026-12-28T12:00:00Z');
  private seq = 100;
  private holds: { match: Match; gate: Promise<void> }[] = [];
  private fails: { match: Match; status: number; times: number; after: boolean }[] = [];

  /** Holds answers to matching calls (read before they're held, like a slow connection) until the returned function runs. */
  hold(match: Match): () => void {
    let open!: () => void;
    const h = { match, gate: new Promise<void>((r) => (open = r)) };
    this.holds.push(h);
    return () => {
      this.holds = this.holds.filter((x) => x !== h);
      open();
    };
  }

  /** Makes matching calls fail: status 0 is a dropped connection. With `after`, Gmail does the work and the answer is lost. */
  fail(match: Match, status: number, opts: { times?: number; after?: boolean } = {}) {
    this.fails.push({ match, status, times: opts.times ?? 1, after: !!opts.after });
  }

  heal() {
    this.fails = [];
  }

  add(id: string, o: { labels?: string[]; subject?: string; from?: string; ago?: number } = {}) {
    const m = this.message(id, o.labels ?? ['INBOX', 'CATEGORY_PERSONAL'], o.subject ?? `Subject ${id}`, o.from ?? 'Ana <ana@example.com>', this.now - (o.ago ?? 0) * 60_000);
    const th = this.threads.get(id) ?? { id, historyId: '0', messages: [] };
    th.messages.push(m);
    this.threads.set(id, th);
    this.touch(th, 'messagesAdded');
    return m;
  }

  relabel(id: string, add: string[], remove: string[]) {
    const th = this.threads.get(id);
    if (!th) return;
    for (const m of th.messages) m.labelIds = [...new Set([...m.labelIds.filter((l) => !remove.includes(l)), ...add])];
    this.touch(th, 'labelsAdded');
  }

  labelsOf(id: string) {
    return [...new Set(this.threads.get(id)?.messages.flatMap((m) => m.labelIds) ?? [])];
  }

  count(method: string, re: RegExp) {
    return this.calls.filter((c) => c.method === method && re.test(c.path)).length;
  }

  private message(threadId: string, labelIds: string[], subject: string, from: string, at: number): Msg {
    return {
      id: `m${this.seq++}`,
      threadId,
      labelIds: [...labelIds],
      internalDate: String(at),
      snippet: `Snippet ${threadId}`,
      payload: {
        mimeType: 'text/plain',
        headers: [
          { name: 'From', value: from },
          { name: 'To', value: ME },
          { name: 'Subject', value: subject },
          { name: 'Message-ID', value: `<${this.seq}@example.com>` }
        ],
        body: { size: 5, data: 'SGVsbG8' }
      }
    };
  }

  private touch(th: Thread, kind: string) {
    const id = ++this.seq;
    th.historyId = String(id);
    this.history.push({ id, threadId: th.id, kind });
  }

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input), 'https://mail.example.com/');
    const signal = init.signal;
    const body = init.body;
    const headers = new Headers(init.headers);
    const call: Call = {
      method: init.method ?? 'GET',
      path: url.pathname.replace('/gmail/v1/users/me', ''),
      query: url.searchParams,
      body: typeof body === 'string' && body.startsWith('{') ? JSON.parse(body) : body,
      token: headers.get('Authorization')?.replace('Bearer ', '') ?? ''
    };
    this.calls.push(call);
    const aborted = new Promise<never>((_, reject) => {
      const no = () => reject(new DOMException('aborted', 'AbortError'));
      if (signal?.aborted) no();
      signal?.addEventListener('abort', no);
    });
    aborted.catch(() => undefined);
    const bad = this.fails.find((f) => f.times > 0 && f.match(call));
    if (bad) bad.times--;
    const answer = bad && !bad.after ? null : this.answer(call);
    const held = this.holds.filter((h) => h.match(call)).map((h) => h.gate);
    await Promise.race([Promise.all([Promise.resolve(), ...held]), aborted]);
    if (bad) {
      if (!bad.status) throw new TypeError('Load failed');
      return this.json(bad.status, { error: { message: 'Backend error', errors: [{ reason: 'backendError' }] } });
    }
    return answer!;
  };

  /** What Google charges for a call. */
  private price(c: Call): number {
    const full = ['full', 'raw', null].includes(c.query.get('format'));
    if (/^\/threads\/[^/]+$/.test(c.path)) return full ? 120 : 40;
    if (/^\/threads\/[^/]+\/(trash|untrash)$/.test(c.path)) return 20;
    if (/^\/(messages|drafts)\/send$/.test(c.path)) return 100;
    if (/^\/(messages|drafts)\/[^/]+$/.test(c.path) && c.method === 'GET') return full ? 60 : 20;
    if (c.path === '/history') return 2;
    if (/^\/(labels|profile|settings)/.test(c.path)) return 1;
    return 10;
  }

  /** Units spent within the window. */
  get used() {
    const from = Date.now() - this.quotaWindow;
    return this.spent.filter((x) => x.at > from).reduce((n, x) => n + x.units, 0);
  }

  private json(status: number, data: unknown) {
    return new Response(status === 204 ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  }

  private answer(c: Call): Response {
    if (c.path === '/session.php') {
      const action = (c.body as FormData).get('action');
      if (action === 'ready') return this.json(200, { ok: true, configured: true });
      if (!this.session) return this.json(401, { ok: false, error: 'no_session' });
      return this.json(200, { ok: true, access_token: this.tokens.at(-1), expires_in: 3600 });
    }
    if (c.path.endsWith('.php') || c.path.endsWith('.json')) return this.json(404, {});
    if (!this.tokens.includes(c.token)) return this.json(401, { error: { message: 'Invalid Credentials' } });
    if (c.path === '/batch/gmail/v1') {
      const parts = [...String(c.body).matchAll(/Content-ID: <(p\d+)>\s+GET (\S+)/g)].map(([, id, path]) => {
        const u = new URL(path, 'https://x/');
        const { status, data } = this.gmail({ method: 'GET', path: u.pathname.replace('/gmail/v1/users/me', ''), query: u.searchParams, body: undefined, token: c.token });
        return `--b\r\nContent-Type: application/http\r\nContent-ID: <response-${id}>\r\n\r\nHTTP/1.1 ${status} X\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(data)}\r\n`;
      });
      return new Response(parts.join('') + '--b--', { status: 200 });
    }
    const { status, data } = this.gmail(c);
    return this.json(status, data);
  }

  private gmail(c: Call): { status: number; data: any } {
    const ok = (data: unknown) => ({ status: 200, data: structuredClone(data) });
    const missing = { status: 404, data: { error: { message: 'Requested entity was not found.' } } };
    const top = () => String(this.seq);
    let m: RegExpExecArray | null;
    const units = this.price(c);
    if (c.query.get('format') === 'metadata' && (m = /^\/threads\/([^/]+)$/.exec(c.path))) this.read.push(m[1]);
    if (this.used + units > this.quota) return { status: 403, data: { error: { message: 'Quota exceeded', errors: [{ reason: 'rateLimitExceeded' }] } } };
    this.spent.push({ at: Date.now(), units });
    if (c.path === '/profile') return ok({ emailAddress: ME, historyId: top() });
    if (c.path === '/labels' && c.method === 'GET') return ok({ labels: this.labels });
    if ((m = /^\/labels\/(.+)$/.exec(c.path))) {
      const id = decodeURIComponent(m[1]);
      const l = this.labels.find((x) => x.id === id);
      if (!l) return missing;
      const mine = [...this.threads.values()].filter((t) => this.labelsOf(t.id).includes(id));
      return ok({ ...l, threadsTotal: mine.length, threadsUnread: mine.filter((t) => this.labelsOf(t.id).includes('UNREAD')).length });
    }
    if (c.path === '/history') {
      const from = Number(c.query.get('startHistoryId'));
      const types = c.query.getAll('historyTypes');
      const rows = this.history.filter((h) => h.id > from && (!types.length || (types.includes('messageAdded') && h.kind === 'messagesAdded')));
      const max = Number(c.query.get('maxResults') ?? 100);
      return ok({
        history: rows.slice(0, max).map((h) => ({ id: String(h.id), messages: [{ id: 'x', threadId: h.threadId }], [h.kind]: [{ message: { id: 'x', threadId: h.threadId } }] })),
        historyId: top(),
        nextPageToken: rows.length > max ? 'more' : undefined
      });
    }
    if (c.path === '/threads') {
      const want = c.query.getAll('labelIds');
      const last = (t: Thread) => Number(t.messages.at(-1)!.internalDate);
      const list = [...this.threads.values()]
        .filter((t) => want.every((l) => this.labelsOf(t.id).includes(l)))
        .filter((t) => want.includes('TRASH') || !this.labelsOf(t.id).includes('TRASH'))
        .sort((a, b) => last(b) - last(a));
      const start = Number(c.query.get('pageToken') ?? 0);
      const size = Number(c.query.get('maxResults') ?? 50);
      return ok({ threads: list.slice(start, start + size).map((t) => ({ id: t.id, historyId: String(Number(t.historyId) + this.listAhead) })), nextPageToken: start + size < list.length ? String(start + size) : undefined, resultSizeEstimate: list.length });
    }
    if ((m = /^\/threads\/([^/]+)(?:\/(modify|trash|untrash))?$/.exec(c.path))) {
      const th = this.threads.get(m[1]);
      if (!th) return missing;
      if (!m[2]) return ok(th);
      if (m[2] === 'modify') this.relabel(th.id, c.body.addLabelIds, c.body.removeLabelIds);
      else if (m[2] === 'trash') this.relabel(th.id, ['TRASH'], ['INBOX']);
      else this.relabel(th.id, [], ['TRASH']);
      return ok({ id: th.id });
    }
    if (c.path === '/drafts' && c.method === 'GET') return ok({ drafts: [...this.drafts.values()].map((d) => ({ id: d.id, message: { id: d.message.id, threadId: d.message.threadId } })) });
    if (c.path === '/drafts' && c.method === 'POST') {
      const threadId = c.body.message.threadId ?? `n${this.seq++}`;
      const d = { id: `d${this.seq++}`, message: { ...this.message(threadId, ['DRAFT'], 'Draft', `<${ME}>`, this.now), raw: c.body.message.raw } };
      this.drafts.set(d.id, d);
      return ok(d);
    }
    if (c.path === '/drafts/send' || c.path === '/messages/send') {
      const d = this.drafts.get(c.body.id);
      if (c.path === '/drafts/send' && !d) return missing;
      if (d) this.drafts.delete(d.id);
      const raw = d ? (d.message as Msg & { raw: string }).raw : c.body.raw;
      this.sent.push(Buffer.from(raw, 'base64url').toString());
      return ok({ id: `m${this.seq++}`, threadId: d?.message.threadId ?? c.body.threadId ?? `n${this.seq++}` });
    }
    if ((m = /^\/drafts\/([^/]+)$/.exec(c.path))) {
      const d = this.drafts.get(m[1]);
      if (!d) return missing;
      if (c.method === 'PUT') (d.message as Msg & { raw: string }).raw = c.body.message.raw;
      if (c.method === 'DELETE') {
        this.drafts.delete(d.id);
        return { status: 204, data: null };
      }
      return ok(d);
    }
    if (c.path === '/settings/sendAs') return ok({ sendAs: [{ sendAsEmail: ME, displayName: 'Me', isDefault: true }] });
    return missing;
  }
}

/** The text of a sent message's body. */
export function sentText(raw: string): string {
  const b64 = /Content-Type: text\/plain[^\r\n]*\r\n[^\r\n]*\r\n\r\n([\s\S]*?)\r\n--/.exec(raw)?.[1] ?? '';
  return Buffer.from(b64, 'base64').toString();
}
