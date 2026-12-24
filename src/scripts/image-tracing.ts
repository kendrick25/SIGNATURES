/**
 * Turns an image into filled vector shapes, by their outline.
 *
 * 1. Ink: how much of each pixel is ink, and of which colour (`ink-map.ts`).
 * 2. Detail: small images are enlarged so that, drawn again at their size, they give the same pixels.
 * 3. Outlines: the edge of each region and its holes, placed between pixels.
 * 4. Curves: each outline as straight lines, corners and Bézier curves (`contour-fitting.ts`).
 *
 * Every value comes from the image. The only choice is which of its colours to leave out.
 */
import { fitOutline } from '@/scripts/contour-fitting';
import type { Vec } from '@/scripts/curve-fitting';
import { readInk, type ColorMap } from '@/scripts/ink-map';
import type { Stroke } from '@/scripts/stroke-engine';

export interface TraceResult {
    /** In image pixels. Colours that touch overlap a little, so no gap shows between them. */
    strokes: Stroke[];
    /** Every colour found, the ones left out too, larger areas first. */
    colors: string[];
    /** Some shapes were left out because the image had too many. */
    isTruncated: boolean;
}

interface Grid {
    width: number;
    height: number;
}

interface Region {
    outlines: Vec[][];
    color: string;
    size: number;
}

export const MAX_TRACED_STROKES = 1500;

/** Side up to which small images are enlarged. */
const DETAIL_SIDE = 2000;
const MAX_ENLARGE = 6;
const DETAIL_PASSES = 10;
/** Smallest shape that is kept, in pixels of the image. Photos have specks. */
const MIN_AREA = 0.6;
const MIN_PHOTO_AREA = 9;
/** Colours of a photo closer than this, out of 441, are the same ink. */
const SAME_INK = 72;
/** Paper around the image, so that no shape touches the limit. */
const MARGIN = 2;

/** Neighbours in clockwise order, starting at the top. */
const RING: [number, number][] = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

/** `excluded` are colours of an earlier result for the same image. */
export function traceImage(image: ImageData, excluded: string[] = []): TraceResult {
    const { coverage, colors } = readInk(image);
    const small = { width: image.width + MARGIN * 2, height: image.height + MARGIN * 2 };
    const factor = Math.max(1, Math.min(MAX_ENLARGE, Math.floor(DETAIL_SIDE / Math.max(image.width, image.height))));
    const large = { width: small.width * factor, height: small.height * factor };

    const padded = addMargin(coverage, image);
    const ink = colors ? sharpen(padded, small, factor) : enlarge(padded, small, factor);
    const minSize = (colors ? MIN_AREA : MIN_PHOTO_AREA) * factor ** 2;

    let regions: Region[] = [];
    let found: string[];
    if (colors) {
        found = colorsBySize(colors).map(label => toHex(colors.palette[label]));
        colorLayers(colors, excluded).forEach(({ color, area }) => {
            const field = area ? enlarge(addMargin(area, image), small, factor) : ink;
            if (area) for (let i = 0; i < field.length; i++) field[i] = Math.min(field[i], ink[i]);
            collectRegions(field, large, minSize, () => color, regions);
        });
    } else {
        collectRegions(ink, large, minSize, pixels => averageColor(pixels, ink, large, factor, image), regions);
        found = unifyColors(regions);
        regions = regions.filter(({ color }) => !excluded.includes(color));
    }

    const isTruncated = regions.length > MAX_TRACED_STROKES;
    const limit = isTruncated ? regions.map(({ size }) => size).sort((a, b) => b - a)[MAX_TRACED_STROKES - 1] : 0;
    return {
        strokes: regions.filter(({ size }) => size >= limit).slice(0, MAX_TRACED_STROKES)
            .map(region => toShape(region, factor)),
        colors: found,
        isTruncated
    };
}

// --- Detail ---

function addMargin(values: Float32Array, { width, height }: Grid): Float32Array {
    const result = new Float32Array((width + MARGIN * 2) * (height + MARGIN * 2));
    for (let y = 0; y < height; y++) {
        result.set(values.subarray(y * width, (y + 1) * width), (y + MARGIN) * (width + MARGIN * 2) + MARGIN);
    }
    return result;
}

/** Bilinear enlargement by a whole factor. */
function enlarge(values: Float32Array, { width, height }: Grid, factor: number): Float32Array {
    if (factor === 1) return values.slice();
    const largeWidth = width * factor;
    const result = new Float32Array(largeWidth * height * factor);
    const row = new Float32Array(width);
    for (let y = 0; y < height * factor; y++) {
        const v = Math.max(0, Math.min(height - 1, (y + 0.5) / factor - 0.5));
        const top = Math.floor(v), bottom = Math.min(height - 1, top + 1), fy = v - top;
        for (let x = 0; x < width; x++) row[x] = values[top * width + x] * (1 - fy) + values[bottom * width + x] * fy;
        for (let x = 0; x < largeWidth; x++) {
            const u = Math.max(0, Math.min(width - 1, (x + 0.5) / factor - 0.5));
            const left = Math.floor(u), right = Math.min(width - 1, left + 1);
            result[y * largeWidth + x] = row[left] + (row[right] - row[left]) * (u - left);
        }
    }
    return result;
}

/**
 * Enlarges the ink and corrects it until its shapes cover each original pixel as much as the
 * image says. That recovers the corners and thin lines that plain enlarging rounds off.
 */
