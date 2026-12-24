import { State, signaturePad, container } from '@/scripts/state';
import { getCanvasFitFactor } from '@/scripts/image-encoders';

const PRESET_WIDTHS: Record<string, number> = { HD: 1280, FHD: 1920, '4K': 3840 };

export interface ExportLayout {
    /** Sheet size, independent of the zoom. */
    baseW: number;
    baseH: number;
    /** Output pixels per sheet pixel, before the extra scale. */
    baseScale: number;
    renderScale: number;
    width: number;
    height: number;
    /** A sheet point p lands on ((p - baseMin) * fitScale + shift) * renderScale. */
    fitScale: number;
    shiftX: number;
    shiftY: number;
    baseMinX: number;
    baseMinY: number;
    /** Corner radius of the sheet, in output pixels before renderScale. */
    radius: number;
}

export function getSheetRadius(width: number, height: number): number {
    const raw = parseFloat((document.getElementById('radiusSlider') as HTMLInputElement | null)?.value || '0');
    return State.currentRadiusUnit === '%' ? (raw / 100) * Math.min(width, height) : raw;
}

function getBaseScale(baseW: number): number {
    if (State.exportPreset === 'CUSTOM') return State.exportDpi / 96;
    return PRESET_WIDTHS[State.exportPreset] ? PRESET_WIDTHS[State.exportPreset] / baseW : 1;
}

/** Geometry shared by the raster and the SVG export, so that both match. */
export function getExportLayout(maxSide?: number): ExportLayout {
    const baseW = container.offsetWidth || 836;
    const baseH = container.offsetHeight || 400;
    const baseScale = getBaseScale(baseW);
    const extraScale = State.exportScale || 1;
    const fullW = baseW * baseScale, fullH = baseH * baseScale;
    const renderScale = extraScale * getCanvasFitFactor(fullW * extraScale, fullH * extraScale, maxSide);

    let minX = 0, minY = 0, maxX = baseW, maxY = baseH;
    if (!State.exportClipOutOfBounds) {
        signaturePad.toData().forEach(stroke => {
            const reach = (stroke.maxWidth || 0) / 2;
            stroke.points.forEach(p => {
                minX = Math.min(minX, p.x - reach); minY = Math.min(minY, p.y - reach);
                maxX = Math.max(maxX, p.x + reach); maxY = Math.max(maxY, p.y + reach);
            });
        });
    }

    // On a small sheet the margin must not eat the whole drawing
    const margin = Math.min(State.exportMargin || 0, Math.min(fullW, fullH) * 0.45);
    const contentW = maxX - minX, contentH = maxY - minY;
    const availW = fullW - margin * 2, availH = fullH - margin * 2;
    const fitScale = Math.min(availW / contentW, availH / contentH);

    return {
        baseW, baseH, baseScale, renderScale, fitScale,
        width: Math.max(1, Math.round(fullW * renderScale)),
        height: Math.max(1, Math.round(fullH * renderScale)),
        shiftX: margin + (availW - contentW * fitScale) / 2,
        shiftY: margin + (availH - contentH * fitScale) / 2,
        baseMinX: minX,
        baseMinY: minY,
        radius: getSheetRadius(baseW, baseH) * baseScale
    };
}
