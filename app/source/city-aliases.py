"""Add confirmed GeoNames variants to an existing pack without moving any places.
Usage: python3 -B app/source/city-aliases.py cities1000.zip app/city-data.js > app/city-aliases.js
"""
import base64
import gzip
from pathlib import Path
import re
import struct
import sys
import unicodedata
import zipfile


def fold(word):
    return re.sub(r"[\u0300-\u036f\s.'’ʼ-]", "", unicodedata.normalize("NFD", word.lower()))


def aliases(packed, alternates):
    # Match the attested names in their original scripts. Reject codes,
    # numbers and separators reserved for the packed index.
    seen = {fold(s) for s in packed}
    words = []
    for name in alternates.split(','):
        if not 1 <= len(name) < 60 or re.fullmatch(r"[A-Z]{2,4}", name):
            continue
        if not any(c.isalpha() for c in name) or not all(
                c.isalpha() or c in " .'’ʼ-·" or unicodedata.category(c).startswith('M')
                for c in name):
            continue
        key = fold(name)
        if key and key not in seen:
            seen.add(key)
            words.append(name)
    return '|'.join(words)


def supplement(source, encoded):
    raw = gzip.decompress(base64.b64decode(encoded))
    count, width = struct.unpack_from('<II', raw)
    base = 8 + count * 20
    labels = raw[base:base+width].decode().splitlines()
    index = {}
    for i, row in enumerate(labels):
        lat, lon = struct.unpack_from('<ii', raw, 8+i*20)
        index[row.split('|', 1)[0], lat, lon] = i
    extra = [''] * count
    with zipfile.ZipFile(source).open('cities1000.txt') as records:
        for record in records:
            fields = record.decode().split('\t')
            if not fields[3] or fields[7] in ('PPLX', 'PPLH', 'PPLQ', 'PPLW'):
                continue
            key = fields[8]+fields[1], round(float(fields[4])*1e5), round(float(fields[5])*1e5)
            i = index.get(key)
            if i is None:
                continue
            extra[i] = aliases(labels[i][2:].split('|'), fields[3])
    payload = '\n'.join(extra).encode()
    return base64.b64encode(gzip.compress(payload, compresslevel=5, mtime=0)).decode()


if __name__ == '__main__':
    source, pack = map(Path, sys.argv[1:])
    encoded = re.search(r'globalThis.cityData="([^"]+)";', pack.read_text())[1]
    result = supplement(source, encoded)
    print('// GeoNames cities1000 (CC BY 4.0), https://www.geonames.org/ · Selected by source/city-aliases.py')
    print(f'globalThis.cityAliases={{version:"{encoded[-16:]}",data:"{result}"}};')
