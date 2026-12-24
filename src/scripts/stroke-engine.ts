/**
 * Stroke engine: turns pointer samples into a filled vector shape.
 *
 * 1. `refineStroke` cleans the samples once, when the stroke ends: even spacing, less hand
 *    tremor, kept corners, and a `weight` (0 thin, 1 thick) per point.
 * 2. `buildStrokeShape` turns those points into closed Bézier contours.
 *
 * Screen, preview, PNG and SVG all draw the same contours.
 */
import { add, cubicAt, distance, dot, fitCubics, normalize, scale, subtract, type CubicSegment, type Vec } from '@/scripts/curve-fitting';
import { imageItemToSvg, paintImageItem } from '@/scripts/sheet-image';

export interface StrokePoint extends Vec {
    time: number;
    pressure: number;
    weight?: number;
}

export interface Stroke {
    points: StrokePoint[];
    minWidth: number;
    maxWidth: number;
    penColor?: string;
    color?: string;
    strokeType?: string;
    /** Key of the picture, on the items that are an imported image. See `sheet-image.ts`. */
    image?: string;
    /** Path commands (M, L, C, Z), on the items that are a filled shape. `points` holds their coordinates in order. */
    outline?: string;
}

export interface Contour {
    start: Vec;
    segments: (CubicSegment | [Vec])[];
}

/** Uniform scale followed by a translation, from sheet units to the target. */
export interface Placement {
    scale: number;
    x: number;
    y: number;
}

interface RefineOptions {
    strokeType: string;
    /** 0 keeps the raw path, 1 is the smoothest. */
    smoothing: number;
    /** 0 keeps every wobble of the hand, 1 removes the widest ones. */
    steadiness: number;
    /** Sheet zoom. The hand moves in screen pixels, so tremor and speed are measured in them. */
    zoom: number;
    /** The samples come from a pen that reports pressure. */
    hasPressure: boolean;
}

interface StrokeProfile {
    /** Share of the smoothing slider this tool applies. */
    smoothing: number;
    /** Thickness left at both tips, and taper length in multiples of the maximum width. */
    taper: { tip: number; length: number } | null;
}

const PROFILES: Record<string, StrokeProfile> = {
    fine: { smoothing: 0.8, taper: null },
    marker: { smoothing: 1, taper: null },
    pen: { smoothing: 0.9, taper: { tip: 0.55, length: 3 } },
    natural: { smoothing: 1, taper: { tip: 0.35, length: 5 } },
    brush: { smoothing: 1.2, taper: { tip: 0.08, length: 8 } }
};
const profileOf = (type?: string) => PROFILES[type ?? 'natural'] ?? PROFILES.natural;

// Screen pixels
const SAMPLE_STEP = 2;
const MAX_SMOOTHING_RADIUS = 10;
/** Milliseconds of movement averaged at full smoothing. Fast strokes have few, widely spaced samples. */
const MAX_SMOOTHING_TIME = 25;
const MAX_RADIUS_GROWTH = 2.5;
/** Wobble this wide counts as tremor at full steadiness. Anything wider is part of the drawing. */
const MAX_TREMOR = 2.5;
/** The hand trembles in time, so its waves are as long as the pointer is fast. */
const TREMOR_TIME = 60;
const MIN_TREMOR_RADIUS = 14;
const MAX_TREMOR_RADIUS = 45;
/** Radii tried against tremor, as shares of the longest one. */
const TREMOR_STEPS = [0.4, 0.63, 1];
const MAX_RADIUS_SLOPE = 0.5;
const MAX_BEND_SHARE = 0.08;
/** Samples on each side that tell how much the path bends. */
const BEND_SPAN = 4;
/** Samples per smoothing radius. More only cost time. */
const RADIUS_SAMPLES = 5;
const SPEED_WINDOW = 6;
const SPEED_RADIUS = 12;
const CORNER_REACH = 6;
/** Pixels per millisecond at which the ink is halfway between thick and thin. */
const HALF_WEIGHT_SPEED = 0.6;

