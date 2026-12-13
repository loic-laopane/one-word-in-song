"""Usage : python3 scripts/catalogue/build.py (après fetch.py).
Construit src/cards/songs.json à partir des vraies paroles (cache LRCLIB) : pour chaque chanson,
les mots du vocabulaire présents dans les paroles, avec un extrait de 8 mots au plus pris tel quel."""
import collections, json, os, re, sys, unicodedata

D = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(D, '..', '..', 'src', 'cards', 'songs.json')
MAX_X = 8


def norm(s):
    s = unicodedata.normalize('NFD', s.lower().replace('œ', 'oe').replace('æ', 'ae').replace('’', "'"))
    return ''.join(c for c in s if unicodedata.category(c) != 'Mn')


def low(s):
    """Minuscules, accents gardés (« fatigue » n'est pas « fatigué »), ligatures dépliées."""
    return s.lower().replace('œ', 'oe').replace('æ', 'ae').replace('’', "'")


def core(tok):
    """Mot nu : minuscules, sans élision ni ponctuation (« l'amour, » → amour)."""
    t = low(tok)
    t = re.sub(r"^[^\w]+|[^\w]+$", '', t)
    # Élisions seulement (l', d', qu', jusqu'…) : « sûr'ment » n'est pas « ment ».
    t = re.sub(r"^(?:(?:l|d|j|m|t|s|n|c|qu|jusqu|lorsqu|puisqu|quoiqu)')+", '', t)
    return t


ADJ_IRR = {
    'beau': ['beau', 'beaux', 'bel', 'belle', 'belles'], 'nouveau': ['nouveau', 'nouveaux', 'nouvel', 'nouvelle', 'nouvelles'],
    'vieux': ['vieux', 'vieil', 'vieille', 'vieilles'], 'fou': ['fou', 'fous', 'fol', 'folle', 'folles'],
    'doux': ['doux', 'douce', 'douces'], 'blanc': ['blanc', 'blancs', 'blanche', 'blanches'],
    'long': ['long', 'longs', 'longue', 'longues'], 'jaloux': ['jaloux', 'jalouse', 'jalouses'],
    'roux': ['roux', 'rousse'], 'faux': ['faux', 'fausse'],
}


def noun_forms(w):
    n = low(w)
    f = {n}
    if n.endswith('al'): f.add(n[:-2] + 'aux')
    elif n.endswith(('eau', 'au', 'eu')): f.add(n + 'x')
    elif not n.endswith(('s', 'x', 'z')): f.add(n + 's')
    return f


def adj_forms(w):
    n = low(w)
    if n in ADJ_IRR: return set(map(low, ADJ_IRR[n]))
    if n.endswith('eux'): return {n, n[:-1] + 'se', n[:-1] + 'ses'}
    if n.endswith('e'): return {n, n + 's'}
    if n.endswith('er'): fem = n[:-2] + 'ère'
    elif n.endswith('el'): fem = n + 'le'
    elif n.endswith('if'): fem = n[:-1] + 've'
    else: fem = n + 'e'
    return {n, n + 's', fem, fem + 's'}


def verb_forms(w):
    n = low(w)
    st = n[:-2]
    # nager → nageons, nageais ; avancer → avançons, avançait
    g = st + 'e' if st.endswith('g') else st[:-1] + 'ç' if st.endswith('c') else st
    ends = ['e', 'es', 'ent', 'ez', 'é', 'ée', 'és', 'ées', 'er', 'erai', 'eras', 'era', 'erons', 'erez', 'eront', 'erais', 'erait', 'eraient']
    return {st + e for e in ends} | {g + e for e in ['ons', 'ais', 'ait', 'aient', 'ant']}


def verb2_forms(w):
    """Verbes du 2e groupe (rougir, fleurir) : présent, imparfait, participe, futur, conditionnel."""
    st = low(w)[:-2]
    ends = ['ir', 'is', 'it', 'issons', 'issez', 'issent', 'issais', 'issait', 'issaient', 'issant', 'i', 'ie', 'ies',
            'irai', 'iras', 'ira', 'irons', 'irez', 'iront', 'irais', 'irait', 'iraient', 'isse']
    return {st + e for e in ends}


VERBS = set()


def load_vocab():
    vocab = {}
    for line in open(os.path.join(D, 'vocab.txt'), encoding='utf-8'):
        line = line.strip()
        if not line or line.startswith('#'): continue
        kind, rest = line.split(' ', 1)
        if kind in ('v', 'v2'): VERBS.add(rest.split(':', 1)[0].strip())
        if ':' in rest:
            w, forms = rest.split(':', 1)
            vocab[w.strip()] = {low(x) for x in forms.split()}
            continue
        w = rest.strip()
        # n nom, a adjectif, v verbe en -er, v2 verbe en -ir (2e groupe), r adverbe (invariable)
        f = (noun_forms(w) if kind == 'n' else adj_forms(w) if kind == 'a' else verb2_forms(w) if kind == 'v2'
             else {low(w)} if kind == 'r' else verb_forms(w))
        vocab[w] = vocab.get(w, set()) | f
    return vocab


