import {
    State, signaturePad, setThickness, setLastColor, setAlpha, setStrokeType, setUniform, customColors, favoriteColors
} from '@/scripts/state';
import { i18n, renderColorPicker, createIcons } from '@/scripts/data';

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
    el.style.left = (b.minX - 4) + 'px';
    el.style.top = (b.minY - 4) + 'px';
    el.style.width = (b.maxX - b.minX + 8) + 'px';
    el.style.height = (b.maxY - b.minY + 8) + 'px';

    const zoom = State.workspaceScale;

    // Bounding box only exists in transform mode
    el.classList.remove('no-handles');
    el.style.border = `${1 / zoom}px dashed var(--accent-text)`;
    el.style.background = 'transparent';
    el.style.opacity = '1';
    el.style.pointerEvents = 'auto';

    const handles = el.querySelectorAll('.resize-handle') as NodeListOf<HTMLElement>;
    handles.forEach(h => {
        const scaleVal = 1 / zoom;
        h.style.transform = `translate(-50%, -50%) scale(${scaleVal})`;
        h.style.pointerEvents = 'auto';
        h.style.display = 'block';
    });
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

    const currentThicknessVal = (first.maxWidth + first.minWidth) / 2;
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
    setThickness(currentThicknessVal);
    signaturePad.penColor = strokeColor; // The next stroke uses the colour shown in the panel

    const isUniform = first.minWidth === first.maxWidth;
    setUniform(isUniform);
    const uniformToggle = document.getElementById('uniformToggle') as HTMLInputElement | null;
    if (uniformToggle) uniformToggle.checked = isUniform;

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