const CORNER_ANGLE = Math.PI * 0.42;
/** How far smoothing must pull a corner, in smoothing radii, to tell it from a tight loop with tremor. */
const CORNER_PULL = 0.2;
/** Distance between fitted curve and samples, as a share of the sample spacing. */
const FIT_TOLERANCE = 0.02;
/** A piece that keeps turning tighter than the nib folds over itself, so it is cut this often. */
const MAX_TIGHT_TURN = Math.PI / 3;
/** An edge may cut a corner inside the nib's own circle, not further. */
const FOLD_SLACK = 1.05;
/** Handle length that makes a cubic follow a quarter of a circle. */
const QUARTER_ARC = 0.5523;

// --- Refinement ---

export function refineStroke(raw: StrokePoint[], options: RefineOptions): StrokePoint[] {
    const zoom = Math.max(0.1, options.zoom);
    const unit = 1 / zoom;
    const samples = resample(raw, SAMPLE_STEP * unit);
    if (samples.length < 3) {
        return samples.map(p => ({ ...p, weight: 0.5 }));
    }

    const lengths = arcLengths(samples);
    const speeds = speedsAlong(samples, lengths, zoom);
    const strength = options.smoothing * profileOf(options.strokeType).smoothing;
    const slowRadius = strength * MAX_SMOOTHING_RADIUS;
    const radii = speeds.map(speed =>
        Math.min(slowRadius * MAX_RADIUS_GROWTH, Math.max(slowRadius, speed * strength * MAX_SMOOTHING_TIME)) * unit
    );
    const reaches = speeds.map(speed =>
        Math.min(MAX_TREMOR_RADIUS, Math.max(MIN_TREMOR_RADIUS, speed * TREMOR_TIME)) * unit
    );
    const smoothed = smoothPath(samples, lengths, {
        radii, reaches,
        tremor: options.steadiness * MAX_TREMOR * unit,
        bendShare: options.steadiness ** 2 * MAX_BEND_SHARE,
        cornerReach: CORNER_REACH * unit
    });
    const weights = inkWeights(samples, speeds, options.hasPressure);

    return smoothed.map((p, i) => ({
        x: p.x, y: p.y,
        time: samples[i].time, pressure: samples[i].pressure,
        weight: weights[i]
    }));
}

/** Points at a fixed distance along a centripetal Catmull-Rom spline through the samples. */
function resample(raw: StrokePoint[], step: number): StrokePoint[] {
    const points = raw.filter((p, i) => i === 0 || distance(p, raw[i - 1]) > 1e-3);
    if (points.length < 2) return points;

    const result = [{ ...points[0] }];
    let previous = points[0];
    let sinceLast = 0;

    for (let i = 0; i < points.length - 1; i++) {
        const from = points[i], to = points[i + 1];
        const [c1, c2] = splineHandles(points[i - 1] ?? from, from, to, points[i + 2] ?? to);
        const steps = Math.max(1, Math.ceil(distance(from, to) / (step / 4)));

        for (let k = 1; k <= steps; k++) {
            const t = k / steps;
            const at = cubicAt([from, c1, c2, to], t);
            const current = {
                ...at,
                time: from.time + (to.time - from.time) * t,
                pressure: from.pressure + (to.pressure - from.pressure) * t
            };
            sinceLast += distance(previous, current);
            previous = current;
            if (sinceLast >= step) {
                result.push(current);
                sinceLast = 0;
            }
        }
    }

    // The stroke must end where the pointer did
    if (sinceLast > 0) {
        if (sinceLast < step / 2 && result.length > 1) result.pop();
        result.push({ ...points[points.length - 1] });
    }
    return result;
}

