import { useEffect, useRef, useState } from 'preact/hooks';
import { t, type StringKey } from '../i18n';
import { CATEGORY_LABEL, labelColor, SYSTEM_LABELS } from '../model';
import { getPrefs } from '../prefs';
import { CATEGORIES, type Category } from '../route';
import { actions, type AppState } from '../store';
import { cachedSuggestions, senderOf, sharedLabels, suggestFolders } from '../suggest';
import { Menu } from './common';
import { ActIcon, CIcon, type ColorIconName } from './ColorIcons';
import { Icon } from './Icon';

export const CAT_ICON: Record<Category, ColorIconName> = {
  primary: 'inbox',
  promotions: 'cat-promo',
  social: 'cat-social',
  updates: 'cat-updates',
  forums: 'cat-forums'
};

/**
 * The inbox categories these conversations can move to, leaving out the one they're all in already. Only for
 * Inbox conversations with category tabs on. Dragging onto a tab does the same; this is the way without a mouse.
 */
function categoryTargets(s: AppState, ids: string[], current?: string[]): Category[] {
  if (!getPrefs().tabs || !ids.length) return [];
  const sets = current ? [current] : s.list.rows.filter((r) => ids.includes(r.id)).map((r) => r.labelIds);
  if (!sets.length || !sets.every((l) => l.includes('INBOX'))) return [];
  // A conversation with no category label is in Primary.
  const catOf = (l: string[]) => CATEGORIES.find((c) => l.includes(CATEGORY_LABEL[c])) ?? 'primary';
  const shared = sets.every((l) => catOf(l) === catOf(sets[0])) ? catOf(sets[0]) : undefined;
  return CATEGORIES.filter((c) => c !== shared);
}

function userLabels(s: AppState) {
  return s.labels.filter((l) => l.type === 'user').sort((a, b) => a.name.localeCompare(b.name));
}

const matches = (name: string, q: string) => name.toLowerCase().includes(q.trim().toLowerCase());

/**
 * Filter field that takes focus when its list appears. ↑/↓ move the highlight through the list
 * (focus stays in the field so typing keeps filtering), Enter runs the highlighted item.
 */
function FilterInput({ label, value, onInput, count, active, setActive, onPick }: {
  label: string;
  value: string;
  onInput: (v: string) => void;
  count: number;
  active: number;
  setActive: (i: number) => void;
  onPick: (i: number) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // On touch screens the keyboard would cover the list; the search is one tap away.
    if (!window.matchMedia('(pointer: coarse)').matches) ref.current?.focus();
  }, []);
  return (
    <input
      ref={ref}
      type="search"
      placeholder={label}
      aria-label={label}
      value={value}
      onInput={(e) => {
        onInput((e.target as HTMLInputElement).value);
        setActive(0);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (count) onPick(Math.min(active, count - 1));
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (!count) return;
          const next = (active + (e.key === 'ArrowDown' ? 1 : -1) + count) % count;
          setActive(next);
          ref.current?.parentElement?.querySelectorAll('.mi')[next]?.scrollIntoView({ block: 'nearest' });
        }
      }}
    />
  );
}

