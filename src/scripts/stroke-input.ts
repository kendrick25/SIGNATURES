/** Pointer capture and live drawing. Replaces signature_pad's own sampling and brush. */
import type SignaturePad from 'signature_pad';
import { CANVAS_MARGIN, State, container, ratio, sctx } from '@/scripts/state';
import { buildStrokeShape, fillShape, inkOf, refineStroke, type Contour, type Stroke } from '@/scripts/stroke-engine';

/** Screen pixels between stored samples. */
const MIN_SAMPLE_DISTANCE = 0.5;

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
        if (stroke) stroke.points = refine(stroke);
    });
}

/** Browsers deliver one move per frame. The positions in between draw a much rounder curve. */
function expandSample({ event, x, y, pressure }: SignatureEvent) {
    const merged = 'getCoalescedEvents' in event ? event.getCoalescedEvents() : [];
    if (merged.length === 0) return [{ x, y, pressure, time: event.timeStamp }];
    return merged.map(e => ({ x: e.clientX, y: e.clientY, pressure: e.pressure, time: e.timeStamp }));
}

const refine = (stroke: LiveStroke) => refineStroke(stroke.points, {
    strokeType: State.currentStrokeType,
    smoothing: State.smoothing,
    zoom: State.workspaceScale,
    hasPressure: stroke.hasPressure ?? false
});

/** Draws on the selection layer, so the finished strokes below are not repainted every frame. */
function drawLiveStroke(stroke: LiveStroke) {
    if (!sctx) return;
    const shape = buildStrokeShape(
        { ...stroke, strokeType: State.currentStrokeType, points: refine(stroke) },
        { fitted: false }
    );

    sctx.save();
    sctx.setTransform(ratio, 0, 0, ratio, CANVAS_MARGIN * ratio, CANVAS_MARGIN * ratio);
    if (dirtyArea) sctx.clearRect(dirtyArea.x, dirtyArea.y, dirtyArea.width, dirtyArea.height);
    if (State.viewClipOutOfBounds) {
        sctx.beginPath();
        sctx.rect(0, 0, container.clientWidth, container.clientHeight);
        sctx.clip();
    }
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
    const pad = 2;
    return { x: minX - pad, y: minY - pad, width: maxX - minX + pad * 2, height: maxY - minY + pad * 2 };
}
