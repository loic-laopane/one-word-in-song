"""Récupère sur LRCLIB (lrclib.net) les paroles des chansons des listes list-*.txt (année|artiste|titre).
Une chanson introuvable est signalée et écartée. Usage : python3 scripts/catalogue/fetch.py"""
import json, os, re, sys, time, unicodedata, urllib.parse, urllib.request

D = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(D, '.cache')  # paroles complètes : cache local, jamais versionné
os.makedirs(RAW, exist_ok=True)
UA = 'one-word-in-song-catalogue/1.0'

# Années corrigées quand un titre apparaît plusieurs fois dans les listes.
YEAR = {
    ('mylene farmer', 'desenchantee'): 1991, ('renaud', 'mistral gagnant'): 1985,
    ('celine dion', 'pour que tu m aimes encore'): 1995, ('francis cabrel', 'petite marie'): 1977,
    ('florent pagny', 'savoir aimer'): 1997, ('coeur de pirate', 'comme des enfants'): 2008,
    ('indila', 'derniere danse'): 2013, ('noir desir', 'le vent nous portera'): 2001,
    ('corneille', 'parce qu on vient de loin'): 2003, ('raphael', 'caravane'): 2005,
    ('benabar', 'le diner'): 2005, ('grand corps malade', 'saint denis'): 2006,
    ('christophe mae', 'on s attache'): 2007, ('christophe mae', 'il est ou le bonheur'): 2016,
    ('aya nakamura', 'djadja'): 2018, ('julien dore', 'coco caline'): 2016,
    ('vitaa', 'avant toi'): 2019, ('barbara pravi', 'voila'): 2021, ('stromae', 'sante'): 2021,
    ('zaho de sagazan', 'la symphonie des eclairs'): 2023, ('santa', 'popcorn sale'): 2023,
    ('slimane', 'mon amour'): 2024, ('pierre garnier', 'ceux qu on etait'): 2024,
    ('bigflo oli', 'dommage'): 2017,
}


def norm(s):
    s = unicodedata.normalize('NFD', s.lower().replace('œ', 'oe').replace('æ', 'ae'))
    s = ''.join(c for c in s if unicodedata.category(c) != 'Mn')
    return ' '.join(re.findall(r'[a-z0-9]+', s))


def load_list():
    seen = {}
    for f in sorted(os.listdir(D)):
        if not f.startswith('list-'):
            continue
        for line in open(os.path.join(D, f), encoding='utf-8'):
            line = line.strip()
            if not line or line.startswith('#'):
                continue
            y, artist, title = line.split('|')
            key = (norm(artist), norm(title))
            y = YEAR.get(key, int(y))
            if key not in seen or y < seen[key]['year']:
                seen[key] = {'year': y, 'artist': artist.strip(), 'title': title.strip()}
    return list(seen.values())


def artist_ok(want, got):
    w, g = norm(want), norm(got)
    alias = {'gims': 'maitre gims', 'maitre gims': 'gims'}
    return w in g or g in w or alias.get(w, '') in g or (w.split()[-1] in g.split())


def fetch(song):
    path = os.path.join(RAW, re.sub(r'[^a-z0-9]+', '-', norm(song['artist'] + ' ' + song['title'])) + '.json')
    if os.path.exists(path):
        return json.load(open(path))
    q = urllib.parse.urlencode({'track_name': song['title'], 'artist_name': song['artist']})
    req = urllib.request.Request('https://lrclib.net/api/search?' + q, headers={'User-Agent': UA})
    for attempt in range(3):
        try:
            res = json.load(urllib.request.urlopen(req, timeout=30))
            break
        except Exception as e:  # réseau capricieux : on réessaie
            print('retry', song['title'], e, file=sys.stderr)
            time.sleep(3)
    else:
        return None
    t = norm(song['title'])
    best = None
    for r in res:
        lyr = r.get('plainLyrics') or ''
        if r.get('instrumental') or len(lyr) < 200 or not artist_ok(song['artist'], r.get('artistName', '')):
            continue
        rt = norm(r.get('trackName', ''))
        if not (t in rt or rt in t):
            continue
        # Préfère la version « studio » : titre le plus court, pas de live / remix.
        score = (('live' in rt or 'remix' in rt or 'version' in rt), len(rt))
        if best is None or score < best[0]:
            best = (score, r)
    out = {'song': song, 'match': None}
    if best:
        r = best[1]
        out['match'] = {'trackName': r['trackName'], 'artistName': r['artistName'], 'albumName': r.get('albumName'), 'lyrics': r['plainLyrics']}
    json.dump(out, open(path, 'w'), ensure_ascii=False)
    time.sleep(0.6)
    return out


if __name__ == '__main__':
    songs = load_list()
    ok = miss = 0
    for s in songs:
        r = fetch(s)
        if r and r['match']:
            ok += 1
        else:
            miss += 1
            print('INTROUVABLE', s['year'], s['artist'], '–', s['title'])
    print('trouvées', ok, 'introuvables', miss, 'sur', len(songs))
