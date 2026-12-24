/** Pointer capture and live drawing. Replaces signature_pad's own sampling and brush. */
import type SignaturePad from 'signature_pad';
import { State, sctx } from '@/scripts/state';
import { clipToSheet, useSheetUnits } from '@/scripts/sheet-view';
import { buildStrokeShape, fillShape, inkOf, refineStroke, type Contour, type Stroke, type StrokePoint } from '@/scripts/stroke-engine';

/** Screen pixels between stored samples. */
const MIN_SAMPLE_DISTANCE = 0.5;

/** Refined points that are smoothed again on every frame while drawing. Older ones no longer change. */
const LIVE_TAIL = 240;

interface LiveStroke extends Stroke {
    hasPressure?: boolean;
}

interface SignatureEvent {
    event: MouseEvent | TouchEvent | PointerEvent;
    x: number;
    y: number;
    pressure: number;
}

interface DirtyArea { x: number; y: number; width: number; height: number }

let frame = 0;
let dirtyArea: DirtyArea | null = null;
/** Start of the stroke being drawn, already refined. The tail begins earlier, so that both overlap. */
let settled: { stroke?: LiveStroke; points: StrokePoint[]; tailStart: number } = { points: [], tailStart: 0 };

export function installStrokeInput(pad: SignaturePad) {
    const internals = pad as any;

    const capture = (sample: SignatureEvent) => {
        const stroke: LiveStroke | undefined = internals._data[internals._data.length - 1];
        if (!internals._drawingStroke || !stroke) return;

        pad.dispatchEvent(new CustomEvent('beforeUpdateStroke', { detail: sample }));
        expandSample(sample).forEach(({ x, y, pressure, time }) => {
            const { x: sheetX, y: sheetY } = internals._createPoint(x, y, pressure);
            const last = stroke.points[stroke.points.length - 1];
            const moved = last ? Math.hypot(sheetX - last.x, sheetY - last.y) * State.workspaceScale : Infinity;
            if (moved >= MIN_SAMPLE_DISTANCE) stroke.points.push({ x: sheetX, y: sheetY, pressure, time });
        });
        // Pens without a pressure sensor report a constant 0.5
        stroke.hasPressure ||= (sample.event as PointerEvent).pointerType === 'pen'
            && sample.pressure > 0 && sample.pressure !== 0.5;

        if (!frame) frame = requestAnimationFrame(() => { frame = 0; drawLiveStroke(stroke); });
        pad.dispatchEvent(new CustomEvent('afterUpdateStroke', { detail: sample }));
    };
    internals._strokeUpdate = capture;
    internals._strokeMoveUpdate = capture;

    // Registered before the app's own endStroke listener, which paints the refined points
    pad.addEventListener('endStroke', () => {
        cancelAnimationFrame(frame);
        frame = 0;
        dirtyArea = null;
        const stroke: LiveStroke | undefined = internals._data[internals._data.length - 1];
        if (stroke) stroke.points = refine(stroke, stroke.points);
    });
}

/** Browsers deliver one move per frame. The positions in between draw a much rounder curve. */
function expandSample({ event, x, y, pressure }: SignatureEvent) {
    const merged = 'getCoalescedEvents' in event ? event.getCoalescedEvents() : [];
    if (merged.length === 0) return [{ x, y, pressure, time: event.timeStamp }];
    return merged.map(e => ({ x: e.clientX, y: e.clientY, pressure: e.pressure, time: e.timeStamp }));
}

const refine = (stroke: LiveStroke, points: StrokePoint[]) => refineStroke(points, {
    strokeType: State.currentStrokeType,
    smoothing: State.smoothing,
    steadiness: State.steadiness,
    zoom: State.workspaceScale,
    hasPressure: stroke.hasPressure ?? false
});

/** Same result as refining the whole stroke, at a cost that does not grow with its length. */
function refineLive(stroke: LiveStroke): StrokePoint[] {
    if (settled.stroke !== stroke) settled = { stroke, points: [], tailStart: 0 };
    const { points, tailStart } = settled;
    const joinTime = points.length > 0 ? points[points.length - 1].time : -Infinity;
    const tail = refine(stroke, stroke.points.slice(tailStart));
    const fresh = tail.filter(p => p.time > joinTime);

    if (tail.length > LIVE_TAIL) {
        const overlapTime = tail[Math.floor(LIVE_TAIL / 3)].time;
        const settledTime = tail[Math.floor(LIVE_TAIL * 2 / 3)].time;
        settled = {
            stroke,
            points: points.concat(fresh.filter(p => p.time <= settledTime)),
            tailStart: Math.max(tailStart, stroke.points.findIndex(p => p.time >= overlapTime))
        };
    }
    return points.concat(fresh);
}

/** Draws on the selection layer, so the finished strokes below are not repainted every frame. */
function drawLiveStroke(stroke: LiveStroke) {
    if (!sctx) return;
    const shape = buildStrokeShape(
        { ...stroke, strokeType: State.currentStrokeType, points: refineLive(stroke) },
        { fitted: false }
    );

    sctx.save();
    useSheetUnits(sctx);
    if (dirtyArea) sctx.clearRect(dirtyArea.x, dirtyArea.y, dirtyArea.width, dirtyArea.height);
    clipToSheet(sctx);
    fillShape(sctx, shape, inkOf(stroke));
    sctx.restore();
    dirtyArea = boundsOf(shape);
}

function boundsOf(shape: Contour[]): DirtyArea | null {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    shape.forEach(({ start, segments }) => [start, ...segments.flat()].forEach(p => {
        minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }));
    if (minX === Infinity) return null;
    const pad = 2 / State.workspaceScale;
    return { x: minX - pad, y: minY - pad, width: maxX - minX + pad * 2, height: maxY - minY + pad * 2 };
}
