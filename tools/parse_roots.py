"""Parse the 'frequent roots' Notion export into structured root entries (JSON on stdout)."""
import json, re, sys

AR = re.compile(r'[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]')
LATIN = re.compile(r'[A-Za-z]')
REFP = re.compile(r'\(([^()]*\d{1,3}:\d{1,3}[^()]*)\)\s*$')
KNOWN = {
    'present tense': 'Present tense', 'past tense': 'Past tense', 'imperative': 'Imperative',
    'noun / verbal noun': 'Nouns / verbal nouns', 'examples from qur’an': 'Examples from the Qur’an',
    "examples from qur'an": 'Examples from the Qur’an', 'other': 'Other forms', 'forms': 'Forms',
}
QUOTES = '“”"‘’'


def strip_md(s):
    return s.replace('**', '').replace('*', '').replace('‎', '').strip()


def parse_item(t):
    t = strip_md(t)
    parts = re.split(r'\beg:\s*', t)
    main, egs = parts[0].strip(), [p.strip().rstrip(',').strip() for p in parts[1:] if p.strip()]
    ar_chunks, tr_chunks, i = [], [], 0
    while i < len(main):
        m = re.match(r'\s*([^A-Za-z“”"(–\-]+?)\s*(?=\(|–|-|[“”"]|[A-Za-z]|$)', main[i:])
        if not m or not AR.search(m.group(1)):
            break
        ar_chunks.append(m.group(1).strip().strip('/').strip())
        i += m.end()
        m2 = re.match(r'\s*\(([^)]*)\)\s*', main[i:])
        if m2 and LATIN.search(m2.group(1)):
            tr_chunks.append(m2.group(1).strip())
            i += m2.end()
        m3 = re.match(r'\s*/\s*', main[i:])
        if m3:
            i += m3.end()
            continue
        break
    rest = main[i:].strip()
    rest = re.sub(r'^[–\-]\s*', '', rest)
    ref = ''
    m = REFP.search(rest)
    if m:
        ref = m.group(1).strip()
        rest = rest[:m.start()].strip()
    en = rest.strip().strip(QUOTES).strip()
    en = re.sub(r'[“”]+', '"', en).replace('""', '"').strip('"').strip()
    en = en.replace('" / "', ' / ')
    return dict(ar=' / '.join(c for c in ar_chunks if c), tr=' / '.join(tr_chunks), en=en,
                ref=ref, eg=' · '.join(egs))


def main(path):
    roots, root, block, last_field = [], None, None, None
    for raw in open(path, encoding='utf-8'):
        line = raw.rstrip('\n')
        if not line.strip() or line.strip() == '---':
            continue
        indent = len(line) - len(line.lstrip(' '))
        s = line.strip()
        body = strip_md(s[2:] if s.startswith('- ') else s)
        # new root
        if indent == 0 and s.startswith('- ') and AR.search(body) and not LATIN.search(body) and len(body.replace(' ', '')) <= 5:
            root = dict(root=body, title='', frequency='', meaning='', usage='', notes='', link='', blocks=[])
            roots.append(root)
            block, last_field = None, None
            continue
        if root is None:
            continue
        if body.startswith('http'):
            root['link'] = body
            continue
        if s.startswith('###'):
            h = strip_md(s.lstrip('#')).rstrip(':').strip()
            if not root['title']:
                root['title'] = h
                continue
            key = h.lower()
            if key in KNOWN:
                block = dict(heading=KNOWN[key], text='', items=[])
            else:  # a second sense of the root
                block = dict(heading=h, text='', items=[], sense=True)
            root['blocks'].append(block)
            continue
        m = re.match(r'^(Frequency|Meaning|Usage):\s*(.*)$', body)
        if m and s.startswith('- '):
            f, v = m.group(1).lower(), m.group(2).strip()
            if block is None:
                root[f] = v
                last_field = f
            else:
                block['text'] = (block['text'] + f'\n{m.group(1)}: {v}').strip()
            continue
        key = body.rstrip(':').strip().lower()
        if s.startswith('- ') and key in KNOWN:
            if key == 'forms' and block is not None and block.get('sense') and not block['items']:
                continue  # 'Forms:' inside a sense block keeps that block
            block = dict(heading=KNOWN[key], text='', items=[])
            root['blocks'].append(block)
            continue
        if s.startswith('- ') or re.match(r'^\d+\.\s', s):
            item_text = re.sub(r'^(- |\d+\.\s)', '', s)
            if AR.search(item_text[:6]) or item_text.lower().startswith('eg:') or item_text.startswith('**' ) and AR.search(strip_md(item_text)[:4]):
                if block is None:
                    block = dict(heading='Forms', text='', items=[])
                    root['blocks'].append(block)
                block['items'].append(parse_item(item_text))
                continue
        # plain text paragraph
        if 'gives rise to various' in body:
            continue
        if block is None:
            f = last_field or 'notes'
            root[f] = (root[f] + ' ' + body).strip()
        else:
            block['text'] = (block['text'] + '\n' + body).strip()
    json.dump(roots, sys.stdout, ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main(sys.argv[1])
