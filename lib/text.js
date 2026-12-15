// Progress annotations are not answers.
//
// The reply text used to carry the app's own scaffolding: "جاري الضغط على زر ابدأ…",
// "بسجّل الدخول…", "🌐 نفّذت الخطوات على …", "(الصورة دي من غير تسجيل دخولك…)". The app
// strips them as a second layer, but the answer stream must never carry them in the first
// place. Every rule here works on shape, so one rule covers every phrasing instead of a
// list of exact sentences.

// A line that opens with a status glyph is a status line, never an answer.
const GLYPH = /^(?:[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{2705}\u{274C}\u{FE0F}]+)\s*/u;

// End of a word: whitespace, punctuation, or the end of the line. (\b does not work here
// because JavaScript treats Arabic letters as non-word characters.)
const END = '(?=[\\s،.…!؟:؛)»]|$)';

const PROGRESS = new RegExp('^(?:و?جاري(?:ة|ه)?|و?بجاري)' + END);
const STEP_ING = new RegExp('^(?:و?ب(?:دوس|ضغط|كتب|فتح|حمّل|حمل|سجّل|سجل|ستنى|ستنّى|صوّر|صور|جرّب|جرب|دور|قرا|قرأ|حاول|شوف|بحث|ختار))' + END);
const STEP_DID = new RegExp('^(?:و?دوست|و?ضغطت|و?بحثت|و?اخترت|و?سجلت|و?ملّيت|و?مليت|و?سكرولت)' + END);
// Announcing the picture itself: the app shows the image, so the words are scaffolding.
const SHOT_WORDS = new RegExp('^(?:و?دي|و?أهي|و?اهي|و?هاي)\\s+(?:صورة|صوره)' + END);

// A line that is nothing but a bracketed side note.
const ONLY_NOTE = /^[（(\[][^)）\]]*[)）\]]$/;

// A trailing side note in brackets.
const TAIL_NOTE = /\s*[（(\[]\s*(?:الصورة|صوره|ملاحظة)[^)）\]]{0,160}[)）\]]\s*/gu;

// The first word of a status line, used to decide whether the text still arriving could be
// one. Anything else is an answer and goes out immediately, so streaming stays instant.
const START_WORDS = ['جاري', 'بجاري', 'بدوس', 'بضغط', 'بكتب', 'بفتح', 'بحمّل', 'بحمل', 'بسجّل', 'بسجل',
  'بستنى', 'بستنّى', 'بصوّر', 'بصور', 'بجرّب', 'بجرب', 'بدور', 'بقرأ', 'بقرا', 'بحاول', 'بشوف',
  'دوست', 'ضغطت', 'بحثت', 'اخترت', 'سجلت', 'ملّيت', 'مليت', 'سكرولت', 'دي', 'أهي', 'اهي', 'هاي'];

export function looksLikeAnnotationStart(raw) {
  const t = String(raw || '').trim();
  if (!t) return true;
  if (GLYPH.test(t)) return true;
  if (/^[\[(（]/.test(t)) return true;
  const w = t.split(/[\s،.…]/)[0];
  if (!w) return true;
  return START_WORDS.some((x) => x.startsWith(w));
}

export function isAnnotationLine(raw) {
  const line = String(raw || '').trim();
  if (!line) return false;
  if (line.startsWith('[من التطبيق')) return true;
  if (GLYPH.test(line)) return true;
  if (ONLY_NOTE.test(line)) return true;
  if (PROGRESS.test(line)) return true;
  if (STEP_ING.test(line)) return true;
  if (STEP_DID.test(line)) return true;
  if (SHOT_WORDS.test(line)) return true;
  return false;
}

function cleanInline(text) {
  let s = String(text || '');
  // A glyph opens a status word even mid-sentence: "… وأهي الصورة 📷 دي صورة الموقع."
  s = s.replace(/\s*[\u{1F4F7}\u{1F4F8}\u{1F310}\u{1F510}\u{1F517}\u{2705}\u{26A0}\u{FE0F}]+[^\n]*?[.…]/gu, '');
  s = s.replace(TAIL_NOTE, ' ');
  // A progress clause inside a sentence, up to its ellipsis.
  s = s.replace(/[،,؛;]?\s*(?:و?جاري(?:ة|ه)?|و?بجاري)\s[^.\n…]{0,80}(?:…|\.\.\.)/gu, '');
  return s;
}

/** Clean one complete answer: drop annotation lines, drop inline annotations. */
export function cleanAnswer(text) {
  const src = String(text || '').replace(/\r\n?/g, '\n');
  const out = [];
  for (const line of src.split('\n')) {
    if (isAnnotationLine(line)) continue;
    const inline = cleanInline(line).replace(/[ \t]{2,}/g, ' ').replace(/\s+([،,.!؟])/g, '$1').trim();
    if (inline) out.push(inline);
    else if (out.length && out[out.length - 1] !== '') out.push('');
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n').trim();
}

/**
 * Streaming cleaner: holds the unfinished line so an annotation is never half-sent.
 * push() returns the text that is safe to send now; end() returns the rest.
 */
export class Cleaner {
  constructor() { this.buf = ''; this.started = false; }
  push(chunk) {
    this.buf += String(chunk || '');
    const cut = this.buf.lastIndexOf('\n');
    if (cut < 0) {
      // No complete line yet. Hold only while the text could still turn out to be a status
      // line; anything else is an answer and goes out at once, so streaming stays instant.
      if (looksLikeAnnotationStart(this.buf) && this.buf.length < 200) return '';
      const out = this.buf; this.buf = ''; this.started = this.started || !!out.trim(); return out;
    }
    const ready = this.buf.slice(0, cut + 1);
    this.buf = this.buf.slice(cut + 1);
    let out = ready.split('\n').filter((l) => !isAnnotationLine(l)).join('\n');
    // The first thing he sees must not be a status line: trim leading blank lines.
    if (!this.started) { out = out.replace(/^\n+/, ''); if (out.trim()) this.started = true; }
    return out;
  }
  end() {
    const rest = this.buf; this.buf = '';
    const cleaned = isAnnotationLine(rest) ? '' : cleanInline(rest);
    return this.started ? cleaned : cleaned.replace(/^\n+/, '');
  }
}
