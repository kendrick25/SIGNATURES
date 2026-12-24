import {
    State, signaturePad, history, redoStack, setSelectedIndices, setRedoStack, setThickness, setLastColor,
    sctx, selectionCanvas, setStrokeType, setClipboardStrokes, canvas, container, colorLayer,
    setUniform, setSmoothing, setSteadiness,
    exportClipOutOfBounds,
    currentCanvasBorderStyle, currentCanvasBorderColor, borderOpacity
} from '@/scripts/state';
import { updateSelectedBounds, syncControlsWithSelection, updateTransformPanelState, updateSelectionInfo } from '@/scripts/ui_updates';
import { translate } from '@/scripts/data';
import { getExportLayout } from '@/scripts/export-layout';
import { clearLayer, paintSheet, useSheetUnits, strokeOutline } from '@/scripts/sheet-view';
import { buildStrokeShape, fillShape, paintStroke, strokeToSvg, type Stroke } from '@/scripts/stroke-engine';

export function updateHintVisibility(forceHide = false) {
    const hintEl = document.getElementById('canvasHint');
    if (!hintEl || !signaturePad) return;

    // Check both isEmpty() and data length for absolute certainty
    const hasStrokes = !signaturePad.isEmpty() || signaturePad.toData().length > 0;

    // Only show hint in draw mode and when truly empty
    const shouldShow = !forceHide && State.currentMode === 'draw' && !hasStrokes;

    if (shouldShow) {
        hintEl.style.display = 'block';
        hintEl.classList.remove('hidden');
    } else {
        hintEl.style.display = 'none';
        hintEl.classList.add('hidden');
    }
}

const HISTORY_GROUP_MS = 800;
let lastGroup: string | undefined;
let lastGroupTime = 0;

/**
 * Stores the current drawing in the history. Consecutive calls with the same `group`
 * (a slider being dragged, a button held down) count as a single step.
 */
export function saveState(group?: string) {
    const now = Date.now();
    const isSameGesture = !!group && group === lastGroup && now - lastGroupTime < HISTORY_GROUP_MS;
    lastGroup = group;
    lastGroupTime = now;
    if (isSameGesture) return;

    const data = JSON.parse(JSON.stringify(signaturePad.toData()));
    const selection = [...State.selectedStrokeIndices];
    history.push({ data, selection });
    setRedoStack([]);
    if (history.length > 50) history.shift();
    updateHistoryButtons();
}

/** Drawing shows no selection, so restoring one there would let hidden strokes be edited. */
function restoreSelection(selection: number[] = []) {
    setSelectedIndices(State.currentMode === 'draw' ? [] : selection);
}

export function undo() {
    lastGroup = undefined;
    if (history.length > 0) {
        const currentData = JSON.parse(JSON.stringify(signaturePad.toData()));
        const currentSelection = [...State.selectedStrokeIndices];
        redoStack.push({ data: currentData, selection: currentSelection });

        const lastState = history.pop()!;
        safeFromData(lastState.data);
        restoreSelection(lastState.selection);

        updateHintVisibility();

        updateSelectedBounds();
        drawSelectionHighlights();
        syncControlsWithSelection();
        updateTransformPanelState();
        updateHistoryButtons();
        updateStrokePreview();
        updateSelectionInfo();
    }
}

export function redo() {
    lastGroup = undefined;
    if (redoStack.length > 0) {
        const currentData = JSON.parse(JSON.stringify(signaturePad.toData()));
        const currentSelection = [...State.selectedStrokeIndices];
        history.push({ data: currentData, selection: currentSelection });

        const nextState = redoStack.pop()!;
        safeFromData(nextState.data);
        restoreSelection(nextState.selection);

        updateHintVisibility();
        updateSelectedBounds();
        drawSelectionHighlights();
        syncControlsWithSelection();
        updateTransformPanelState();
        updateHistoryButtons();
        updateStrokePreview();
        updateSelectionInfo();
    }
}

