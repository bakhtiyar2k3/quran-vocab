"""Parse the 'rare words' Notion export into structured entries (JSON on stdout)."""
import json, re, sys

AR = re.compile(r'[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]')
REF = re.compile(r'\b(\d{1,3}:\d{1,3}(?:\s*(?:to|-)\s*\d{1,3})?)')
QUOTES = '“”"'


def clean(s):
    s = s.replace('‎', '').replace('**', '').strip()
    return s


def paren_groups(s):
    """Return list of (start, end, inner) for top-level parenthesised groups."""
    out, depth, start = [], 0, None
    for i, ch in enumerate(s):
        if ch == '(':
            if depth == 0:
                start = i
            depth += 1
        elif ch == ')' and depth:
            depth -= 1
            if depth == 0:
                out.append((start, i + 1, s[start + 1:i]))
    return out


def parse_line(text):
    """-> dict(ar, en, ayah, refs) ; ar may be '' for sense lines."""
    text = clean(text)
    ar = ''
    rest = text
    if AR.match(text) or (text and AR.search(text[:3])):
        m = re.match(r'^(.+?)\s*-\s*(.*)$', text)
        if m and AR.search(m.group(1)) and not re.search(r'[A-Za-z]', m.group(1)):
            ar, rest = m.group(1).strip(), m.group(2)
        else:  # no hyphen: split at first quote char
            idx = min([text.find(q) for q in QUOTES if text.find(q) >= 0] or [len(text)])
            ar, rest = text[:idx].strip(), text[idx:]
    rest = rest.strip()
    en = ''
    if rest[:1] in QUOTES:
        end = min([rest.find(q, 1) for q in QUOTES if rest.find(q, 1) > 0] or [len(rest)])
        en = rest[1:end].strip()
        rest = rest[end + 1:]
    ayahs, keep, last = [], [], 0
    for a, b, inner in paren_groups(rest):
        if AR.search(inner):
            ayahs.append(inner.strip())
            keep.append(rest[last:a])
            last = b
    keep.append(rest[last:])
    rest = ''.join(keep)
    refs = [r.replace(' ', '') for r in REF.findall(rest)]
    rest = REF.sub('', rest)
    if not en:
        en = rest
    en = re.sub(r'[\s,:;]+$', '', en).strip().strip(':').strip()
    en = re.sub(r'\s{2,}', ' ', en)
    return dict(ar=ar, en=en, ayah=' · '.join(ayahs), refs=', '.join(refs))


def main(path):
    entries = []
    cur = None
    for raw in open(path, encoding='utf-8'):
        line = raw.rstrip('\n')
        if not line.strip():
            continue
        top = re.match(r'^(\d+)\.\s+(.*)$', line)
        sub = re.match(r'^\s+(?:-|\d+\.)\s+(.*)$', line)
        if top:
            p = parse_line(top.group(2))
            cur = dict(n=int(top.group(1)), word=p['ar'], meaning=p['en'], ayah=p['ayah'],
                       refs=p['refs'], related=[], notes='', link='')
            entries.append(cur)
        elif sub and cur is not None:
            body = clean(sub.group(1))
            if body.startswith('http'):
                cur['link'] = body
            elif not AR.search(body):
                cur['notes'] = (cur['notes'] + '\n' + body).strip()
            else:
                p = parse_line(body)
                cur['related'].append(p)
        else:
            print('UNPARSED:', line, file=sys.stderr)
    json.dump(entries, sys.stdout, ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main(sys.argv[1])
