"""Add confirmed GeoNames variants to an existing pack without moving any places.
Usage: python3 -B app/source/city-aliases.py cities1000.zip app/city-data.js > app/city-aliases.js
       python3 -B app/source/city-aliases.py cities1000.zip app/city-data.js alternateNamesV2.zip > app/city-locales.js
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


def compress(names):
    payload = '\n'.join(names).encode()
    return base64.b64encode(gzip.compress(payload, compresslevel=5, mtime=0)).decode()


def localized(path, ids, labels, extra):
    # The cities1000 aliases have no language tags. Use only current names
    # matched by GeoNames ID, never by script or by the spelling of a query.
    names = {code: {} for code in ('en', 'ru', 'uk', 'fr', 'de', 'pl', 'es', 'pt')}
    languages = {code.encode() for code in names}
    with zipfile.ZipFile(path).open('alternateNamesV2.txt') as records:
        for record in records:
            _, place, code, rest = record.split(b'\t', 3)
            if place not in ids or code not in languages:
                continue
            word, preferred, short, slang, historic, _, end = rest.decode().rstrip('\r\n').split('\t')
            if slang or historic or end or '|' in word or not 1 <= len(word) <= 160:
                continue
            code = code.decode()
            if code in ('uk', 'ru') and not re.search('[А-Яа-яІіЇїЄє]', word):
                continue
            i = ids[place]
            primary = labels[i].split('|', 1)[0][2:]
            score = (preferred == '1', not short, word == primary)
            if i not in names[code] or names[code][i][0] < score:
                names[code][i] = score, word
    for code, values in names.items():
        lines = [''] * len(labels)
        for i, (_, name) in values.items():
            if name == labels[i].split('|', 1)[0][2:]:
                continue
            # A label copied back into search must find the same city.
            if fold(name) in fold(labels[i][2:] + '|' + extra[i]).split('|'):
                lines[i] = name
        yield code, compress(lines)


def supplement(source, encoded, locales=None, alias_file=None):
    raw = gzip.decompress(base64.b64decode(encoded))
    count, width = struct.unpack_from('<II', raw)
    base = 8 + count * 20
    labels = raw[base:base+width].decode().splitlines()
    index = {}
    for i, row in enumerate(labels):
        lat, lon = struct.unpack_from('<ii', raw, 8+i*20)
        index[row.split('|', 1)[0], lat, lon] = i
    ids, extra = {}, [''] * count
    with zipfile.ZipFile(source).open('cities1000.txt') as records:
        for record in records:
            fields = record.decode().split('\t')
            if fields[7] in ('PPLX', 'PPLH', 'PPLQ', 'PPLW'):
                continue
            key = fields[8]+fields[1], round(float(fields[4])*1e5), round(float(fields[5])*1e5)
            i = index.get(key)
            if i is None:
                continue
            if locales:
                ids[fields[0].encode()] = i
            elif fields[3]:
                extra[i] = aliases(labels[i][2:].split('|'), fields[3])
    if locales:
        version, data = re.search(r'cityAliases=\{version:"([^"]+)",data:"([^"]+)"', alias_file.read_text()).groups()
        if version != encoded[-16:]:
            raise ValueError('Place index version mismatch')
        extra = gzip.decompress(base64.b64decode(data)).decode().split('\n')
        return ','.join(f'{code}:"{data}"' for code, data in localized(locales, ids, labels, extra))
    return f'data:"{compress(extra)}"'


if __name__ == '__main__':
    source, pack, *locales = map(Path, sys.argv[1:])
    encoded = re.search(r'globalThis.cityData="([^"]+)";', pack.read_text())[1]
    result = supplement(source, encoded, *locales, alias_file=pack.with_name('city-aliases.js'))
    asset = 'cityLocales' if locales else 'cityAliases'
    origin = 'cities1000 and alternateNamesV2' if locales else 'cities1000'
    print(f'// GeoNames {origin} (CC BY 4.0), https://www.geonames.org/ · Selected by source/city-aliases.py')
    print(f'globalThis.{asset}={{version:"{encoded[-16:]}",{result}}};')