export function updateHistoryButtons() {
    const undoBtn = document.getElementById('undoBtn') as HTMLButtonElement;
    const redoBtn = document.getElementById('redoBtn') as HTMLButtonElement;
    if (undoBtn) undoBtn.disabled = history.length === 0;
    if (redoBtn) redoBtn.disabled = redoStack.length === 0;
}

export function updateThickness(newVal: string | number) {
    const parsed = typeof newVal === 'string' ? parseFloat(newVal) : newVal;
    const val = Number.isFinite(parsed) ? parsed : State.currentThickness;
    const finalVal = Math.max(0.1, Math.min(20, parseFloat(val.toFixed(1))));
    setThickness(finalVal);

    const thicknessValEl = document.getElementById('thicknessVal') as HTMLInputElement;
    const thicknessSliderEl = document.getElementById('thicknessSlider') as HTMLInputElement;
    if (thicknessValEl) thicknessValEl.value = finalVal.toString();
    if (thicknessSliderEl) thicknessSliderEl.value = finalVal.toString();

    const data = signaturePad.toData();
    if (State.selectedStrokeIndices.length > 0) {
        saveState('thickness');
        State.selectedStrokeIndices.forEach(index => {
            if (data[index]) {
                // Use the individual stroke as context to keep its relative variety
                const currentAvg = (data[index].maxWidth + data[index].minWidth) / 2;
                const scale = finalVal / (currentAvg || 1);

                data[index].minWidth *= scale;
                data[index].maxWidth *= scale;
            }
        });
        safeFromData(data);
        drawSelectionHighlights();
    } else {
        updateStrokeStyles();
    }
    updateStrokePreview();
}

function getThicknessRange(type: string, baseThickness: number) {
    if (State.isUniform) {
        return { min: baseThickness, max: baseThickness };
    }

    // Calibrated ranges to maintain a perfect 1.0 average perceived weight
    switch (type) {
        case 'marker':
            return { min: baseThickness * 0.9, max: baseThickness * 1.1 };
        case 'pen':
            return { min: baseThickness * 0.6, max: baseThickness * 1.4 };
        case 'brush':
            return { min: baseThickness * 0.2, max: baseThickness * 1.8 };
        case 'fine':
            return { min: baseThickness * 0.95, max: baseThickness * 1.05 };
        case 'natural':
        default:
            return { min: baseThickness * 0.5, max: baseThickness * 1.5 };
    }
}

export function safeFromData(data: any[]) {
    if (!signaturePad) return;

    const strokes = JSON.parse(JSON.stringify(data));
    signaturePad.clear(); // This is the patched clear that also cleans sctx and physical canvas

    // Hand the strokes to signature_pad without letting it paint them with its own brush
    const pad = signaturePad as any;
    pad._data = strokes;
    pad._isEmpty = strokes.length === 0;
    paintSheet();
}

export function updateStrokeStyles() {
    const widths = getThicknessRange(State.currentStrokeType, State.currentThickness);
    signaturePad.minWidth = widths.min;
    signaturePad.maxWidth = widths.max;
    updateStrokePreview();
}

export function updateUniform(checked: boolean) {
    setUniform(checked);
    if (State.selectedStrokeIndices.length > 0) {
        saveState();
        const data = signaturePad.toData();
        State.selectedStrokeIndices.forEach(index => {
            const s = data[index] as any;
            if (s && !s.image && !s.outline) {
                const base = (s.maxWidth + s.minWidth) / 2 || State.currentThickness;
                const widths = getThicknessRange(State.currentStrokeType, base);
                s.minWidth = widths.min;
                s.maxWidth = widths.max;
                s.isUniform = checked;
                // Preserve or update stroke type
                if (!s.strokeType) s.strokeType = State.currentStrokeType;
            }
        });
        safeFromData(data);
        drawSelectionHighlights();
    } else {
        updateStrokeStyles();
    }
}

export function updateSmoothing(val: number) {
    setSmoothing(val);
    const smoothingValEl = document.getElementById('smoothingVal');
    if (smoothingValEl) smoothingValEl.textContent = `${Math.round(val * 100)}%`;
    updateStrokeStyles();
}

