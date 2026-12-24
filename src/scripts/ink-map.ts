/**
 * Separates the ink of an image from its paper.
 *
 * Graphics on an even background are read exactly: each edge pixel says how much of it the ink
 * covers, and of which colour. Photos and scans have noise and shadows, so there the ink is
 * whatever is clearly darker, or lighter, than the paper around it.
 */

interface Grid {
    width: number;
    height: number;
}

type Color = [number, number, number];

export interface InkMap {
    /** Share of each pixel covered by ink. The edge of a shape is at 0.5. */
    coverage: Float32Array;
    /** Colours of the ink. Null on photos, where each shape takes the average of its pixels. */
    colors: ColorMap | null;
}

export interface ColorMap {
    palette: Color[];
    /** Colour of each pixel, as an index of the palette, or -1. On the border of two, `share` belongs to `first`. */
    first: Int16Array;
    second: Int16Array;
    share: Float32Array;
}

const BACKGROUND_TILES = 24;
/** Below this difference with the paper, out of 255, there is only noise. */
const MIN_INK_DIFFERENCE = 20;
const TRANSPARENT_SHARE = 0.02;

// Even backgrounds
const PAPER_DIFFERENCE = 10;
const MAX_PAPER_NOISE = 3;
/** Pixels that differ less than this from all their neighbours are inside an area of one colour. */
const FLAT_DIFFERENCE = 10;
/** Closer colours than this, out of 441, are the same one. */
const SAME_COLOR = 32;
const MAX_COLORS = 48;
const MIN_FLAT_PIXELS = 12;
/** How far the pixels of an edge are from the colours it mixes. */
const EDGE_REACH = 2;
/** JPEG spreads the colours further and leaves traces on the paper around the shapes. */
const COMPRESSED_EDGE_REACH = 4;
const COMPRESSED_PAPER_DIFFERENCE = 24;
const COMPRESSED_SAME_COLOR = 64;
const MIN_COMPRESSED_SHARE = 0.005;
/** An edge pixel further than this from the mix of its neighbours has a colour of its own. JPEG moves them quite a bit. */
const MAX_MIX_ERROR = 90;

const RING: [number, number][] = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

export function readInk(image: ImageData): InkMap {
    const { data } = image;
    const count = image.width * image.height;
    let transparent = 0;
    for (let i = 0; i < count; i++) if (data[i * 4 + 3] < 128) transparent++;

    if (transparent > count * TRANSPARENT_SHARE) {
        const alpha = Float32Array.from({ length: count }, (_, i) => data[i * 4 + 3] / 255);
        return readColors(image, null, alpha);
    }
    const paper = evenPaper(image);
    return paper ? readColors(image, paper, null) : { coverage: readPhoto(image), colors: null };
}

