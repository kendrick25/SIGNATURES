/**
 * Turns the lines of an image into strokes of the sheet, by their centre line.
 *
 * 1. Ink map: how far each pixel is from the paper around it, cut with Otsu's threshold.
 * 2. Skeleton: the ink thinned to one pixel, plus the distance to the edge as local thickness.
 * 3. Graph: the skeleton split at crossings and joined again along the straightest way through.
 *
 * It suits signatures, handwriting and line drawings. Solid areas lose their corners.
 */
import { add, distance, dot, normalize, scale, subtract, type Vec } from '@/scripts/curve-fitting';
import type { Stroke } from '@/scripts/stroke-engine';

export interface TraceOptions {
    /** 0 keeps only the darkest ink, 100 also the faintest. */
    sensitivity: number;
    /** 0 keeps every speck, 100 only large marks. */
    cleanup: number;
}

export interface TraceResult {
    /** In image pixels, each with the average colour of its ink. */
    strokes: Stroke[];
    /** Some strokes were left out because the image had too many. */
    isTruncated: boolean;
}

interface TracePoint extends Vec {
    radius: number;
}

/** A stretch of skeleton. `nodes` are the junctions or tips at each end, -1 on a closed loop. */
interface Edge {
    path: number[];
    nodes: [number, number];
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
/** Holes up to this many pixels are gaps in the ink, not loops. */
const MAX_GAP_AREA = 12;
/** Turn, in radians, up to which two stretches at a crossing are the same stroke. */
const MAX_CROSSING_TURN = Math.PI * 0.4;
/** Pixels of path averaged at each point. Less would show the pixel steps of lines that are almost level. */
const SMOOTHING_SIGMA = 8;
const POINT_STEP = 3;
/** Thickness change, relative to the maximum, that counts as an even line. */
const EVEN_WIDTH = 0.08;

/** Neighbours in clockwise order, starting at the top. */
const RING: [number, number][] = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

export function traceImage(image: ImageData, options: TraceOptions): TraceResult {
    const grid = { width: image.width, height: image.height };
    const ink = inkMap(image);
    const mask = binarize(ink, options.sensitivity);
    clearBorder(mask, grid);
    removeSmallRegions(mask, grid, 1, Math.max(2, (options.cleanup / 2) ** 2));
    removeSmallRegions(mask, grid, 0, MAX_GAP_AREA);

    const radii = edgeDistances(mask, grid);
    const skeleton = thin(mask, grid);
    const paths = joinEdges(splitSkeleton(skeleton, grid, radii), grid, radii);

    const lengthOf = (path: TracePoint[]) => path.reduce((sum, p, i) => sum + (i ? distance(p, path[i - 1]) : p.radius), 0);
    const kept = paths.length > MAX_TRACED_STROKES
        ? paths.map(path => ({ path, length: lengthOf(path) }))
            .sort((a, b) => b.length - a.length).slice(0, MAX_TRACED_STROKES).map(({ path }) => path)
        : paths;
    return { strokes: kept.map(path => toStroke(path, image)), isTruncated: kept.length < paths.length };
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

function binarize(ink: Uint8Array, sensitivity: number): Uint8Array {
    const threshold = Math.min(250, Math.max(MIN_INK_DIFFERENCE, otsuThreshold(ink) * 2 ** ((50 - sensitivity) / 25)));
    const mask = new Uint8Array(ink.length);
    for (let i = 0; i < ink.length; i++) if (ink[i] > threshold) mask[i] = 1;
    return mask;
}

/** Level that best separates two groups in the histogram. */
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
        const gap = sumBelow / below - (sum - sumBelow) / above;
        const variance = below * above * gap * gap;
        if (variance > best) { best = variance; threshold = v; }
    }
    return threshold;
}

