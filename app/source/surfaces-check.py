"""Check an unpacked set of swatches without loading the map.

python3 surfaces-check.py DIRECTORY [--measure]
Use --measure to report metrics for older samples without applying new bounds.
"""
import argparse
import os
from pathlib import Path

os.environ["OPENBLAS_NUM_THREADS"] = os.environ["OMP_NUM_THREADS"] = "1"
import numpy as np
from PIL import Image


def repeat(field):
    """Energy of the strongest Fourier pair and peak non-local correlation."""
    n = field.shape[0]
    power = np.abs(np.fft.rfft2(field - field.mean()))**2
    # rFFT stores both conjugates on the first and last columns only.
    scale = power.sum() - .5*(power[:, 0].sum()+power[:, -1].sum())
    peak = power.max()/max(scale, 1.e-7)
    corr = np.fft.irfft2(power)
    offsets = np.fft.fftfreq(n)
    far = offsets[:, None]**2 + offsets[None, :]**2 >= .18**2
    return peak, np.abs(corr[far]).max()/max(corr[0, 0], 1.e-7)


def border(field):
    """Compare jumps across both seams to interior neighbours up to mip 3."""
    result = []
    for _ in range(4):
        for plane in (field, field.T):
            seam = np.abs(plane[0]-plane[-1]).mean()
            result.append(seam/max(1.e-5, np.abs(np.diff(plane, axis=0)).mean()))
        field = .25*(field[::2, ::2]+field[1::2, ::2]+field[::2, 1::2]+field[1::2, 1::2])
    return max(result)


def check(directory, measure):
    errors = []
    for name in ('ground.webp', 'ground-shape.webp', 'materials.jpg'):
        region = name == 'materials.jpg'
        shape = name == 'ground-shape.webp'
        cols = 4 if region else 2
        with Image.open(directory/name) as image:
            n = image.height//2
            assert image.size == (n*cols, n*2)
            assert n in ((512,) if region else (512, 1024))
            assert image.mode == ('L' if region else 'RGB')
            print(name, image.size)
            print('cell  mean   std  seam/step  strongest pair  distant correlation')
            for i in range(cols*2):
                x, y = i%cols*n, i//cols*n
                tile = image.crop((x,y,x+n,y+n))
                field = np.asarray(tile.getchannel(2) if shape else tile.convert('L'), dtype=np.float32)
                peak, far = repeat(field)
                seam = border(field)
                mean, std = field.mean(), field.std()
                print(f'{i:3} {mean:6.1f} {std:5.1f} {seam:8.2f} {peak:13.2%} {far:17.2%}')
                ok = peak < .05 and far < .32 and seam < 1.65 and std > 7
                if region or shape:
                    ok &= abs(mean-128) < 9 and std > 16.2
                if shape:
                    for k in (0, 1):
                        normal = np.asarray(tile.getchannel(k), dtype=np.float32)
                        ok &= abs(normal.mean()-128) < 8 and normal.std() > 5 and border(normal) < 1.7
                        # Red points right, green points up. Both slopes must
                        # still follow the shared height after WebP decoding.
                        grad = np.roll(field, 1, 1-k)-np.roll(field, -1, 1-k)
                        dot = ((normal-normal.mean())*grad).mean() * (1-2*k)
                        ok &= dot > .12*normal.std()*grad.std()
                if not ok:
                    errors.append(f'{name} cell {i}')
    if errors and not measure:
        raise SystemExit('Swatches out of range: '+', '.join(errors))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    parser.add_argument('--measure',action='store_true')
    args = parser.parse_args()
    check(args.directory, args.measure)