function splineHandles(p0: Vec, p1: Vec, p2: Vec, p3: Vec): [Vec, Vec] {
    const d1 = Math.sqrt(distance(p0, p1)), d2 = Math.sqrt(distance(p1, p2)), d3 = Math.sqrt(distance(p2, p3));
    const handle = (outer: Vec, near: Vec, far: Vec, a: number): Vec => {
        if (a < 1e-6) return add(near, scale(subtract(far, near), 1 / 3));
        const k = 3 * a * (a + d2);
        const own = 2 * a * a + 3 * a * d2 + d2 * d2;
        return {
            x: (a * a * far.x - d2 * d2 * outer.x + own * near.x) / k,
            y: (a * a * far.y - d2 * d2 * outer.y + own * near.y) / k
        };
    };
    return [handle(p0, p1, p2, d1), handle(p3, p2, p1, d3)];
}

function arcLengths(points: Vec[]): number[] {
    const lengths = [0];
    for (let i = 1; i < points.length; i++) {
        lengths.push(lengths[i - 1] + distance(points[i], points[i - 1]));
    }
    return lengths;
}

interface SmoothingPlan {
    /** Smoothing radius at each point. 0 leaves the path as it is. */
    radii: number[];
    /** Longest radius that may be used against tremor at each point. */
    reaches: number[];
    /** How far a point may move to undo tremor. */
    tremor: number;
    /** The same limit as a share of the bend's radius: tight bends are more likely drawn than trembled. */
    bendShare: number;
    cornerReach: number;
}

/** Smooths each stretch between corners on its own, so sharp turns stay sharp. */
function smoothPath(points: Vec[], lengths: number[], plan: SmoothingPlan): Vec[] {
    const { radii, tremor, cornerReach } = plan;
    const result: Vec[] = points.map(p => ({ x: p.x, y: p.y }));
    if (radii[0] === 0 && tremor === 0) return result;

    const last = points.length - 1;
    // Corners are told from curves with some smoothing, even when none was asked for
    const probe = radii.map(radius => Math.max(radius, cornerReach));
    smoothStretch(points, lengths, 0, last, probe, result);
    const corners = findCorners(points, lengths, cornerReach)
        .filter(i => distance(points[i], result[i]) > probe[i] * CORNER_PULL);

    const cuts = [0, ...corners, last];
    for (let i = 0; i < cuts.length - 1; i++) {
        const steady = tremor > 0 ? steadyRadii(points, lengths, cuts[i], cuts[i + 1], plan) : radii;
        smoothStretch(points, lengths, cuts[i], cuts[i + 1], steady, result);
    }
    return result;
}

/**
 * Widens the smoothing wherever that only moves the path by the size of a tremor. On a straight
 * or wide curve that is a long way. A small loop would change by more, so it keeps its radius.
 */
function steadyRadii(points: Vec[], lengths: number[], first: number, last: number, plan: SmoothingPlan): number[] {
    const { radii, reaches, tremor, bendShare } = plan;
    const steady = radii.slice();
    if (last - first < 3) return steady;

    const base: Vec[] = points.slice();
    smoothStretch(points, lengths, first, last, radii, base);
    const limits = bendRadii(base, lengths).map(bend => Math.min(tremor, bend * bendShare));
    const settled = points.map(() => false);
    const wider: Vec[] = points.slice();

    for (const share of TREMOR_STEPS) {
        const attempt = radii.map((radius, i) => Math.max(radius, reaches[i] * share));
        smoothStretch(points, lengths, first, last, attempt, wider);
        const isDrawing = wider.map((p, i) => distance(p, base[i]) > limits[i]);
        for (let i = first; i <= last; i++) {
            for (let j = i; !settled[i] && j >= first && lengths[i] - lengths[j] <= attempt[i]; j--) settled[i] = isDrawing[j];
            for (let j = i; !settled[i] && j <= last && lengths[j] - lengths[i] <= attempt[i]; j++) settled[i] = isDrawing[j];
            if (!settled[i]) steady[i] = attempt[i];
        }
    }

    // A sudden change of radius would leave a kink
    for (let i = first + 1; i <= last; i++) {
        steady[i] = Math.min(steady[i], steady[i - 1] + (lengths[i] - lengths[i - 1]) * MAX_RADIUS_SLOPE);
    }
    for (let i = last - 1; i >= first; i--) {
        steady[i] = Math.min(steady[i], steady[i + 1] + (lengths[i + 1] - lengths[i]) * MAX_RADIUS_SLOPE);
    }
    return steady;
}