/** Filterable "Label as" list. `current` is the thread's labels; without it, a label counts as on when every selected row has it. */
export function LabelList({ s, ids, current, onDone }: { s: AppState; ids: string[]; current?: string[]; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const rows = s.list.rows.filter((r) => ids.includes(r.id));
  const has = (id: string) => (current ? current.includes(id) : rows.length > 0 && rows.every((r) => r.labelIds.includes(id)));
  const list = userLabels(s).filter((l) => matches(l.name, q));
  const toggle = (id: string) => {
    const on = has(id);
    actions.label(ids, on ? [] : [id], on ? [id] : []);
    onDone();
  };
  return (
    <>
      <FilterInput label={t('act.searchLabels')} value={q} onInput={setQ} count={list.length} active={active} setActive={setActive} onPick={(i) => toggle(list[i].id)} />
      {list.map((l, i) => {
        const on = has(l.id);
        return (
          <button role="menuitemcheckbox" aria-checked={on} class={`mi ${i === active ? 'active' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => toggle(l.id)}>
            <Icon name={on ? 'check' : 'tag'} size={16} style={{ color: labelColor(l) }} />
            <span class="ell">{l.name}</span>
          </button>
        );
      })}
      {!q.trim() && (
        <>
          <hr />
          <a class="mi" href="#/settings/labels" onClick={onDone}>{t('act.manageLabels')}</a>
        </>
      )}
    </>
  );
}

/**
 * Filterable "Move to" list: Inbox, then user labels; the inbox categories, Spam and Trash when not filtering.
 * `current` is the open conversation's labels; without it, the selected rows' labels are used.
 */
export function MoveList({ s, ids, current, onDone }: { s: AppState; ids: string[]; current?: string[]; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  // Suggested folders for this sender: whatever is known now at once, then Gmail's answer when it comes.
  const sender = senderOf(ids);
  const have = current ?? sharedLabels(ids);
  const [sugg, setSugg] = useState(() => cachedSuggestions(sender, have));
  useEffect(() => {
    let live = true;
    void suggestFolders(sender, have).then((x) => live && setSugg(x));
    return () => { live = false; };
  }, [sender]);
  const all = [
    { id: 'INBOX', name: t('nav.inbox') },
    ...userLabels(s).filter((l) => !SYSTEM_LABELS.has(l.id)).map((l) => ({ id: l.id, name: l.name }))
  ];
  const suggested = q.trim() ? [] : sugg.map((id) => all.find((x) => x.id === id)).filter((x): x is { id: string; name: string } => !!x);
  const targets = [...suggested, ...all.filter((x) => matches(x.name, q) && !suggested.includes(x))];
  const cats = categoryTargets(s, ids, current);
  const move = (id: string) => {
    if (id === 'INBOX') actions.moveToInbox(ids);
    else actions.moveTo(ids, id);
    onDone();
  };
  return (
    <>
      <FilterInput label={t('act.searchFolders')} value={q} onInput={setQ} count={targets.length} active={active} setActive={setActive} onPick={(i) => move(targets[i].id)} />
      {suggested.length > 0 && <div class="pop-h">{t('act.suggested')}</div>}
      {targets.map((x, i) => {
        const l = s.labels.find((y) => y.id === x.id);
        return (
          <>
          {suggested.length > 0 && i === suggested.length && <hr />}
          <button class={`mi ${i === active ? 'active' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => move(x.id)}>
            {l ? (
              <span aria-hidden="true" style={{ width: '10px', height: '10px', borderRadius: '3px', background: labelColor(l), margin: '0 3px' }} />
            ) : (
              <Icon name="inbox" size={16} style={{ color: 'var(--c-inbox)' }} />
            )}
            <span class="ell">{x.name}</span>
          </button>
          </>
        );
      })}
      {!q.trim() && (
        <>
          {cats.length > 0 && (
            <>
              <hr />
              <div class="pop-h">{t('cat.label')}</div>
              {cats.map((c) => (
                <button class="mi" onClick={() => { actions.moveCategory(ids, c); onDone(); }}>
                  <CIcon name={CAT_ICON[c]} size={16} />
                  {t(`cat.${c}` as StringKey)}
                </button>
              ))}
            </>
          )}
          <hr />
          <button class="mi" onClick={() => { actions.spam(ids); onDone(); }}>
            <Icon name="spam" size={16} style={{ color: 'var(--c-spam)' }} />
            {t('nav.spam')}
          </button>
          <button class="mi" onClick={() => { actions.trash(ids); onDone(); }}>
            <Icon name="trash" size={16} style={{ color: 'var(--c-trash)' }} />
            {t('nav.trash')}
          </button>
        </>
      )}
    </>
  );
}

export function LabelMenu({ s, ids, current }: { s: AppState; ids: string[]; current?: string[] }) {
  return (
    <Menu label={t('act.labelAs')} button={<ActIcon name="label" />} shortcut="l">
      {(close) => (
        <>
          <div class="pop-h">{t('act.labelAs')}</div>
          <LabelList s={s} ids={ids} current={current} onDone={close} />
        </>
      )}
    </Menu>
  );
}

export function MoveMenu({ s, ids, current }: { s: AppState; ids: string[]; current?: string[] }) {
  return (
    <Menu label={t('act.moveTo')} button={<ActIcon name="move" />} shortcut="v">
      {(close) => (
        <>
          <div class="pop-h">{t('act.moveTo')}</div>
          <MoveList s={s} ids={ids} current={current} onDone={close} />
        </>
      )}
    </Menu>
  );
}
