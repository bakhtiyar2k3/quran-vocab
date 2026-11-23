"""Build the app's Qur'an dataset.

Inputs (not stored in the repo):
  1. quranic-corpus-morphology-0.4.txt   from corpus.quran.com/download (word-by-word morphology,
     includes the Tanzil Uthmani text in Buckwalter transliteration)
  2. @kmaslesa/holy-quran-word-by-word-full-data  package data.json (word-by-word English glosses)
  3. quran-cloud package dist/chapters/en/*.json   (Sahih International translation)

Outputs (public/data/, bundled with the app, read-only):
  words.json     every word of the Qur'an: Arabic, English gloss, transliteration, lemma, ayah index
  lexicon.json   1,652 roots and their lemmas, with counts, frequency rank and every occurrence
  roots-pack.json  one editable root entry per root (cards switched off), importable from the app

Usage: python3 build_quran_data.py MORPH.txt WBW_DATA.json QURAN_CLOUD_DIST OUT_DIR
"""
import json, re, sys, uuid, collections, time, os

MORPH, WBW, QC, OUT = sys.argv[1:5]
os.makedirs(OUT, exist_ok=True)

# ---------- Buckwalter (Quranic Arabic Corpus variant) -> Arabic ----------
BW = {
    "'": 'ء', '>': 'أ', '&': 'ؤ', '<': 'إ', '}': 'ئ', 'A': 'ا', 'b': 'ب',
    'p': 'ة', 't': 'ت', 'v': 'ث', 'j': 'ج', 'H': 'ح', 'x': 'خ', 'd': 'د',
    '*': 'ذ', 'r': 'ر', 'z': 'ز', 's': 'س', '$': 'ش', 'S': 'ص', 'D': 'ض',
    'T': 'ط', 'Z': 'ظ', 'E': 'ع', 'g': 'غ', '_': 'ـ', 'f': 'ف', 'q': 'ق',
    'k': 'ك', 'l': 'ل', 'm': 'م', 'n': 'ن', 'h': 'ه', 'w': 'و', 'Y': 'ى',
    'y': 'ي', 'F': 'ً', 'N': 'ٌ', 'K': 'ٍ', 'a': 'َ', 'u': 'ُ', 'i': 'ِ',
    '~': 'ّ', 'o': 'ْ', '^': 'ٓ', '#': 'ٔ', '`': 'ٰ', '{': 'ٱ', ':': 'ۜ',
    '@': '۟', '"': '۠', '[': 'ۢ', ';': 'ۣ', ',': 'ۥ', '.': 'ۦ', '!': 'ۨ',
    '-': '۪', '+': '۫', '%': '۬', ']': 'ۭ',
}
def ar(bw):
    return ''.join(BW.get(c, '') for c in bw)

ROOT_LETTER = dict(BW, A='أ')  # corpus writes hamza roots with A; show as أ (as corpus.quran.com does)
def root_ar(bw):
    return ' '.join(ROOT_LETTER.get(c, c) for c in bw)

# Rough romanisation of a lemma (good enough to read aloud, not scholarly).
LAT = {"#": 'ʾ', "'": 'ʾ', '>': 'ʾ', '&': 'ʾ', '<': 'ʾ', '}': 'ʾ', 'b': 'b', 'p': 'h', 't': 't', 'v': 'th', 'j': 'j', 'H': 'ḥ',
       'x': 'kh', 'd': 'd', '*': 'dh', 'r': 'r', 'z': 'z', 's': 's', '$': 'sh', 'S': 'ṣ', 'D': 'ḍ', 'T': 'ṭ',
       'Z': 'ẓ', 'E': 'ʿ', 'g': 'gh', 'f': 'f', 'q': 'q', 'k': 'k', 'l': 'l', 'm': 'm', 'n': 'n', 'h': 'h',
       'w': 'w', 'y': 'y'}
def clean_lemma(bw):
    bw = re.sub(r'\d', '', bw)
    # lemmas taken from words with an assimilated article start with a doubled letter (d~aAE): drop it
    return re.sub(r'^(.)~', r'\1', bw)