/** Radius of the circle that follows the path at each point. */
function bendRadii(points: Vec[], lengths: number[]): number[] {
    const last = points.length - 1;
    return points.map((_, i) => {
        const from = Math.max(0, i - BEND_SPAN), to = Math.min(last, i + BEND_SPAN);
        const turn = turnBetween(points[from], points[i], points[to]);
        return (lengths[to] - lengths[from]) / 2 / Math.max(turn, 1e-6);
    });
}

function turnBetween(before: Vec, at: Vec, after: Vec): number {
    const a = subtract(at, before), b = subtract(after, at);
    return Math.abs(Math.atan2(a.x * b.y - a.y * b.x, dot(a, b)));
}

/** A corner keeps its angle when looked at closely. A curve does not. */
function findCorners(points: Vec[], lengths: number[], reach: number): number[] {
    const span = Math.max(2, Math.round(reach / (lengths[lengths.length - 1] / (points.length - 1))));
    const turn = (i: number, k: number) => turnBetween(points[i - k], points[i], points[i + k]);

    const corners: number[] = [];
    let best = -1, bestTurn = 0;
    for (let i = span; i < points.length - span; i++) {
        const wide = turn(i, span);
        const isCorner = wide > CORNER_ANGLE && turn(i, span >> 1) > wide * 0.8;
        if (isCorner && wide > bestTurn) {
            best = i;
            bestTurn = wide;
        }
        if (best >= 0 && i - best >= span) {
            corners.push(best);
            best = -1;
            bestTurn = 0;
        }
    }
    if (best >= 0) corners.push(best);
    return corners;
}

/** Gaussian-weighted quadratic regression: removes tremor without shrinking loops. */
function smoothStretch(points: Vec[], lengths: number[], first: number, last: number, radii: number[], out: Vec[]) {
    if (last - first < 3) return;
    const spacing = (lengths[last] - lengths[first]) / (last - first);

    for (let i = first; i <= last; i++) {
        const radius = radii[i];
        if (radius === 0) {
            out[i] = { x: points[i].x, y: points[i].y };
            continue;
        }
        const step = Math.max(1, Math.floor(radius / spacing / RADIUS_SAMPLES));
        let from = i;
        while (from - step >= first && lengths[i] - lengths[from - step] <= radius * 3) from -= step;
        let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0;
        let x0 = 0, x1 = 0, x2 = 0, y0 = 0, y1 = 0, y2 = 0;

        for (let j = from; j <= last; j += step) {
            const u = (lengths[j] - lengths[i]) / radius;
            if (u > 3) break;
            const w = Math.exp(-0.5 * u * u);
            const wu = w * u, wuu = wu * u;
            const dx = points[j].x - points[i].x, dy = points[j].y - points[i].y;
            s0 += w; s1 += wu; s2 += wuu; s3 += wuu * u; s4 += wuu * u * u;
            x0 += w * dx; x1 += wu * dx; x2 += wuu * dx;
            y0 += w * dy; y1 += wu * dy; y2 += wuu * dy;
        }

        // Constant term of the 3x3 normal equations, by Cramer's rule
        const m0 = s2 * s4 - s3 * s3, m1 = s2 * s3 - s1 * s4, m2 = s1 * s3 - s2 * s2;
        const det = s0 * m0 + s1 * m1 + s2 * m2;
        if (Math.abs(det) < 1e-9) continue;
        out[i] = {
            x: points[i].x + (x0 * m0 + x1 * m1 + x2 * m2) / det,
            y: points[i].y + (y0 * m0 + y1 * m1 + y2 * m2) / det
        };
    }

    // Both ends stay where the hand put them, and the shift fades out along the stretch
    const startGap = subtract(points[first], out[first]), endGap = subtract(points[last], out[last]);
    for (let i = first; i <= last; i++) {
        const nearStart = Math.exp(-(lengths[i] - lengths[first]) / radii[first]);
        const nearEnd = Math.exp(-(lengths[last] - lengths[i]) / radii[last]);
        out[i] = add(out[i], add(scale(startGap, nearStart), scale(endGap, nearEnd)));
    }
    out[first] = { x: points[first].x, y: points[first].y };
    out[last] = { x: points[last].x, y: points[last].y };
}