const colorAt = (data: Uint8ClampedArray, i: number): Color => [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
const colorDistance = (a: Color, b: Color) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const largestDifference = (a: Color, b: Color) =>
    Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

// --- Graphics ---

/** The background colour, if most of the border shares one and it has no noise. */
function evenPaper({ data, width, height }: ImageData): Color | null {
    const border: number[] = [];
    for (let x = 0; x < width; x++) border.push(x, (height - 1) * width + x);
    for (let y = 0; y < height; y++) border.push(y * width, (y + 1) * width - 1);
    const [paper] = commonColors(data, border);
    const isPaper = (i: number) => largestDifference(colorAt(data, i), paper) <= PAPER_DIFFERENCE;
    if (border.filter(isPaper).length < border.length / 2) return null;

    let noise = 0, pairs = 0;
    for (let i = 0; i < width * height - 1; i++) {
        const color = colorAt(data, i), next = colorAt(data, i + 1);
        if ((i + 1) % width === 0 || Math.max(largestDifference(color, paper), largestDifference(next, paper)) > MIN_INK_DIFFERENCE * 2) continue;
        noise += largestDifference(color, next);
        pairs++;
    }
    return noise <= pairs * MAX_PAPER_NOISE ? paper : null;
}

/** Whether many pixels are almost, but not quite, the colour of the paper. */
function hasTraces(data: Uint8ClampedArray, count: number, paper: Color): boolean {
    let traces = 0;
    for (let i = 0; i < count; i++) {
        const difference = largestDifference(colorAt(data, i), paper);
        if (difference >= 2 && difference <= PAPER_DIFFERENCE) traces++;
    }
    return traces > count * MIN_COMPRESSED_SHARE;
}

/** Colours of the given pixels, most frequent first, each as the average of its closest matches. */
function commonColors(data: Uint8ClampedArray, pixels: Iterable<number>): (Color & { count?: number })[] {
    const bins = new Map<number, [number, number, number, number]>();
    for (const i of pixels) {
        const [r, g, b] = colorAt(data, i);
        const key = (r >> 3) << 10 | (g >> 3) << 5 | b >> 3;
        const bin = bins.get(key);
        if (bin) { bin[0] += r; bin[1] += g; bin[2] += b; bin[3]++; } else bins.set(key, [r, g, b, 1]);
    }
    return [...bins.values()].sort((a, b) => b[3] - a[3])
        .map(([r, g, b, count]) => Object.assign([r / count, g / count, b / count] as Color, { count }));
}

/** `paper` is null on transparent images, whose coverage is known: `alpha`. */
function readColors({ data, width, height }: ImageData, paper: Color | null, alpha: Float32Array | null): InkMap {
    const count = width * height;
    const isCompressed = paper !== null && hasTraces(data, count, paper);
    const reach = isCompressed ? COMPRESSED_EDGE_REACH : EDGE_REACH;
    const sameColor = isCompressed ? COMPRESSED_SAME_COLOR : SAME_COLOR;
    const paperDifference = isCompressed ? COMPRESSED_PAPER_DIFFERENCE : PAPER_DIFFERENCE;
    const isPaper = Uint8Array.from({ length: count }, (_, i) =>
        ((alpha ? alpha[i] < 0.04 : largestDifference(colorAt(data, i), paper!) <= paperDifference) ? 1 : 0));

    const flat: number[] = [];
    for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
            const i = y * width + x;
            if (isPaper[i] || (alpha && alpha[i] < 0.98)) continue;
            const color = colorAt(data, i);
            if (RING.every(([dx, dy]) => {
                const n = i + dy * width + dx;
                return !isPaper[n] && !(alpha && alpha[n] < 0.98) && largestDifference(color, colorAt(data, n)) <= FLAT_DIFFERENCE;
            })) flat.push(i);
        }
    }

    const palette: Color[] = [];
    const nearest = (color: Color) => {
        let best = -1, gap = Infinity;
        palette.forEach((entry, k) => {
            const d = colorDistance(entry, color);
            if (d < gap) { gap = d; best = k; }
        });
        return { best, gap };
    };
    commonColors(data, flat).forEach(color => {
        if (palette.length < MAX_COLORS && color.count! >= MIN_FLAT_PIXELS && nearest(color).gap > SAME_COLOR) palette.push(color);
    });

    const coverage = new Float32Array(count);
    const first = new Int16Array(count).fill(-1), second = new Int16Array(count).fill(-1);
    const share = new Float32Array(count).fill(1);
    const isFlat = new Uint8Array(count);
    if (palette.length > 0) {
        flat.forEach(i => {
            isFlat[i] = 1;
            first[i] = nearest(colorAt(data, i)).best;
            coverage[i] = 1;
        });
    }

    // Edges: how much of each of the colours next to them they mix
    const loose: number[] = [];
    for (let i = 0; i < count; i++) {
        if (isPaper[i] || isFlat[i]) continue;
        const color = colorAt(data, i);
        const { labels, hasPaper } = around(i, isPaper, isFlat, first, { width, height }, reach);
        let error = MAX_MIX_ERROR;
        labels.forEach((label, k) => {
            if (alpha || !hasPaper) {
                const gap = colorDistance(color, palette[label]);
                if (gap < Math.min(error, SAME_COLOR / 2)) { error = gap; first[i] = label; second[i] = -1; share[i] = 1; coverage[i] = 1; }
            } else {
                const { t, error: gap } = mixOf(color, palette[label], paper!);
                if (gap < error) { error = gap; first[i] = label; second[i] = -1; share[i] = 1; coverage[i] = t; }
            }
            labels.slice(k + 1).forEach(other => {
                const { t, error: gap } = mixOf(color, palette[label], palette[other]);
                // Three colours fit almost anything: two with the paper are the likelier mix
                if (gap < error - 4) { error = gap; first[i] = label; second[i] = other; share[i] = t; coverage[i] = 1; }
            });
        });
        if (first[i] < 0) loose.push(i);
    }

    // Lines and lettering too thin to have an inside: their strongest pixels give the colour
    groupsOf(loose, { width, height }).forEach(group => {
        const { base, touches } = surroundings(group, isPaper, isFlat, first, { width, height }, reach);
        const ground = base >= 0 ? palette[base] : paper;
        const strength = (i: number) => (ground ? largestDifference(colorAt(data, i), ground) : alpha![i]);
        const label = (i: number, ink: number, amount: number) => {
            first[i] = ink;
            if (base >= 0) { second[i] = base; share[i] = amount; coverage[i] = 1; } else coverage[i] = amount;
        };

        const thin = ground ? thinInk(meanColor(data, strongestOf(group, strength)), group.length, palette, ground) : -1;
        if (thin >= 0 && thin !== base) {
            group.forEach(i => label(i, thin, mixOf(colorAt(data, i), palette[thin], ground!).t));
            return;
        }
        if (group.length < MIN_FLAT_PIXELS && touches.length > 0) {
            // Where three colours meet, or the noise of a compressed image
            group.forEach(i => {
                const color = colorAt(data, i);
                first[i] = touches.reduce((best, k) => (colorDistance(palette[k], color) < colorDistance(palette[best], color) ? k : best));
                coverage[i] = paper && base < 0 ? mixOf(color, palette[first[i]], paper).t : 1;
            });
            return;
        }
        const core = strongestOf(group, strength);
        const color = meanColor(data, core);
        let { best, gap } = nearest(color);
        if (best < 0 || (gap > sameColor && palette.length < MAX_COLORS)) best = palette.push(color) - 1;
        const full = core.reduce((sum, i) => sum + strength(i), 0) / core.length;
        group.forEach(i => label(i, best, Math.min(1, strength(i) / full)));
    });
    if (alpha) coverage.set(alpha);

    spreadLabels(first, second, share, { width, height });
    return { coverage, colors: { palette, first, second, share } };
}