export function updateSteadiness(val: number) {
    setSteadiness(val);
    const steadinessValEl = document.getElementById('steadinessVal');
    if (steadinessValEl) steadinessValEl.textContent = `${Math.round(val * 100)}%`;
}

export function applyStrokeType(type: string) {
    setStrokeType(type);
    if (State.selectedStrokeIndices.length > 0) {
        saveState();
        const data = signaturePad.toData();
        State.selectedStrokeIndices.forEach(index => {
            const s = data[index] as any;
            if (s && !s.image && !s.outline) {
                const base = (s.maxWidth + s.minWidth) / 2 || State.currentThickness;
                const widths = getThicknessRange(type, base);
                s.minWidth = widths.min;
                s.maxWidth = widths.max;
                s.strokeType = type;
            }
        });
        safeFromData(data);
        drawSelectionHighlights();
    } else {
        updateStrokeStyles();
    }
    updateStrokePreview();
}

export function hexToRgba(hex: string, alpha: number) {
    if (hex === 'transparent') return 'rgba(0, 0, 0, 0)';
    if (alpha >= 1) return hex;
    let r, g, b;
    if (hex.length === 4) {
        r = parseInt(hex[1] + hex[1], 16);
        g = parseInt(hex[2] + hex[2], 16);
        b = parseInt(hex[3] + hex[3], 16);
    } else if (hex.length === 7) {
        r = parseInt(hex.slice(1, 3), 16);
        g = parseInt(hex.slice(3, 5), 16);
        b = parseInt(hex.slice(5, 7), 16);
    } else {
        // Fallback for non-hex colors if any
        return hex;
    }
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Perceived brightness, from 0 to 1, of a `#rrggbb` or `rgb()` colour. */
export function getLuminance(color: string): number {
    const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color);
    const [r, g, b] = hex ? hex.slice(1).map(v => parseInt(v, 16)) : (color.match(/[\d.]+/g) ?? [0, 0, 0]).map(Number);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function applyAlpha(color: string, alpha: number) {
    if (!color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)') {
        return 'rgba(0, 0, 0, 0)';
    }
    if (color.startsWith('rgba')) {
        return color.replace(/[\d\.]+\)$/g, `${alpha})`);
    } else if (color.startsWith('#')) {
        return hexToRgba(color, alpha);
    } else if (color.startsWith('rgb')) {
        return color.replace('rgb', 'rgba').replace(')', `, ${alpha})`);
    }
    return color;
}

const DEFAULT_INK = { dark: '#ffffff', light: '#000000' };
let inkChosen = false;
export const markInkChosen = () => { inkChosen = true; };

/** Keeps the starting ink visible on the sheet of each theme, until a colour is chosen. */
export function syncDefaultInk() {
    if (inkChosen) return;
    const ink = document.body.classList.contains('light-mode') ? DEFAULT_INK.light : DEFAULT_INK.dark;
    setLastColor(ink);
    signaturePad.penColor = hexToRgba(ink, State.currentAlpha);
    document.querySelectorAll<HTMLElement>('#colorPicker .color-dot').forEach(dot => {
        dot.classList.toggle('active', dot.dataset.color?.toLowerCase() === ink);
    });
    updateStrokePreview();
}

export function applyColor(colorHex: string, historyGroup?: string) {
    if (!colorHex) return;
    setLastColor(colorHex);
    const finalColor = hexToRgba(colorHex, State.currentAlpha);
    signaturePad.penColor = finalColor;

    if (State.selectedStrokeIndices.length > 0) {
        saveState(historyGroup);
        const data = signaturePad.toData();
        State.selectedStrokeIndices.forEach(index => {
            if (data[index]) {
                data[index].penColor = finalColor;
            }
        });
        safeFromData(data);
    }

    updateSelectedBounds();
    drawSelectionHighlights();
    updateStrokePreview();
}