/** The later steps look at the neighbours of every ink pixel without checking the limits. */
function clearBorder(mask: Uint8Array, { width, height }: Grid) {
    mask.fill(0, 0, width);
    mask.fill(0, (height - 1) * width);
    for (let y = 0; y < height; y++) mask[y * width] = mask[(y + 1) * width - 1] = 0;
}

/** Flips the connected regions of `value` smaller than `minArea`. Expects a border without ink. */
function removeSmallRegions(mask: Uint8Array, { width, height }: Grid, value: 0 | 1, minArea: number) {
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
        if (size < minArea && (value === 1 || isEnclosed)) for (let i = 0; i < size; i++) mask[region[i]] = 1 - value;
    }
}

// --- Skeleton ---

/** Exact distance from each ink pixel to the nearest paper pixel (Felzenszwalb and Huttenlocher, 2012). */
function edgeDistances(mask: Uint8Array, { width, height }: Grid): Float32Array {
    const far = 1e9;
    const squared = Float64Array.from(mask, value => (value ? far : 0));
    const longest = Math.max(width, height);
    const line = new Float64Array(longest), result = new Float64Array(longest);
    const centers = new Int32Array(longest), limits = new Float64Array(longest + 1);

    const transform = (offset: number, stride: number, length: number) => {
        let hasInk = false;
        for (let i = 0; i < length; i++) {
            line[i] = squared[offset + i * stride];
            if (line[i] > 0) hasInk = true;
        }
        if (!hasInk) return;
        let k = 0;
        centers[0] = 0;
        limits[0] = -Infinity;
        limits[1] = Infinity;
        for (let q = 1; q < length; q++) {
            let cross: number;
            do {
                const p = centers[k];
                cross = (line[q] + q * q - line[p] - p * p) / (2 * (q - p));
            } while (cross <= limits[k] && --k >= 0);
            k++;
            centers[k] = q;
            limits[k] = cross;
            limits[k + 1] = Infinity;
        }
        k = 0;
        for (let q = 0; q < length; q++) {
            while (limits[k + 1] < q) k++;
            result[q] = (q - centers[k]) ** 2 + line[centers[k]];
        }
        for (let i = 0; i < length; i++) squared[offset + i * stride] = result[i];
    };

    for (let x = 0; x < width; x++) transform(x, width, height);
    for (let y = 0; y < height; y++) transform(y * width, 1, width);
    return Float32Array.from(squared, Math.sqrt);
}

/** For each of the 256 neighbourhoods, whether each half step of Zhang-Suen removes the pixel (bits 1 and 2). */
const THINNING_TABLE = Uint8Array.from({ length: 256 }, (_, code) => {
    const ring = RING.map((_, k) => (code >> k) & 1);
    const count = ring.reduce((sum, value) => sum + value, 0);
    const rises = ring.filter((value, k) => !value && ring[(k + 1) % 8]).length;
    if (count < 2 || count > 6 || rises !== 1) return 0;
    const [n, , e, , s, , w] = ring;
    return (!(n && e && s) && !(e && s && w) ? 1 : 0) | (!(n && e && w) && !(n && s && w) ? 2 : 0);
});

/** Neighbourhoods that stay connected without the pixel, tips aside. */
const REDUNDANT_TABLE = Uint8Array.from({ length: 256 }, (_, code) => {
    const ring = RING.map((_, k) => (code >> k) & 1);
    const groups = [0, 2, 4, 6].filter(k => !ring[k] && (ring[k + 1] || ring[(k + 2) % 8])).length;
    return groups === 1 && ring.reduce((sum, value) => sum + value, 0) > 1 ? 1 : 0;
});

