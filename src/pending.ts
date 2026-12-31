/**
 * Changes on their way to Gmail (archive, star, read…). They show on screen at once, but for a moment Gmail's own
 * answers can still describe how things were before. This keeps track of them, so an answer read too early never
 * undoes what's on screen, and so changes to one conversation reach Gmail in the order they were made.
 */
export interface Change {
  id: string;
  add: string[];
  remove: string[];
  /** When Gmail confirmed it. Answers read before that may not know about it. */
  done?: number;
}

/** A finished change matters only to requests that were already under way: none of those last longer than this. */
const KEEP = 3 * 60_000;

/** For a few seconds after confirming a change, Gmail can still answer with how things were before it. */
export const SETTLE = 12_000;

export class Pending {
  private changes = new Map<string, Change[]>();
  private queues = new Map<string, Promise<unknown>>();
  private open = 0;
  private seq = 0;

  /** Whether any change is still on its way. */
  get busy() {
    return this.open > 0;
  }

  /** Moves on whenever a change starts or ends. */
  get mark() {
    return this.seq;
  }

  /** Whether something changed since `mark`, or is changing now: what was read since then may be out of date. */
  since(mark: number) {
    return this.busy || this.seq !== mark;
  }

  /** Shows the change as under way and runs `work`, after any earlier change to the same conversation. */
  async run(id: string, add: string[], remove: string[], work: () => Promise<unknown>): Promise<void> {
    const c: Change = { id, add, remove };
    const now = Date.now();
    this.changes.set(id, [...(this.changes.get(id) ?? []).filter((x) => !x.done || now - x.done < KEEP), c]);
    this.open++;
    this.seq++;
    const turn = (this.queues.get(id) ?? Promise.resolve()).then(work);
    const quiet = turn.catch(() => undefined);
    this.queues.set(id, quiet);
    try {
      await turn;
      c.done = Date.now();
    } catch (e) {
      // It never happened.
      this.changes.set(id, (this.changes.get(id) ?? []).filter((x) => x !== c));
      throw e;
    } finally {
      this.open--;
      this.seq++;
      if (this.queues.get(id) === quiet) this.queues.delete(id);
    }
  }

  /** The labels a conversation really has, given what Gmail said at `readAt`. */
  apply(id: string, labelIds: string[], readAt: number): string[] {
    let out = labelIds;
    for (const c of this.changes.get(id) ?? []) {
      if (c.done && c.done + SETTLE < readAt) continue;
      out = [...new Set([...out.filter((l) => !c.remove.includes(l)), ...c.add])];
    }
    // Gmail already says the same.
    return out.length === labelIds.length && out.every((l) => labelIds.includes(l)) ? labelIds : out;
  }
}
