/**
 * Turns the ink of an image into filled vector shapes, by their outline.
 *
 * 1. Ink map: how far each pixel is from the paper around it, cut halfway between ink and paper.
 * 2. Outlines: the exact edge of each region and its holes, placed between pixels by their ink.
 * 3. Curves: each outline as straight lines, corners and Bézier curves (`contour-fitting.ts`).
 *
 * It keeps any shape as drawn: logos, lettering, handwriting and signatures.
 */
import { fitOutline } from '@/scripts/contour-fitting';
import type { Vec } from '@/scripts/curve-fitting';
import type { Stroke } from '@/scripts/stroke-engine';

export interface TraceOptions {
    /** 0 keeps only the darkest ink, 100 also the faintest. */
    sensitivity: number;
    /** 0 keeps every speck, 100 only large marks. */
    cleanup: number;
    /** How many times the image was enlarged, or 1. */
    enlargement: number;
}

export interface TraceResult {
    /** In image pixels, each with the average colour of its ink. */
    strokes: Stroke[];
    /** Some shapes were left out because the image had too many. */
    isTruncated: boolean;
}

interface Grid {
    width: number;
    height: number;
}

export const MAX_TRACED_STROKES = 1500;

const BACKGROUND_TILES = 24;
/** Below this difference with the paper, out of 255, there is only noise. */
const MIN_INK_DIFFERENCE = 20;
const TRANSPARENT_SHARE = 0.02;
/** Holes up to this many pixels are gaps in the ink, not part of the drawing. */
const MAX_GAP_AREA = 12;

/** Neighbours in clockwise order, starting at the top. */
const RING: [number, number][] = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

export function traceImage(image: ImageData, options: TraceOptions): TraceResult {
    const grid = { width: image.width, height: image.height };
    const ink = inkMap(image);
    const threshold = inkThreshold(ink, options.sensitivity);
    const mask = Uint8Array.from(ink, value => (value > threshold ? 1 : 0));
    clearBorder(mask, grid);
    removeSmallRegions(mask, grid, 1, Math.max(2, (options.cleanup / 2) ** 2));
    removeSmallRegions(mask, grid, 0, MAX_GAP_AREA);

    const sizes: number[] = [];
    forEachRegion(mask, grid, 1, pixels => sizes.push(pixels.length));
    const isTruncated = sizes.length > MAX_TRACED_STROKES;
    const minSize = isTruncated ? sizes.sort((a, b) => b - a)[MAX_TRACED_STROKES - 1] : 0;

    const strokes: Stroke[] = [];
    const walk = outlineWalker(mask, ink, threshold, grid);
    forEachRegion(mask, grid, 1, pixels => {
        if (pixels.length < minSize || strokes.length >= MAX_TRACED_STROKES) return;
        strokes.push(toShape(walk(pixels), options.enlargement, averageColor(pixels, ink, image)));
    });
    return { strokes, isTruncated };
}

// --- Ink ---

/** 0 is paper, 255 the strongest ink. Works for dark ink on light paper, the opposite, and transparent images. */
function inkMap({ data, width, height }: ImageData): Uint8Array {
    const count = width * height;
    const ink = new Uint8Array(count);

    let transparent = 0;
    for (let i = 0; i < count; i++) if (data[i * 4 + 3] < 128) transparent++;
    if (transparent > count * TRANSPARENT_SHARE) {
        for (let i = 0; i < count; i++) ink[i] = data[i * 4 + 3];
        return blur(ink, width, height);
    }

    // On light paper the weakest channel tells every colour of ink apart, yellow included
    const isDark = isPaperDark(data, width, height);
    const level = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
        const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
        level[i] = isDark ? 255 - Math.max(r, g, b) : Math.min(r, g, b);
    }

    const paperRow = paperLevels(level, width, height);
    for (let y = 0; y < height; y++) {
        const paper = paperRow(y);
        for (let x = 0, i = y * width; x < width; x++, i++) {
            const difference = paper[x] - level[i];
            if (difference > 0) ink[i] = difference;
        }
    }
    return blur(ink, width, height);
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

