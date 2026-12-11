// Finds a verification code (one-time code, sign-in code, PIN) in a message, without AI: a short run of digits,
// or an uppercase letter-and-digit code, sitting right beside words like "code" or "verification".
// Order numbers, prices, dates, times, phone numbers, years and promo codes are left out.

/** Words that say the message is about signing in or confirming something. */
const STRONG =
  /\b(verification|verify|one[- ]?time|otp|passcode|pass code|security code|sign[- ]?in|log[- ]?in|login|2fa|two[- ]?(factor|step)|mfa|authenticat\w*|vérification|vérifier|usage unique|code de sécurité|code de connexion|connexion|authentification|code de validation|mot de passe temporaire)/i;

/** Codes that are bookings, not sign-ins, unless the message clearly says otherwise. */
const BOOKING = /\b(booking|reservation|réservation|itinerary|itinéraire|flight|vol|trip|voyage|hotel|hôtel|ticket|billet|order|commande)\b/i;

/** Words a code sits right beside. */
const CODE_WORD = /\b(code|passcode|otp|pin|mot de passe|password|vérification|verification)\b/gi;

/** Codes that aren't for signing in. */
const PROMO = /\b(promo|coupon|discount|voucher|gift ?card|referral|rabais|réduction|solde|% off)\b/i;

/** Right before a number, these make it a reference, not a code. */
const REFERENCE =
  /(?:#|n°|nº|\b(?:number|num\.?|no\.?|numéro|order|commande|ref\.?|reference|référence|booking|reservation|réservation|invoice|facture|account|compte|ending( in)?|terminant par|tracking|suivi|case|ticket|dossier|member|membre|customer|client|phone|tél\.?|tel\.?|call|appelez|zip|postal|room|chambre|flight|vol|seat|siège|suite|apt|unit|box|po))\s*[:#]?\s*$/i;

/** Right after a number, these make it an amount or a measure. */
const UNIT = /^\s?(%|\$|€|£|¥|usd|cad|eur|gbp|km|kg|lb|mb|gb|ko|mo|go|am|pm|h\b|hr|hrs|min\b|mins|pts|points|miles|items?|articles?|ans|years?)/i;

/** A code: 4 to 8 digits (maybe split in two by a space or dash), or 6 to 8 uppercase letters and digits. */
const CANDIDATE = /(?<![\p{L}\p{N}$€£#@./:_,-])(?:G-)?(\d{3,4}[ -]\d{3,4}|\d{4,8}|[A-Z0-9]{6,8})(?![\p{L}\p{N}%€£$@_]|[.,:/-]\p{N})/gu;

export interface FoundCode {
  /** The code as written in the message, for showing. */
  shown: string;
  /** The code ready to paste (no spaces). */
  code: string;
}

/**
 * Looks for a verification code in a subject and some text (a snippet or the start of the body).
 * `loose` allows messages that only say "code" (not "verification", "sign in"…): for automated senders.
 */
export function findCode(subject: string, text: string, loose = false): FoundCode | null {
  const all = `${subject}\n${text}`.replace(/ |&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const strong = STRONG.test(all);
  if (!strong && !loose) return null;
  if (!strong && (PROMO.test(all) || BOOKING.test(all))) return null;
  const words: { at: number; end: number }[] = [];
  for (const m of all.matchAll(CODE_WORD)) words.push({ at: m.index!, end: m.index! + m[0].length });
  if (!words.length) return null;
  let best: { found: FoundCode; dist: number } | null = null;
  for (const m of all.matchAll(CANDIDATE)) {
    const raw = m[1];
    const at = m.index!;
    const end = at + m[0].length;
    const digits = /^[\d -]+$/.test(raw);
    const plain = raw.replace(/[ -]/g, '');
    if (!/\d/.test(plain)) continue;
    if (digits) {
      if (plain.length < 4 || plain.length > 8) continue;
      // A year, on its own.
      if (plain.length === 4 && /^(19|20)\d\d$/.test(plain)) continue;
    } else {
      // Letters and digits: only with a clear "verification" message, and at least two of each.
      if (!strong || BOOKING.test(all) || (plain.match(/\d/g) ?? []).length < 2 || (plain.match(/[A-Z]/g) ?? []).length < 2) continue;
    }
    const before = all.slice(Math.max(0, at - 30), at);
    const after = all.slice(end, end + 12);
    if (REFERENCE.test(before) || UNIT.test(after)) continue;
    // Phone numbers: "(555) 123-4567", "555 123 4567".
    if (/[\d)]\s?$/.test(before) || /^[ -]\d/.test(after)) continue;
    if (PROMO.test(all.slice(Math.max(0, at - 40), end + 20))) continue;
    let dist = Infinity;
    for (const w of words) dist = Math.min(dist, w.at >= end ? w.at - end : at >= w.end ? at - w.end : 0);
    // A 4-digit code must sit right beside its word; longer ones may be a little further.
    if (dist > (plain.length === 4 ? 20 : loose && !strong ? 25 : 60)) continue;
    if (!best || dist < best.dist) best = { found: { shown: raw, code: plain }, dist };
  }
  return best?.found ?? null;
}

/** Whether a message reads like it carries a code, so the body is worth a look when the snippet has none. */
export const mentionsCode = (subject: string, text: string) => {
  const s = `${subject} ${text}`;
  return STRONG.test(s) && /\b(code|passcode|otp|pin)\b/i.test(s) && !PROMO.test(s);
};