/** Screen pixels per millisecond at each point, without the jumps between single samples. */
function speedsAlong(points: StrokePoint[], lengths: number[], zoom: number): number[] {
    const reach = SPEED_WINDOW / zoom;
    let from = 0, to = 0;
    const speeds = points.map((_, i) => {
        while (lengths[i] - lengths[from] > reach) from++;
        while (to < points.length - 1 && lengths[to] - lengths[i] < reach) to++;
        const elapsed = Math.max(1, points[to].time - points[from].time);
        return (lengths[to] - lengths[from]) * zoom / elapsed;
    });

    const radius = SPEED_RADIUS / zoom;
    let start = 0;
    return speeds.map((_, i) => {
        while (lengths[i] - lengths[start] > radius * 3) start++;
        let sum = 0, total = 0;
        for (let j = start; j < speeds.length; j++) {
            const u = (lengths[j] - lengths[i]) / radius;
            if (u > 3) break;
            const w = Math.exp(-0.5 * u * u);
            sum += w * speeds[j];
            total += w;
        }
        return sum / total;
    });
}

/** Slow or firm strokes leave more ink. */
const inkWeights = (points: StrokePoint[], speeds: number[], hasPressure: boolean) => points.map((point, i) => {
    const bySpeed = 1 / (1 + Math.pow(speeds[i] / HALF_WEIGHT_SPEED, 1.5));
    return hasPressure ? 0.8 * Math.pow(point.pressure, 0.7) + 0.2 * bySpeed : bySpeed;
});

// --- Shape ---

/** Closed contours, all with the same winding, to be filled together with the nonzero rule. */
export function buildStrokeShape(stroke: Stroke, { fitted = true } = {}): Contour[] {
    if (stroke.outline) return readOutline(stroke.outline, stroke.points);
    const points = stroke.points.filter((p, i, all) => i === 0 || distance(p, all[i - 1]) > 1e-6);
    if (points.length === 0) return [];
    if (points.length === 1) return [circle(points[0], stroke.maxWidth / 2)];

    const lengths = arcLengths(points);
    const total = lengths[lengths.length - 1];
    const spacing = total / (points.length - 1);
    const halfWidths = points.map((p, i) => thicknessAt(stroke, p, lengths[i], total) / 2);
    const tolerance = fitted ? spacing * FIT_TOLERANCE : 0;

    const cuts = [0, ...findTightTurns(points, halfWidths, spacing), points.length - 1];
    return cuts.slice(1).flatMap((end, i) =>
        outline(points.slice(cuts[i], end + 1), halfWidths.slice(cuts[i], end + 1), tolerance)
    );
}

function readOutline(commands: string, points: Vec[]): Contour[] {
    const contours: Contour[] = [];
    let next = 0;
    for (const command of commands) {
        if (command === 'M') contours.push({ start: points[next++], segments: [] });
        else if (command === 'L') contours[contours.length - 1].segments.push([points[next++]]);
        else if (command === 'C') contours[contours.length - 1].segments.push([points[next++], points[next++], points[next++]]);
    }
    return contours;
}

function thicknessAt(stroke: Stroke, point: StrokePoint, position: number, total: number): number {
    const { minWidth, maxWidth } = stroke;
    const width = minWidth + (maxWidth - minWidth) * (point.weight ?? 0.5);
    const { taper } = profileOf(stroke.strokeType);
    if (!taper || minWidth === maxWidth) return width;

    // Short strokes taper less: a nib that grew faster than it moves would not leave a clean edge
    const fullReach = taper.length * maxWidth;
    const reach = Math.min(fullReach, total * 0.4);
    const depth = (1 - taper.tip) * (reach / fullReach);
    const progress = Math.min(1, Math.min(position, total - position) / reach);
    return width * (1 - depth * (1 - Math.sin(progress * Math.PI / 2)));
}

