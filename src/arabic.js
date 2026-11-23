// Arabic text helpers: diacritic-insensitive search, uuid.

// Harakat, Quranic annotation marks, tatweel, zero-width/bidi marks.
const MARKS = /[ؐ-ًؚ-ٰٟۖ-ۭـ࣓-ࣿ​-‏ ]/g;

export function normAr(s = '') {
  return String(s)
    .replace(MARKS, '')
    .replace(/[أإآٱٲٳ]/g, 'ا')
    .replace(/[ىیۍېٮ]/g, 'ي')
    .replace(/ئ/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ة/g, 'ه')
    .replace(/ک/g, 'ك')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normSearch(s = '') {
  return normAr(s).toLowerCase();
}

export const hasArabic = (s = '') => /[؀-ۿ]/.test(s);

export function uuid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}
