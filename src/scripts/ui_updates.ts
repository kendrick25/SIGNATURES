import {
    State, signaturePad, setThickness, setLastColor, setAlpha, setStrokeType, setUniform, customColors, favoriteColors
} from '@/scripts/state';
import { i18n, renderColorPicker, createIcons } from '@/scripts/data';

/** On smaller boxes, in screen pixels, the handles in the middle would cover the ones in the corners. */
const MIN_SIDE_FOR_MIDDLE_HANDLE = 56;

export function updateSelectedBounds(customData: any = null) {
    const el = document.getElementById('selectedBounds');
    if (!el) return;

    const mode = State.currentMode;

    // Show bounding box ONLY in transform mode. In select mode, we only want the stroke highlight (drawing canvas)
    if (State.selectedStrokeIndices.length === 0 || mode !== 'transform') {
        el.style.display = 'none'; return;
    }
    const b = getSelectedDataBounds(customData);
    if (b.minX === Infinity) { el.style.display = 'none'; return; }

    el.style.display = 'block';
    // The points of a stroke are its centre line: the box goes around the ink
    const data = customData || signaturePad.toData();
    const reach = Math.max(0, ...State.selectedStrokeIndices.map(idx => (data[idx]?.maxWidth ?? 0) / 2));
    const width = b.maxX - b.minX + reach * 2, height = b.maxY - b.minY + reach * 2;
    el.style.left = (b.minX - reach) + 'px';
    el.style.top = (b.minY - reach) + 'px';
    el.style.width = width + 'px';
    el.style.height = height + 'px';

    const zoom = State.workspaceScale;
    el.style.setProperty('--view-zoom', String(zoom)); // Border and handles keep their size on screen
    el.classList.toggle('is-narrow', width * zoom < MIN_SIDE_FOR_MIDDLE_HANDLE);
    el.classList.toggle('is-short', height * zoom < MIN_SIDE_FOR_MIDDLE_HANDLE);
}

export function getSelectedDataBounds(customData: any = null) {
    const data = customData || signaturePad.toData();
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    State.selectedStrokeIndices.forEach(idx => {
        if (data[idx]) {
            data[idx].points.forEach((p: any) => {
                minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
                maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
            });
        }
    });
    return { minX, minY, maxX, maxY };
}

export function syncControlsWithSelection() {
    if (State.selectedStrokeIndices.length === 0) return;
    const data = signaturePad.toData();
    // Images have neither colour nor thickness to show
    const first = State.selectedStrokeIndices.map(idx => data[idx]).find(stroke => stroke && !(stroke as any).image);
    if (!first || typeof first.maxWidth === 'undefined' || typeof first.minWidth === 'undefined') return;

    const strokeColor = first.penColor || (first as any).color || '#ffffff';
    let base = '#ffffff', alpha = 1.0;

    if (strokeColor.startsWith('rgba')) {
        const m = strokeColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/);
        if (m) {
            base = `#${[m[1], m[2], m[3]].map(v => parseInt(v).toString(16).padStart(2, '0')).join('')}`;
            alpha = parseFloat(m[4]);
        }
    } else if (strokeColor.startsWith('#')) base = strokeColor;

    setLastColor(base);
    setAlpha(alpha);
    signaturePad.penColor = strokeColor; // The next stroke uses the colour shown in the panel

    // Update UI
    const alphaSlider = document.getElementById('alphaSlider') as HTMLInputElement;
    const alphaVal = document.getElementById('alphaVal');
    if (alphaSlider) alphaSlider.value = alpha.toString();
    if (alphaVal) alphaVal.innerText = Math.round(alpha * 100) + '%';

    const isFavorite = favoriteColors.some(color => color.toLowerCase() === base.toLowerCase());
    customColors.colorPicker = isFavorite ? '' : base;
    renderColorPicker('colorPicker');
    createIcons();

    const s = first as any;
    if (s.outline) return; // Filled shapes have no thickness or style

    const currentThicknessVal = (first.maxWidth + first.minWidth) / 2;
    setThickness(currentThicknessVal);
    const isUniform = first.minWidth === first.maxWidth;
    setUniform(isUniform);
    const uniformToggle = document.getElementById('uniformToggle') as HTMLInputElement | null;
    if (uniformToggle) uniformToggle.checked = isUniform;

    let detectedType = s.strokeType || 'natural';

    // If no explicit type stored, fallback to detection by variety
    if (!s.strokeType) {
        const variety = (s.maxWidth || 0) / (s.minWidth || 0.1);
        if (variety >= 7) detectedType = 'brush';
        else if (variety >= 3) detectedType = 'pen';
        else if (variety < 1.1) detectedType = 'marker';
        else detectedType = 'natural';
    }

    setStrokeType(detectedType);
    const strokeBtns = document.querySelectorAll('#strokeTypePresets .preset-btn');
    strokeBtns.forEach(btn => btn.classList.toggle('active', (btn as HTMLElement).dataset.preset === detectedType));

    const thicknessValEl = document.getElementById('thicknessVal') as HTMLInputElement;
    const thicknessSliderEl = document.getElementById('thicknessSlider') as HTMLInputElement;
    if (thicknessValEl) thicknessValEl.value = currentThicknessVal.toFixed(1);
    if (thicknessSliderEl) thicknessSliderEl.value = currentThicknessVal.toString();
}

export function updateTransformPanelState() {
    const hasSelection = State.selectedStrokeIndices.length > 0;
    const transformPanel = document.getElementById('groupTransform');
    if (!transformPanel) return;

    // Enable/Disable all interactive elements within the panel (buttons, inputs)
    const interactives = transformPanel.querySelectorAll('button, input');
    interactives.forEach(el => {
        (el as HTMLButtonElement | HTMLInputElement).disabled = !hasSelection;
    });

    // Explain why the controls are off instead of only dimming them
    transformPanel.classList.toggle('is-disabled', !hasSelection);
    document.getElementById('transformHint')?.classList.toggle('hidden', hasSelection);
}

export function updateSelectionInfo() {
    const el = document.getElementById('selectionInfo');
    if (!el) return;

    const count = State.selectedStrokeIndices.length;
    if (count > 0) {
        el.innerText = `${i18n[State.currentLang].selectedStrokes}: ${count}`;
        el.style.display = 'block';
    } else {
        el.style.display = 'none';
    }
}