/** Level that separates ink from paper. */
function inkThreshold(ink: Uint8Array, sensitivity: number): number {
    return Math.min(250, Math.max(MIN_INK_DIFFERENCE, otsuThreshold(ink) * 2 ** ((50 - sensitivity) / 25)));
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

/** The later steps look at the neighbours of every ink pixel without checking the limits. */
function clearBorder(mask: Uint8Array, { width, height }: Grid) {
    mask.fill(0, 0, width);
    mask.fill(0, (height - 1) * width);
    for (let y = 0; y < height; y++) mask[y * width] = mask[(y + 1) * width - 1] = 0;
}

/** Calls `visit` with the pixels of each connected region of `value`. Expects a border without ink. */
function forEachRegion(
    mask: Uint8Array, { width, height }: Grid, value: 0 | 1,
    visit: (pixels: Int32Array, isEnclosed: boolean) => void
) {
    // Ink connects through corners, paper does not
    const offsets = RING.filter((_, i) => value === 1 || i % 2 === 0).map(([dx, dy]) => dy * width + dx);
    const seen = new Uint8Array(mask.length);
    // The border belongs to the paper outside, so the search never leaves the image
    const outside = 2;
    seen.fill(outside, 0, width);
    seen.fill(outside, (height - 1) * width);
    for (let y = 0; y < height; y++) seen[y * width] = seen[(y + 1) * width - 1] = outside;
    const region = new Int32Array(mask.length);

    for (let start = 0; start < mask.length; start++) {
        if (seen[start] || mask[start] !== value) continue;
        let size = 1, isEnclosed = true;
        region[0] = start;
        seen[start] = 1;
        for (let next = 0; next < size; next++) {
            for (let k = 0; k < offsets.length; k++) {
                const i = region[next] + offsets[k];
                if (seen[i] === outside) isEnclosed = false;
                if (seen[i] || mask[i] !== value) continue;
                seen[i] = 1;
                region[size++] = i;
            }
        }
        visit(region.subarray(0, size), isEnclosed);
    }
}

/** Flips the regions of `value` smaller than `minArea`. */
function removeSmallRegions(mask: Uint8Array, grid: Grid, value: 0 | 1, minArea: number) {
    forEachRegion(mask, grid, value, (pixels, isEnclosed) => {
        if (pixels.length < minArea && (value === 1 || isEnclosed)) pixels.forEach(i => { mask[i] = 1 - value; });
    });
}

// --- Outlines ---

/**
 * Returns a function that gives the outlines of a region. The outer one and the holes turn in
 * opposite directions, so the nonzero rule leaves the holes empty.
 */
function outlineWalker(mask: Uint8Array, ink: Uint8Array, threshold: number, { width }: Grid) {
    /** Steps up, right, down and left. */
    const steps = [-width, 1, width, -1];
    /** One bit per side of each pixel. */
    const visited = new Uint8Array(mask.length);

    /** Where the ink crosses the threshold between an ink pixel and the paper pixel next to it. */
    const edgePoint = (pixel: number, side: number): Vec => {
        const inside = ink[pixel] - threshold, outside = threshold - ink[pixel + steps[side]];
        // Both are positive, unless the cleaning changed one of the pixels
        const share = inside > 0 && outside >= 0 ? inside / (inside + outside) : 0.5;
        const [dx, dy] = RING[side * 2];
        return { x: pixel % width + 0.5 + dx * share, y: Math.floor(pixel / width) + 0.5 + dy * share };
    };

    const follow = (firstPixel: number, firstSide: number): Vec[] => {
        const points: Vec[] = [];
        let pixel = firstPixel, side = firstSide;
        do {
            visited[pixel] |= 1 << side;
            points.push(edgePoint(pixel, side));
            const ahead = (side + 1) % 4;
            const diagonal = pixel + steps[side] + steps[ahead];
            if (mask[diagonal]) {
                pixel = diagonal;
                side = (side + 3) % 4;
            } else if (mask[pixel + steps[ahead]]) pixel += steps[ahead];
            else side = ahead;
        } while (pixel !== firstPixel || side !== firstSide);
        return points;
    };

    return (pixels: Int32Array): Vec[][] => {
        const outlines: Vec[][] = [];
        pixels.forEach(pixel => steps.forEach((step, side) => {
            if (!mask[pixel + step] && !(visited[pixel] & (1 << side))) outlines.push(follow(pixel, side));
        }));
        return outlines;
    };
}

// --- Shapes ---

/** Outlines shorter than this, in pixels, are small lettering, where every pixel counts. */
const SMALL_OUTLINE = 400;

function toShape(outlines: Vec[][], enlargement: number, color: string): Stroke {
    const fitted = outlines.map(outline =>
        // An enlarged image has steps several pixels wide along its edges
        fitOutline(outline, Math.max(1, Math.min(enlargement / 2, outline.length / SMALL_OUTLINE))));
    return {
        points: fitted.flatMap(({ points }) => points.map(point => ({ ...point, time: 0, pressure: 0.5 }))),
        minWidth: 0,
        maxWidth: 0,
        penColor: color,
        color,
        outline: fitted.map(({ commands }) => commands).join('')
    };
}

/** Colour of the half of the region with the most ink: the edges are mixed with paper. */
function averageColor(pixels: Int32Array, ink: Uint8Array, { data }: ImageData): string {
    const levels = Uint8Array.from(pixels, i => ink[i]).sort();
    const median = levels[levels.length >> 1];
    const sum = [0, 0, 0];
    let count = 0;
    pixels.forEach(i => {
        if (ink[i] < median) return;
        for (let channel = 0; channel < 3; channel++) sum[channel] += data[i * 4 + channel];
        count++;
    });
    return `#${sum.map(value => Math.round(value / count).toString(16).padStart(2, '0')).join('')}`;
}
