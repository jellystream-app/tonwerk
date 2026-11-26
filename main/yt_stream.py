#!/usr/bin/env python3
"""Dauerhafter Stream-URL-Resolver (yt_dlp als Bibliothek, Instanz pro Thread). Ein Prozess statt ~6 s Prozessstart pro Titel.
Zeile rein: {id, vid} | Zeile raus: {id, ok:{url, exp}} oder {id, err}. Antworten kommen parallel und in beliebiger Reihenfolge."""
import sys, json, re, threading
from concurrent.futures import ThreadPoolExecutor
import yt_dlp

tl = threading.local()
out_lock = threading.Lock()
OPTS = {'quiet': True, 'no_warnings': True, 'format': 'bestaudio', 'noplaylist': True, 'skip_download': True, 'check_formats': False, 'socket_timeout': 15}

def resolve(vid):
    y = getattr(tl, 'y', None)
    if y is None: y = tl.y = yt_dlp.YoutubeDL(OPTS)
    i = y.extract_info(f'https://music.youtube.com/watch?v={vid}', download=False)
    m = re.search(r'expire=(\d+)', i['url'])
    return {'url': i['url'], 'exp': int(m.group(1)) * 1000 if m else 0}

def work(m):
    try: r = {'id': m['id'], 'ok': resolve(m['vid'])}
    except Exception as e: r = {'id': m.get('id'), 'err': str(e)[:300]}
    with out_lock: sys.stdout.write(json.dumps(r) + '\n'); sys.stdout.flush()

with ThreadPoolExecutor(3) as ex:
    for line in sys.stdin:
        try: ex.submit(work, json.loads(line))
        except Exception: pass