export function drawSelectionHighlights(customData: any = null) {
    if (!sctx || !selectionCanvas) return;

    clearLayer(sctx);

    const mode = State.currentMode;
    // While transforming, the box with the handles is enough
    if (State.selectedStrokeIndices.length === 0 || mode !== 'select') return;

    // Restore scale and offset for drawing highlights
    useSheetUnits(sctx);

    // Use customData if provided (for real-time transform preview)
    const data = customData || signaturePad.toData();
    sctx.lineCap = 'round';
    sctx.lineJoin = 'round';

    const zoomScale = State.workspaceScale;
    const haloColor = getComputedStyle(document.body).getPropertyValue('--accent-text');

    State.selectedStrokeIndices.forEach(idx => {
        const stroke = data[idx];
        if (!stroke || stroke.points.length === 0) return;

        if (stroke.image || stroke.outline) {
            sctx.strokeStyle = haloColor;
            sctx.lineWidth = 1.5 / zoomScale;
            if (stroke.outline) {
                strokeOutline(sctx, stroke);
                return;
            }
            sctx.beginPath();
            stroke.points.forEach((p: any) => sctx.lineTo(p.x, p.y));
            sctx.closePath();
            sctx.stroke();
            return;
        }

        sctx.beginPath();
        if (stroke.points.length === 1) {
            // A zero-length line with round caps draws the halo of a dot
            sctx.moveTo(stroke.points[0].x, stroke.points[0].y);
            sctx.lineTo(stroke.points[0].x, stroke.points[0].y);
        } else if (stroke.points.length > 2) {
            sctx.moveTo(stroke.points[0].x, stroke.points[0].y);
            for (let i = 1; i < stroke.points.length - 2; i++) {
                const xc = (stroke.points[i].x + stroke.points[i + 1].x) / 2;
                const yc = (stroke.points[i].y + stroke.points[i + 1].y) / 2;
                sctx.quadraticCurveTo(stroke.points[i].x, stroke.points[i].y, xc, yc);
            }
            sctx.quadraticCurveTo(
                stroke.points[stroke.points.length - 2].x,
                stroke.points[stroke.points.length - 2].y,
                stroke.points[stroke.points.length - 1].x,
                stroke.points[stroke.points.length - 1].y
            );
        } else {
            sctx.moveTo(stroke.points[0].x, stroke.points[0].y);
            sctx.lineTo(stroke.points[1].x, stroke.points[1].y);
        }

        // Outer Glow/Halo
        const haloWidth = stroke.maxWidth + (6 / zoomScale);
        sctx.strokeStyle = haloColor;
        sctx.globalAlpha = 0.45;
        sctx.lineWidth = haloWidth;
        sctx.lineCap = 'round';
        sctx.stroke();
        sctx.globalAlpha = 1;
    });
}

export function updateStrokePreview() {
    const previewCanvas = document.getElementById('strokePreviewCanvas') as HTMLCanvasElement;
    if (!previewCanvas || previewCanvas.offsetParent === null) return;
    const pctx = previewCanvas.getContext('2d');
    if (!pctx) return;

    const w = previewCanvas.clientWidth;
    const h = previewCanvas.clientHeight;
    const pixelRatio = window.devicePixelRatio || 1;
    previewCanvas.width = Math.round(w * pixelRatio);
    previewCanvas.height = Math.round(h * pixelRatio);
    pctx.scale(pixelRatio, pixelRatio);

    pctx.clearRect(0, 0, w, h);
    const color = hexToRgba(State.lastBaseColor, State.currentAlpha);
    const { min, max } = getThicknessRange(State.currentStrokeType, State.currentThickness);
    const steps = 60;
    const points = Array.from({ length: steps + 1 }, (_, i) => {
        const t = i / steps;
        return {
            x: w * (0.15 + 0.7 * t),
            y: h * (0.5 + 0.2 * Math.sin(t * Math.PI * 2)),
            time: 0,
            pressure: 0.5,
            // Thicker on the way down, as in handwriting
            weight: 0.5 + 0.4 * Math.cos(t * Math.PI * 2)
        };
    });
    const shape = buildStrokeShape({ points, minWidth: min, maxWidth: max, strokeType: State.currentStrokeType });
    fillShape(pctx, shape, color);
}

