import { strToB64url } from './mime';
import type {
  ContactCard,
  GDraft,
  GFilter,
  GLabel,
  GMessage,
  GSendAs,
  GThread,
  GVacation,
  HomeFile,
  MailBackend,
  NotesMap,
  SnippetsFile,
  StickiesFile,
  SyncedSettings,
  TaskItem
} from './types';

const ME = 'sam@example.com';
const now = Date.now();
const H = 3_600_000;
const D = 24 * H;

interface Seed {
  from: string;
  to?: string;
  subject: string;
  body: string;
  ago: number;
  labels: string[];
  files?: { name: string; type: string; size: number }[];
  ics?: { summary: string; start: Date; end: Date; location: string };
  unsub?: boolean;
}


/** A long newsletter issue, for the Reading feed. */
function issue(name: string, color: string, title: string, paras: string[]): string {
  const p = (x: string) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.65;color:#2b2b2b">${x}</p>`;
  const h = (x: string) => `<h2 style="margin:28px 0 12px;font-size:20px;color:#1d1d1d">${x}</h2>`;
  const body = paras.map((x) => (x.startsWith('## ') ? h(x.slice(3)) : p(x))).join('');
  return `<table width="600" cellpadding="0" cellspacing="0" style="width:600px;font-family:Georgia,serif;background:#ffffff"><tr><td style="padding:22px 40px;border-top:6px solid ${color};font-family:Arial,sans-serif;font-size:13px;letter-spacing:2px;text-transform:uppercase;color:${color};font-weight:bold">${name}</td></tr><tr><td style="padding:0 40px 8px"><h1 style="margin:0 0 20px;font-size:32px;line-height:1.2;color:#111">${title}</h1>${body}</td></tr><tr><td style="padding:20px 40px 32px;font-family:Arial,sans-serif;font-size:12px;color:#888">You are receiving this because you subscribed. <a href="https://example.com/unsubscribe" style="color:#888">Unsubscribe</a></td></tr></table>`;
}

const FN = 'Field Notes <letters@fieldnotes.example>';
const LT = 'The Long Table <hello@longtable.example>';

