/**
 * Keeps both canvases at the exact resolution of the screen.
 *
 * One canvas pixel is one screen pixel at any zoom and display scale. The browser never
 * stretches or shrinks the bitmap, which is what turned diagonals into stairs. To make that
 * affordable, the canvases cover only the part of the sheet that is in view.
 */
import { CANVAS_MARGIN, State, canvas, container, ctx, sctx, selectionCanvas, signaturePad, workspace } from '@/scripts/state';
import { buildStrokeShape, inkOf, paintStroke, traceShape, type Stroke } from '@/scripts/stroke-engine';

/** A sheet point p lands on the canvas pixel p * scale + offset. */
const view = { scale: 1, x: 0, y: 0 };

/** Shapes survive zooming and panning. Edits replace the stroke objects, so none goes stale. */
const paths = new WeakMap<Stroke, Path2D>();

/** Fits the canvases to the visible part of the sheet and its margin. Clears them. */
export function syncSheetView() {
    if (!canvas || !container || !workspace || container.clientWidth === 0) return;

    const pixelRatio = window.devicePixelRatio || 1;
    const zoom = parseFloat(State.workspaceScale.toFixed(4)); // As in the container's transform
    const sheet = container.getBoundingClientRect();
    const port = workspace.getBoundingClientRect();
    const margin = CANVAS_MARGIN * zoom;

    // Edges on whole screen pixels
    const left = Math.floor(Math.max(port.left, sheet.left - margin) * pixelRatio);
    const top = Math.floor(Math.max(port.top, sheet.top - margin) * pixelRatio);
    const right = Math.ceil(Math.min(port.right, sheet.left + container.clientWidth * zoom + margin) * pixelRatio);
    const bottom = Math.ceil(Math.min(port.bottom, sheet.top + container.clientHeight * zoom + margin) * pixelRatio);
    const width = Math.max(1, right - left), height = Math.max(1, bottom - top);

    view.scale = zoom * pixelRatio;
    view.x = sheet.left * pixelRatio - left;
    view.y = sheet.top * pixelRatio - top;

    [canvas, selectionCanvas].forEach(layer => {
        if (!layer) return;
        if (layer.width !== width) layer.width = width;
        if (layer.height !== height) layer.height = height;
        layer.style.width = `${width}px`;
        layer.style.height = `${height}px`;
        // Undoes the zoom of the container. Layout positions would round to whole pixels
        layer.style.transformOrigin = '0 0';
        layer.style.transform =
            `translate(${-view.x / view.scale}px, ${-view.y / view.scale}px) scale(${1 / view.scale})`;
    });
    [ctx, sctx].forEach(clearLayer);
}

export function clearLayer(context: CanvasRenderingContext2D | null) {
    if (!context) return;
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    context.restore();
}

/** From here on the context draws in sheet units. */
export const useSheetUnits = (context: CanvasRenderingContext2D) =>
    context.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);

export function clipToSheet(context: CanvasRenderingContext2D) {
    if (!State.viewClipOutOfBounds) return;
    context.beginPath();
    context.rect(0, 0, container.clientWidth, container.clientHeight);
    context.clip();
}

/** The shape of a stroke, in sheet units. */
function pathOf(stroke: Stroke): Path2D {
    let path = paths.get(stroke);
    if (!path) {
        path = new Path2D();
        traceShape(path, buildStrokeShape(stroke));
        paths.set(stroke, path);
    }
    return path;
}

/** Whether a sheet point falls on the ink. Images have none. */
export function isOnInk(stroke: Stroke, x: number, y: number): boolean {
    if (!ctx || stroke.image) return false;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const isInside = ctx.isPointInPath(pathOf(stroke), x, y, 'nonzero');
    ctx.restore();
    return isInside;
}

/** Draws the edge of a shape with the context's current line. */
export const strokeOutline = (context: CanvasRenderingContext2D, stroke: Stroke) => context.stroke(pathOf(stroke));

/** Repaints the finished strokes, or `strokes` while they are being dragged. */
export function paintSheet(strokes = signaturePad?.toData() as unknown as Stroke[] | undefined) {
    if (!ctx || !strokes) return;
    clearLayer(ctx);
    ctx.save();
    useSheetUnits(ctx);
    clipToSheet(ctx);
    strokes.forEach(stroke => {
        if (stroke.image) {
            paintStroke(ctx, stroke);
            return;
        }
        ctx.fillStyle = inkOf(stroke);
        ctx.fill(pathOf(stroke), 'nonzero');
    });
    ctx.restore();
}