function strongestOf(group: number[], strength: (i: number) => number): number[] {
    const strongest = group.reduce((max, i) => Math.max(max, strength(i)), 0);
    return group.filter(i => strength(i) >= strongest * 0.9);
}

const meanColor = (data: Uint8ClampedArray, pixels: number[]) =>
    [0, 1, 2].map(k => pixels.reduce((sum, i) => sum + data[i * 4 + k], 0) / pixels.length) as Color;

/** The colour a group of pixels is drawn over, or -1 when it is the paper, and every colour next to it. */
function surroundings(group: number[], isPaper: Uint8Array, isFlat: Uint8Array, first: Int16Array, grid: Grid, reach: number) {
    const votes = new Map<number, number>();
    group.forEach(i => {
        const { labels, hasPaper } = around(i, isPaper, isFlat, first, grid, reach);
        [...labels, ...(hasPaper ? [-1] : [])].forEach(k => votes.set(k, (votes.get(k) ?? 0) + 1));
    });
    const [base = -1] = [...votes.keys()].sort((a, b) => votes.get(b)! - votes.get(a)!);
    return { base, touches: [...votes.keys()].filter(k => k >= 0) };
}

/** Share `t` of `a` over `b` that comes closest to a colour, and how far it stays. */
function mixOf(color: Color, a: Color, b: Color) {
    const span = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const length = span[0] ** 2 + span[1] ** 2 + span[2] ** 2 || 1;
    const t = Math.max(0, Math.min(1, span.reduce((sum, v, k) => sum + v * (color[k] - b[k]), 0) / length));
    return { t, error: Math.hypot(...span.map((v, k) => b[k] + v * t - color[k])) };
}