def latin(bw):
    bw = clean_lemma(bw)
    out, prev = [], ''
    i = 0
    while i < len(bw):
        c = bw[i]
        nxt = bw[i + 1] if i + 1 < len(bw) else ''
        if c == 'a':
            if nxt and nxt in 'AY`':
                out.append('ā'); i += 2; prev = 'ā'; continue
            out.append('a')
        elif c == 'i':
            if nxt == 'Y' or (nxt == 'y' and (i + 2 >= len(bw) or bw[i + 2] not in 'aiuoA~`')):
                out.append('ī'); i += 2; prev = 'ī'; continue
            out.append('i')
        elif c == 'u':
            if nxt == 'w' and (i + 2 >= len(bw) or bw[i + 2] not in 'aiuoA~`'):
                out.append('ū'); i += 2; prev = 'ū'; continue
            out.append('u')
        elif c in 'A`':
            out.append('ā' if not out or out[-1] not in 'āa' else '')
        elif c == 'Y':
            out.append('ā' if not out or out[-1] != 'ā' else '')
        elif c == '{':
            out.append('a' if not out else '')
        elif c == '~':
            if prev: out.append(prev)
        elif c == 'F': out.append('an')
        elif c == 'N': out.append('un')
        elif c == 'K': out.append('in')
        elif c in LAT:
            prev = LAT[c]; out.append(prev)
        i += 1
    s = ''.join(out)
    return s.replace('ʾā', 'ā', 1) if s.startswith('ʾā') else s

POS_GROUP = {'V': 'Verbs', 'N': 'Nouns', 'ADJ': 'Adjectives', 'PN': 'Proper nouns'}

# ---------- parse morphology ----------
words = collections.OrderedDict()  # (s,a,w) -> dict
for line in open(MORPH, encoding='utf-8'):
    if not line.startswith('('):
        continue
    loc, form, tag, feats = line.rstrip('\n').split('\t')
    s, a, w, seg = map(int, loc.strip('()').split(':'))
    key = (s, a, w)
    rec = words.setdefault(key, {'bw': '', 'lemma': None, 'root': None, 'pos': None, 'vf': None, 'extra': None})
    rec['bw'] += form
    f = feats.split('|')
    if f[0] == 'STEM':
        lem = next((x[4:] for x in f if x.startswith('LEM:')), None)
        root = next((x[5:] for x in f if x.startswith('ROOT:')), None)
        if root:
            rec['lemma'], rec['root'], rec['pos'] = lem, root, tag
            m = next((x for x in f if re.fullmatch(r'\([IVX]+\)', x)), None)
            rec['vf'] = m.strip('()') if m else ('I' if tag == 'V' else None)
            if 'PCPL' in f:
                rec['extra'] = 'active participle' if 'ACT' in f else 'passive participle'
            elif 'VN' in f:
                rec['extra'] = 'verbal noun'
            rec['pass'] = 'PASS' in f

keys = list(words.keys())
assert len(keys) == 77429, len(keys)

# ---------- word-by-word glosses ----------
wbw = {}
for pg in json.load(open(WBW, encoding='utf-8')):
    for ay in pg.get('ayahs') or []:
        for w in ay.get('words') or []:
            if w and w['char_type_name'] == 'word':
                s, a = map(int, w['parentAyahVerseKey'].split(':'))
                wbw[(s, a, w['position'])] = ((w['translation'] or {}).get('text') or '', (w['transliteration'] or {}).get('text') or '')
missing = [k for k in keys if k not in wbw]
assert not missing, missing[:5]

# ---------- Sahih International ----------
sahih = {}
for n in range(1, 115):
    ch = json.load(open(os.path.join(QC, 'chapters', 'en', f'{n}.json'), encoding='utf-8'))
    for v in ch['verses']:
        sahih[(n, v['id'])] = v['translation']