/** Zhang-Suen thinning, followed by a pass that removes the staircase corners it leaves. */
function thin(mask: Uint8Array, { width }: Grid): Uint8Array {
    const result = mask.slice();
    const offsets = RING.map(([dx, dy]) => dy * width + dx);
    const codeOf = (i: number) => {
        let code = 0;
        for (let k = 0; k < 8; k++) code |= result[i + offsets[k]] << k;
        return code;
    };

    const pixels = new Int32Array(result.length), removed = new Int32Array(result.length);
    let count = 0;
    for (let i = 0; i < result.length; i++) if (result[i]) pixels[count++] = i;

    for (let hasChanged = true; hasChanged;) {
        hasChanged = false;
        for (let phase = 1; phase <= 2; phase++) {
            // Decided all at once, so that both sides wear down evenly
            let kept = 0, gone = 0;
            for (let p = 0; p < count; p++) {
                const i = pixels[p];
                if (THINNING_TABLE[codeOf(i)] & phase) removed[gone++] = i;
                else pixels[kept++] = i;
            }
            for (let p = 0; p < gone; p++) result[removed[p]] = 0;
            count = kept;
            if (gone > 0) hasChanged = true;
        }
    }

    for (let p = 0; p < count; p++) if (REDUNDANT_TABLE[codeOf(pixels[p])]) result[pixels[p]] = 0;
    return result;
}

// --- Graph ---

interface SkeletonGraph {
    edges: Edge[];
    nodes: Vec[];
}

function splitSkeleton(skeleton: Uint8Array, { width }: Grid, radii: Float32Array): SkeletonGraph {
    const offsets = RING.map(([dx, dy]) => dy * width + dx);
    const neighbours = (i: number) => offsets.map(offset => i + offset).filter(n => skeleton[n]);
    const pixels: number[] = [];
    for (let i = 0; i < skeleton.length; i++) if (skeleton[i]) pixels.push(i);

    // Touching junction pixels are a single node
    const nodeOf = new Map<number, number>();
    const members: number[][] = [];
    const isNode = new Set(pixels.filter(i => neighbours(i).length !== 2));
    isNode.forEach(first => {
        if (nodeOf.has(first)) return;
        const group = [first];
        nodeOf.set(first, members.length);
        for (const pixel of group) {
            neighbours(pixel).forEach(n => {
                if (!isNode.has(n) || nodeOf.has(n)) return;
                nodeOf.set(n, members.length);
                group.push(n);
            });
        }
        members.push(group);
    });

    const edges: Edge[] = [];
    const visited = new Set<number>();
    const walk = (from: number, first: number): Edge => {
        const path = [from];
        let previous = from, current = first;
        while (!nodeOf.has(current) && !visited.has(current)) {
            visited.add(current);
            path.push(current);
            const next = neighbours(current).find(n => n !== previous && !(visited.has(n) && !nodeOf.has(n)));
            if (next === undefined) break;
            previous = current;
            current = next;
        }
        if (nodeOf.has(current)) path.push(current);
        return { path, nodes: [nodeOf.get(from) ?? -1, nodeOf.get(current) ?? -1] };
    };
    members.forEach(group => group.forEach(pixel => neighbours(pixel).forEach(n => {
        if (!nodeOf.has(n) && !visited.has(n)) edges.push(walk(pixel, n));
    })));
    pixels.forEach(pixel => {
        if (nodeOf.has(pixel) || visited.has(pixel)) return;
        visited.add(pixel);
        const { path } = walk(pixel, neighbours(pixel)[0]);
        edges.push({ path: [...path, pixel], nodes: [-1, -1] });
    });
    // Dots, and lines two pixels long, are nodes without edges
    const linked = new Set(edges.flatMap(edge => edge.nodes));
    members.forEach((group, node) => {
        if (!linked.has(node)) edges.push({ path: group, nodes: [-1, -1] });
    });

    return simplifyGraph({ edges, nodes: members.map(group => centroid(group.map(i => toVec(i, width)))) }, members, radii);
}