/** A line thinner than a pixel looks paler than its ink. Finds that ink among the known colours, or -1. */
function thinInk(color: Color, size: number, palette: Color[], paper: Color): number {
    let best = -1, closest = SAME_COLOR / 2;
    palette.forEach((entry, k) => {
        const { t, error } = mixOf(color, entry, paper);
        if (error < closest && (t >= 0.5 || size < MIN_FLAT_PIXELS)) { closest = error; best = k; }
    });
    return best;
}

/** What there is next to an edge pixel. */
function around(i: number, isPaper: Uint8Array, isFlat: Uint8Array, first: Int16Array, { width, height }: Grid, reach: number) {
    const labels: number[] = [];
    let hasPaper = false;
    const x = i % width, y = (i - x) / width;
    for (let v = Math.max(0, y - reach); v <= Math.min(height - 1, y + reach); v++) {
        for (let u = Math.max(0, x - reach); u <= Math.min(width - 1, x + reach); u++) {
            const n = v * width + u;
            if (isPaper[n]) hasPaper = true;
            else if (isFlat[n] && !labels.includes(first[n])) labels.push(first[n]);
        }
    }
    return { labels, hasPaper };
}

/** Sets of pixels that touch each other. */
function groupsOf(pixels: number[], { width, height }: Grid): number[][] {
    const pending = new Set(pixels);
    const groups: number[][] = [];
    pixels.forEach(start => {
        if (!pending.delete(start)) return;
        const group = [start];
        for (const i of group) {
            const x = i % width, y = (i - x) / width;
            RING.forEach(([dx, dy]) => {
                if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) return;
                const n = i + dy * width + dx;
                if (pending.delete(n)) group.push(n);
            });
        }
        groups.push(group);
    });
    return groups;
}

/** The paper next to a shape takes its colour, so that only the coverage decides where the shape ends. */
function spreadLabels(first: Int16Array, second: Int16Array, share: Float32Array, { width, height }: Grid) {
    for (let pass = 0; pass < EDGE_REACH; pass++) {
        const before = first.slice();
        for (let i = 0; i < before.length; i++) {
            if (before[i] >= 0) continue;
            const x = i % width, y = (i - x) / width;
            for (const [dx, dy] of [...RING.filter((_, k) => k % 2 === 0), ...RING.filter((_, k) => k % 2 === 1)]) {
                if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
                const n = i + dy * width + dx;
                if (before[n] < 0) continue;
                first[i] = before[n];
                second[i] = second[n];
                share[i] = share[n];
                break;
            }
        }
    }
}

// --- Photos ---

function readPhoto({ data, width, height }: ImageData): Float32Array {
    // On light paper the weakest channel tells every colour of ink apart, yellow included
    const isDark = isPaperDark(data, width, height);
    const level = new Uint8Array(width * height), ink = new Uint8Array(width * height);
    for (let i = 0; i < level.length; i++) {
        const [r, g, b] = colorAt(data, i);
        level[i] = isDark ? 255 - Math.max(r, g, b) : Math.min(r, g, b);
    }

    const paperRow = paperLevels(level, width, height);
    for (let y = 0; y < height; y++) {
        const paper = paperRow(y);
        for (let x = 0, i = y * width; x < width; x++, i++) ink[i] = Math.max(0, paper[x] - level[i]);
    }
    const smooth = blur(ink, width, height);
    const threshold = Math.min(250, Math.max(MIN_INK_DIFFERENCE, otsuThreshold(smooth)));
    return Float32Array.from(smooth, value => value / (threshold * 2));
}