# ---------- assemble words.json ----------
ayahs, ayah_index = [], {}
W_ar, W_g, W_t, W_l, W_a = [], [], [], [], []
lemma_ids, lemmas = {}, []
root_ids, roots = {}, []
for i, k in enumerate(keys):
    s, a, w = k
    if (s, a) not in ayah_index:
        ayah_index[(s, a)] = len(ayahs)
        ayahs.append([s, a, i])
    rec = words[k]
    W_ar.append(ar(rec['bw']))
    g, t = wbw[k]
    W_g.append(g)
    W_t.append(t)
    W_a.append(ayah_index[(s, a)])
    li = -1
    if rec['root']:
        lk = (rec['lemma'], rec['root'])
        if lk not in lemma_ids:
            lemma_ids[lk] = len(lemmas)
            if rec['root'] not in root_ids:
                root_ids[rec['root']] = len(roots)
                roots.append({'bw': rec['root'], 'lemmas': [], 'words': []})
            ri = root_ids[rec['root']]
            lemmas.append({'bw': rec['lemma'], 'root': ri, 'pos': rec['pos'], 'vf': rec['vf'], 'extras': collections.Counter(), 'posc': collections.Counter(), 'words': []})
            roots[ri]['lemmas'].append(len(lemmas) - 1)
        li = lemma_ids[lk]
        L = lemmas[li]
        L['words'].append(i)
        L['posc'][rec['pos']] += 1
        if rec['extra']: L['extras'][rec['extra']] += 1
        roots[L['root']]['words'].append(i)
    W_l.append(li)
assert len(ayahs) == 6236

# ---------- glosses from word-by-word translations ----------
FUNC = r"(therefore|and|so|then|but|or|indeed|surely|verily|certainly|in|on|at|for|to|with|by|of|from|about|upon|into|the|a|an|that|which|who|whom|what|not|no|will|would|shall|should|can|could|did|do|does|is|are|was|were|be|been|being|has|have|had|i|you|he|she|it|we|they|them|him|her|us|me|your|his|their|our|my|its|o|while|when|if|as|nor|let|may|might|until|this|these|those|thus|also|even)"
LEAD = re.compile(rf"^{FUNC}\b\s*", re.I)
TRAIL = re.compile(r"\s+\b(them|him|her|us|me|you|it|their|his|our)\b$", re.I)
PAREN_FN = re.compile(r"\((?:the|of|is|are|a|an|to|for|will|do|did|be|it|he|they|them|its|his|which|who|that|those|there|was|were|has|have|had|with|in|on|at|from|by|as|and|i|we|you|she|her|him|us|me|my|our|your|their|one|ones|some|any|all|not|will be|would|been|being)\)\s*", re.I)

def norm_gloss(g):
    g = PAREN_FN.sub('', g)
    g = g.replace('(', '').replace(')', '')
    g = re.sub(r'\s+', ' ', g).strip(' ,.;:')
    for _ in range(4):
        g2 = LEAD.sub('', g)
        if g2 == g or not g2: break
        g = g2
    g = TRAIL.sub('', g).strip(' ,.;:')
    return g

for L in lemmas:
    L['pos'] = L['posc'].most_common(1)[0][0]
    c = collections.Counter()
    for wi in L['words']:
        n = norm_gloss(W_g[wi])
        if n: c[n.lower() if n[:1].islower() or n.lower() == n else n] += 1
    picks, seen = [], set()
    for g, _ in c.most_common():
        k = g.lower()
        if k in seen: continue
        if any(k in s or s in k for s in seen): continue
        seen.add(k)
        picks.append(g)
        if len(picks) == 3: break
    L['gloss'] = '; '.join(picks)
    L['count'] = len(L['words'])

for r in roots:
    r['count'] = len(r['words'])
order = sorted(range(len(roots)), key=lambda i: (-roots[i]['count'], roots[i]['bw']))
for rank, i in enumerate(order, 1):
    roots[i]['rank'] = rank

def lemma_label(L):
    bits = []
    if L['pos'] == 'V': bits.append(f"Form {L['vf']} verb")
    elif L['pos'] == 'ADJ': bits.append('adjective')
    elif L['pos'] == 'PN': bits.append('proper noun')
    else: bits.append('noun')
    if L['extras']:
        ex, n = L['extras'].most_common(1)[0]
        if n >= L['count'] / 2:
            bits[-1] = ex if L['pos'] != 'V' else bits[-1]
            if L['pos'] in ('N', 'ADJ') and L['vf'] is None:
                pass
    return bits[0]