const seeds: Seed[][] = [
  [{ from: 'Moss & Oak <hello@mossoak.example>', subject: 'The armchair is back in stock', body: 'You asked us to let you know. We have six in the green wool.', ago: 1.5 * D, labels: ['CATEGORY_PERSONAL', 'Label_aside'] }],
  [{ from: 'Rosa Klein <rosa@books.example>', subject: 'Books to borrow before March', body: 'My list, in the order I would read them.', ago: 2.6 * D, labels: ['CATEGORY_PERSONAL', 'Label_aside'] }],
  [{ from: 'City Museum <visit@museum.example>', subject: 'Your tickets for the glass exhibition', body: 'Two tickets, Saturday at 11 AM.', ago: 3.5 * D, labels: ['CATEGORY_PERSONAL', 'Label_aside'], files: [{ name: 'Tickets.pdf', type: 'application/pdf', size: 210000 }] }],
  [{ from: 'Ines Duarte <ines@photo.example>', subject: 'A studio worth visiting', body: 'North light all day. We should shoot there in the spring.', ago: 4.1 * D, labels: ['CATEGORY_PERSONAL', 'Label_aside'] }],

  [
    { from: 'Noor Haddad <noor@studio.example>', subject: 'Names for the spring collection', body: 'Three finalists below. My favourite is “First Light”, but I could be talked into “Thaw”. Which one feels right to you?', ago: 0.4 * H, labels: ['INBOX', 'UNREAD', 'IMPORTANT', 'CATEGORY_PERSONAL', 'Label_work'] }
  ],
  [
    { from: 'Camille Bergeron <camille@run.example>', subject: 'Sunday long run: 18 km along the canal?', body: 'Easy pace, coffee at the end. Meeting at the locks at 8:30. Are you in?', ago: 1.9 * H, labels: ['INBOX', 'UNREAD', 'CATEGORY_PERSONAL', 'Label_personal'] }
  ],
  [
    { from: 'Owen Price <owen@print.example>', subject: 'Proofs for the lookbook', body: 'Hi Sam,\n\nThe proofs are ready. Page 12 came out a touch warm, so I adjusted it.\n\nThe cover looks great on the uncoated paper. I would keep it exactly as it is.\n\nTell me if you approve and we go to press Monday.\n\nOwen', ago: 17 * H, labels: ['INBOX', 'STARRED', 'CATEGORY_PERSONAL', 'Label_work'], files: [{ name: 'Lookbook-proofs.pdf', type: 'application/pdf', size: 4200000 }] }
  ],
  [
    { from: 'Hana Sato <hana@studio.example>', subject: 'Welcome lunch for Theo', body: 'Theo starts on Monday! I booked the big table at noon. Any allergies I should pass along?', ago: 22 * H, labels: ['INBOX', 'CATEGORY_PERSONAL', 'Label_work'] }
  ],
  [
    { from: 'Mom <mom@family.example>', subject: 'Your grandmother’s apple cake', body: 'I finally wrote it down. The secret is a spoonful of sour cream, but you didn’t hear it from me.', ago: 26 * H, labels: ['INBOX', 'STARRED', 'CATEGORY_PERSONAL', 'Label_personal'], files: [{ name: 'apple-cake.jpg', type: 'image/jpeg', size: 1800000 }] }
  ],
  [
    { from: 'Maple Cabins <stay@cabins.example>', subject: 'Your cabin is booked: February 12 to 15', body: 'We can’t wait to host you. Check-in is from 4 PM, and the wood stove will be ready for you.', ago: 2.1 * D, labels: ['INBOX', 'CATEGORY_PERSONAL', 'Label_travel'] }
  ],
  [
    { from: 'Theo Lambert <theo@studio.example>', subject: 'First day questions', body: 'Hi Sam! Looking forward to Monday. Is there anything I should read before I start?', ago: 2.4 * D, labels: ['INBOX', 'CATEGORY_PERSONAL', 'Label_work'] }
  ],
  [
    { from: 'Ines Duarte <ines@photo.example>', subject: 'Photo selects from Tuesday', body: 'Here are my 24 favourites from the shoot. The window light in the last set is lovely.', ago: 3.3 * D, labels: ['INBOX', 'CATEGORY_PERSONAL', 'Label_work'], files: [{ name: 'Select-01.jpg', type: 'image/jpeg', size: 3100000 }, { name: 'Select-02.jpg', type: 'image/jpeg', size: 2900000 }] }
  ],
  [
    { from: 'Community Garden <plots@garden.example>', subject: 'Your plot for this summer: number 14', body: 'Good news: you have the sunny corner again. The first work day is April 24.', ago: 4.2 * D, labels: ['INBOX', 'CATEGORY_PERSONAL', 'Label_personal'] }
  ],
  [
    { from: 'Marcus Chen <marcus@studio.example>', subject: 'Prototype feedback, round two', body: 'Much calmer now. I left four small comments, nothing blocking.', ago: 4.8 * D, labels: ['INBOX', 'CATEGORY_PERSONAL', 'Label_work'] }
  ],
  [
    { from: 'Rosa Klein <rosa@books.example>', subject: 'Book club: we picked the short one', body: 'You are all very relieved, I know. See you on the 28th at my place.', ago: 5.5 * D, labels: ['INBOX', 'CATEGORY_PERSONAL', 'Label_personal'] }
  ],
  [
    { from: 'Léa Fontaine <lea@studio.example>', subject: 'Q1 campaign brief: final review', body: 'Kicking off the Q1 brief. First draft attached. Main open question is the audience.', ago: 3 * D, labels: ['INBOX', 'CATEGORY_PERSONAL', 'Label_work'] },
    { from: `Me <${ME}>`, to: 'Léa Fontaine <lea@studio.example>', subject: 'Re: Q1 campaign brief: final review', body: 'Thanks Léa. A few notes on the audience section: lead with the people who already know us.', ago: 2 * D, labels: ['SENT', 'Label_work'], files: [{ name: 'Audience-notes.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 42_000 }] },
    { from: 'Léa Fontaine <lea@studio.example>', subject: 'Re: Q1 campaign brief: final review', body: '<p>Hi,</p><p>Attached is v3 of the Q1 brief. I folded in your notes on the audience section and tightened the key message to a single line.</p><p>Two things I still need before Friday:</p><ol><li>Sign-off on the budget split (60/40 paid vs. owned)</li><li>The final list of channels for launch week</li></ol><p>Happy to walk you through it on a quick call Thursday morning.</p><p>Thanks,<br>Léa</p><div class="gmail_quote">On Tue, you wrote:<blockquote>Thanks Léa. A few notes on the audience section.</blockquote></div>', ago: 0.8 * H, labels: ['INBOX', 'UNREAD', 'IMPORTANT', 'CATEGORY_PERSONAL', 'Label_work'], files: [{ name: 'Q1-brief-v3.pdf', type: 'application/pdf', size: 2_400_000 }, { name: 'Budget-split.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 86_000 }] }
  ],
  [
    { from: 'Marcus Chen <marcus@studio.example>', subject: 'Invitation: Design crit @ Thursday 2pm', body: '<p>Bringing the latest checkout flows. Come with one thing you would cut.</p><p>Marcus</p>', ago: 1.3 * H, labels: ['INBOX', 'UNREAD', 'CATEGORY_PERSONAL', 'Label_work'], ics: { summary: 'Design crit', start: new Date(now + 2 * D), end: new Date(now + 2 * D + H), location: 'Video call' } }
  ],
  [
    { from: 'Atlantica Air <noreply@air.example>', subject: 'Your trip is confirmed: K7Q2PX', body: '<table style="width:100%;max-width:560px;font-family:Arial,sans-serif"><tr><td style="background:#0b3a5b;color:#fff;padding:20px;font-size:20px"><b>Booking confirmed</b></td></tr><tr><td style="padding:20px">Thanks for booking with us. Your e-ticket and itinerary are attached.<br><br><img src="https://picsum.photos/seed/flight/520/160" alt="" width="520" height="160"></td></tr></table>', ago: 2.6 * H, labels: ['CATEGORY_PERSONAL', 'Label_travel', 'Label_aside'], files: [{ name: 'E-ticket-K7Q2PX.pdf', type: 'application/pdf', size: 312_000 }] }
  ],
  [
    { from: 'Sofia Reyes <sofia@mail.example>', subject: 'Dinner Friday?', body: 'Dinner Friday? It has been way too long.', ago: 3 * D, labels: ['INBOX', 'CATEGORY_PERSONAL', 'Label_personal'] },
    { from: `Me <${ME}>`, to: 'Sofia Reyes <sofia@mail.example>', subject: 'Re: Dinner Friday?', body: 'Friday works! Where were you thinking?', ago: 2.5 * D, labels: ['SENT'] },
    { from: 'Sofia Reyes <sofia@mail.example>', subject: 'Re: Dinner Friday?', body: 'Perfect, I will book for 7:30. Bringing Daniel if that is ok!\n\nS.', ago: 20 * H, labels: ['INBOX', 'STARRED', 'CATEGORY_PERSONAL', 'Label_personal'] }
  ],
  [
    { from: 'Julien Roy <julien@law.example>', subject: 'Contract draft for review', body: 'Hi,\n\nAttaching the draft agreement. Let me know if clause 4 on usage rights works for you.\n\nJulien', ago: 3.2 * D, labels: ['IMPORTANT', 'CATEGORY_PERSONAL', 'Label_work', 'Label_action'], files: [{ name: 'Agreement-draft-v1.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 148_000 }] }
  ],
  [
    { from: 'Priya Shah <priya@mail.example>', subject: 'Photos from the cottage', body: '12 photos from the weekend. The sunrise ones came out great.', ago: 5 * D, labels: ['CATEGORY_PERSONAL', 'Label_personal', 'Label_aside'], files: [{ name: 'IMG_2041.jpg', type: 'image/jpeg', size: 4_200_000 }, { name: 'IMG_2044.jpg', type: 'image/jpeg', size: 3_800_000 }] }
  ],
  [
    { from: 'Northline Mobile <billing@northline.example>', subject: 'Your monthly bill is ready', body: '<table width="640" cellpadding="0" cellspacing="0" style="width:640px;font-family:Arial,sans-serif;background:#f2f1f6"><tr><td style="padding:16px 24px;text-align:right;color:#777;font-size:13px">Trouble viewing this email? View it online</td></tr><tr><td style="padding:24px 40px;font-size:40px;color:#3d2466;font-weight:bold">Your monthly bill is ready</td></tr><tr><td style="padding:0 40px 24px"><table width="560" cellpadding="0" cellspacing="0"><tr><td width="280" style="padding:16px;background:#fff;font-size:15px">Amount due<br><b style="font-size:28px">$84.20</b></td><td width="280" style="padding:16px;background:#fff;font-size:15px">Due date<br><b style="font-size:28px">Dec 12</b></td></tr></table></td></tr><tr><td style="padding:0 40px 32px"><a href="https://northline.example/bill" style="display:inline-block;padding:14px 28px;background:#3d2466;color:#fff;border-radius:6px;text-decoration:none;font-weight:bold">View my bill</a></td></tr></table>', ago: 4 * H, labels: ['INBOX', 'IMPORTANT', 'CATEGORY_UPDATES'], unsub: true, files: [{ name: 'Bill-December.pdf', type: 'application/pdf', size: 188_000 }] }
  ],
  [
    { from: 'Club de design <info@club.example>', subject: 'Soirée des membres : programme de janvier', body: '<p>Bonjour à tous,</p><p>Voici le programme de notre soirée des membres : trois courtes présentations, suivies d’un apéro.</p><p>Au plaisir de vous y voir,<br>L’équipe du Club</p>', ago: 6 * D, labels: ['INBOX', 'CATEGORY_PERSONAL'], files: [{ name: 'Programme-decembre.pdf', type: 'application/pdf', size: 1_100_000 }, { name: 'Affiche.png', type: 'image/png', size: 640_000 }] }
  ],
  [
    { from: 'Atelier Goods <hello@shop.example>', subject: 'Winter knitwear, 20% off for members', body: '<div style="text-align:center;font-family:Georgia,serif"><h1 style="font-weight:normal">The merino collection is back</h1><img src="https://picsum.photos/seed/knit/560/280" alt="Knitwear" width="560" height="280"><p>Free shipping over $100.</p></div>', ago: 3 * H, labels: ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS'], unsub: true }
  ],
  [
    { from: 'Brightline Coffee <rewards@coffee.example>', subject: 'Your loyalty reward is waiting', body: 'You have earned a free bag of beans. Redeem by the end of the month.', ago: 4 * D, labels: ['INBOX', 'CATEGORY_PROMOTIONS'], unsub: true }
  ],
  [
    { from: 'Stride Club <notify@stride.example>', subject: 'Marc and 4 others gave kudos on your run', body: 'Sunday long run · 24.1 km · 5:12 /km', ago: 1 * D, labels: ['INBOX', 'UNREAD', 'CATEGORY_SOCIAL'] }
  ],
  [
    { from: 'Cloudbox <no-reply@cloudbox.example>', subject: 'Your Cloudbox sign-in code', body: '<div style="font-family:Arial,sans-serif;max-width:480px"><p>Hi,</p><p>Use this code to finish signing in to Cloudbox:</p><p style="font-size:28px;font-weight:bold;letter-spacing:4px">482 913</p><p>It expires in 10 minutes. If you didn’t try to sign in, you can ignore this email.</p></div>', ago: 3 * 60_000, labels: ['INBOX', 'UNREAD', 'CATEGORY_UPDATES'] }
  ],
  [
    { from: 'Shop Orders <orders@store.example>', subject: 'Your order has shipped', body: 'Arriving Thursday. Track your package from your account.', ago: 5 * H, labels: ['INBOX', 'UNREAD', 'CATEGORY_UPDATES', 'Label_receipts'], files: [{ name: 'Receipt-48213.pdf', type: 'application/pdf', size: 74_000 }] }
  ],
  [
    { from: 'City Power <billing@power.example>', subject: 'Your monthly statement is ready', body: 'Amount due: $84.20. View your statement online.', ago: 1.2 * D, labels: ['INBOX', 'CATEGORY_UPDATES', 'Label_finance', 'Label_receipts'], files: [{ name: 'Statement-November.csv', type: 'text/csv', size: 9_000 }] }
  ],
  [
    { from: 'design-systems group <group@lists.example>', subject: 'Weekly digest: 12 new topics', body: 'Token naming, dark mode contrast, variables in components…', ago: 1.1 * D, labels: ['INBOX', 'CATEGORY_FORUMS'] }
  ],
  [
    { from: FN, subject: 'The quiet interface', body: issue('Field Notes', '#3d6b5a', 'The quiet interface', ['Most software asks for attention it has not earned. This week: what happens when a tool waits until it is needed, and why the best screens feel almost empty.', '## Less, but on time', 'A calendar that only speaks up ten minutes before you need to leave. A mail app that groups the noise and lets people through. None of this is new, but it is rare to see it done with restraint.', 'The trick is not hiding things. It is choosing a moment. Notifications that arrive in batches, at the edges of focused work, are read; the ones that interrupt are dismissed without a glance.', '## Three small examples', 'First, a weather app that shows one sentence instead of a dashboard. Second, a reading app that remembers where you stopped on every device. Third, a timer that dims the screen instead of ringing.', 'Each one removes a decision. That is the quiet part: the interface makes a reasonable choice, and lets you change it when you care.', '## From the mailbag', 'A reader asked whether quiet design is just minimalism with a new name. Not quite. Minimalism is about what is on the screen; quiet design is about when it shows up.', 'See you next week.']), ago: 2 * H, labels: ['INBOX', 'UNREAD', 'CATEGORY_UPDATES', 'Label_reading'], unsub: true }
  ],
  [
    { from: LT, subject: 'Winter soups, and the case for leftovers', body: issue('The Long Table', '#b4532a', 'Winter soups, and the case for leftovers', ['Soup is the most forgiving thing you can cook. This issue: a base you can make on Sunday and turn into four different dinners.', '## The base', 'Onions, slowly. Then garlic, a little tomato paste, and whatever stock you have. Twenty minutes of patience at the start pays off all week.', '## Four directions', 'White beans and greens with a spoonful of pesto. Lentils with cumin and lemon. Roasted squash blended smooth. Or noodles, ginger and a soft egg.', 'Leftovers are not a compromise. Most soups are better the next day, once the flavours have had a night to settle.', '## Reader tip', 'Freeze it flat in bags: it thaws in minutes and stacks like books.']), ago: 1 * D, labels: ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS', 'Label_reading'], unsub: true }
  ],
  [
    { from: FN, subject: 'Defaults are decisions', body: issue('Field Notes', '#3d6b5a', 'Defaults are decisions', ['Every setting you never change was chosen by someone else. A look at the defaults that shape how we work.', '## Why defaults win', 'Most people never open settings. That makes the default the real product, and the settings page a place for exceptions.', 'Good defaults are boring on purpose: dark mode follows the system, text is readable, nothing autoplays.', '## Next week', 'Interfaces that explain themselves without a tour.']), ago: 7 * D, labels: ['CATEGORY_UPDATES', 'Label_reading'], unsub: true }
  ],
  [
    { from: LT, subject: 'A loaf a week', body: issue('The Long Table', '#b4532a', 'A loaf a week', ['Bread without the fuss: one bowl, no kneading, and an oven you already own.', '## The method', 'Mix flour, water, salt and a little yeast at night. Fold it twice in the morning. Bake it in a hot pot with the lid on, then off.', 'That is the whole recipe. The rest is practice, and a willingness to eat the mistakes.']), ago: 8 * D, labels: ['INBOX', 'CATEGORY_PROMOTIONS', 'Label_reading'], unsub: true }
  ],
  [
    { from: FN, subject: 'Notes on a slower inbox', body: issue('Field Notes', '#3d6b5a', 'Notes on a slower inbox', ['What if email arrived twice a day, like the post? A small experiment, and what it changed.', '## The setup', 'Two windows, morning and late afternoon. Everything else waits.', 'The surprise was not productivity. It was calm: fewer half-read messages, fewer replies written in a hurry.']), ago: 14 * D, labels: ['CATEGORY_UPDATES', 'Label_reading'], unsub: true }
  ],
  [
    { from: `Me <${ME}>`, to: 'Product team <team@studio.example>', subject: 'Monthly update', body: 'Highlights: new onboarding shipped, Q1 brief in final review.', ago: 1 * D, labels: ['DRAFT'] }
  ],
  [
    { from: `Me <${ME}>`, to: 'Leo Grant <leo@print.example>', subject: 'Quote for the spring print run', body: 'Hi Leo, could you send a quote for 2,000 copies of the spring catalogue, same paper as last year? Thanks!', ago: 4 * D, labels: ['SENT'], files: [{ name: 'Spring-catalogue-specs.zip', type: 'application/zip', size: 5_600_000 }] }
  ],
  [
    { from: 'Prize Center <winner@prize.example>', subject: 'Congratulations! You have been selected', body: 'Claim your gift card in the next 24 hours.', ago: 1 * D, labels: ['SPAM'] }
  ]
];

/** A soft gradient "photo" for demo image attachments, so their previews have something to show. */
async function demoPhoto(seed: string): Promise<string> {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) % 360;
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 320;
  const g = canvas.getContext('2d')!;
  const sky = g.createLinearGradient(0, 0, 0, 320);
  sky.addColorStop(0, `hsl(${h} 70% 72%)`);
  sky.addColorStop(1, `hsl(${(h + 40) % 360} 80% 86%)`);
  g.fillStyle = sky;
  g.fillRect(0, 0, 480, 320);
  g.fillStyle = `hsl(${(h + 20) % 360} 90% 92%)`;
  g.beginPath();
  g.arc(340, 120, 46, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = `hsl(${(h + 200) % 360} 30% 34%)`;
  g.beginPath();
  g.moveTo(0, 320);
  g.lineTo(0, 230);
  g.bezierCurveTo(120, 170, 220, 260, 330, 210);
  g.bezierCurveTo(400, 180, 450, 200, 480, 190);
  g.lineTo(480, 320);
  g.fill();
  const url = canvas.toDataURL('image/png');
  return url.slice(url.indexOf(',') + 1).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

let seq = 1;
const threads: GThread[] = [];
const drafts: GDraft[] = [];

function payloadFor(s: Seed, id: string): GMessage['payload'] {
  const isHtml = s.body.trim().startsWith('<');
  const headers = [
    { name: 'From', value: s.from },
    { name: 'To', value: s.to ?? `Me <${ME}>` },
    { name: 'Subject', value: s.subject },
    { name: 'Date', value: new Date(now - s.ago).toUTCString() },
    { name: 'Message-ID', value: `<${id}@demo.example>` }
  ];
  if (s.unsub) headers.push({ name: 'List-Unsubscribe', value: '<https://example.com/unsubscribe>' });
  const parts: NonNullable<GMessage['payload']>['parts'] = [
    {
      mimeType: 'multipart/alternative',
      parts: [
        { mimeType: isHtml ? 'text/html' : 'text/plain', headers: [{ name: 'Content-Type', value: `${isHtml ? 'text/html' : 'text/plain'}; charset=UTF-8` }], body: { size: s.body.length, data: strToB64url(s.body) } }
      ]
    }
  ];
  if (s.ics) {
    const f = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const ics = `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:${s.ics.summary}\r\nDTSTART:${f(s.ics.start)}\r\nDTEND:${f(s.ics.end)}\r\nLOCATION:${s.ics.location}\r\nEND:VEVENT\r\nEND:VCALENDAR`;
    parts.push({ mimeType: 'text/calendar', headers: [{ name: 'Content-Type', value: 'text/calendar; charset=UTF-8; method=REQUEST' }], body: { size: ics.length, data: strToB64url(ics) } });
  }
  for (const f of s.files ?? []) {
    parts.push({ mimeType: f.type, filename: f.name, headers: [{ name: 'Content-Disposition', value: `attachment; filename="${f.name}"` }], body: { size: f.size, attachmentId: `att-${f.name}` } });
  }
  return { mimeType: 'multipart/mixed', headers, parts };
}

for (const group of seeds) {
  const tid = `t${seq++}`;
  const messages: GMessage[] = group.map((s) => {
    const id = `m${seq++}`;
    const text = s.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return { id, threadId: tid, labelIds: [...s.labels], snippet: text.slice(0, 140), internalDate: String(now - s.ago), historyId: '1', payload: payloadFor(s, id) };
  });
  threads.push({ id: tid, messages, historyId: '1', snippet: messages[messages.length - 1].snippet });
  if (group.some((s) => s.labels.includes('DRAFT'))) drafts.push({ id: `d${tid}`, message: messages[0] });
}

const labels: GLabel[] = [
  ...['INBOX', 'STARRED', 'IMPORTANT', 'SENT', 'DRAFT', 'SPAM', 'TRASH', 'UNREAD', 'CATEGORY_PERSONAL', 'CATEGORY_SOCIAL', 'CATEGORY_PROMOTIONS', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS'].map(
    (id) => ({ id, name: id, type: 'system' as const })
  ),
  { id: 'Label_work', name: 'Work', type: 'user', color: { backgroundColor: '#4a86e8', textColor: '#ffffff' } },
  { id: 'Label_personal', name: 'Personal', type: 'user', color: { backgroundColor: '#ff7537', textColor: '#ffffff' } },
  { id: 'Label_travel', name: 'Travel', type: 'user', color: { backgroundColor: '#2da2bb', textColor: '#ffffff' } },
  { id: 'Label_finance', name: 'Finance', type: 'user', color: { backgroundColor: '#8e63ce', textColor: '#ffffff' } },
  { id: 'Label_receipts', name: 'Finance/Receipts', type: 'user', color: { backgroundColor: '#8e63ce', textColor: '#ffffff' } },
  { id: 'Label_aside', name: 'Set aside', type: 'user' },
  { id: 'Label_reading', name: 'Reading', type: 'user' },
  { id: 'Label_action', name: 'Action required', type: 'user' }
];

let sendAs: GSendAs[] = [{ sendAsEmail: ME, displayName: 'Sam Taylor', isPrimary: true, isDefault: true, signature: '<div><b>Sam Taylor</b></div><div><a href="mailto:sam@example.com">sam@example.com</a></div><div style="color:#000000"></div>' }];
let vacation: GVacation = { enableAutoReply: false, responseSubject: '', responseBodyPlainText: '' };
let filters: GFilter[] = [
  { id: 'f1', criteria: { from: '@studio.example' }, action: { addLabelIds: ['Label_work', 'IMPORTANT'] } },
  { id: 'f2', criteria: { subject: 'receipt OR invoice OR statement' }, action: { addLabelIds: ['Label_receipts'], removeLabelIds: ['INBOX'] } },
  { id: 'f3', criteria: { from: 'letters@fieldnotes.example' }, action: { addLabelIds: ['Label_reading'] } },
  { id: 'f4', criteria: { from: 'hello@longtable.example' }, action: { addLabelIds: ['Label_reading'] } }
];
let notes: NotesMap = {};
let tasks: TaskItem[] = [
  { id: 'k1', title: 'Sign off Q1 budget split', status: 'needsAction', due: new Date(now + 3 * D).toISOString() },
  { id: 'k2', title: 'Send launch-week channel list', status: 'needsAction' }
];

const wait = <T>(v: T, ms = 120): Promise<T> => new Promise((r) => setTimeout(() => r(structuredClone(v)), ms));

for (const t of threads) { const h = t.messages?.[0]?.payload?.headers?.find((x) => x.name === 'Subject')?.value ?? ''; if (h.startsWith('Q1 campaign')) notes[t.id] = { text: 'Budget split is fine at 60/40. Ask Noor about the channel list before replying.', updated: now - 3 * H }; }
function threadLabels(t: GThread): Set<string> {
  const s = new Set<string>();
  t.messages?.forEach((m) => m.labelIds?.forEach((l) => s.add(l)));
  return s;
}

function matches(t: GThread, q: string): boolean {
  const ls = threadLabels(t);
  const tokens = q.match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
  const text = (t.messages ?? [])
    .map((m) => [m.snippet, ...(m.payload?.headers ?? []).map((h) => h.value)].join(' '))
    .join(' ')
    .toLowerCase();
  const catMap: Record<string, string> = { primary: 'CATEGORY_PERSONAL', social: 'CATEGORY_SOCIAL', promotions: 'CATEGORY_PROMOTIONS', updates: 'CATEGORY_UPDATES', forums: 'CATEGORY_FORUMS' };
  for (const raw of tokens) {
    const neg = raw.startsWith('-');
    const tok = (neg ? raw.slice(1) : raw).toLowerCase().replace(/"/g, '');
    let ok = true;
    const [k, v] = tok.includes(':') ? tok.split(/:(.*)/s) : ['', tok];
    if (k === 'in' || k === 'is' || k === 'label') {
      const map: Record<string, string> = { inbox: 'INBOX', starred: 'STARRED', important: 'IMPORTANT', sent: 'SENT', drafts: 'DRAFT', draft: 'DRAFT', spam: 'SPAM', trash: 'TRASH', unread: 'UNREAD', snoozed: 'SNOOZED', scheduled: 'SCHEDULED' };
      if (v === 'read') ok = !ls.has('UNREAD');
      else if (v === 'anywhere') ok = true;
      else ok = ls.has(map[v] ?? v);
    } else if (k === 'category') ok = ls.has(catMap[v] ?? '');
    else if (k === 'has' && v === 'attachment') ok = !!t.messages?.some((m) => m.payload?.parts?.some((p) => p.filename));
    else if (k === 'from' || k === 'to' || k === 'subject') {
      ok = !!t.messages?.some((m) => (m.payload?.headers ?? []).some((h) => h.name.toLowerCase() === k && h.value.toLowerCase().includes(v)));
    } else if (k === 'newer_than' || k === 'older_than' || k === 'after' || k === 'before') ok = true;
    else ok = text.includes(tok);
    if (neg ? ok : !ok) return false;
  }
  return true;
}

function latest(t: GThread) {
  return Math.max(...(t.messages ?? []).map((m) => Number(m.internalDate)));
}

let demoHistory = 100;
let demoSettings: SyncedSettings | null = null;
let demoHome: HomeFile | null = null;
let demoStickies: StickiesFile = {
  version: 1,
  deleted: {},
  stickies: [
    { id: 'demo-a', color: 'yellow', created: Date.now() - 3_600_000, updated: Date.now() - 3_600_000, text: '## Q1 brief\n- [x] Read Léa’s v3\n- [ ] Sign off the **60/40** budget split\n- [ ] Send the launch-week channel list' },
    { id: 'demo-d', color: 'green', created: Date.now() - 5_000_000, updated: Date.now() - 5_000_000, text: '**Lookbook**\n- [x] Pick the cover paper\n- [x] Fix page 12\n- [ ] Approve the proofs' },
    { id: 'demo-e', color: 'purple', created: Date.now() - 96_400_000, updated: Date.now() - 96_400_000, text: 'Gift idea for Mom: a proper cake stand, for the apple cake.' },
    { id: 'demo-b', color: 'pink', created: Date.now() - 7_200_000, updated: Date.now() - 7_200_000, text: 'Call Marcus back about the _design crit_ before Thursday.' },
    { id: 'demo-c', color: 'blue', created: Date.now() - 86_400_000, updated: Date.now() - 86_400_000, text: '**Groceries**\n- Coffee beans\n- Oat milk\n- ~~Lemons~~\n\nRecipe: [example.com/soup](https://example.com/soup)' }
  ]
};

let demoSnippets: SnippetsFile = {
  version: 1,
  deleted: {},
  snippets: [
    { id: 'demo-s1', name: 'Thanks, will review', created: now - 3 * D, updated: now - 3 * D, text: 'Thanks for sending this over! I’ll take a look and get back to you by end of week.' },
    { id: 'demo-s2', name: 'Meeting times', created: now - 5 * D, updated: now - 5 * D, text: 'Happy to meet. Any of these work for me:\n- Tuesday, 10:00–11:00\n- Wednesday, 14:00–15:00\n- Thursday, 9:30–10:30\n\nPick whichever suits you best.' },
    { id: 'demo-s3', name: 'Out of office', created: now - 9 * D, updated: now - 9 * D, text: 'I’m away until Monday with limited access to email. For anything urgent, please reach Marcus at marcus@example.com.' },
    { id: 'demo-s4', name: 'Address', created: now - 20 * D, updated: now - 20 * D, text: '123 Example Street\nSuite 400\nSpringfield' }
  ]
};

function bump(t: GThread) {
  t.historyId = String(Number(t.historyId ?? '1') + 1);
  demoHistory++;
}

function decodeRaw(raw: string) {
  const bin = atob(raw.replace(/-/g, '+').replace(/_/g, '/'));
  const text = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  const [head] = text.split(/\r\n\r\n/);
  const headers = head.split(/\r\n/).filter((l) => /^[A-Za-z-]+: /.test(l)).map((l) => ({ name: l.split(':')[0], value: l.slice(l.indexOf(':') + 2) }));
  const htmlB64 = /Content-Type: text\/html[^]*?\r\n\r\n([^]*?)\r\n--/.exec(text)?.[1]?.replace(/\r\n/g, '') ?? '';
  const html = htmlB64 ? new TextDecoder().decode(Uint8Array.from(atob(htmlB64), (c) => c.charCodeAt(0))) : '';
  return { headers, html };
}

function messageFromRaw(raw: string, threadId: string, labelIds: string[]): GMessage {
  const { headers, html } = decodeRaw(raw);
  const id = `m${seq++}`;
  return {
    id,
    threadId,
    labelIds,
    snippet: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140),
    internalDate: String(Date.now()),
    payload: { mimeType: 'multipart/alternative', headers, parts: [{ mimeType: 'text/html', headers: [{ name: 'Content-Type', value: 'text/html; charset=UTF-8' }], body: { size: html.length, data: strToB64url(html) } }] }
  };
}

function attachToThread(msg: GMessage, threadId?: string): GThread {
  let t = threadId ? threads.find((x) => x.id === threadId) : undefined;
  if (!t) {
    t = { id: `t${seq++}`, messages: [], historyId: '1' };
    threads.push(t);
  }
  msg.threadId = t.id;
  t.messages!.push(msg);
  bump(t);
  return t;
}

const card = (name: string, email: string, extra: Partial<ContactCard> = {}): ContactCard => ({
  id: `people/demo-${email.split('@')[0]}`, source: 'contact', name, emails: [email], phones: [], addresses: [], urls: [], ...extra
});

const demoContacts: ContactCard[] = [
  card('Julien Roy', 'julien@law.example', { org: 'Roy & Associés', title: 'Lawyer', phones: [{ value: '+1 555-0142', type: 'Work' }] }),
  card('Léa Fontaine', 'lea@studio.example', {
    org: 'Studio Example', title: 'Creative director', phones: [{ value: '+1 555-0188', type: 'Mobile' }],
    addresses: ['123 Example Street, Springfield'], birthday: 'March 14', urls: ['https://studio.example'], note: 'Met at the spring design meetup.'
  }),
  card('Marcus Chen', 'marcus@studio.example', { org: 'Studio Example', title: 'Product designer' }),
  card('Noor Haddad', 'noor@studio.example', { org: 'Studio Example', title: 'Strategist', phones: [{ value: '+1 555-0107', type: 'Work' }] }),
  card('Priya Shah', 'priya@mail.example', { phones: [{ value: '+1 555-0163', type: 'Mobile' }], birthday: 'August 2' }),
  card('Sofia Reyes', 'sofia@mail.example', { emails: ['sofia@mail.example', 'sofia.reyes@work.example'], phones: [{ value: '+1 555-0129', type: 'Mobile' }] })
];

export const demoBackend: MailBackend = {
  demo: true,
  profile: () => wait({ emailAddress: ME, messagesTotal: 18904, threadsTotal: 2431, historyId: String(demoHistory) }),
  userInfo: () => wait({ name: 'Sam Taylor' }),
  contactPhotos: () => wait({}),
  searchPeople: () => wait([]),
  listContacts: () => wait(demoContacts),
  findContact: (email) => wait(demoContacts.find((c) => c.emails.some((e) => e.toLowerCase() === email.toLowerCase())) ?? null),
  listLabels: () => wait(labels),
  getLabel: (id) => {
    const l = labels.find((x) => x.id === id)!;
    const ts = threads.filter((t) => threadLabels(t).has(id));
    return wait({ ...l, threadsTotal: ts.length, threadsUnread: ts.filter((t) => threadLabels(t).has('UNREAD')).length });
  },
  createLabel: (name) => {
    const l: GLabel = { id: `Label_${seq++}`, name, type: 'user' };
    labels.push(l);
    return wait(l);
  },
  updateLabel: (id, patch) => {
    const l = labels.find((x) => x.id === id)!;
    Object.assign(l, patch);
    return wait(l);
  },
  deleteLabel: (id) => {
    labels.splice(labels.findIndex((x) => x.id === id), 1);
    threads.forEach((t) => t.messages?.forEach((m) => (m.labelIds = m.labelIds?.filter((x) => x !== id))));
    return wait(undefined);
  },
  listThreads: (p) => {
    const list = threads
      .filter((t) => {
        const ls = threadLabels(t);
        if (!p.includeSpamTrash && (ls.has('SPAM') || ls.has('TRASH'))) {
          const wantsSpamTrash = p.labelIds?.some((l) => l === 'SPAM' || l === 'TRASH');
          if (!wantsSpamTrash) return false;
        }
        if (p.labelIds?.some((l) => !ls.has(l))) return false;
        return p.q ? matches(t, p.q) : true;
      })
      .sort((a, b) => latest(b) - latest(a));
    const start = Number(p.pageToken ?? 0);
    const size = p.maxResults ?? 50;
    const page = list.slice(start, start + size);
    return wait({
      threads: page.map((t) => ({ id: t.id, snippet: t.messages?.at(-1)?.snippet, historyId: t.historyId })),
      nextPageToken: start + size < list.length ? String(start + size) : undefined,
      resultSizeEstimate: list.length
    });
  },
  getThread: (id) => wait(threads.find((t) => t.id === id)!, 80),
  getThreads: (ids) => wait(ids.map((id) => threads.find((t) => t.id === id)), 120),
  getLabels: (ids) => Promise.all(ids.map((id) => (labels.some((l) => l.id === id) ? demoBackend.getLabel(id) : Promise.resolve(undefined)))),
  history: (start) => wait({ changed: demoHistory > Number(start), historyId: String(demoHistory) }, 40),
  modifyThread: (id, add, remove) => {
    const t = threads.find((x) => x.id === id);
    t?.messages?.forEach((m) => {
      const s = new Set(m.labelIds);
      add.forEach((l) => s.add(l));
      remove.forEach((l) => s.delete(l));
      m.labelIds = [...s];
    });
    if (t) bump(t);
    return wait(undefined, 60);
  },
  trashThread: (id) => demoBackend.modifyThread(id, ['TRASH'], ['INBOX']),
  untrashThread: (id) => demoBackend.modifyThread(id, ['INBOX'], ['TRASH']),
  getAttachment: async (_mid, aid) => (/\.(jpe?g|png)$/i.test(aid) ? demoPhoto(aid) : wait(strToB64url('This is a sample attachment from the demo.'))),
  listFileMessages: (q, pageToken) => {
    // Only the plain terms: the page checks file types, dates and senders itself.
    const rest = q.replace(/\{[^}]*\}/g, ' ').replace(/(^|\s)-?(filename|has|in|newer_than|older_than):\S+/g, ' ').trim();
    const list = threads
      .flatMap((t) => t.messages ?? [])
      .filter((m) => !m.labelIds?.some((l) => l === 'SPAM' || l === 'TRASH' || l === 'DRAFT') && m.payload?.parts?.some((p) => p.filename))
      .filter((m) => {
        if (!rest) return true;
        const names = (m.payload?.parts ?? []).map((p) => p.filename ?? '').join(' ').toLowerCase();
        return matches({ id: m.threadId, messages: [m] }, rest) || rest.toLowerCase().split(/\s+/).every((w) => names.includes(w));
      })
      .sort((a, b) => Number(b.internalDate) - Number(a.internalDate));
    const start = Number(pageToken ?? 0);
    return wait({ messages: list.slice(start, start + 40), nextPageToken: start + 40 < list.length ? String(start + 40) : undefined }, 300);
  },
  getRawMessage: (mid) => {
    const m = threads.flatMap((t) => t.messages ?? []).find((x) => x.id === mid);
    const head = (m?.payload?.headers ?? []).map((h) => `${h.name}: ${h.value}`).join('\r\n');
    return wait(strToB64url(`${head}\r\n\r\n(demo message)`));
  },
  send: (raw, threadId) => {
    const msg = messageFromRaw(raw, threadId ?? '', ['SENT']);
    attachToThread(msg, threadId);
    return wait(msg, 300);
  },
  listDrafts: () => wait(drafts),
  getDraft: (id) => wait(drafts.find((d) => d.id === id)!),
  createDraft: (raw, threadId) => {
    const msg = messageFromRaw(raw, threadId ?? '', ['DRAFT']);
    attachToThread(msg, threadId);
    const d = { id: `d${seq++}`, message: msg };
    drafts.push(d);
    return wait(d);
  },
  updateDraft: (id, raw) => {
    const d = drafts.find((x) => x.id === id)!;
    const t = threads.find((x) => x.id === d.message.threadId)!;
    const fresh = messageFromRaw(raw, t.id, ['DRAFT']);
    fresh.id = d.message.id;
    t.messages = t.messages!.map((m) => (m.id === fresh.id ? fresh : m));
    d.message = fresh;
    bump(t);
    return wait(d);
  },
  deleteDraft: (id) => {
    const i = drafts.findIndex((x) => x.id === id);
    if (i >= 0) {
      const d = drafts[i];
      drafts.splice(i, 1);
      const t = threads.find((x) => x.id === d.message.threadId);
      if (t) {
        t.messages = t.messages!.filter((m) => m.id !== d.message.id);
        if (!t.messages.length) threads.splice(threads.indexOf(t), 1);
      }
    }
    return wait(undefined);
  },
  sendDraft: (id) => {
    const d = drafts.find((x) => x.id === id)!;
    d.message.labelIds = ['SENT'];
    d.message.internalDate = String(Date.now());
    drafts.splice(drafts.indexOf(d), 1);
    const t = threads.find((x) => x.id === d.message.threadId);
    if (t) bump(t);
    return wait(d.message, 300);
  },
  listSendAs: () => wait(sendAs),
  updateSendAs: (email, patch) => {
    sendAs = sendAs.map((s) => (s.sendAsEmail === email ? { ...s, ...patch } : s));
    return wait(sendAs.find((s) => s.sendAsEmail === email)!);
  },
  getVacation: () => wait(vacation),
  setVacation: (v) => {
    vacation = v;
    return wait(v);
  },
  listFilters: () => wait(filters),
  createFilter: (f) => {
    const nf = { ...f, id: `f${seq++}` };
    filters = [...filters, nf];
    return wait(nf);
  },
  deleteFilter: (id) => {
    filters = filters.filter((f) => f.id !== id);
    return wait(undefined);
  },
  getImap: () => wait({ enabled: true }),
  getPop: () => wait({ accessWindow: 'disabled' }),
  getAutoForwarding: () => wait({ enabled: false }),
  todayEvents: () => {
    const d = (h: number, m = 0) => {
      const x = new Date();
      x.setHours(h, m, 0, 0);
      return x.toISOString();
    };
    return wait([
      { id: 'e1', summary: 'Weekly sync', start: { dateTime: d(10) }, end: { dateTime: d(10, 30) }, color: '#039be5', hangoutLink: 'https://meet.google.com/abc-defg-hij' },
      { id: 'e2', summary: 'Lunch', start: { dateTime: d(12, 30) }, end: { dateTime: d(13, 30) }, color: '#33b679' },
      { id: 'e3', summary: 'Q1 brief review', start: { dateTime: d(16) }, end: { dateTime: d(16, 45) }, color: '#f4511e', location: 'https://example.zoom.us/j/123456789' },
      { id: 'e4', summary: 'Late call', start: { dateTime: d(23, 30) }, end: { dateTime: d(23, 59) }, color: '#8e24aa', description: 'Join: https://teams.microsoft.com/l/meetup-join/abc' }
    ]);
  },
  listTasks: () => wait(tasks.filter((x) => x.status !== 'completed')),
  addTask: (title, notes) => {
    const k: TaskItem = { id: `k${seq++}`, title, notes, status: 'needsAction' };
    tasks = [k, ...tasks];
    return wait(k);
  },
  completeTask: (id, done) => {
    tasks = tasks.map((k) => (k.id === id ? { ...k, status: done ? 'completed' : 'needsAction' } : k));
    return wait(undefined);
  },
  loadStickies: () => wait(structuredClone(demoStickies)),
  saveStickies: (f) => {
    demoStickies = structuredClone(f);
    return wait(undefined);
  },
  loadSnippets: () => wait(structuredClone(demoSnippets)),
  saveSnippets: (f) => {
    demoSnippets = structuredClone(f);
    return wait(undefined);
  },
  loadHome: () => wait(demoHome && structuredClone(demoHome)),
  saveHome: (d) => {
    demoHome = structuredClone(d);
    return wait(undefined);
  },
  loadSettings: () => wait(demoSettings),
  saveSettings: (d) => {
    demoSettings = structuredClone(d);
    return wait(undefined);
  },
  loadNotes: () => wait(notes),
  saveNotes: (n) => {
    notes = structuredClone(n);
    return wait(undefined);
  }
};

const bill = threads.find((x) => x.messages?.[0]?.payload?.headers?.some((h) => h.name === 'Subject' && h.value.startsWith('Your monthly statement')));
if (bill) notes[bill.id] = { text: 'Paid Jan 9 by credit card. Confirmation #A-5521.', updated: now - 2 * D };

let delivered = false;

/** Demo only: one new message "arrives", so notifications can be tried without a real mailbox. */
export function deliverDemoMail(): boolean {
  if (delivered) return false;
  delivered = true;
  const s: Seed = {
    from: 'Noor Haddad <noor@studio.example>',
    subject: 'Coffee on Friday?',
    body: '<p>Hi! I’m around the office on Friday morning. Coffee at 10 by the window, if you’re free?</p><p>Noor</p>',
    ago: 0,
    labels: ['INBOX', 'UNREAD', 'IMPORTANT', 'CATEGORY_PERSONAL']
  };
  const tid = `t${seq++}`;
  const id = `m${seq++}`;
  const msg: GMessage = { id, threadId: tid, labelIds: [...s.labels], snippet: 'Hi! I’m around the office on Friday morning. Coffee at 10 by the window, if you’re free?', internalDate: String(Date.now()), historyId: '1', payload: payloadFor(s, id) };
  threads.push({ id: tid, messages: [msg], historyId: '1', snippet: msg.snippet });
  demoHistory++;
  return true;
}
