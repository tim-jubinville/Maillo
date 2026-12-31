export interface GHeader {
  name: string;
  value: string;
}

export interface GBody {
  size: number;
  data?: string;
  attachmentId?: string;
}

export interface GPart {
  partId?: string;
  mimeType: string;
  filename?: string;
  headers?: GHeader[];
  body?: GBody;
  parts?: GPart[];
}

export interface GMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  historyId?: string;
  internalDate?: string;
  sizeEstimate?: number;
  payload?: GPart;
  raw?: string;
}

export interface GThread {
  id: string;
  snippet?: string;
  historyId?: string;
  messages?: GMessage[];
}

export interface GLabelColor {
  backgroundColor?: string;
  textColor?: string;
}

export interface GLabel {
  id: string;
  name: string;
  type?: 'system' | 'user';
  messageListVisibility?: 'show' | 'hide';
  labelListVisibility?: 'labelShow' | 'labelShowIfUnread' | 'labelHide';
  messagesTotal?: number;
  messagesUnread?: number;
  threadsTotal?: number;
  threadsUnread?: number;
  color?: GLabelColor;
}

export interface GThreadList {
  threads?: { id: string; snippet?: string; historyId?: string }[];
  nextPageToken?: string;
  resultSizeEstimate?: number;
}

export interface GDraft {
  id: string;
  message: GMessage;
}

export interface GSendAs {
  sendAsEmail: string;
  displayName?: string;
  replyToAddress?: string;
  signature?: string;
  isPrimary?: boolean;
  isDefault?: boolean;
  verificationStatus?: string;
}

export interface GVacation {
  enableAutoReply: boolean;
  responseSubject?: string;
  responseBodyPlainText?: string;
  responseBodyHtml?: string;
  restrictToContacts?: boolean;
  restrictToDomain?: boolean;
  startTime?: string;
  endTime?: string;
}

export interface GFilterCriteria {
  from?: string;
  to?: string;
  subject?: string;
  query?: string;
  negatedQuery?: string;
  hasAttachment?: boolean;
  excludeChats?: boolean;
  size?: number;
  sizeComparison?: 'larger' | 'smaller';
}

export interface GFilterAction {
  addLabelIds?: string[];
  removeLabelIds?: string[];
  forward?: string;
}

export interface GFilter {
  id?: string;
  criteria: GFilterCriteria;
  action: GFilterAction;
}

export interface GProfile {
  emailAddress: string;
  messagesTotal?: number;
  threadsTotal?: number;
  historyId?: string;
}

export interface PersonHit {
  name: string;
  email: string;
  photo?: string;
}

/** A person from Google Contacts, the Workspace directory or "Other contacts". */
export interface ContactCard {
  /** People API resource name (people/…, otherContacts/…), or '' when unknown. */
  id: string;
  source: 'contact' | 'directory' | 'other';
  name: string;
  emails: string[];
  phones: { value: string; type?: string }[];
  photo?: string;
  org?: string;
  title?: string;
  addresses: string[];
  birthday?: string;
  urls: string[];
  note?: string;
}

export interface GUserInfo {
  name?: string;
  picture?: string;
}

export interface CalendarEvent {
  id: string;
  summary?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  htmlLink?: string;
  colorId?: string;
  /** The event's colour label on its calendar (Calendar's custom colours). */
  eventLabelId?: string;
  location?: string;
  description?: string;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  attendees?: { self?: boolean; responseStatus?: string }[];
  /** Display colour: the event's own colour, or its calendar's. Filled by the backend. */
  color?: string;
}

export interface TaskItem {
  id: string;
  title?: string;
  notes?: string;
  due?: string;
  status?: 'needsAction' | 'completed';
}

export type StickyColor = 'yellow' | 'orange' | 'pink' | 'purple' | 'blue' | 'green' | 'grey';

/** A sticky note: Markdown text on a coloured card. */
export interface Sticky {
  id: string;
  text: string;
  color: StickyColor;
  created: number;
  updated: number;
}

/** The stickies file in Drive's app folder. `deleted` remembers removals (id → time) so other devices drop them too. */
export interface StickiesFile {
  version: 1;
  stickies: Sticky[];
  deleted: Record<string, number>;
}

/** A snippet (saved reply): plain text inserted into a message by typing ";" and its name. */
export interface Snippet {
  id: string;
  name: string;
  text: string;
  created: number;
  updated: number;
}

/** The snippets file in Drive's app folder, kept like the stickies file. */
export interface SnippetsFile {
  version: 1;
  snippets: Snippet[];
  deleted: Record<string, number>;
}

export interface ThreadNote {
  text: string;
  updated: number;
}

export type NotesMap = Record<string, ThreadNote>;

/** What Catch me up's AI pass made of one conversation. */
export interface HomeTriage {
  kind: 'reply' | 'decide' | 'review' | 'deadline' | 'fyi';
  /** What the mailbox owner is asked to do, in a short line. */
  ask: string;
  /** A deadline as written in the mail ("Friday", "Dec 12"), or empty. */
  due: string;
  /** A date worth putting in the calendar, when the mail has one. */
  event?: { title: string; date: string; time?: string };
  at: number;
}

/**
 * Catch me up's state shared between devices, a hidden file in Drive's app folder (named for the Home page it
 * began on): when Maillo was last used, Inbox reminders dismissed, and the AI's reading of recent conversations, so another device doesn't pay for it again.
 */