# ---------- write words.json + lexicon.json ----------
words_out = {
    'v': 1,
    'credits': 'Morphology: Quranic Arabic Corpus (corpus.quran.com), GPL. Text: Tanzil Uthmani 1.0.2 (tanzil.net), CC BY-ND 3.0. '
               'Word-by-word glosses: quran.com word-by-word data. Translation: Sahih International.',
    'ayahs': ayahs, 'ar': W_ar, 'gloss': W_g, 'tr': W_t, 'lemma': W_l, 'ayah': W_a,
    'sahih': [sahih[(s, a)] for s, a, _ in ayahs],
}
json.dump(words_out, open(os.path.join(OUT, 'words.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

lex_out = {
    'v': 1,
    'roots': [[r['bw'], root_ar(r['bw']), r['count'], r['rank'], r['lemmas']] for r in roots],
    'lemmas': [[L['bw'], ar(clean_lemma(L['bw'])), L['pos'], L['vf'] if L['pos'] == 'V' else None, L['count'], L['root'],
                L['gloss'], latin(L['bw']), lemma_label(L), L['words']] for L in lemmas],
}
json.dump(lex_out, open(os.path.join(OUT, 'lexicon.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

# ---------- roots-pack.json: one editable entry per root ----------
NS = uuid.UUID('9a3c1f52-7e0b-4c8e-a6a1-5b2f0d4e8c71')
GEN = 1764000000000  # fixed "made at" so re-imports are recognised as the same data
def snippet(wi, before=3, after=3):
    a = W_a[wi]
    start = ayahs[a][2]
    end = ayahs[a + 1][2] if a + 1 < len(ayahs) else len(W_ar)
    lo, hi = max(start, wi - before), min(end, wi + after + 1)
    pre = '… ' if lo > start else ''
    post = ' …' if hi < end else ''
    return pre + ' '.join(W_ar[lo:hi]) + post

entries = []
for ri in order:
    r = roots[ri]
    groups = collections.OrderedDict((g, []) for g in ['Verbs', 'Nouns', 'Adjectives', 'Proper nouns'])
    lem_sorted = sorted(r['lemmas'], key=lambda li: -lemmas[li]['count'])
    for li in lem_sorted:
        L = lemmas[li]
        first = L['words'][0]
        s, a, _ = ayahs[W_a[first]]
        groups[POS_GROUP.get(L['pos'], 'Nouns')].append({
            'id': str(uuid.uuid5(NS, f"lemma|{L['bw']}|{r['bw']}|{L['pos']}")),
            'ar': ar(clean_lemma(L['bw'])), 'tr': latin(L['bw']), 'en': L['gloss'],
            'ref': f'{s}:{a}', 'eg': snippet(first), 'study': False,
            'count': L['count'], 'kind': lemma_label(L), 'lemma': L['bw'],
        })
    top = [lemmas[li]['gloss'].split(';')[0] for li in lem_sorted[:3] if lemmas[li]['gloss']]
    title, seen = [], set()
    for t in top:
        if t.lower() not in seen:
            seen.add(t.lower()); title.append(t)
    n_forms = len(r['lemmas'])
    entries.append({
        'id': str(uuid.uuid5(NS, f"root|{r['bw']}")), 'kind': 'root', 'collection': "Qur'an roots",
        'root': root_ar(r['bw']), 'title': '; '.join(title), 'myGloss': '',
        'frequency': f"Appears {r['count']} times · {n_forms} form{'s' if n_forms > 1 else ''} · #{r['rank']} by frequency",
        'meaning': '', 'usage': '', 'notes': '', 'flag': '', 'tags': [], 'generated': True,
        'rank': r['rank'], 'corpusRoot': r['bw'],
        'link': f"https://corpus.quran.com/qurandictionary.jsp?q={r['bw']}",
        'blocks': [{'id': str(uuid.uuid5(NS, f"block|{r['bw']}|{g}")), 'heading': g, 'text': '', 'items': items}
                   for g, items in groups.items() if items],
        'createdAt': GEN + r['rank'], 'updatedAt': GEN,
    })
pack = {'app': 'quran-vocab', 'type': 'pack', 'version': 1, 'addOnly': True, 'createdAt': GEN, 'name': "Qur'an root library", 'entries': entries}
json.dump(pack, open(os.path.join(OUT, 'roots-pack.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

tok_rooted = sum(1 for x in W_l if x >= 0)
print(f'words {len(W_ar)}  ayahs {len(ayahs)}  roots {len(roots)}  lemmas {len(lemmas)}  rooted words {tok_rooted}')
for f in ['words.json', 'lexicon.json', 'roots-pack.json']:
    print(f, round(os.path.getsize(os.path.join(OUT, f)) / 1e6, 2), 'MB')
