"""Combine parsed rare words + roots into the app's seed pack (src/seed.json)."""
import json, re, sys, uuid

rare = json.load(open(sys.argv[1], encoding='utf-8'))
roots = json.load(open(sys.argv[2], encoding='utf-8'))
out_path = sys.argv[3]

NS = uuid.UUID('6f1d7a7e-2b8f-4f3c-9d55-0b7a1c2e9f10')


def uid(*parts):
    return str(uuid.uuid5(NS, '|'.join(parts)))


ZW = re.compile(r'[‌-‏]')
TRAIL = re.compile(r'[\sۖ-ۜؕ۞۩،،]+$')


def head(s):
    s = ZW.sub('', s).replace('\xa0', ' ').strip()
    return TRAIL.sub('', s).strip()


def snippet(s):
    return re.sub(r' {2,}', ' ', ZW.sub('', s).replace('\xa0', ' ')).strip()


def refs(s):
    return re.sub(r'(\d+:\d+)to(\d+)', r'\1–\2', s)


def en_clean(s):
    s = s.replace('"', '').replace('“', '').replace('”', '')
    return re.sub(r'\s{2,}', ' ', s).strip()


def split_long_paren(meaning, notes):
    """Move a long explanatory '(...)' out of a short meaning into notes."""
    m = re.match(r'^(.{1,30}?)\s*\((.{40,})\)\s*$', meaning)
    if m:
        return m.group(1).strip(), (notes + '\n' + m.group(2).strip()).strip()
    return meaning, notes


RARE_FLAGS = {
    27: 'Related form فَالِقُ (6:95): "splits (speed)" should be *seed* — الحَبّ is grain/seed, النَّوَى is date-stones.',
    18: 'The snippet عَذۡبٌ فُرَاتٌ سَآٮِٕغٌ is from 35:12 (عَذۡبٌ فُرَاتٌ also appears in 25:53), but only 77:27 is listed.',
}

ROOT_FLAGS = {
    'د ع و': 'Nouns: يَدْعِي "he claims" isn\'t a form of this verb. The word is يَدَّعِي (yaddaʿī), Form VIII اِدَّعَى — the same form as تَدَّعُونَ in 67:27, which you already have.',
    'ش ب ه': ('Your Present / Past / Imperative tables are Form II شَبَّهَ, which means *to liken / compare* — not "resemble" '
               '(that\'s شَابَهَ / تَشَابَهَ). Active Form II never occurs in the Qur\'an; only the passive شُبِّهَ (4:157). '
               'The Qur\'anic forms are تَشَابَهَ, مُتَشَابِه (Form VI) and مُشْتَبِه (Form VIII), so those 16 table cards drill '
               'forms you will never read in the Qur\'an — consider switching them off. Frequency: I count 12 occurrences, not ~9. '
               'Missing refs for your examples: 4:157, 2:25, 39:23, 2:70, 2:118, 6:99.'),
    'ج ع ل': ('جَعَلَ السَّمَاءَ بِنَاءً isn\'t verbatim — the ayat read جَعَلَ لَكُمُ الْأَرْضَ فِرَاشًا وَالسَّمَاءَ بِنَاءً (2:22) '
               'and جَعَلَ لَكُمُ الْأَرْضَ قَرَارًا وَالسَّمَاءَ بِنَاءً (40:64). Missing refs: جَعَلُوا أَصَابِعَهُمْ فِي آذَانِهِمْ 71:7, '
               'جَعَلْنَاهُ نُورًا 42:52, رَبِّ اجْعَلْ هَٰذَا الْبَلَدَ آمِنًا 14:35, أَتَجْعَلُ فِيهَا 2:30.'),
    'خ ط ا': ('(1) "Unintentional" only fits Form IV أَخْطَأَ (2:286, 33:5). Form I خَطِئَ → خَاطِئ / خَاطِئُون / خِطْء is deliberate sin: '
               '69:37 الْخَاطِئُونَ are the people of Hell, 12:29 is the ʿAzīz\'s wife, 17:31 calls killing children خِطْئًا كَبِيرًا. '
               '(2) Your examples under خَطِيئَة (96:16 خَاطِئَةٍ, 69:9 بِالْخَاطِئَةِ) are خَاطِئَة, the active participle — not خَطِيئَة. '
               '(3) "dhamb" is dhanb (ذَنْب).'),
    'ر و د': ('سَنُرَاوِدُ عَنْهُ أَبَاهُ (12:61) is Yusuf\'s brothers saying they\'ll try to *coax/persuade* their father — not "seduce". '
               'رَاوَدَ means to keep trying to get something out of someone; seduction is only the context in 12:23–51. '
               'Same in 54:37 رَاوَدُوهُ عَن ضَيْفِهِ (they demanded his guests).'),
}

entries = []
t0 = 1763420000000  # fixed base so seed order is stable
for i, e in enumerate(rare):
    meaning, notes = split_long_paren(en_clean(e['meaning']), e['notes'])
    related = []
    for j, r in enumerate(e['related']):
        rm, rn = split_long_paren(en_clean(r['en']), '')
        related.append(dict(id=uid('rare', str(e['n']), 'rel', str(j)), ar=head(r['ar']), en=rm,
                            ayah=snippet(r['ayah']), refs=refs(r['refs']), note=rn, study=True))
    entries.append(dict(
        id=uid('rare', str(e['n'])), kind='word', collection='Rare words',
        word=head(e['word']), meaning=meaning, ayah=snippet(e['ayah']), refs=refs(e['refs']),
        related=related, notes=notes, link=e['link'], tags=[], flag=RARE_FLAGS.get(e['n'], ''),
        createdAt=t0 + i * 1000, updatedAt=t0 + i * 1000))

for i, r in enumerate(roots):
    blocks = []
    for bi, b in enumerate(r['blocks']):
        items = []
        for ii, it in enumerate(b['items']):
            ar, eg, en = it['ar'], it['eg'], en_clean(it['en'])
            if not ar and eg:
                ar, eg = eg, ''
            items.append(dict(id=uid('root', r['root'], str(bi), str(ii)), ar=head(ar) if ' ' not in ar.strip() else snippet(ar),
                              tr=it['tr'], en=en, ref=it['ref'], eg=snippet(eg), study=True))
        blocks.append(dict(id=uid('root', r['root'], 'b', str(bi)), heading=b['heading'], text=b['text'], items=items))
    entries.append(dict(
        id=uid('root', r['root']), kind='root', collection='Frequent roots',
        root=r['root'], title=r['title'], frequency=r['frequency'], meaning=r['meaning'], usage=r['usage'],
        blocks=blocks, notes=r['notes'], link=r['link'], tags=[], flag=ROOT_FLAGS.get(r['root'], ''),
        createdAt=t0 + (100 + i) * 1000, updatedAt=t0 + (100 + i) * 1000))

pack = dict(app='quran-vocab', type='pack', version=1, entries=entries)
json.dump(pack, open(out_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
n_cards = sum(1 + len(e['related']) for e in entries if e['kind'] == 'word') + \
    sum(len(it) for e in entries if e['kind'] == 'root' for it in [[x for b in e['blocks'] for x in b['items']]])
print('entries', len(entries), 'cards', n_cards)
for e in entries:
    if e['kind'] == 'word' and (e['notes'] or len(e['meaning']) > 50):
        print(' ', e['word'], '|', e['meaning'], '|', e['notes'][:90].replace('\n', ' / '))