export interface HomeFile {
  version: 1;
  /** When Maillo was last in use, on any device (ms). */
  seen: number;
  /** Keyed by conversation id, message count and newest message time: a new message makes a new key. */
  triage: Record<string, HomeTriage>;
  recap?: { text: string; at: number; keys: string[]; lang: string };
  /** "Waiting on others" entries taken off on the old Home page. Nothing writes it now; kept so older copies still merge. */
  dismissed?: Record<string, number>;
  /**
   * Inbox reminders ("Received 3 days ago. Reply?") the user dismissed, keyed by conversation id and newest
   * message time, with when (negative: the dismissal was undone). A new message makes a new key.
   */
  nudges?: Record<string, number>;
}

/** Settings shared between devices (a hidden file in Drive's app folder). */
export interface SyncedSettings {
  version: 1;
  updated: number;
  prefs: Record<string, unknown>;
}

export interface ListThreadsParams {
  q?: string;
  labelIds?: string[];
  pageToken?: string;
  maxResults?: number;
  includeSpamTrash?: boolean;
}

export interface MailBackend {
  readonly demo: boolean;
  profile(): Promise<GProfile>;
  userInfo(): Promise<GUserInfo>;
  /** Photo URLs by lower-case email address, from Google Contacts and the Workspace directory. */
  contactPhotos(): Promise<Record<string, string>>;
  /** As-you-type people search (contacts, Workspace directory, other contacts). Empty without the contacts feature. */
  searchPeople(q: string): Promise<PersonHit[]>;
  /** Your Google Contacts, sorted by first name. */
  listContacts(): Promise<ContactCard[]>;
  /** Full details for one address, from your contacts, the directory or other contacts. */
  findContact(email: string): Promise<ContactCard | null>;
  listLabels(): Promise<GLabel[]>;
  getLabel(id: string): Promise<GLabel>;
  createLabel(name: string): Promise<GLabel>;
  updateLabel(id: string, patch: Partial<GLabel>): Promise<GLabel>;
  deleteLabel(id: string): Promise<void>;
  listThreads(p: ListThreadsParams, opts?: { priority?: boolean }): Promise<GThreadList>;
  getThread(id: string, format: 'metadata' | 'full', opts?: { priority?: boolean }): Promise<GThread>;
  /** Several threads' headers in one go (missing threads come back undefined). */
  /** Several conversations' headers; onChunk gets each part as it arrives. */
  getThreads(ids: string[], opts?: { priority?: boolean; onChunk?: (got: GThread[]) => void }): Promise<(GThread | undefined)[]>;
  /** Several labels with their counts in one go. */
  getLabels(ids: string[]): Promise<(GLabel | undefined)[]>;
  /** Whether anything changed in the mailbox since a history ID, the newest history ID, and which conversations changed (absent when there were too many to say). */
  history(startHistoryId: string, types?: ('messageAdded' | 'messageDeleted' | 'labelAdded' | 'labelRemoved')[], pages?: number): Promise<{ changed: boolean; historyId?: string; threadIds?: string[] }>;
  modifyThread(id: string, add: string[], remove: string[]): Promise<void>;
  trashThread(id: string): Promise<void>;
  untrashThread(id: string): Promise<void>;
  getAttachment(messageId: string, attachmentId: string): Promise<string>;
  /** Messages matching a search, newest first, with headers and part structure only (no bodies): for the Attachments page. */
  listFileMessages(q: string, pageToken?: string): Promise<{ messages: GMessage[]; nextPageToken?: string }>;
  getRawMessage(messageId: string): Promise<string>;
  send(raw: string, threadId?: string): Promise<GMessage>;
  listDrafts(): Promise<GDraft[]>;
  getDraft(id: string): Promise<GDraft>;
  createDraft(raw: string, threadId?: string): Promise<GDraft>;
  updateDraft(id: string, raw: string, threadId?: string): Promise<GDraft>;
  deleteDraft(id: string): Promise<void>;
  sendDraft(id: string): Promise<GMessage>;
  listSendAs(): Promise<GSendAs[]>;
  updateSendAs(email: string, patch: Partial<GSendAs>): Promise<GSendAs>;
  getVacation(): Promise<GVacation>;
  setVacation(v: GVacation): Promise<GVacation>;
  listFilters(): Promise<GFilter[]>;
  createFilter(f: GFilter): Promise<GFilter>;
  deleteFilter(id: string): Promise<void>;
  getImap(): Promise<{ enabled?: boolean }>;
  getPop(): Promise<{ accessWindow?: string }>;
  getAutoForwarding(): Promise<{ enabled?: boolean; emailAddress?: string }>;
  todayEvents(): Promise<CalendarEvent[]>;
  listTasks(): Promise<TaskItem[]>;
  addTask(title: string, notes?: string): Promise<TaskItem>;
  completeTask(id: string, done: boolean): Promise<void>;
  loadStickies(): Promise<StickiesFile | null>;
  saveStickies(file: StickiesFile): Promise<void>;
  loadSnippets(): Promise<SnippetsFile | null>;
  saveSnippets(file: SnippetsFile): Promise<void>;
  loadHome(): Promise<HomeFile | null>;
  saveHome(data: HomeFile): Promise<void>;
  loadSettings(): Promise<SyncedSettings | null>;
  saveSettings(data: SyncedSettings): Promise<void>;
  loadNotes(): Promise<NotesMap>;
  saveNotes(notes: NotesMap): Promise<void>;
}
