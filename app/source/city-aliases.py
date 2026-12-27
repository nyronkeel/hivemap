"""Add confirmed GeoNames variants to an existing pack without moving any places.
Usage: python3 -B app/source/city-aliases.py cities1000.zip app/city-data.js > app/city-aliases.js
"""
import base64
import gzip
import json
from pathlib import Path
import re
import struct
import sys
import unicodedata
import zipfile


ROMAN = {c: s.strip('_') for c, s in zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюяієїґ",
         "a b v g d e e zh z i y k l m n o p r s t u f kh ts ch sh shch _ y _ e yu ya i ye yi g".split())}
TABLE = str.maketrans(ROMAN)


def fold(word):
    return re.sub(r"[\u0300-\u036f\s.'’ʼ-]", "", unicodedata.normalize("NFD", word.lower()))


def aliases(packed, alternates):
    # The original generator takes the first few Cyrillic names, often
    # missing the local spelling. Keep Latin transliterations only when
    # GeoNames also explicitly lists that spelling for this same record.
    options = alternates.split(',')
    cyrillic = [s for s in options if 2 <= len(s) < 36 and
                re.fullmatch(r"[А-Яа-яЁёІіЇїЄєҐґ.'’ʼ -]+", s)]
    latin = {fold(s) for s in options if s.isascii() and 2 <= len(s) < 36}
    seen = {fold(s) for s in packed}
    words = packed.copy()
    for name in cyrillic:
        key = fold(name)
        if len(key) >= 2 and key not in seen:
            seen.add(key)
            words.append(name)
    # Store only the indices of names with a verified romanization.
    # They refer to this row's names including the additional ones above.
    indices = []
    for i, name in enumerate(words):
        key = fold(name.lower().translate(TABLE))
        if key in latin and key not in seen:
            seen.add(key)
            indices.append(str(i))
    return '|'.join(words[len(packed):]+indices)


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
    table = json.dumps(ROMAN, ensure_ascii=False, separators=(',', ':'))
    print(f'globalThis.cityAliases={{version:"{encoded[-16:]}",roman:{table},data:"{result}"}};')