// --- Export & Toast Logic from original canvas.js ---

export type ToastTone = 'success' | 'info' | 'warning' | 'error';

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function showToast(message: string, tone: ToastTone = 'success') {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = message;
    toast.dataset.tone = tone;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 3000);
}

/** Renders the sheet. `maxSide` limits the output size, for previews. */
export function getExportCanvas(maxSide?: number): HTMLCanvasElement {
    if (!canvas || !container) return canvas || document.createElement('canvas');

    const {
        baseW, baseH, baseScale, renderScale, fitScale, shiftX, shiftY, baseMinX, baseMinY, radius,
        width: pixelWidth, height: pixelHeight
    } = getExportLayout(maxSide);
    const data = signaturePad.toData();

    // 4. Create & Prepare Canvas
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = pixelWidth;
    exportCanvas.height = pixelHeight;
    const ectx = exportCanvas.getContext("2d");
    if (!ectx) return canvas;

    ectx.imageSmoothingEnabled = true;
    ectx.imageSmoothingQuality = 'high';

    // 5. Background & Border (Strokes come after in temp pad)
    const bgColor = colorLayer?.style.backgroundColor || 'transparent';
    const isTransparent = !bgColor || bgColor === 'transparent' || bgColor.includes('rgba(0, 0, 0, 0)');

    if (!isTransparent) {
        ectx.fillStyle = bgColor;
        fillRoundedRect(ectx, 0, 0, pixelWidth, pixelHeight, radius * renderScale);
    }

    ectx.save();
    if (exportClipOutOfBounds) {
        ectx.beginPath();
        ectx.roundRect(
            shiftX * renderScale, shiftY * renderScale,
            baseW * fitScale * renderScale, baseH * fitScale * renderScale,
            (radius / baseScale) * fitScale * renderScale
        );
        ectx.clip();
    }

    // 6. Draw Strokes
    ectx.save();
    ectx.translate((shiftX - baseMinX * fitScale) * renderScale, (shiftY - baseMinY * fitScale) * renderScale);
    ectx.scale(fitScale * renderScale, fitScale * renderScale);
    data.forEach(stroke => paintStroke(ectx, stroke as Stroke));
    ectx.restore();

    // 7. Draw Borders
    ectx.restore();
    const borderWidthSlider = document.getElementById('borderWidthSlider') as HTMLInputElement;
    const borderWidth = parseFloat(borderWidthSlider?.value || "0");
    const bStyle = currentCanvasBorderStyle;
    
    if (borderWidth > 0 && bStyle !== 'none') {
        const sw = borderWidth * baseScale * renderScale;
        const inset = sw / 2;
        ectx.lineWidth = sw;
        ectx.strokeStyle = applyAlpha(currentCanvasBorderColor, borderOpacity);

        const dashSlider = document.getElementById('borderDashSlider') as HTMLInputElement;
        const dash = parseFloat(dashSlider?.value || '4') * baseScale * renderScale;
        
        if (bStyle === 'dashed') ectx.setLineDash([dash, dash]);
        else if (bStyle === 'dotted') {
            ectx.setLineDash([Math.max(1, sw/2), dash]);
            ectx.lineCap = 'round';
        }
        const offset = State.borderOffset * baseScale * renderScale;
        strokeRoundedRect(ectx, inset + offset, inset + offset, 
            pixelWidth - sw - (offset * 2), pixelHeight - sw - (offset * 2), 
            Math.max(0, radius * renderScale - inset - offset));
    }

    return exportCanvas;
}