/** Removes the whiskers that thinning leaves on thick lines and merges the two halves of each crossing. */
function simplifyGraph({ edges, nodes }: SkeletonGraph, members: number[][], radii: Float32Array): SkeletonGraph {
    const radiusOf = (node: number) => Math.max(...members[node].map(i => radii[i]));
    const degree = (list: Edge[]) => {
        const counts = new Array<number>(nodes.length).fill(0);
        list.forEach(edge => edge.nodes.forEach(node => { if (node >= 0) counts[node]++; }));
        return counts;
    };

    const degrees = degree(edges);
    const pruned = edges.filter(({ path, nodes: [a, b] }) => {
        if (a < 0 || b < 0 || (degrees[a] === 1) === (degrees[b] === 1)) return true;
        return path.length > radiusOf(degrees[a] === 1 ? b : a) * 1.5 + 2;
    });

    const counts = degree(pruned);
    const parent = nodes.map((_, i) => i);
    const find = (node: number): number => (parent[node] === node ? node : (parent[node] = find(parent[node])));
    const kept = pruned.filter(({ path, nodes: [a, b] }) => {
        if (a < 0 || b < 0 || counts[a] < 3 || counts[b] < 3) return true;
        if (path.length > Math.max(radiusOf(a), radiusOf(b)) * 1.6 + 1) return true;
        // A loop that starts and ends here is ink of its own, unless it is this small
        parent[find(a)] = find(b);
        return false;
    });

    const groups = new Map<number, Vec[]>();
    nodes.forEach((node, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), node]));
    return {
        edges: kept.map(({ path, nodes: [a, b] }) => ({ path, nodes: [a < 0 ? a : find(a), b < 0 ? b : find(b)] })),
        nodes: nodes.map((node, i) => centroid(groups.get(i) ?? [node]))
    };
}

/** Follows each stroke through its crossings and returns whole paths. */
function joinEdges({ edges, nodes }: SkeletonGraph, { width }: Grid, radii: Float32Array): TracePoint[][] {
    const pointsOf = edges.map(edge => edge.path.map(i => ({ ...toVec(i, width), radius: radii[i] })));

    // An edge end is `edge * 2` at its start and `edge * 2 + 1` at its finish
    const endsAt = nodes.map((): number[] => []);
    edges.forEach((edge, i) => edge.nodes.forEach((node, side) => { if (node >= 0) endsAt[node].push(i * 2 + side); }));
    const headingOf = (end: number) => {
        const points = pointsOf[end >> 1];
        const node = nodes[edges[end >> 1].nodes[end & 1]];
        const ordered = end & 1 ? [...points].reverse() : points;
        const reach = Math.min(ordered.length - 1, Math.round(ordered[0].radius * 2.5 + 4));
        return normalize(subtract(ordered[reach], node));
    };

    const partner = new Map<number, number>();
    endsAt.forEach(ends => {
        if (ends.length < 2) return;
        const headings = ends.map(headingOf);
        const pairs = ends.flatMap((_, a) => ends.slice(a + 1).map((_, k) => {
            const b = a + 1 + k;
            const turn = Math.acos(Math.max(-1, Math.min(1, -dot(headings[a], headings[b]))));
            return { a, b, turn };
        })).sort((p, q) => p.turn - q.turn);
        pairs.forEach(({ a, b, turn }) => {
            if (partner.has(ends[a]) || partner.has(ends[b])) return;
            if (ends.length > 2 && turn > MAX_CROSSING_TURN) return;
            partner.set(ends[a], ends[b]);
            partner.set(ends[b], ends[a]);
        });
    });

    const used = new Set<number>();
    const follow = (firstEnd: number): TracePoint[] => {
        const path: TracePoint[] = [];
        let end: number | undefined = firstEnd;
        while (end !== undefined && !used.has(end >> 1)) {
            const index: number = end >> 1;
            used.add(index);
            const points = end & 1 ? [...pointsOf[index]].reverse() : pointsOf[index];
            const from = edges[index].nodes[end & 1], to = edges[index].nodes[1 - (end & 1)];
            const anchor = (node: number, near: TracePoint) => ({ ...nodes[node], radius: near.radius });
            if (from >= 0 && path.length === 0) path.push(anchor(from, points[0]));
            path.push(...(from >= 0 ? points.slice(1) : points));
            if (to >= 0) path[path.length - 1] = anchor(to, points[points.length - 1]);
            end = partner.get(end ^ 1);
        }
        return path;
    };

    const paths: TracePoint[][] = [];
    // Loose ends first; what is left afterwards are closed loops
    edges.forEach((_, i) => [i * 2, i * 2 + 1].forEach(end => {
        if (!used.has(i) && !partner.has(end)) paths.push(follow(end));
    }));
    edges.forEach((_, i) => { if (!used.has(i)) paths.push(follow(i * 2)); });
    return paths.map(smoothPath);
}

