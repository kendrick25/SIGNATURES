/**
 * Turns the outline of a shape, given point by point, into few straight lines and Bézier curves.
 *
 * Follows Peter Selinger's Potrace (2003): the polygon with the fewest sides that stays next to
 * the outline, its vertices moved to where the sides really cross, and each vertex kept as a
 * corner or rounded into a curve depending on how much it stands out.
 */
import { add, distance, dot, normalize, scale, subtract, type Vec } from '@/scripts/curve-fitting';

/** Closed outline. Each letter of `commands` (M, L, C, Z) takes 1, 1, 3 or 0 of the points. */
export interface FittedOutline {
    commands: string;
    points: Vec[];
}

/** Points of the outline that one side of the polygon covers. `to` may go past the end and wrap around. */
interface Side {
    from: number;
    to: number;
}

interface Line {
    point: Vec;
    direction: Vec;
}

/** Pixels that a side may stray from the outline. */
const TOLERANCE = 0.6;
/** Pixels that a vertex may move to become a clean crossing. */
const MAX_VERTEX_SHIFT = 4;
/** A side shorter than this, between two much longer ones, is the blur of a corner. */
const MAX_CHAMFER = 8;
/** Pixels next to a corner that are left out when fitting its sides. */
const CORNER_BLUR = 2;
/** Pixels that a vertex stands out from its neighbours when it is a corner. */
const CORNER_HEIGHT = 4;
/** In small lettering corners stand out less, but turn more than any curve of that size: 60 degrees. */
const SHARP_TURN = Math.PI / 3;
const MIN_SHARP_HEIGHT = 1;

/** `unit` is the size of a pixel for all the limits above. An enlarged image needs a larger one, or its steps would show. */
export function fitOutline(outline: Vec[], unit = 1): FittedOutline {
    const fitted = fitInPixels(outline.map(p => scale(p, 1 / unit)));
    return { ...fitted, points: fitted.points.map(p => scale(p, unit)) };
}

function fitInPixels(points: Vec[]): FittedOutline {
    const sides = points.length < 8 ? [] : dropChamfers(points, bestPolygon(points));
    if (sides.length < 3) return toPolygon(points);
    return roundVertices(sides.map((side, i) => vertexBetween(points, sides[(i + sides.length - 1) % sides.length], side)));
}

const toPolygon = (points: Vec[]): FittedOutline =>
    ({ commands: `M${'L'.repeat(points.length - 1)}Z`, points: points.map(({ x, y }) => ({ x, y })) });

const cross = (a: Vec, b: Vec) => a.x * b.y - a.y * b.x;

/** Fewest sides, and among those the ones closest to the outline. */
function bestPolygon(points: Vec[]): Side[] {
    const count = points.length;
    // The polygon always has a vertex at the start, so it had better be a corner
    const center = scale(points.reduce(add, { x: 0, y: 0 }), 1 / count);
    let start = 0;
    points.forEach((p, i) => { if (distance(p, center) > distance(points[start], center)) start = i; });
    const at = (i: number) => points[(start + i) % count];

    const reach = new Int32Array(count + 1);
    reach[count] = count;
    for (let i = count - 1; i >= 0; i--) reach[i] = Math.min(count, reach[i + 1], furthestStraight(at, i, count));

    const sums = runningSums(at, count);
    const sides = new Int32Array(count + 1), costs = new Float64Array(count + 1), previous = new Int32Array(count + 1);
    for (let j = 1, first = 0; j <= count; j++) {
        while (reach[first] < j) first++;
        sides[j] = count + 1;
        for (let i = first; i < j; i++) {
            const total = sides[i] + 1;
            if (total > sides[j]) continue;
            const cost = costs[i] + straightness(sums, at(i), at(j), i, j);
            if (total === sides[j] && cost >= costs[j]) continue;
            sides[j] = total;
            costs[j] = cost;
            previous[j] = i;
        }
    }

    const result: Side[] = [];
    for (let j = count; j > 0; j = previous[j]) result.unshift({ from: start + previous[j], to: start + j });
    return result;
}

/** Last point that a straight line from `i` reaches while passing close to all those in between. */
function furthestStraight(at: (i: number) => Vec, i: number, count: number): number {
    const origin = at(i);
    const limit = Math.min(count, i + (count >> 1));
    let left: Vec | null = null, right: Vec | null = null;
    let reached = Math.min(count, i + 1);
    for (let j = i + 1; j <= limit; j++) {
        const v = subtract(at(j), origin);
        const length = Math.sqrt(dot(v, v));
        if (left && right) {
            const isInside = cross(right, v) >= 0 && cross(v, left) >= 0;
            if (cross(right, left) < 0) break;
            if (isInside) reached = j;
        } else reached = j;
        if (length <= TOLERANCE) continue;

        // Directions that pass within the tolerance of this point
        const sin = TOLERANCE / length, cos = Math.sqrt(1 - sin * sin);
        const low = { x: v.x * cos + v.y * sin, y: v.y * cos - v.x * sin };
        const high = { x: v.x * cos - v.y * sin, y: v.y * cos + v.x * sin };
        if (!left || !right) {
            left = high;
            right = low;
            continue;
        }
        if (dot(v, add(normalize(left), normalize(right))) < 0) break; // The outline turns back
        if (cross(right, low) > 0) right = low;
        if (cross(left, high) < 0) left = high;
    }
    return reached;
}

