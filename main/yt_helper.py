#!/usr/bin/env python3
"""ytmusicapi-Hilfsprozess: eine JSON-Zeile rein ({id,cmd,args}), eine JSON-Zeile raus."""
import sys, json, re, unicodedata
from concurrent.futures import ThreadPoolExecutor
from ytmusicapi import YTMusic

yt = YTMusic()

def song(x):
    arts = x.get('artists') or []
    alb = x.get('album') or {}
    th = x.get('thumbnails') or []
    return {
        'id': 'yt:' + x['videoId'], 'src': 'yt', 'rawId': x['videoId'],
        'title': x.get('title', ''), 'artist': ', '.join(a['name'] for a in arts if a.get('name')),
        'albumArtist': arts[0]['name'] if arts else '', 'album': alb.get('name', '') if isinstance(alb, dict) else '',
        'albumBrowse': alb.get('id', '') if isinstance(alb, dict) else '',
        'duration': x.get('duration_seconds') or 0, 'year': int(x['year']) if str(x.get('year') or '').isdigit() else 0,
        'genres': [], 'track': 0, 'plays': 0, 'fav': False,
        'coverUrl': th[-1]['url'] if th else '', 'cover': 'yt:' + x['videoId'],
    }

def search(q):
    out = yt.search(q, filter='songs', limit=20)
    return [song(x) for x in out if x.get('videoId')]

def radio(vid):
    w = yt.get_watch_playlist(vid, radio=True, limit=30)
    return [song({**t, 'artists': t.get('artists') or [], 'thumbnails': t.get('thumbnail') or [],
                  'duration_seconds': t.get('length') and sum(int(p) * m for p, m in zip(reversed(t['length'].split(':')), (1, 60, 3600))) or 0})
            for t in w['tracks'] if t.get('videoId')]

def album(bid):
    a = yt.get_album(bid)
    th = a.get('thumbnails') or []
    res = []
    for t in a['tracks']:
        if not t.get('videoId'): continue
        s = song({**t, 'album': {'name': a['title'], 'id': bid}, 'thumbnails': th, 'year': a.get('year')})
        s['track'] = t.get('trackNumber') or 0
        if not s['artist']: s['artist'] = ', '.join(x['name'] for x in a.get('artists', []))
        s['albumArtist'] = (a.get('artists') or [{'name': s['artist']}])[0]['name']
        res.append(s)
    return {'title': a['title'], 'tracks': res}

def artist_img(name):
    r = yt.search(name, filter='artists', limit=3)
    for x in r:
        th = x.get('thumbnails') or []
        if th and x.get('artist', '').lower() == name.lower(): return {'url': th[-1]['url'], 'name': x['artist']}
    return None

def _n(s):
    s = unicodedata.normalize('NFD', str(s or '').lower())
    s = ''.join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r'\s[-–]\s.*$', '', s)
    s = re.sub(r'[\(\[][^\)\]]*[\)\]]', ' ', s)
    return re.sub(r'[\W_]+', ' ', s).strip()

def artist_yt(name, known):
    """Künstlerprofil von YouTube Music. Nur bei sicherem Treffer: exakter Name UND Überschneidung mit bekannten Titeln der Bibliothek
    (bei mehreren gleichnamigen Künstlern ohne Überschneidung lieber nichts liefern als falsche Zahlen)."""
    kn = {_n(k) for k in known if _n(k)}
    cands = [x for x in yt.search(name, filter='artists', limit=8) if x.get('browseId') and _n(x.get('artist')) == _n(name)][:3]
    best = None
    for x in cands:
        try: a = yt.get_artist(x['browseId'])
        except Exception: continue
        res = lambda k: (a.get(k) or {}).get('results', [])
        titles = {_n(t.get('title')) for k in ('songs', 'albums', 'singles') for t in res(k)}
        sc = len(titles & kn); views = int(re.sub(r'\D', '', a.get('views') or '') or 0)
        if best is None or (sc, views) > (best[0], best[1]): best = (sc, views, a)
    if not best or (best[0] == 0 and len(cands) > 1): return None
    a = best[2]
    songs = []
    try:
        sb = (a.get('songs') or {}).get('browseId')
        if sb: songs = [song(t) for t in yt.get_playlist(sb, limit=15)['tracks'] if t.get('videoId')]
    except Exception: pass
    if not songs: songs = [song(t) for t in (a.get('songs') or {}).get('results', []) if t.get('videoId')]
    def sect(k):
        s = a.get(k) or {}; r = s.get('results', [])
        if s.get('params') and s.get('browseId'):
            try: r = yt.get_artist_albums(s['browseId'], s['params'])
            except Exception: pass
        return k, r
    with ThreadPoolExecutor(2) as ex: sections = list(ex.map(sect, ['albums', 'singles']))
    albums, seen = [], set()
    for k, r in sections:
        for x in r:
            b = x.get('browseId')
            if not b or b in seen: continue
            seen.add(b); th = x.get('thumbnails') or []
            albums.append({'title': x.get('title', ''), 'year': str(x.get('year') or ''), 'type': x.get('type') or ('Single' if k == 'singles' else 'Album'), 'browseId': b, 'coverUrl': th[-1]['url'] if th else ''})
    return {'name': a.get('name') or name, 'monthlyListeners': a.get('monthlyListeners') or '', 'views': a.get('views') or '', 'subscribers': a.get('subscribers') or '', 'songs': songs[:10], 'albums': albums}

def views(ids):
    def one(v):
        try: return v, int(yt.get_song(v)['videoDetails'].get('viewCount') or 0)
        except Exception: return v, 0
    with ThreadPoolExecutor(8) as ex: return dict(ex.map(one, ids))

def lyrics_none(_): return None

CMDS = {'artist_yt': artist_yt, 'views': views, 'artist_img': artist_img, 'search': search, 'radio': radio, 'album': album}

for line in sys.stdin:
    try:
        m = json.loads(line)
        r = {'id': m['id'], 'ok': CMDS[m['cmd']](*m.get('args', []))}
    except Exception as e:
        r = {'id': m.get('id') if isinstance(m, dict) else 0, 'err': str(e)[:300]}
    sys.stdout.write(json.dumps(r) + '\n'); sys.stdout.flush()