function sharpen(coverage: Float32Array, grid: Grid, factor: number): Float32Array {
    let ink = enlarge(coverage, grid, factor);
    if (factor === 1) return ink;
    const width = grid.width * factor;
    const missing = new Float32Array(coverage.length);
    for (let pass = 0; pass < DETAIL_PASSES; pass++) {
        missing.fill(0);
        for (let i = 0; i < ink.length; i++) {
            // Almost a hard edge, as it will be drawn
            const drawn = Math.max(0, Math.min(1, (ink[i] - 0.5) * factor + 0.5));
            const x = i % width, y = (i - x) / width;
            missing[Math.floor(y / factor) * grid.width + Math.floor(x / factor)] += drawn;
        }
        for (let i = 0; i < missing.length; i++) missing[i] = coverage[i] - missing[i] / factor ** 2;
        const correction = enlarge(missing, grid, factor);
        for (let i = 0; i < ink.length; i++) ink[i] += correction[i];
        ink = soften(ink, width);
    }
    return ink;
}

/** Light 3x3 average, that keeps the edges from getting jagged. */
function soften(values: Float32Array, width: number): Float32Array {
    const rows = values.slice(), result = values.slice();
    for (let i = 1; i < values.length - 1; i++) rows[i] = (values[i - 1] + 2 * values[i] + values[i + 1]) / 4;
    for (let i = width; i < values.length - width; i++) result[i] = (rows[i - width] + 2 * rows[i] + rows[i + width]) / 4;
    return result;
}

// --- Colours ---

function colorsBySize({ palette, first }: ColorMap): number[] {
    const sizes = palette.map(() => 0);
    first.forEach(label => { if (label >= 0) sizes[label]++; });
    return palette.map((_, k) => k).filter(k => sizes[k] > 0).sort((a, b) => sizes[b] - sizes[a]);
}

/** What each colour covers, larger areas first. `area` is null when the image has only one. */
function colorLayers(colors: ColorMap, excluded: string[]): { color: string; area: Float32Array | null }[] {
    const { palette, first, second, share } = colors;
    const all = colorsBySize(colors);
    const order = all.filter(label => !excluded.includes(toHex(palette[label])));
    if (all.length < 2) return order.map(label => ({ color: toHex(palette[label]), area: null }));

    const rank = palette.map((_, k) => order.indexOf(k));
    return order.map((label, position) => ({
        color: toHex(palette[label]),
        // It goes on under the colours drawn after it
        area: Float32Array.from(first, (a, i) => {
            const b = second[i];
            const isOver = (k: number) => k >= 0 && rank[k] > position;
            const own = (a === label ? share[i] : 0) + (b === label ? 1 - share[i] : 0);
            return own > 0 && isOver(a === label ? b : a) ? 1 : own;
        })
    }));
}

/** Pieces of the same ink differ a little in a photo. Gives them one colour and returns the colours left. */
function unifyColors(regions: Region[]): string[] {
    const found: string[] = [];
    const parse = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
    [...regions].sort((a, b) => b.size - a.size).forEach(region => {
        const color = parse(region.color);
        const match = found.find(other => Math.hypot(...parse(other).map((value, k) => value - color[k])) <= SAME_INK);
        if (match) region.color = match;
        else found.push(region.color);
    });
    return found;
}

const toHex = (color: number[]) => `#${color.map(value => Math.round(value).toString(16).padStart(2, '0')).join('')}`;

/** Colour of the half of the region with the most ink: the edges are mixed with paper. */
function averageColor(pixels: Int32Array, ink: Float32Array, { width }: Grid, factor: number, image: ImageData): string {
    const levels = Float32Array.from(pixels, i => ink[i]).sort();
    const median = levels[levels.length >> 1];
    const sum = [0, 0, 0];
    let count = 0;
    pixels.forEach(i => {
        if (ink[i] < median) return;
        const x = Math.floor((i % width) / factor) - MARGIN, y = Math.floor(Math.floor(i / width) / factor) - MARGIN;
        const pixel = (Math.max(0, Math.min(image.height - 1, y)) * image.width + Math.max(0, Math.min(image.width - 1, x))) * 4;
        for (let channel = 0; channel < 3; channel++) sum[channel] += image.data[pixel + channel];
        count++;
    });
    return toHex(sum.map(value => value / count));
}

// --- Regions ---

function collectRegions(
    field: Float32Array, grid: Grid, minSize: number,
    colorOf: (pixels: Int32Array) => string, regions: Region[]
) {
    const mask = Uint8Array.from(field, value => (value > 0.5 ? 1 : 0));
    removeSmallRegions(mask, grid, 1, minSize);
    removeSmallRegions(mask, grid, 0, minSize);
    const walk = outlineWalker(mask, field, grid);
    forEachRegion(mask, grid, 1, pixels => regions.push({ outlines: walk(pixels), color: colorOf(pixels), size: pixels.length }));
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
function outlineWalker(mask: Uint8Array, field: Float32Array, { width }: Grid) {
    /** Steps up, right, down and left. */
    const steps = [-width, 1, width, -1];
    /** One bit per side of each pixel. */
    const visited = new Uint8Array(mask.length);

    /** Where the ink drops to one half between an ink pixel and the paper pixel next to it. */
    const edgePoint = (pixel: number, side: number): Vec => {
        const inside = field[pixel] - 0.5, outside = 0.5 - field[pixel + steps[side]];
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

function toShape({ outlines, color }: Region, factor: number): Stroke {
    const fitted = outlines.map(outline =>
        // An enlarged image has steps several pixels wide along its edges
        fitOutline(outline, Math.max(1, Math.min(factor / 2, outline.length / SMALL_OUTLINE))));
    return {
        points: fitted.flatMap(({ points }) => points.map(({ x, y }) =>
            ({ x: x / factor - MARGIN, y: y / factor - MARGIN, time: 0, pressure: 0.5 }))),
        minWidth: 0,
        maxWidth: 0,
        penColor: color,
        color,
        outline: fitted.map(({ commands }) => commands).join('')
    };
}