function isPaperDark(data: Uint8ClampedArray, width: number, height: number): boolean {
    const levels: number[] = [];
    const sample = (x: number, y: number) => {
        const i = (y * width + x) * 4;
        levels.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    };
    for (let x = 0; x < width; x++) { sample(x, 0); sample(x, height - 1); }
    for (let y = 0; y < height; y++) { sample(0, y); sample(width - 1, y); }
    levels.sort((a, b) => a - b);
    return levels[levels.length >> 1] < 110;
}

/** Brightness of the paper along each row, so that shadows in a photo do not count as ink. */
function paperLevels(level: Uint8Array, width: number, height: number) {
    const size = Math.max(8, Math.ceil(Math.max(width, height) / BACKGROUND_TILES));
    const columns = Math.ceil(width / size), rows = Math.ceil(height / size);
    const tiles = new Float32Array(columns * rows);
    const histogram = new Uint32Array(256);

    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
            histogram.fill(0);
            let total = 0;
            for (let y = row * size; y < Math.min(height, (row + 1) * size); y++) {
                for (let x = column * size; x < Math.min(width, (column + 1) * size); x++) {
                    histogram[level[y * width + x]]++;
                    total++;
                }
            }
            let seen = 0, value = 255;
            while (value > 0 && (seen += histogram[value]) < total * 0.25) value--;
            tiles[row * columns + column] = value;
        }
    }

    // A tile full of ink takes the paper of the tiles around it
    const tileAt = (values: Float32Array, column: number, row: number) =>
        values[Math.max(0, Math.min(rows - 1, row)) * columns + Math.max(0, Math.min(columns - 1, column))];
    const paper = tiles.map((_, i) => {
        const column = i % columns, row = Math.floor(i / columns);
        return Math.max(tiles[i], ...RING.map(([dx, dy]) => tileAt(tiles, column + dx, row + dy)));
    });

    const line = new Float32Array(width);
    return (y: number) => {
        const v = y / size - 0.5, row = Math.floor(v), fy = v - row;
        const blended = Array.from({ length: columns }, (_, column) =>
            tileAt(paper, column, row) * (1 - fy) + tileAt(paper, column, row + 1) * fy);
        for (let x = 0; x < width; x++) {
            const u = Math.max(0, Math.min(columns - 1, x / size - 0.5));
            const column = Math.floor(u), next = Math.min(columns - 1, column + 1);
            line[x] = blended[column] + (blended[next] - blended[column]) * (u - column);
        }
        return line;
    };
}

/** 3x3 binomial filter: evens out noise and jagged edges. */
function blur(source: Uint8Array, width: number, height: number): Uint8Array {
    const rows = new Uint16Array(source.length);
    const result = new Uint8Array(source.length);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * width + x;
            rows[i] = source[x > 0 ? i - 1 : i] + 2 * source[i] + source[x < width - 1 ? i + 1 : i];
        }
    }
    for (let i = 0; i < source.length; i++) {
        const above = i >= width ? i - width : i, below = i < source.length - width ? i + width : i;
        result[i] = (rows[above] + 2 * rows[i] + rows[below]) / 16;
    }
    return result;
}

/** Halfway between the two groups that best split the histogram: where the edge of a blurred shape is. */
function otsuThreshold(values: Uint8Array): number {
    const histogram = new Float64Array(256);
    for (let i = 0; i < values.length; i++) histogram[values[i]]++;
    let sum = 0;
    for (let v = 0; v < 256; v++) sum += v * histogram[v];

    let below = 0, sumBelow = 0, best = 0, threshold = 0;
    for (let v = 0; v < 256; v++) {
        below += histogram[v];
        sumBelow += v * histogram[v];
        const above = values.length - below;
        if (below === 0 || above === 0) continue;
        const paper = sumBelow / below, inked = (sum - sumBelow) / above;
        const gap = paper - inked;
        const variance = below * above * gap * gap;
        if (variance > best) { best = variance; threshold = (paper + inked) / 2; }
    }
    return threshold;
}