const toVec = (i: number, width: number): Vec => ({ x: i % width, y: Math.floor(i / width) });
const centroid = (points: Vec[]) => scale(points.reduce(add, { x: 0, y: 0 }), 1 / points.length);

/** Gaussian-weighted quadratic regression, which does not shrink the curves. Keeps the ends, and one point every few pixels. */
function smoothPath(path: TracePoint[]): TracePoint[] {
    if (path.length < 3) return path;
    const last = path.length - 1;
    const isClosed = distance(path[0], path[last]) < 1.5 && path.length > 8;
    const at = (i: number) => (isClosed ? path[(i + last) % last] : path[i]);

    const smoothed = path.map((point, i) => {
        const reach = SMOOTHING_SIGMA * 3;
        const span = isClosed ? Math.min(reach, last) : Math.min(reach, i, last - i);
        if (span === 0) return point;

        let s0 = 0, s2 = 0, s4 = 0;
        for (let k = -span; k <= span; k++) {
            const w = Math.exp(-0.5 * (k / SMOOTHING_SIGMA) ** 2);
            s0 += w; s2 += w * k * k; s4 += w * k ** 4;
        }
        const det = s0 * s4 - s2 * s2;
        const result = { x: 0, y: 0, radius: 0 };
        for (let k = -span; k <= span; k++) {
            const w = Math.exp(-0.5 * (k / SMOOTHING_SIGMA) ** 2);
            const p = at(i + k);
            const share = w * (s4 - s2 * k * k) / det;
            result.x += share * p.x;
            result.y += share * p.y;
            result.radius += (w / s0) * p.radius;
        }
        return result;
    });

    const count = Math.max(2, Math.round(last / POINT_STEP));
    return Array.from({ length: count + 1 }, (_, i) => smoothed[Math.round((i / count) * last)]);
}

// --- Strokes ---

function toStroke(path: TracePoint[], image: ImageData): Stroke {
    // The distance runs between pixel centres, a quarter of a pixel into the paper on average
    const widths = path.map(p => Math.max(1, p.radius * 2 - 0.5));
    let minWidth = Math.min(...widths), maxWidth = Math.max(...widths);
    if (maxWidth - minWidth < maxWidth * EVEN_WIDTH) minWidth = maxWidth = (minWidth + maxWidth) / 2;
    const range = maxWidth - minWidth;
    const color = averageColor(path, image);

    return {
        points: path.map((p, i) => ({
            x: p.x + 0.5, y: p.y + 0.5, time: 0, pressure: 0.5,
            weight: range > 0 ? (widths[i] - minWidth) / range : 0.5
        })),
        minWidth, maxWidth,
        penColor: color, color,
        strokeType: 'marker' // The only profile without taper that keeps the thickness changes
    };
}

function averageColor(path: Vec[], { data, width }: ImageData): string {
    const sum = [0, 0, 0];
    path.forEach(p => {
        const i = (Math.round(p.y) * width + Math.round(p.x)) * 4;
        sum.forEach((_, channel) => { sum[channel] += data[i + channel]; });
    });
    return `#${sum.map(value => Math.round(value / path.length).toString(16).padStart(2, '0')).join('')}`;
}