CRUDE = set('cul putain merde bite nique niquer salope connard pute couilles chier enculé'.split())
FR = set('le la les un une des du de et est que qui je tu il elle on nous vous ils pas ne dans sur pour avec mais tout plus mon ma mes ton ta tes son sa ses ce cette au aux comme quand moi toi'.split())
EN = set('the and you is it to of my that your love be for all we so are this what with baby yeah oh'.split())


def is_french(lyrics):
    toks = [core(t) for t in lyrics.split()]
    toks = [t for t in toks if t]
    fr = sum(t in FR for t in toks) / max(1, len(toks))
    en = sum(t in EN for t in toks) / max(1, len(toks))
    return fr >= 0.12 and fr > 1.5 * en, fr, en


def snippet(line_tokens, i):
    """Au plus 8 mots consécutifs de la ligne, le mot cherché vers le milieu."""
    n = len(line_tokens)
    if n <= MAX_X: a, b = 0, n
    else:
        a = max(0, min(i - 3, n - MAX_X))
        b = a + MAX_X
    x = ' '.join(line_tokens[a:b])
    return re.sub(r"[\s,;:.!?…\-–—]+$", '', re.sub(r"^[\s,;:.!?…\-–—(]+", '', x)).replace('(', '').replace(')', '')


def main():
    vocab = load_vocab()
    verbs = VERBS
    form_to_word = collections.defaultdict(set)
    for w, fs in vocab.items():
        for f in fs: form_to_word[f].add(w)
    songs, rejected = [], []
    for f in sorted(os.listdir(os.path.join(D, '.cache'))):
        r = json.load(open(os.path.join(D, '.cache', f)))
        if not r.get('match'): continue
        s, lyr = r['song'], r['match']['lyrics']
        ok, fr, en = is_french(lyr)
        if not ok:
            rejected.append(f"pas en français ({fr:.2f}/{en:.2f}) : {s['artist']} – {s['title']}")
            continue
        # Mots du titre (sans accents, traits d'union coupés) : jamais une réponse à la carte, trop facile.
        title_cores = {norm(core(t)) for t in re.split(r"[\s\-]+", s['title'])}
        title_words = {w for w, fs in vocab.items() if {norm(f) for f in fs} & title_cores}
        # Repères de structure ([Refrain], {Couplet 1}…) : pas des paroles.
        lines = [l.strip() for l in lyr.splitlines() if l.strip() and not re.match(r'^[\[{(].*[\]})]:?$', l.strip()) and not re.match(r'(?i)^(refrain|couplet|pont|bridge|chorus|intro|outro)\b.*:$', l.strip())]
        # Ligne d'un ou deux mots : on la complète avec la suivante (« L'automne / Déjà… »).
        lines = [l + (' ' + lines[k + 1] if len(l.split()) < 3 and k + 1 < len(lines) else '') for k, l in enumerate(lines)]
        count = collections.Counter(lines)
        found = {}
        for line in lines:
            toks = line.split()
            for i, t in enumerate(toks):
                for w in form_to_word.get(core(t), ()):
                    if w in title_words: continue
                    x = snippet(toks, i)
                    clean = not (set(core(t) for t in x.split()) & CRUDE)
                    cand = (clean, count[line], -abs(i - len(toks) / 2), x)
                    if w not in found or cand[:3] > found[w][:3]: found[w] = cand
        words = [{'w': w, 'x': c[3]} for w, c in sorted(found.items(), key=lambda kv: norm(kv[0]))]
        if len(words) < 3:
            rejected.append(f"trop peu de mots ({len(words)}) : {s['artist']} – {s['title']}")
            continue
        songs.append({'title': s['title'], 'artist': s['artist'], 'year': s['year'], 'words': words})
    songs.sort(key=lambda s: (s['year'], s['title']))
    json.dump(songs, open(OUT, 'w'), ensure_ascii=False, indent=0)
    # Verbes du vocabulaire : l'app ne coupe -er/-ir/-re que pour eux (« avenir » n'est pas un verbe).
    json.dump(sorted(verbs), open(os.path.join(os.path.dirname(OUT), 'verbs.json'), 'w'), ensure_ascii=False, indent=0)
    for x in rejected: print('ÉCARTÉE', x)
    by = collections.defaultdict(list)
    for s in songs:
        for w in s['words']: by[w['w']].append(s)
    dec = collections.Counter(s['year'] // 10 * 10 for s in songs)
    print('chansons', len(songs), 'mots', sum(len(s['words']) for s in songs), '| par décennie', dict(sorted(dec.items())))
    for m in (3, 4, 6, 8):
        print(f'cartes >= {m} chansons :', sum(1 for v in by.values() if len(v) >= m))
    top = sorted(by.items(), key=lambda kv: -len(kv[1]))[:15]
    print('plus fréquents', [(w, len(v)) for w, v in top])


if __name__ == '__main__':
    main()
