"""Generate periodic terrain swatches using NumPy and Pillow only.

python3 surfaces.py NEW_DIRECTORY [--full]
Default gives 512-pixel ground cells. --full gives 1024-pixel ground cells.
The 8 regional responses are always 512 square in a single grayscale atlas.
No input images or external services are used.
"""
import argparse
import os
from pathlib import Path

os.environ["OPENBLAS_NUM_THREADS"] = os.environ["OMP_NUM_THREADS"] = "1"
import numpy as np
from PIL import Image


def unit(a):
    return (a - a.mean()) / max(a.std(), 1e-6)


def byte(a):
    return np.clip(a + .5, 0, 255).astype(np.uint8)


def edge(a):
    """Match opposite endpoints where the shader clamps to texel centres."""
    for axis in (a, a.swapaxes(0, 1)):
        for i in range(5):
            left, right = axis[i], axis[-1-i]
            delta = (.5 * (1-i/5)**2) * (right.astype(np.float32) - left)
            left[:], right[:] = byte(left + delta), byte(right - delta)
    return a


class Field:
    def __init__(self, size, seed):
        self.n = size
        self.rng = np.random.default_rng(seed)
        self.x = np.arange(size, dtype=np.float32)[None, :] / size
        self.y = self.x.T
        self.kx = np.arange(1 + size//2, dtype=np.float32)[None, :]
        self.ky = np.fft.fftfreq(size, 1/size).astype(np.float32)[:, None]

    def random(self, shape):
        return self.rng.random(shape, dtype=np.float32)

    def spectrum(self, amplitude):
        """Independent phases, Hermitian symmetry from real noise, exact tile period.

        Following Galerne et al. (doi:10.5201/ipol.2011.ggm_rpn), but the
        spectrum is analytical. No example pixels or sample spectra are used.
        """
        amplitude[0, 0] = 0
        amplitude[self.n//2, :] = amplitude[:, -1] = 0
        phase = np.fft.rfft2(self.random((self.n, self.n)))
        phase *= amplitude / np.maximum(np.abs(phase), 1e-8)
        return unit(np.fft.irfft2(phase).astype(np.float32, copy=False))

    def noise(self, start, rough=.65, stretch=1., angle=0.):
        """Periodic roughness over an elliptical band, angle in radians."""
        c, s = np.float32(np.cos(angle)), np.float32(np.sin(angle))
        r2 = ((self.kx*c+self.ky*s)**2 + (stretch*(self.ky*c-self.kx*s))**2)/start**2
        # Roll off large structures that would mark every repetition of this cell.
        return self.spectrum(r2*(1+r2)**(-1.5-.5*rough))

    def packet(self, u, v, spread):
        """A pair of Gaussian lobes in frequency space, as in Gabor noise
        (Lagae et al., SIGGRAPH 2009). Interference breaks up long ridges.
        """
        def lobe(x, y):
            return np.exp(-.5*((self.kx-x)**2+(self.ky-y)**2)/spread**2)
        return self.spectrum(lobe(u, v)+lobe(-u, -v))

    def bend(self, field, dx, dy):
        """Transport features along a smooth, periodic displacement field."""
        x, y = (self.x+dx)*self.n, (self.y+dy)*self.n
        i, j = np.floor(x).astype(np.int32), np.floor(y).astype(np.int32)
        x -= i
        y -= j
        i %= self.n
        j %= self.n
        u, v = (i+1)%self.n, (j+1)%self.n
        return (field[j, i]*(1-x)+field[j, u]*x)*(1-y) + (field[v, i]*(1-x)+field[v, u]*x)*y

    def cells(self, columns, rows, shift):
        """Distance to the nearest fracture and random value on each slab."""
        points = self.random((rows, columns, 3))
        gap, label, radius = (np.empty_like(shift) for _ in range(3))
        # Keep transient index and distance buffers small for the 1024² case.
        for start in range(0, self.n, 64):
            strip = slice(start, start+64)
            x = self.x*columns + shift[strip]
            y = self.y[strip]*rows + np.roll(shift.T[strip], self.n//3, axis=1)
            i, j = np.floor(x).astype(np.int32), np.floor(y).astype(np.int32)
            x -= i
            y -= j
            first, second = np.full_like(x, 10), np.full_like(x, 10)
            value = np.zeros_like(x)
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    a, b = (j+dy) % rows, (i+dx) % columns
                    dist = (dx+.1+.8*points[a, b, 0]-x)**2 + (dy+.1+.8*points[a, b, 1]-y)**2
                    win = dist < first
                    np.minimum(second, dist, out=second)
                    second[win] = first[win]
                    first[win] = dist[win]
                    value[win] = points[a[win], b[win], 2]
            radius[strip] = np.sqrt(first)
            gap[strip] = np.sqrt(second) - radius[strip]
            label[strip] = value
        return gap, label, radius

    def clusters(self, count, warp):
        gap, seed, r = self.cells(count, count+3, warp)
        shape = np.minimum(.51*seed-r, gap-.044)
        return np.clip(shape*14, 0, 1)*(.78+.36*seed)

    def shade(self, surface):
        # Local occlusion and subdued directional highlights on raised edges.
        step = max(1, self.n // 384)
        cast = np.roll(surface, (step, -step), axis=(0, 1))
        delta = surface-cast
        return .32*delta + np.minimum(0, delta)

    def leaves(self):
        """Scatter curved blades and clusters of broad leaves on the torus."""
        k, n = 20500, self.n
        roots = self.random((2, k//4)).repeat(4, axis=1)*n
        x, y = roots + (self.random((2, k))-.5)*(.022*n)
        angle = self.random(k)*(2*np.pi)
        length = (.008+.027*self.random(k))*n
        u, v = length*np.cos(angle), length*np.sin(angle)
        bend = (self.random(k)-.5)*.8
        level = .15+.85*self.random(k)
        leaf = np.zeros((n, n), dtype=np.float32)
        for t in np.linspace(0, 1, n//24, dtype=np.float32):
            a, b = x+t*(u-t*v*bend), y+t*(v+t*u*bend)
            for s in (-.033, 0, .033):
                width = s*(1-t*t)
                i = np.floor(a-v*width).astype(np.int32) % n
                j = np.floor(b+u*width).astype(np.int32) % n
                np.maximum.at(leaf, (j, i), level*(.68+.32*t))
        # A crown of three leaflets. Vary length and light individually.
        shoots = 2400
        x, y = self.random((2, shoots))*n
        theta = self.random(shoots)*np.pi*2
        clover = np.zeros_like(leaf)
        for k in range(3):
            angle = theta + 2.094*k + .48*self.random(shoots)
            length = (.005+.011*self.random(shoots))*n
            u, v = length*np.cos(angle), length*np.sin(angle)
            level = .35+.65*self.random(shoots)
            for t in np.linspace(0, 1, n//48, dtype=np.float32):
                width = .33*np.sqrt(4*t*(1-t))*t**.5
                for s in np.linspace(-1, 1, n//80, dtype=np.float32):
                    i = np.floor(x+t*u-s*width*v).astype(np.int32) % n
                    j = np.floor(y+t*v+s*width*u).astype(np.int32) % n
                    np.maximum.at(clover, (j, i), level*(.7+.25*t+.15*s))
        return unit(leaf), clover


def ground(f, index):
    fibre = f.noise(41, .5)
    grain = unit(f.random(fibre.shape))
    broad = f.noise(3.1)
    if index == 0:  # Meadow. Grass thins and bleaches over the dry patches.
        blades, clover = f.leaves()
        cover = np.clip(.82+.16*broad+.09*fibre, .14, 1)
        leaf = blades*cover*(1-clover)
        height = .51*broad + .49*fibre + .52*leaf + .09*grain + 1.21*clover
        tint = .39*fibre + .15*broad + .57*leaf + .11*grain + 1.59*clover
        tint += .48*f.shade(clover) + .18*f.shade(leaf)
        warmth = unit(f.noise(12) - 1.4*clover - 1.62*cover + .18*grain)
        base, gain, hue, slope = (102,130,61), (24,27,17), (8,-6,3), 28
    elif index == 1:  # Fractured ledges, secondary chips and embedded grit.
        fault, slab, _ = f.cells(9, 13, .11*f.noise(5, .8))
        exposed = np.clip(.5+.43*broad, 0, 1)
        seam = np.exp(-14*fault)*(1-.65*exposed)
        facets = f.noise(14, .74, 2.7, .82)
        chips = f.clusters(16, .022*fibre)*exposed
        chips += .57*f.clusters(32, .026*fibre)*np.clip(.67+.34*facets, 0, 1)
        grit = f.clusters(78, .075*fibre)
        height = .54*chips + .12*grit + .15*broad + .09*fibre + .03*grain
        height += .11*slab + .054*facets - .24*seam
        tint = .38*fibre + .25*slab + .24*grain - .69*seam + .36*facets
        tint += 1.45*chips + 1.68*f.shade(chips)+.6*grit+.78*f.shade(grit)
        warmth = .75*(slab-.5) - 1.16*chips - .47*grit + .36*fibre
        base, gain, hue, slope = (123,117,101), (28,27,31), (9,3,-10), 39
    elif index == 2:  # Wind-scoured grains. Shallow gullies trap heavier gravel.
        sweep = f.noise(4.3, 1.07, 1.73, .39)
        channel = np.exp(-2.2*np.abs(sweep+.38*broad+.15*fibre))
        worn = np.clip(.39-.26*broad+.85*channel, 0, 1)
        shells = worn*f.clusters(31, .035*fibre)
        grit = f.clusters(109, .057*fibre)
        ripple = f.packet(13, 28, 6)*(1-worn)
        height = .62*sweep + .26*broad + .22*ripple + .24*fibre + .1*grain
        height += 1.48*shells + .45*grit - .64*channel
        tint = .44*sweep + .22*broad - .83*channel + .18*grain + .055*ripple
        tint += (.11+.42*worn)*fibre + .95*shells + 1.33*f.shade(shells) + .45*f.shade(grit)
        warmth = .64*broad + .37*grain - .47*worn
        base, gain, hue, slope = (199,159,102), (25,23,19), (5,3,-4), 24
    else:  # Smooth wind crust with small depressions, grains and scraped lips.
        drift = f.noise(6, .95, 2.19, 1.26)
        pocket = f.noise(7, 1.53)
        exposed = np.maximum(0, -pocket-1.84)
        # Wind erodes just the upwind rim. A symmetric threshold draws
        # closed rings around every pocket, particularly in shallow light.
        step = f.n//128
        wind = np.roll(pocket, (step, step//2), axis=(0, 1)) - pocket
        scoured = np.clip(wind+.15*fibre-.1, 0, 1)*np.clip(1.-.39*broad, 0, 1)
        lip = np.exp(-4.3*np.abs(pocket+1.94))*scoured
        pits = np.maximum(0, -fibre-1.09)**2
        height = .5*broad + .56*drift + .13*fibre + .082*grain - .14*pits
        height -= .75*exposed + .43*lip
        tint = .16*broad + .17*drift + .28*fibre + .29*grain - .24*pits
        tint -= .61*exposed + lip*(3.25+1.15*grain)
        warmth = .6*drift+.25*grain
        base, gain, hue, slope = (207,218,232), (12,12,12), (3,1,-2), 18
    color = np.empty((*height.shape,3), dtype=np.uint8)
    shape = np.empty_like(color)
    height, tint = unit(height), unit(tint)
    for k in range(3):
        color[:,:,k] = byte(base[k] + gain[k]*tint + hue[k]*warmth)
    # +G points up. Gradients and parallax come from one periodic surface.
    for k, axis in enumerate((1, 0)):
        gradient = np.roll(height,1,axis) - np.roll(height,-1,axis)
        shape[:,:,k] = byte(127.5 + (1-2*k)*slope*unit(gradient))
    shape[:,:,2] = byte(127.5 + 36*height)
    return edge(color), edge(shape)


def region(f, index):
    broad = f.noise(3.2)
    grit = f.noise(44, .6)
    curl = f.noise(2.4, 1.64)
    # A gentle curve at basin scale, with no change in period.
    dx, dy = .012*curl, .012*np.roll(curl.T, f.n//3, axis=1)
    if index == 0:  # Fields. Group the strips by owner, not one global grid.
        gap, seed, _ = f.cells(13, 14, .024*broad)
        # Integer projections give the same strip at both ends of a tile.
        angle = seed*np.pi
        k = 38 + 32*np.mod(31*seed, 1)
        count = np.floor(4+3*np.mod(seed*13,1))
        u = count*np.round(k/count*np.cos(angle))
        v = count*np.round(k/count*np.sin(angle))
        x = f.x*u+f.y*v+seed*3+.067*broad
        y = f.y*u-f.x*v+seed*6
        strip = np.floor(x)%count
        colors = f.random((512,7))
        # Phase shifts must change by an integer across the texture period.
        crop = colors[np.floor(seed*512).astype(np.int32),strip.astype(np.int32)]
        track = np.minimum(x%1, 1-x%1)
        value = 2*crop + .22*broad - .52*np.exp(-30*track) - .72*np.exp(-34*gap)
        value += .09*np.sin(2*np.pi*np.where(seed>.5, 2*y, 3*x))
    elif index == 1:  # Slip faces. Isolated dunes merge along local wind fronts.
        ridge = f.bend(f.packet(11, 9, 3.8), dx, dy)
        face = np.roll(ridge, 3, 0) - np.roll(ridge, -3, 0)
        slip = np.exp(-2.2*np.abs(ridge-.52))*np.maximum(0, face)
        value = .4*broad + .29*ridge - 1.84*slip + .19*f.noise(9)
    elif index == 2:  # Intertidal sandbanks and branching channels.
        tide = f.bend(f.noise(9, 1.44, 5.5, .09), dx, dy)
        creek = np.exp(-4*np.abs(tide+.17*broad))
        banks = np.exp(-4*np.abs(tide+.17*broad+.48))
        value = .38*tide + .27*broad + .82*banks - .84*creek + .09*f.noise(16)
    elif index == 3:  # Craggy faces. Shade the facets across the strata.
        gap, ledge, _ = f.cells(7, 11, .13*broad)
        ridge = np.abs(f.bend(f.noise(6, 1.19, 2.05, .74), dx, dy))
        faces = .31*ledge + .53*np.minimum(.39, gap) - .72*ridge
        ravine = np.exp(-6*ridge)
        value = faces + 1.65*f.shade(faces) - .9*ravine + .16*f.noise(23)
    elif index == 4:  # Tree crowns follow folds, leaving some valleys open.
        fold = f.bend(f.noise(13, 1.24, 5.3, .92), dx, dy)
        crowns = f.clusters(80, .1*grit)
        value = .57*fold - .64*np.abs(broad+.36*fold) + .64*crowns + .23*f.noise(32)
        value -= np.exp(-6*np.abs(fold)) + .7*f.shade(fold)
    elif index == 5:  # Broken wave crests across intersecting trains.
        wind = np.clip(.46+.36*broad, 0, 1)
        wave = wind*f.packet(27, 16, 5.2) + (1-wind)*f.packet(12, 18, 4.7)
        foam = np.maximum(0, wave+.22*grit-.71)
        value = .16*wave + 1.22*foam + .17*f.noise(6)
    elif index == 6:  # Dry hills cut by gullies and finer gullies on the flanks.
        ridge = f.noise(5, 1.16, 1.8, .29)
        ravine = np.abs(ridge + .35*broad)
        veins = np.abs(f.noise(14, 1.16) + .48*ridge)
        value = .35*broad - .39*ravine + .34*veins - .97*np.exp(-6*veins)
        value -= 1.04*np.exp(-8*ravine)
    else:  # Glacier flow, moraines and broken transverse crevasses.
        flow = f.bend(f.noise(4, 1.39, 2.17, .44), dx, dy)
        split = np.maximum(f.packet(-11, 29, 7)-.45, 0)
        value = flow - .59*np.abs(broad) - .73*split*np.clip(broad+.67, 0, 1)
        value -= 1.12*np.exp(-6*np.abs(flow+.19*broad))
    return edge(byte(128 + (30 if index==5 else 38)*unit(unit(value)+.23*grit)))


def build(directory, size):
    directory.mkdir(parents=True, exist_ok=False)
    response = np.empty((1024,2048), dtype=np.uint8)
    for i in range(8):
        y, x = i//4*512, i%4*512
        response[y:y+512,x:x+512] = region(Field(512, 3100+i), i)
    Image.fromarray(response).save(directory/'materials.jpg', quality=94, optimize=True)
    colors = np.empty((size*2,size*2,3), dtype=np.uint8)
    shapes = np.empty_like(colors)
    for i in range(4):
        y, x = i//2*size, i%2*size
        colors[y:y+size,x:x+size], shapes[y:y+size,x:x+size] = ground(Field(size, 2700+i), i)
    Image.fromarray(colors).save(directory/'ground.webp', quality=89)
    Image.fromarray(shapes).save(directory/'ground-shape.webp', quality=94)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    parser.add_argument('--full',action='store_true')
    args = parser.parse_args()
    build(args.directory, 1024 if args.full else 512)