/** Running totals of x, y, xx, xy and yy, to measure any stretch at once. */
function runningSums(at: (i: number) => Vec, count: number): Float64Array {
    const origin = at(0);
    const sums = new Float64Array((count + 2) * 5);
    for (let i = 0; i <= count; i++) {
        const { x, y } = subtract(at(i), origin);
        [x, y, x * x, x * y, y * y].forEach((value, k) => { sums[(i + 1) * 5 + k] = sums[i * 5 + k] + value; });
    }
    return sums;
}

/** Typical distance between the side and the outline, times the length of the side. */
function straightness(sums: Float64Array, from: Vec, to: Vec, i: number, j: number): number {
    const total = (k: number) => sums[(j + 1) * 5 + k] - sums[i * 5 + k];
    const count = j - i + 1;
    const meanX = total(0) / count, meanY = total(1) / count;
    const xx = total(2) / count - meanX * meanX, xy = total(3) / count - meanX * meanY, yy = total(4) / count - meanY * meanY;
    const dx = to.x - from.x, dy = to.y - from.y;
    // Spread across the side. The offset of the mean is left out: the vertices are moved later
    return Math.sqrt(Math.max(0, xx * dy * dy - 2 * xy * dx * dy + yy * dx * dx));
}

/** Blur cuts the corners. Removes those tiny sides so that their neighbours meet again. */
function dropChamfers(points: Vec[], sides: Side[]): Side[] {
    const at = (i: number) => points[i % points.length];
    const lengthOf = (side: Side) => distance(at(side.from), at(side.to));
    const kept = [...sides];
    for (let i = 0; i < kept.length && kept.length > 3; i++) {
        const before = kept[(i + kept.length - 1) % kept.length], side = kept[i], after = kept[(i + 1) % kept.length];
        const length = lengthOf(side);
        if (length > MAX_CHAMFER || Math.min(lengthOf(before), lengthOf(after)) < length * 2.5) continue;
        const crossing = intersect(fitLine(points, before), fitLine(points, after));
        const middle = scale(add(at(side.from), at(side.to)), 0.5);
        if (crossing && distance(crossing, middle) <= length / 2 + MAX_VERTEX_SHIFT) kept.splice(i, 1);
    }
    return kept;
}

/** Line closest to a stretch of the outline, by total least squares. */
function fitLine(points: Vec[], { from, to }: Side): Line {
    const trim = Math.min(CORNER_BLUR, Math.floor((to - from) / 5));
    const first = from + trim, count = to - trim - first + 1;
    const at = (i: number) => points[(first + i) % points.length];

    let center = { x: 0, y: 0 };
    for (let i = 0; i < count; i++) center = add(center, at(i));
    center = scale(center, 1 / count);
    let xx = 0, xy = 0, yy = 0;
    for (let i = 0; i < count; i++) {
        const { x, y } = subtract(at(i), center);
        xx += x * x; xy += x * y; yy += y * y;
    }
    const angle = Math.atan2(2 * xy, xx - yy) / 2;
    return { point: center, direction: { x: Math.cos(angle), y: Math.sin(angle) } };
}

function intersect(a: Line, b: Line): Vec | null {
    const sine = cross(a.direction, b.direction);
    if (Math.abs(sine) < 0.15) return null; // Almost parallel: the crossing could be anywhere
    return add(a.point, scale(a.direction, cross(subtract(b.point, a.point), b.direction) / sine));
}

function vertexBetween(points: Vec[], before: Side, after: Side): Vec {
    const a = fitLine(points, before), b = fitLine(points, after);
    const end = points[before.to % points.length], start = points[after.from % points.length];
    const corner = scale(add(end, start), 0.5);
    const crossing = intersect(a, b);
    if (crossing && distance(crossing, corner) <= distance(end, start) / 2 + MAX_VERTEX_SHIFT) return crossing;
    const onto = ({ point, direction }: Line) => add(point, scale(direction, dot(subtract(corner, point), direction)));
    return scale(add(onto(a), onto(b)), 0.5);
}

/** Curves run from the middle of one side to the middle of the next, so they join without a kink. */
function roundVertices(vertices: Vec[]): FittedOutline {
    const count = vertices.length;
    const heights: number[] = [];
    const isCorner = vertices.map((vertex, i) => {
        const before = vertices[(i + count - 1) % count], after = vertices[(i + 1) % count];
        const arriving = subtract(vertex, before), leaving = subtract(after, vertex);
        const height = Math.abs(cross(arriving, leaving)) / (distance(before, after) || 1);
        const turn = Math.abs(Math.atan2(cross(arriving, leaving), dot(arriving, leaving)));
        heights.push(height);
        return height >= CORNER_HEIGHT || (turn > SHARP_TURN && height > MIN_SHARP_HEIGHT);
    });
    const first = Math.max(0, isCorner.indexOf(true));
    const middle = (i: number) => scale(add(vertices[i % count], vertices[(i + 1) % count]), 0.5);

    let commands = 'M';
    const points = [isCorner[first] ? vertices[first] : middle(first + count - 1)];
    for (let k = 0; k < count; k++) {
        const i = (first + k) % count, next = (i + 1) % count;
        const vertex = vertices[i];
        if (isCorner[i]) {
            if (k > 0) { commands += 'L'; points.push(vertex); }
            if (!isCorner[next]) { commands += 'L'; points.push(middle(i)); }
            continue;
        }
        const pull = Math.max(0.55, (1 - 1 / Math.max(1, heights[i])) / 0.75);
        const towards = (from: Vec) => add(from, scale(subtract(vertex, from), pull));
        const from = middle(i + count - 1), to = middle(i);
        commands += 'C';
        points.push(towards(from), towards(to), to);
    }
    return { commands: `${commands}Z`, points };
}
