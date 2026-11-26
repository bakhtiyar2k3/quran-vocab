// Spaced repetition: thin wrapper around FSRS (the scheduler Anki uses).
import { fsrs, generatorParameters, createEmptyCard, Rating, State } from 'ts-fsrs';

export { Rating, State };

let cached = null;
let cachedKey = '';

export function scheduler(settings) {
  const key = `${settings.retention}|${settings.maxInterval}`;
  if (!cached || key !== cachedKey) {
    cached = fsrs(generatorParameters({
      request_retention: settings.retention,
      maximum_interval: settings.maxInterval,
      enable_fuzz: true,
      enable_short_term: true,
    }));
    cachedKey = key;
  }
  return cached;
}

// Cards are stored with dates as numbers (ms) so they index and export cleanly.
export function pack(c) {
  return {
    due: +new Date(c.due),
    stability: c.stability,
    difficulty: c.difficulty,
    elapsed_days: c.elapsed_days ?? 0,
    scheduled_days: c.scheduled_days ?? 0,
    learning_steps: c.learning_steps ?? 0,
    reps: c.reps,
    lapses: c.lapses,
    state: c.state,
    last_review: c.last_review ? +new Date(c.last_review) : null,
  };
}

export function unpack(s) {
  return { ...s, due: new Date(s.due), last_review: s.last_review != null ? new Date(s.last_review) : undefined };
}

export function newCardState(now = new Date()) {
  return pack(createEmptyCard(now));
}

export function previewIntervals(settings, s, now = new Date()) {
  const r = scheduler(settings).repeat(unpack(s), now);
  const out = {};
  for (const g of [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy]) out[g] = +new Date(r[g].card.due) - +now;
  return out;
}

export function rate(settings, s, grade, now = new Date()) {
  const { card, log } = scheduler(settings).next(unpack(s), now, grade);
  return { s: pack(card), log };
}

export function retrievability(settings, s, now = new Date()) {
  if (!s || s.state === State.New) return null;
  try {
    return scheduler(settings).get_retrievability(unpack(s), now, false);
  } catch {
    return null;
  }
}

// new | learning | weak | okay | strong
// "Weak" only means something once a form has been learned and then forgotten.
export function strengthOf(s) {
  if (!s || s.state === State.New) return 'new';
  if (s.state === State.Learning) return 'learning';
  if (s.state === State.Relearning) return 'weak';
  if (s.lapses >= 2 || s.difficulty >= 8) return 'weak';
  if (s.stability >= 21) return 'strong';
  return 'okay';
}

export const STRENGTH_LABEL = { new: 'New', learning: 'Learning', weak: 'Weak', okay: 'Okay', strong: 'Strong' };
export const STRENGTH_ORDER = ['weak', 'learning', 'okay', 'strong', 'new'];

// Higher = shakier. Used to rank weak words and pick the "drill" set.
export function weakness(settings, s, now = new Date()) {
  if (!s || s.state === State.New) return -1;
  const r = retrievability(settings, s, now) ?? 1;
  return s.lapses * 1.5 + s.difficulty + (1 - r) * 6 + (s.state === State.Relearning ? 2 : 0);
}

export function fmtInterval(ms) {
  const m = ms / 60000;
  if (m < 1) return '<1m';
  if (m < 60) return `${Math.round(m)}m`;
  const h = m / 60;
  if (h < 24) return `${Math.round(h)}h`;
  const d = h / 24;
  if (d < 30) return `${Math.round(d)}d`;
  if (d < 365) return `${(d / 30).toFixed(d < 300 ? 1 : 0).replace(/\.0$/, '')}mo`;
  return `${(d / 365).toFixed(1).replace(/\.0$/, '')}y`;
}