export function getExportSvg(): string {
    if (!signaturePad || !container) return "";

    const {
        baseW, baseH, baseScale, renderScale, fitScale, shiftX, shiftY, baseMinX, baseMinY, radius,
        width: svgW, height: svgH
    } = getExportLayout();
    const data = signaturePad.toData();

    // 4. SVG Generation
    const computedStyle = colorLayer ? window.getComputedStyle(colorLayer) : window.getComputedStyle(container);
    const bgColor = colorLayer?.style.backgroundColor || computedStyle.backgroundColor || "transparent";
    const isTransparent = !bgColor || bgColor === 'transparent' || bgColor.includes('rgba(0, 0, 0, 0)');

    const borderWidth = parseFloat((document.getElementById('borderWidthSlider') as HTMLInputElement)?.value || '0');
    const bColor = applyAlpha(currentCanvasBorderColor, borderOpacity);
    const bStyle = currentCanvasBorderStyle;

    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}" viewBox="0 0 ${baseW * baseScale * renderScale} ${baseH * baseScale * renderScale}">`;

    // Background
    if (!isTransparent) {
        svg += `<rect x="0" y="0" width="${baseW * baseScale * renderScale}" height="${baseH * baseScale * renderScale}" fill="${bgColor}" rx="${radius * renderScale}" ry="${radius * renderScale}"/>`;
    }

    // Strokes Container (with clipping if needed)
    if (exportClipOutOfBounds) {
        const clipId = `clip-${Date.now()}`;
        svg += `<defs><clipPath id="${clipId}"><rect x="${shiftX * renderScale}" y="${shiftY * renderScale}" width="${baseW * fitScale * renderScale}" height="${baseH * fitScale * renderScale}" rx="${(radius / baseScale) * fitScale * renderScale}"/></clipPath></defs>`;
        svg += `<g clip-path="url(#${clipId})">`;
    } else {
        svg += `<g>`;
    }

    const placement = {
        scale: fitScale * renderScale,
        x: (shiftX - baseMinX * fitScale) * renderScale,
        y: (shiftY - baseMinY * fitScale) * renderScale
    };
    data.forEach(stroke => { svg += strokeToSvg(stroke as Stroke, placement); });

    svg += `</g>`;

    // SVG Border
    if (borderWidth > 0 && bStyle !== 'none') {
        const sw = borderWidth * baseScale * renderScale;
        const dashSlider = document.getElementById('borderDashSlider') as HTMLInputElement;
        const dash = parseFloat(dashSlider?.value || '4') * baseScale * renderScale;
        
        let dashArray = 'none';
        if (bStyle === 'dashed') dashArray = `${dash}, ${dash}`;
        else if (bStyle === 'dotted') dashArray = `${Math.max(1, sw/2)}, ${dash}`;

        const offset = State.borderOffset * baseScale * renderScale;
        const totalInset = (sw / 2) + offset;
        
        svg += `<rect x="${totalInset}" y="${totalInset}" width="${baseW * baseScale * renderScale - sw - (offset * 2)}" height="${baseH * baseScale * renderScale - sw - (offset * 2)}" 
                fill="none" stroke="${bColor}" stroke-width="${sw}" 
                stroke-dasharray="${dashArray}" 
                stroke-linecap="${bStyle === 'dotted' ? 'round' : 'butt'}"
                rx="${Math.max(0, radius * renderScale - totalInset)}" ry="${Math.max(0, radius * renderScale - totalInset)}"/>`;
    }

    svg += `</svg>`;
    return svg;
}


export function copySelection() {
    if (State.selectedStrokeIndices.length === 0) return;
    const data = signaturePad.toData();
    const strokes = State.selectedStrokeIndices.map(idx => JSON.parse(JSON.stringify(data[idx])));
    setClipboardStrokes(strokes);
    showToast(translate('toastStrokesCopied'), 'info');
}

/** Adds strokes on top of the drawing, as one step of the history, and selects them. */
export function insertStrokes(strokes: any[]) {
    saveState();
    const data = signaturePad.toData();
    safeFromData([...data, ...strokes]);
    setSelectedIndices(strokes.map((_, i) => data.length + i));

    updateSelectedBounds();
    drawSelectionHighlights();
    syncControlsWithSelection();
    updateTransformPanelState();
    updateSelectionInfo();
    updateHintVisibility();
}