/** Points where the path turns tighter than the nib. Cutting there gives a round join. */
function findTightTurns(points: Vec[], halfWidths: number[], spacing: number): number[] {
    const turns = points.map((p, i) => {
        if (i === 0 || i === points.length - 1) return 0;
        const a = subtract(p, points[i - 1]), b = subtract(points[i + 1], p);
        return Math.abs(Math.atan2(a.x * b.y - a.y * b.x, dot(a, b)));
    });

    const cuts: number[] = [];
    let turned = 0;
    for (let i = 1; i < points.length - 1; i++) {
        turned += turns[i];
        if (turns[i] * halfWidths[i] < spacing) continue;
        const reach = Math.max(1, Math.round(halfWidths[i] / spacing / 2));
        const nearby = turns.slice(Math.max(0, i - reach), i + reach + 1);
        const lastCut = cuts[cuts.length - 1] ?? -Infinity;
        const isSharpest = turns[i] >= Math.max(...nearby) && i - lastCut >= reach;
        if (isSharpest || turned > MAX_TIGHT_TURN) {
            cuts.push(i);
            turned = 0;
        }
    }
    return cuts;
}

/** One contour, or several when the path folds back so much that a single edge would leave the ink. */
function outline(points: Vec[], halfWidths: number[], tolerance: number): Contour[] {
    const last = points.length - 1;
    const tangents = points.map((_, i) => normalize(subtract(points[Math.min(last, i + 1)], points[Math.max(0, i - 1)])));
    const normals = tangents.map(t => ({ x: -t.y, y: t.x }));
    const leftSide = offsetSide(points, normals, tangents, halfWidths, 1);
    const rightSide = offsetSide(points, normals, tangents, halfWidths, -1);

    const fold = findFold(points, halfWidths, leftSide) ?? findFold(points, halfWidths, rightSide);
    if (fold !== undefined) {
        return [
            ...outline(points.slice(0, fold + 1), halfWidths.slice(0, fold + 1), tolerance),
            ...outline(points.slice(fold), halfWidths.slice(fold), tolerance)
        ];
    }

    const left = leftSide.map(e => e.at), right = rightSide.map(e => e.at).reverse();
    return [{
        start: left[0],
        segments: [
            ...trace(left, tolerance),
            ...halfCircle(points[last], normals[last], tangents[last], halfWidths[last]),
            ...trace(right, tolerance),
            ...halfCircle(points[0], scale(normals[0], -1), scale(tangents[0], -1), halfWidths[0])
        ]
    }];
}

interface EdgePoint {
    /** Point of the path this one was offset from. */
    index: number;
    at: Vec;
}

/** Where to cut a path whose edge, after dropping points, takes a shortcut outside the ink. */
function findFold(points: Vec[], halfWidths: number[], edge: EdgePoint[]): number | undefined {
    for (let i = 1; i < edge.length; i++) {
        const from = edge[i - 1], to = edge[i];
        if (to.index - from.index < 2) continue;
        const covers = (share: number) => {
            const p = add(from.at, scale(subtract(to.at, from.at), share));
            for (let j = from.index; j <= to.index; j++) {
                if (distance(p, points[j]) <= halfWidths[j] * FOLD_SLACK) return true;
            }
            return false;
        };
        const skipped = arcLengths(points.slice(from.index, to.index + 1)).pop() ?? 0;
        const nib = 2 * Math.max(halfWidths[from.index], halfWidths[to.index]);
        // A longer shortcut may stay in the ink and still cross to the other side, which thins the stroke
        if (skipped > nib || ![0.25, 0.5, 0.75].every(covers)) return (from.index + to.index) >> 1;
    }
    return undefined;
}

