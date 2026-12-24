/** Least-squares cubic Bézier fitting (Philip J. Schneider, Graphics Gems, 1990). */

export interface Vec {
    x: number;
    y: number;
}

/** Control point 1, control point 2 and end point. The start is the end of the previous segment. */
export type CubicSegment = [Vec, Vec, Vec];
type Cubic = [Vec, Vec, Vec, Vec];

const REPARAMETRIZE_PASSES = 4;

export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
export const subtract = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;
export const distance = (a: Vec, b: Vec) => {
    // Not Math.hypot: it is several times slower, and this runs thousands of times per frame
    const dx = a.x - b.x, dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
};
export const normalize = (a: Vec): Vec => {
    const length = Math.hypot(a.x, a.y);
    return length > 0 ? { x: a.x / length, y: a.y / length } : { x: 0, y: 0 };
};

/** Fewest cubic segments that stay within `tolerance` of every point. */
export function fitCubics(points: Vec[], tolerance: number): CubicSegment[] {
    const unique = points.filter((p, i) => i === 0 || distance(p, points[i - 1]) > 1e-6);
    if (unique.length < 2) return [];

    const last = unique.length - 1;
    const segments: CubicSegment[] = [];
    fitRange(
        unique, 0, last,
        normalize(subtract(unique[1], unique[0])),
        normalize(subtract(unique[last - 1], unique[last])),
        tolerance * tolerance, segments
    );
    return segments;
}

function fitRange(
    points: Vec[], first: number, last: number,
    startTangent: Vec, endTangent: Vec,
    maxSquaredError: number, out: CubicSegment[]
) {
    if (last - first === 1) {
        const third = distance(points[first], points[last]) / 3;
        out.push([
            add(points[first], scale(startTangent, third)),
            add(points[last], scale(endTangent, third)),
            points[last]
        ]);
        return;
    }

    let params = chordLengthParams(points, first, last);
    let worst = { error: Infinity, index: first + 1 };

    for (let pass = 0; pass <= REPARAMETRIZE_PASSES; pass++) {
        const cubic = generateCubic(points, first, last, params, startTangent, endTangent);
        worst = findWorstPoint(points, first, last, cubic, params);
        if (worst.error <= maxSquaredError) {
            out.push([cubic[1], cubic[2], cubic[3]]);
            return;
        }
        // Far off: moving the parameters cannot close the gap, so split right away
        if (worst.error > maxSquaredError * 64) break;
        params = params.map((u, i) => refineParam(cubic, points[first + i], u));
    }

    const split = worst.index;
    const tangent = normalize(subtract(points[split - 1], points[split + 1]));
    fitRange(points, first, split, startTangent, tangent, maxSquaredError, out);
    fitRange(points, split, last, scale(tangent, -1), endTangent, maxSquaredError, out);
}

function chordLengthParams(points: Vec[], first: number, last: number): number[] {
    const params = [0];
    for (let i = first + 1; i <= last; i++) {
        params.push(params[params.length - 1] + distance(points[i], points[i - 1]));
    }
    const total = params[params.length - 1] || 1;
    return params.map(u => u / total);
}

function generateCubic(
    points: Vec[], first: number, last: number,
    params: number[], startTangent: Vec, endTangent: Vec
): Cubic {
    const start = points[first], end = points[last];
    let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;

    params.forEach((u, i) => {
        const v = 1 - u;
        const b1 = 3 * u * v * v, b2 = 3 * u * u * v;
        const a1 = scale(startTangent, b1), a2 = scale(endTangent, b2);
        const onEnds = add(scale(start, v * v * v + b1), scale(end, b2 + u * u * u));
        const rest = subtract(points[first + i], onEnds);
        c00 += dot(a1, a1);
        c01 += dot(a1, a2);
        c11 += dot(a2, a2);
        x0 += dot(a1, rest);
        x1 += dot(a2, rest);
    });

    const chord = distance(start, end);
    const det = c00 * c11 - c01 * c01;
    let startLength = det ? (x0 * c11 - x1 * c01) / det : 0;
    let endLength = det ? (c00 * x1 - c01 * x0) / det : 0;

    let longest = 0;
    for (let i = first + 1; i <= last; i++) longest += distance(points[i], points[i - 1]);

    // Handles that point backwards or collapse would add a loop or a flat spot. With few points the
    // equations can also ask for huge ones: the curve touches every point and shoots off in between
    if (Math.min(startLength, endLength) < chord * 1e-3 || Math.max(startLength, endLength) > longest) {
        startLength = endLength = chord / 3;
    }

    return [start, add(start, scale(startTangent, startLength)), add(end, scale(endTangent, endLength)), end];
}

function findWorstPoint(points: Vec[], first: number, last: number, cubic: Cubic, params: number[]) {
    let error = 0, index = (first + last) >> 1;
    for (let i = first + 1; i < last; i++) {
        const gap = subtract(cubicAt(cubic, params[i - first]), points[i]);
        const squared = dot(gap, gap);
        if (squared > error) {
            error = squared;
            index = i;
        }
    }
    return { error, index };
}

/** One Newton-Raphson step towards the parameter of the curve point closest to `point`. */
function refineParam(cubic: Cubic, point: Vec, u: number): number {
    const v = 1 - u;
    const [p0, p1, p2, p3] = cubic;
    const d1 = subtract(p1, p0), d2 = subtract(p2, p1), d3 = subtract(p3, p2);
    const gap = subtract(cubicAt(cubic, u), point);
    const first = add(add(scale(d1, 3 * v * v), scale(d2, 6 * v * u)), scale(d3, 3 * u * u));
    const second = add(scale(subtract(d2, d1), 6 * v), scale(subtract(d3, d2), 6 * u));
    const slope = dot(first, first) + dot(gap, second);
    if (Math.abs(slope) < 1e-12) return u;
    return Math.max(0, Math.min(1, u - dot(gap, first) / slope));
}

export function cubicAt([p0, p1, p2, p3]: Cubic, t: number): Vec {
    const u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    return {
        x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
        y: a * p0.y + b * p1.y + c * p2.y + d * p3.y
    };
}
