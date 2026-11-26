#!/usr/bin/env python3
"""Setzt Vorbis-Tags + Cover in eine .opus-Datei. Aufruf: tag_opus.py datei.opus meta.json [cover.jpg]"""
import sys, json, base64
from mutagen.oggopus import OggOpus
from mutagen.flac import Picture

f = OggOpus(sys.argv[1])
m = json.load(open(sys.argv[2]))
for k, v in m.items():
    if v not in (None, '', 0):
        f[k] = [str(v)]
if len(sys.argv) > 3:
    data = open(sys.argv[3], 'rb').read()
    pic = Picture()
    pic.type, pic.mime, pic.desc, pic.data = 3, 'image/jpeg', 'Cover', data
    f['metadata_block_picture'] = [base64.b64encode(pic.write()).decode()]
f.save()