/** One edge of the stroke. Drops the points that run backwards inside a tight turn. */
function offsetSide(points: Vec[], normals: Vec[], tangents: Vec[], halfWidths: number[], side: 1 | -1): EdgePoint[] {
    const offset = (index: number): EdgePoint =>
        ({ index, at: add(points[index], scale(normals[index], side * halfWidths[index])) });
    const last = points.length - 1;
    const edge = [offset(0)];
    for (let i = 1; i < last; i++) {
        const next = offset(i);
        if (dot(subtract(next.at, edge[edge.length - 1].at), tangents[i]) > 0) edge.push(next);
    }
    const end = offset(last);
    while (edge.length > 1 && dot(subtract(end.at, edge[edge.length - 1].at), tangents[last]) <= 0) edge.pop();
    edge.push(end);
    return edge;
}

const trace = (points: Vec[], tolerance: number): Contour['segments'] =>
    tolerance > 0 ? fitCubics(points, tolerance) : points.slice(1).map(p => [p] as [Vec]);

/** Half a circle from `center + from * radius`, passing through `center + towards * radius`. */
function halfCircle(center: Vec, from: Vec, towards: Vec, radius: number): CubicSegment[] {
    const at = (a: number, b: number) => add(center, add(scale(from, a * radius), scale(towards, b * radius)));
    return [
        [at(1, QUARTER_ARC), at(QUARTER_ARC, 1), at(0, 1)],
        [at(-QUARTER_ARC, 1), at(-1, QUARTER_ARC), at(-1, 0)]
    ];
}

function circle(center: Vec, radius: number): Contour {
    const x = { x: 1, y: 0 }, y = { x: 0, y: 1 };
    return {
        start: add(center, scale(x, radius)),
        segments: [...halfCircle(center, x, y, radius), ...halfCircle(center, scale(x, -1), scale(y, -1), radius)]
    };
}

// --- Output ---

export const inkOf = (stroke: Stroke) => stroke.penColor || stroke.color || '#000000';

/** Adds the contours to a canvas context or a Path2D. */
export function traceShape(target: CanvasPath, contours: Contour[]) {
    contours.forEach(({ start, segments }) => {
        target.moveTo(start.x, start.y);
        segments.forEach(segment => {
            if (segment.length === 1) target.lineTo(segment[0].x, segment[0].y);
            else target.bezierCurveTo(segment[0].x, segment[0].y, segment[1].x, segment[1].y, segment[2].x, segment[2].y);
        });
        target.closePath();
    });
}

/** Fills the contours with the context's current transform. */
export function fillShape(ctx: CanvasRenderingContext2D, contours: Contour[], color: string) {
    ctx.beginPath();
    traceShape(ctx, contours);
    ctx.fillStyle = color;
    ctx.fill('nonzero');
}

export const paintStroke = (ctx: CanvasRenderingContext2D, stroke: Stroke) =>
    stroke.image ? paintImageItem(ctx, stroke) : fillShape(ctx, buildStrokeShape(stroke), inkOf(stroke));

/** Same shape as `paintStroke`, as an SVG `<path>`. */
export function strokeToSvg(stroke: Stroke, placement: Placement): string {
    if (stroke.image) return imageItemToSvg(stroke, placement);
    const contours = buildStrokeShape(stroke);
    if (contours.length === 0) return '';

    const format = (value: number) => String(Math.round(value * 100) / 100);
    const pair = (p: Vec) => `${format(p.x * placement.scale + placement.x)} ${format(p.y * placement.scale + placement.y)}`;
    const d = contours.map(({ start, segments }) =>
        `M${pair(start)}${segments.map(s => (s.length === 1 ? 'L' : 'C') + s.map(pair).join(' ')).join('')}Z`
    ).join('');
    return `<path d="${d}" ${svgFill(inkOf(stroke))}/>`;
}

/** Opacity goes in its own attribute: several vector editors do not read rgba(). */
function svgFill(color: string): string {
    const match = color.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\s*\)$/);
    if (!match) return `fill="${color === 'transparent' ? 'none' : color}"`;
    const hex = match.slice(1, 4).map(v => Number(v).toString(16).padStart(2, '0')).join('');
    return `fill="#${hex}"${match[4] === undefined ? '' : ` fill-opacity="${match[4]}"`}`;
}