export function pasteSelection() {
    if (State.clipboardStrokes.length === 0) return;
    const offset = 20;
    const newStrokes = State.clipboardStrokes.map((s: any) => {
        const clone = JSON.parse(JSON.stringify(s));
        clone.points.forEach((p: any) => { p.x += offset; p.y += offset; });
        return clone;
    });

    // The next paste lands beside this one instead of on top of it
    setClipboardStrokes(newStrokes);
    insertStrokes(newStrokes);

    showToast(translate('toastStrokesPasted'), 'info');
}

export function deleteSelection() {
    if (State.selectedStrokeIndices.length === 0) return;
    saveState();
    const data = signaturePad.toData();
    const next = data.filter((_, i) => !State.selectedStrokeIndices.includes(i));
    safeFromData(next);

    setSelectedIndices([]);
    updateSelectedBounds();
    drawSelectionHighlights();
    updateTransformPanelState();
    updateSelectionInfo();
    updateHintVisibility();
}

export function rotateSelection90(dir: 'cw' | 'ccw') {
    if (State.selectedStrokeIndices.length === 0) return;
    saveState();
    const data = signaturePad.toData();

    // Calculate pivot
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    State.selectedStrokeIndices.forEach(idx => {
        data[idx].points.forEach((p: any) => {
            minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
            maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
        });
    });
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    const angle = dir === 'cw' ? Math.PI / 2 : -Math.PI / 2;
    const cos = Math.cos(angle), sin = Math.sin(angle);

    State.selectedStrokeIndices.forEach(idx => {
        data[idx].points.forEach((p: any) => {
            const rx = p.x - cx, ry = p.y - cy;
            p.x = cx + rx * cos - ry * sin;
            p.y = cy + rx * sin + ry * cos;
        });
    });

    safeFromData(data);
    updateSelectedBounds();
    drawSelectionHighlights();
}

export function flipSelection(axis: 'h' | 'v') {
    if (State.selectedStrokeIndices.length === 0) return;
    saveState();
    const data = signaturePad.toData();

    // Calculate bounds
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    State.selectedStrokeIndices.forEach(idx => {
        data[idx].points.forEach((p: any) => {
            minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
            maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
        });
    });

    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;

    State.selectedStrokeIndices.forEach(idx => {
        data[idx].points.forEach((p: any) => {
            if (axis === 'h') p.x = midX - (p.x - midX);
            else p.y = midY - (p.y - midY);
        });
    });

    safeFromData(data);
    updateSelectedBounds();
    drawSelectionHighlights();
}

export function scaleSelection(factor: number, save = true, baseData: any = null) {
    if (State.selectedStrokeIndices.length === 0) return;
    if (save && !baseData) saveState('scale');

    // If baseData is provided, we use IT as the source truth (for previewing), otherwise we use current data
    const sourceData = baseData ? JSON.parse(JSON.stringify(baseData)) : signaturePad.toData();
    const data = signaturePad.toData(); // Current data we will modify

    // Calculate bounds from SOURCE DATA
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    State.selectedStrokeIndices.forEach(idx => {
        if (sourceData[idx]) {
            sourceData[idx].points.forEach((p: any) => {
                minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
                maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
            });
        }
    });
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    State.selectedStrokeIndices.forEach(idx => {
        if (sourceData[idx] && data[idx]) {
            const srcPoints = sourceData[idx].points;

            const newPoints = srcPoints.map((p: any) => ({
                ...p,
                x: cx + (p.x - cx) * factor,
                y: cy + (p.y - cy) * factor
            }));

            data[idx].points = newPoints;
            data[idx].minWidth = sourceData[idx].minWidth * factor;
            data[idx].maxWidth = sourceData[idx].maxWidth * factor;
        }
    });

    safeFromData(data);
    updateSelectedBounds();
    drawSelectionHighlights();
}

function fillRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
}

function strokeRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.stroke();
}
