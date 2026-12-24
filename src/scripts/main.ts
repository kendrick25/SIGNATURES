import {
    signaturePad, State, setMode as setStateMode, workspacePan, currentLang,
    setPanning, setMoving,
    setSelecting, setResizing,
    setRotating,
    setSelectedIndices, history, redoStack,
    workspace, selectionBox,
    sidePanel, lastBaseColor, setAlpha,
    container, canvas, selectionCanvas, colorLayer, setWorkspaceScale, customColors,
    favoriteColors, setFavoriteColors, setExportQuality, setExportDpi, setExportFormat, setExportAction, setExportClipOutOfBounds, setViewClipOutOfBounds, setShowGrid, setExportScale, setExportMargin, setExportPreset,
    setCanvasBorderStyle, setCanvasBorderColor, setBorderOpacity, setBgOpacity, setRadiusUnit, setBorderOffset,
    savePreference
} from '@/scripts/state';
import {
    saveState, undo, redo, updateThickness, applyStrokeType,
    applyColor, syncDefaultInk, markInkChosen, drawSelectionHighlights, updateStrokeStyles,
    updateStrokePreview, copySelection, pasteSelection, insertStrokes, deleteSelection,
    rotateSelection90, flipSelection, scaleSelection, showToast, updateHintVisibility, safeFromData,
    updateUniform, updateSmoothing, updateSteadiness
} from '@/scripts/canvas';
import { initImportDialog, triggerImport } from '@/scripts/import';
import { isInsideImage } from '@/scripts/sheet-image';
import { runExport, triggerExport, updateExportPreview, updateModalContext } from '@/scripts/export';
import { getSheetRadius } from '@/scripts/export-layout';
import {
    updateWorkspaceTransform, syncSizeValues,
    recenterCanvas, resizeCanvas, autoAdjustCanvas, fitSheetToViewport
} from '@/scripts/workspace';
import { isOnInk, paintSheet } from '@/scripts/sheet-view';
import type { Stroke } from '@/scripts/stroke-engine';
import { renderUIComponents, updateGlobalReferences, createIcons, updateLanguage, translate, UI_CONFIG } from '@/scripts/data';
import { updateSelectedBounds, getSelectedDataBounds, syncControlsWithSelection, updateTransformPanelState, updateSelectionInfo } from '@/scripts/ui_updates';
import { pageRouter } from '@/scripts/router';
import { closeDialog, initDialogKeyboard, openDialog } from '@/scripts/dialog';



// --- Initialization ---

let activePickerId: string | null = null;
let currentPickerColor = { h: 0, s: 100, v: 100 };
let isSheetPlaced = false;

/** Fits and centres the sheet the first time it is visible: the app can start on the converter page. */
function placeSheet() {
    if (isSheetPlaced || !workspace?.clientWidth) return;
    isSheetPlaced = true;
    fitSheetToViewport();
    recenterCanvas();
}

const isDrawingStroke = () => !!(signaturePad as any)?._drawingStroke;

/** Number typed by the user, or `fallback` when the field is empty or not a number. */
function toNumber(value: string | number, fallback: number): number {
    const parsed = typeof value === 'number' ? value : parseFloat(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

export function initAppLogic() {
    updateLanguage(currentLang);
    updateWorkspaceTransform();
    syncSizeValues();
    updateStrokeStyles();
    updateStrokePreview();
    updateHistoryButtons();
    updateCanvasBorder();
    if (container && !container.dataset.bgColor) {
        container.dataset.bgColor = 'transparent';
    }
    updateCanvasBackground();
    updateWorkspaceView();

    (window as any).currentMode = 'draw';
    setMode('draw');
    placeSheet();
    syncDefaultInk();
    updateTransformPanelState();
    updateSelectionInfo();

    attachEventListeners();
    attachDynamicListeners();
    initSidebarResizing();
    updateWorkspaceLayout();
    initAdvancedPicker();
    makeDraggable('exportModal');
    makeDraggable('importModal');
    initImportDialog(strokes => {
        if (State.currentMode !== 'select') setMode('transform');
        insertStrokes(strokes);
    });

    // Initial state check for body classes
    if (sidePanel) {
        const isMinimized = sidePanel.classList.contains('minimized');
        document.body.classList.toggle('panel-minimized', isMinimized);
    }

    if (signaturePad) {
        // Fix for SignaturePad 5.x: The library expects _createPoint(clientX, clientY, pressure).
        const originalCreatePoint = (signaturePad as any)._createPoint;
        if (typeof originalCreatePoint === 'function') {
            (signaturePad as any)._createPoint = function (x: number, y: number, pressure: number) {
                const { x: sheetX, y: sheetY } = getCanvasCoordinates({ clientX: x, clientY: y });
                // SignaturePad subtracts the position of its canvas, so it is added here
                const rect = canvas.getBoundingClientRect();
                return originalCreatePoint.call(this, rect.left + sheetX, rect.top + sheetY, pressure);
            };
        }

        // Sync the older internal reference just in case
        (signaturePad as any)._getPointFromEvent = (signaturePad as any)._createPoint;
    }
    updateTransformPanelState();
    updateHintVisibility();
}

function updateHistoryButtons() {
    const undoBtn = document.getElementById('undoBtn') as HTMLButtonElement;
    const redoBtn = document.getElementById('redoBtn') as HTMLButtonElement;
    if (undoBtn) undoBtn.disabled = history.length === 0;
    if (redoBtn) redoBtn.disabled = redoStack.length === 0;
}

function setMode(mode: string) {
    if (mode === State.currentMode && mode !== 'draw') return;
    setStateMode(mode);
    (window as any).currentMode = mode;

    document.querySelectorAll('#modeToggle .preset-btn').forEach(btn => {
        const isActive = (btn as HTMLElement).dataset.mode === mode;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
    });

    if (mode === 'draw') {
        canvas.style.cursor = 'crosshair';
        signaturePad.on();
        updateHintVisibility();
        if (selectionCanvas) selectionCanvas.classList.remove('active');
        deselectStroke();
    } else {
        signaturePad.off();
        canvas.style.touchAction = 'none'; // off() hands touch gestures back to the browser
        updateHintVisibility();
        if (mode === 'transform' || mode === 'select') {
            canvas.style.cursor = 'default';
            if (selectionCanvas) selectionCanvas.classList.add('active');
        }
        if (mode === 'pan') {
            canvas.style.cursor = 'grab';
            if (selectionCanvas) selectionCanvas.classList.remove('active');
        }
    }
    updateSelectedBounds();
    drawSelectionHighlights();
}

// --- Helpers ---

function setupContinuousClick(btnId: string, action: () => void) {
    let interval: any = null;
    let timeout: any = null;
    const btn = document.getElementById(btnId);
    if (!btn) return;
    const start = (e: any) => {
        if (e.type === 'mousedown' && e.button !== 0) return;
        e.preventDefault();
        action();
        timeout = setTimeout(() => { interval = setInterval(action, 60); }, 400);
    };
    const stop = () => { clearTimeout(timeout); clearInterval(interval); };
    btn.addEventListener('mousedown', start);
    btn.addEventListener('touchstart', start as any, { passive: false });
    window.addEventListener('mouseup', stop);
    window.addEventListener('touchend', stop);
    btn.addEventListener('mouseleave', stop);
    // Keyboard activation: Enter and Space fire a click without a pointer (detail 0)
    btn.addEventListener('click', (e) => { if (e.detail === 0) action(); });
}

function setupScrubbing(areaId: string, getValue: () => number, setValue: (v: number) => void, step = 1) {
    const area = document.getElementById(areaId);
    if (!area) return;
    let startX = 0, startVal = 0;
    const onMove = (e: any) => {
        const clientX = e.type.includes('touch') ? e.touches[0].clientX : e.clientX;
        const delta = (clientX - startX) * step;
        setValue(startVal + delta);
    };
    const onEnd = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('touchmove', onMove);
        window.removeEventListener('mouseup', onEnd);
        window.removeEventListener('touchend', onEnd);
        document.body.style.cursor = 'default';
    };
    const onStart = (e: any) => {
        if (e.type === 'mousedown' && e.button !== 0) return;
        if (e.target.classList.contains('thickness-input')) return;
        startX = e.type.includes('touch') ? e.touches[0].clientX : e.clientX;
        startVal = getValue();
        window.addEventListener('mousemove', onMove);
        window.addEventListener('touchmove', onMove, { passive: false });
        window.addEventListener('mouseup', onEnd);
        window.addEventListener('touchend', onEnd);
        document.body.style.cursor = 'ew-resize';
    };
    area.addEventListener('mousedown', onStart);
    area.addEventListener('touchstart', onStart as any, { passive: false });
}

// --- REFINED COORDINATE MAPPING (Excalidraw Style) ---
function getCanvasCoordinates(e: any) {
    if (!container || !workspace) return { x: 0, y: 0 };

    const rect = container.getBoundingClientRect();
    const sx = rect.width / (container.clientWidth || 1);
    const sy = rect.height / (container.clientHeight || 1);
    const s = (sx + sy) / 2;

    const clientX = e.clientX ?? (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
    const clientY = e.clientY ?? (e.touches && e.touches[0] ? e.touches[0].clientY : 0);

    return {
        x: (clientX - rect.left) / (s || 1),
        y: (clientY - rect.top) / (s || 1)
    };
}

export function updateExportDpi(val: string | number) {
    const dpi = Math.max(72, Math.min(1200, toNumber(val, State.exportDpi)));
    setExportDpi(dpi);

    // Update modal elements
    const el = document.getElementById('modalDpiVal') as HTMLInputElement;
    if (el) el.value = Math.round(dpi).toString();

    // Active state managed by click listeners now.

    // If modal is open, update preview
    if (!document.getElementById('exportModal')?.classList.contains('hidden')) {
        updateExportPreview();
    }
}

export function updateExportQuality(val: string | number) {
    const quality = Math.max(10, Math.min(100, Math.round(toNumber(val, State.exportQuality * 100))));
    setExportQuality(quality / 100);

    // Update modal elements
    const valEl = document.getElementById('modalQualityVal');
    if (valEl) valEl.textContent = quality + '%';

    const slider = document.getElementById('modalQualitySlider') as HTMLInputElement;
    if (slider) slider.value = quality.toString();

    // If modal is open, update preview
    if (!document.getElementById('exportModal')?.classList.contains('hidden')) {
        updateExportPreview();
    }
}



// --- Event Handlers ---

function attachEventListeners() {
    workspace?.addEventListener('wheel', handleWheel as any, { passive: false });
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    window.addEventListener('keydown', handleKeyDown);

    signaturePad.addEventListener("beginStroke", () => {
        if (State.currentMode === 'select' || State.isMoving || State.isResizing || State.isRotating) return;
        saveState();
        updateHintVisibility(true);
    });

    // Ensure hint is updated after any drawing operation
    signaturePad.addEventListener("afterUpdate", () => {
        updateHintVisibility();
    });

    signaturePad.addEventListener("endStroke", () => {
        const data = signaturePad.toData();
        if (data.length > 0) {
            const last = data[data.length - 1] as any;
            last.strokeType = State.currentStrokeType;
            last.isUniform = State.isUniform;
            // Ensure color is persisted in both standard and custom properties
            last.penColor = signaturePad.penColor;
            last.color = signaturePad.penColor;

            // Re-render with high-quality Advanced Renderer
            safeFromData(data);
        }
    });


    document.getElementById('workspaceToggle')?.addEventListener('click', toggleSidePanel);

    // Delegated: the settings menu is rendered again on language and colour changes
    document.addEventListener('change', (e) => {
        const target = e.target as HTMLInputElement;
        if (target.id !== 'darkModeToggle') return;
        document.body.classList.toggle('dark-mode', target.checked);
        document.body.classList.toggle('light-mode', !target.checked);
        savePreference('theme', target.checked ? 'dark' : 'light');
        syncDefaultInk();
        drawSelectionHighlights();
    });

    initDialogKeyboard();
    attachControlListeners();

    window.addEventListener('beforeunload', (e) => {
        if (!signaturePad.isEmpty() || history.length > 0) { e.preventDefault(); e.returnValue = ''; }
    });
    window.addEventListener('resize', () => {
        updateWorkspaceLayout();
        placeSheet();
    });

    // Also covers leaving full screen with Esc
    document.addEventListener('fullscreenchange', () => {
        const button = document.getElementById('fullscreenBtn');
        if (!button) return;
        button.innerHTML = `<i data-lucide="${document.fullscreenElement ? 'minimize' : 'maximize'}"></i>`;
        createIcons();
    });
}

function attachDynamicListeners() {
    document.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        const modeBtn = target.closest('[data-mode]') as HTMLElement;
        if (modeBtn) setMode(modeBtn.dataset.mode!);

        const presetBtn = target.closest('[data-preset]') as HTMLElement;
        if (presetBtn && target.closest('#strokeTypePresets')) {
            document.querySelectorAll('#strokeTypePresets .preset-btn').forEach(b => b.classList.remove('active'));
            presetBtn.classList.add('active');
            applyStrokeType(presetBtn.dataset.preset!);
        }

        const colorDot = target.closest('.color-dot') as HTMLElement;
        if (colorDot) {
            const picker = colorDot.parentElement!;
            picker.querySelectorAll('.color-dot').forEach(d => d.classList.remove('active'));
            colorDot.classList.add('active');
            const color = colorDot.getAttribute('data-color')!;

            if (picker.id === 'colorPicker') {
                markInkChosen();
                applyColor(color);
            } else if (picker.id === 'canvasBgPicker') {
                if (container) {
                    container.dataset.bgColor = color;
                    updateCanvasBackground();
                }
            } else if (picker.id === 'canvasBorderColorPicker') {
                if (container) {
                    setCanvasBorderColor(color);
                    updateCanvasBorder();
                }
            } else if (picker.id === 'converterColorPicker') {
                const converter = pageRouter.getConverterInstance();
                if (converter) {
                    converter.updateFilterColor(color);
                }
            }

            // If a standard dot is selected, clear the custom color for this picker
            if (!colorDot.classList.contains('custom-selected-dot')) {
                customColors[picker.id] = '';
                picker.querySelector('.custom-selected-dot')?.classList.add('hidden');
            }
        }

        const customBtn = target.closest('.custom-color-btn') as HTMLElement;
        if (customBtn) {
            activePickerId = customBtn.parentElement!.id;
            openAdvancedPicker();
        }

        const langBtn = target.closest('.lang-btn') as HTMLElement;
        if (langBtn) {
            updateLanguage(langBtn.dataset.lang!);
            renderUIComponents();
            updateGlobalReferences();
            createIcons();
            updateSelectionInfo();
        }

        const borderTypeBtn = target.closest('#borderTypePresets .preset-btn') as HTMLElement;
        if (borderTypeBtn) {
            document.querySelectorAll('#borderTypePresets .preset-btn').forEach(b => b.classList.remove('active'));
            borderTypeBtn.classList.add('active');
            if (container) {
                setCanvasBorderStyle(borderTypeBtn.dataset.borderType!);
                updateCanvasBorder();
            }
        }

        const radiusUnitBtn = target.closest('#radiusUnitToggle .unit-btn') as HTMLElement;
        if (radiusUnitBtn) {
            document.querySelectorAll('#radiusUnitToggle .unit-btn').forEach(b => b.classList.remove('active'));
            radiusUnitBtn.classList.add('active');
            setRadiusUnit(radiusUnitBtn.dataset.unit || 'px');
            const radiusSlider = document.getElementById('radiusSlider') as HTMLInputElement;
            if (radiusSlider) {
                const val = radiusSlider.value + State.currentRadiusUnit;
                const radiusVal = document.getElementById('radiusVal');
                if (radiusVal) radiusVal.textContent = val;
                updateCanvasBorder();
            }
        }

        const sizePresetBtn = target.closest('#canvasSizePresets .preset-btn') as HTMLElement;
        if (sizePresetBtn) {
            const preset = UI_CONFIG.canvasPresets.find(p => p.size === sizePresetBtn.dataset.size);
            if (preset && container) {
                container.style.width = preset.width + 'px';
                container.style.height = preset.height + 'px';
                syncSizeValues();
                resizeCanvas();
            }
        }

        if (target.closest('#exportMainBtn')) triggerExport();
        if (target.closest('#importMainBtn')) triggerImport();

        const formatBtn = target.closest('#modalFormatSelector .preset-btn') as HTMLElement;
        if (formatBtn) {
            setExportFormat(formatBtn.dataset.format!);
            updateModalContext();
            updateExportPreview();
        }

        const actionBtn = target.closest('#modalActionSelector .preset-btn') as HTMLElement;
        if (actionBtn) {
            setExportAction(actionBtn.dataset.action!);
            updateModalContext();
            updateExportPreview();
        }

        if (target.closest('#closeExportModal')) {
            closeDialog('exportModal');
        }

        if (target.closest('#finalExportBtn')) {
            closeDialog('exportModal');
            runExport();
        }

        if (target.closest('#undoBtn')) undo();
        if (target.closest('#redoBtn')) redo();
        if (target.closest('#clearBtn')) {
            const data = signaturePad.toData();
            if (data.length > 0) {
                saveState();
                signaturePad.clear(); // Patched clear in workspace.ts handles physical canvas and sctx
                updateHintVisibility();
                deselectStroke();
                updateHistoryButtons();
            }
        }

        if (target.closest('#centerCanvasBtn')) recenterCanvas();
        if (target.closest('#autoAdjustBtn')) autoAdjustCanvas();

        const fullscreenBtn = target.closest('#fullscreenBtn');
        if (fullscreenBtn) {
            if (document.fullscreenElement) document.exitFullscreen();
            else document.documentElement.requestFullscreen().catch(err => console.warn('Full screen denied:', err));
        }

        const settingsToggle = target.closest('#settingsToggle');
        if (settingsToggle) {
            const dropdown = document.getElementById('settingsMenu');
            const isOpen = dropdown?.classList.toggle('active') ?? false;
            settingsToggle.setAttribute('aria-expanded', String(isOpen));
        } else if (!target.closest('#settingsMenu') && !target.closest('.color-picker')) {
            // Close settings if clicking outside
            closeSettingsMenu();
        }
    });
}

function closeSettingsMenu() {
    document.getElementById('settingsMenu')?.classList.remove('active');
    document.getElementById('settingsToggle')?.setAttribute('aria-expanded', 'false');
}

function toggleSidePanel() {
    if (!sidePanel) return;
    const widthBefore = workspace?.clientWidth ?? 0;

    const isMinimized = sidePanel.classList.toggle('minimized');
    document.body.classList.toggle('panel-minimized', isMinimized);
    document.getElementById('workspaceToggle')?.setAttribute('aria-expanded', String(!isMinimized));
    updateWorkspaceLayout();

    // Keep the same point of the sheet centred in the space left by the panel
    workspacePan.x += ((workspace?.clientWidth ?? 0) - widthBefore) / 2;
    updateWorkspaceTransform();
    updateStrokePreview();
}

function attachControlListeners() {
    const thicknessVal = document.getElementById('thicknessVal') as HTMLInputElement;
    if (thicknessVal) thicknessVal.onchange = (e: any) => updateThickness(e.target.value);
    setupContinuousClick('incWidth', () => updateThickness(State.currentThickness + 0.1));
    setupContinuousClick('decWidth', () => updateThickness(State.currentThickness - 0.1));
    setupScrubbing('thicknessScrubArea', () => State.currentThickness, (v) => updateThickness(v), 0.1);
    document.getElementById('thicknessSlider')?.addEventListener('input', (e: any) => updateThickness(e.target.value));

    document.getElementById('alphaSlider')?.addEventListener('input', (e: any) => {
        const val = parseFloat(e.target.value);
        setAlpha(val);
        const valEl = document.getElementById('alphaVal');
        if (valEl) valEl.innerText = Math.round(val * 100) + '%';
        applyColor(lastBaseColor, 'alpha');
    });

    document.getElementById('uniformToggle')?.addEventListener('change', (e: any) => {
        updateUniform(e.target.checked);
    });

    document.getElementById('steadinessSlider')?.addEventListener('input', (e: any) => {
        updateSteadiness(parseFloat(e.target.value));
    });

    document.getElementById('smoothingSlider')?.addEventListener('input', (e: any) => {
        updateSmoothing(parseFloat(e.target.value));
    });

    const updateCanvasW = (w: any) => {
        const val = Math.max(20, Math.min(2000, Math.round(toNumber(w, container.offsetWidth))));
        if (container) container.style.width = val + 'px';
        const wVal = document.getElementById('canvasWidthVal') as HTMLInputElement;
        const wSlider = document.getElementById('widthSlider') as HTMLInputElement;
        if (wVal) wVal.value = val.toString();
        if (wSlider) wSlider.value = val.toString();
        syncSizeValues(); resizeCanvas();
    };
    const updateCanvasH = (h: any) => {
        const val = Math.max(20, Math.min(1000, Math.round(toNumber(h, container.offsetHeight))));
        if (container) container.style.height = val + 'px';
        const hVal = document.getElementById('canvasHeightVal') as HTMLInputElement;
        const hSlider = document.getElementById('heightSlider') as HTMLInputElement;
        if (hVal) hVal.value = val.toString();
        if (hSlider) hSlider.value = val.toString();
        syncSizeValues(); resizeCanvas();
    };

    document.getElementById('widthSlider')?.addEventListener('input', (e: any) => updateCanvasW(e.target.value));
    const cvW = document.getElementById('canvasWidthVal');
    if (cvW) cvW.onchange = (e: any) => updateCanvasW(e.target.value);
    setupContinuousClick('incCanvasWidth', () => updateCanvasW(container.offsetWidth + 10));
    setupContinuousClick('decCanvasWidth', () => updateCanvasW(container.offsetWidth - 10));
    setupScrubbing('widthScrubArea', () => container.offsetWidth, (v) => updateCanvasW(v), 2);

    document.getElementById('heightSlider')?.addEventListener('input', (e: any) => updateCanvasH(e.target.value));
    const cvH = document.getElementById('canvasHeightVal');
    if (cvH) cvH.onchange = (e: any) => updateCanvasH(e.target.value);
    setupContinuousClick('incCanvasHeight', () => updateCanvasH(container.offsetHeight + 10));
    setupContinuousClick('decCanvasHeight', () => updateCanvasH(container.offsetHeight - 10));
    setupScrubbing('heightScrubArea', () => container.offsetHeight, (v) => updateCanvasH(v), 2);

    const updateZoom = (z: any) => {
        // Rounding matters: 0.57 * 100 + 1 is 57.99…, which used to stop the + button
        const val = Math.max(10, Math.min(500, Math.round(toNumber(z, State.workspaceScale * 100))));
        const newScale = val / 100;
        const zoomInput = document.getElementById('zoomVal') as HTMLInputElement | null;
        if (zoomInput) zoomInput.value = val.toString();

        if (newScale !== State.workspaceScale && workspace) {
            // Zoom towards viewport center for consistent user experience
            const rect = workspace.getBoundingClientRect();
            const centerX = rect.width / 2;
            const centerY = rect.height / 2;

            const dx = (centerX - workspacePan.x) / State.workspaceScale;
            const dy = (centerY - workspacePan.y) / State.workspaceScale;

            setWorkspaceScale(newScale);
            workspacePan.x = centerX - dx * newScale;
            workspacePan.y = centerY - dy * newScale;

            const zInput = document.getElementById('zoomVal') as HTMLInputElement;
            const zSlider = document.getElementById('zoomSlider') as HTMLInputElement;
            if (zInput) zInput.value = val.toString();
            if (zSlider) zSlider.value = val.toString();
            updateWorkspaceTransform();
            drawSelectionHighlights();
        }
    };
    document.getElementById('zoomSlider')?.addEventListener('input', (e: any) => updateZoom(e.target.value));
    const zVal = document.getElementById('zoomVal');
    if (zVal) zVal.onchange = (e: any) => updateZoom(e.target.value);
    setupContinuousClick('incZoom', () => updateZoom((State.workspaceScale * 100) + 1));
    setupContinuousClick('decZoom', () => updateZoom((State.workspaceScale * 100) - 1));
    setupScrubbing('zoomScrubArea', () => State.workspaceScale * 100, (v) => updateZoom(v), 1);

    document.getElementById('bgOpacitySlider')?.addEventListener('input', (e: any) => {
        const val = e.target.value;
        setBgOpacity(parseFloat(val) / 100);
        updateCanvasBackground();
        const bgOpacityVal = document.getElementById('bgOpacityVal');
        if (bgOpacityVal) bgOpacityVal.textContent = val + '%';
    });

    document.getElementById('borderOpacitySlider')?.addEventListener('input', (e: any) => {
        const val = e.target.value;
        setBorderOpacity(parseFloat(val) / 100);
        updateCanvasBorder();
        const borderOpacityVal = document.getElementById('borderOpacityVal');
        if (borderOpacityVal) borderOpacityVal.textContent = val + '%';
    });
    
    document.getElementById('borderOffsetSlider')?.addEventListener('input', (e: any) => {
        const val = e.target.value;
        setBorderOffset(parseFloat(val));
        updateCanvasBorder();
        const borderOffsetVal = document.getElementById('borderOffsetVal');
        if (borderOffsetVal) borderOffsetVal.textContent = val + 'px';
    });

    document.getElementById('radiusSlider')?.addEventListener('input', (e: any) => {
        const val = e.target.value;
        if (container) {
            container.style.borderRadius = val + State.currentRadiusUnit;
            updateCanvasBorder();
        }
        const radiusVal = document.getElementById('radiusVal');
        if (radiusVal) radiusVal.textContent = val + State.currentRadiusUnit;
    });

    document.getElementById('borderWidthSlider')?.addEventListener('input', (e: any) => {
        const val = e.target.value + 'px';
        if (container) {
            container.style.borderWidth = val;
            updateCanvasBorder();
        }
        const borderWidthVal = document.getElementById('borderWidthVal');
        if (borderWidthVal) borderWidthVal.textContent = val;
    });

    document.getElementById('borderDashSlider')?.addEventListener('input', (e: any) => {
        const val = e.target.value + 'px';
        updateCanvasBorder();
        const borderDashVal = document.getElementById('borderDashVal');
        if (borderDashVal) borderDashVal.textContent = val;
    });

    document.getElementById('rotateLeftBtn')?.addEventListener('click', () => rotateSelection90('ccw'));
    document.getElementById('rotateRightBtn')?.addEventListener('click', () => rotateSelection90('cw'));
    document.getElementById('flipHBtn')?.addEventListener('click', () => flipSelection('h'));
    document.getElementById('flipVBtn')?.addEventListener('click', () => flipSelection('v'));

    // The field is relative to the current size, so it goes back to 100 % after each change
    const SCALE_STEP = 1.05;
    setupContinuousClick('incScale', () => scaleSelection(SCALE_STEP));
    setupContinuousClick('decScale', () => scaleSelection(1 / SCALE_STEP));
    document.getElementById('scaleVal')?.addEventListener('change', (e) => {
        const input = e.target as HTMLInputElement;
        const percent = Math.max(10, Math.min(500, toNumber(input.value, 100)));
        if (percent !== 100) scaleSelection(percent / 100);
        input.value = '100';
    });

    const scaleScrubArea = document.getElementById('scaleScrubArea');
    if (scaleScrubArea) {
        let startX = 0, initialValue = 100, scaleBaseData: any = null;
        const onScaleMove = (e: PointerEvent) => {
            const dx = e.clientX - startX;
            if (!scaleBaseData) {
                if (Math.abs(dx) < 3) return;
                saveState();
                scaleBaseData = JSON.parse(JSON.stringify(signaturePad.toData()));
            }
            const newValue = Math.max(10, Math.min(500, initialValue + Math.round(dx / 2)));
            const valEl = document.getElementById('scaleVal') as HTMLInputElement;
            if (valEl) valEl.value = newValue.toString();
            scaleSelection(newValue / 100, false, scaleBaseData);
        };
        const onScaleUp = () => {
            window.removeEventListener('pointermove', onScaleMove);
            window.removeEventListener('pointerup', onScaleUp);
            const valEl = document.getElementById('scaleVal') as HTMLInputElement;
            scaleBaseData = null; if (valEl) valEl.value = '100';
        };
        scaleScrubArea.addEventListener('pointerdown', (e) => {
            if (State.selectedStrokeIndices.length === 0) return;
            if ((e.target as HTMLElement).closest('input')) return; // Let the value be typed
            startX = e.clientX; initialValue = 100;
            window.addEventListener('pointermove', onScaleMove);
            window.addEventListener('pointerup', onScaleUp);
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        });
    }

    document.getElementById('modalQualitySlider')?.addEventListener('input', (e: any) => updateExportQuality(e.target.value));

    const modalDpiValEl = document.getElementById('modalDpiVal') as HTMLInputElement;
    if (modalDpiValEl) modalDpiValEl.onchange = (e: any) => updateExportDpi(e.target.value);

    setupContinuousClick('incModalDpi', () => updateExportDpi(State.exportDpi + 10));
    setupContinuousClick('decModalDpi', () => updateExportDpi(State.exportDpi - 10));
    setupScrubbing('modalDpiScrubArea', () => State.exportDpi, (v) => updateExportDpi(v), 2);

    document.getElementById('modalClipToggle')?.addEventListener('change', (e: any) => {
        setExportClipOutOfBounds(e.target.checked);
        updateExportPreview();
    });

    document.getElementById('viewClipToggle')?.addEventListener('change', (e: any) => {
        setViewClipOutOfBounds(e.target.checked);
        updateWorkspaceView();
    });

    document.getElementById('gridToggle')?.addEventListener('change', (e: any) => {
        setShowGrid(e.target.checked);
        updateWorkspaceView();
    });

    // --- Export controls ---
    const toggleDpiInput = (enable: boolean) => {
        const input = document.getElementById('modalDpiVal') as HTMLInputElement;
        const inc = document.getElementById('incModalDpi') as HTMLButtonElement;
        const dec = document.getElementById('decModalDpi') as HTMLButtonElement;
        const scrub = document.getElementById('modalDpiScrubArea');

        if (input) input.disabled = !enable;
        if (inc) inc.disabled = !enable;
        if (dec) dec.disabled = !enable;
        if (scrub) scrub.style.pointerEvents = enable ? 'auto' : 'none';
        if (scrub) scrub.style.opacity = enable ? '1' : '0.5';
    };

    // Initialize as disabled
    toggleDpiInput(false);

    // Unified Preset Listener
    document.querySelectorAll('.dpi-presets .preset-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const b = e.currentTarget as HTMLElement;
            const dpiData = b.dataset.dpi;

            // Update active state
            document.querySelectorAll('.dpi-presets .preset-btn').forEach(el => el.classList.remove('active'));
            b.classList.add('active');

            if (dpiData === 'CUSTOM') {
                toggleDpiInput(true);
                setExportPreset('CUSTOM');
            } else {
                toggleDpiInput(false);
                setExportPreset(dpiData || 'DEFAULT');
            }
            updateExportPreview();
        });
    });

    // Removed setDpiForResolution as it's no longer used for automatic conversion


    const updateMargin = (val: number) => {
        setExportMargin(val);
        const el = document.getElementById('modalMarginVal');
        if (el) el.textContent = val + 'px';
        updateExportPreview();
    };
    document.getElementById('modalMarginSlider')?.addEventListener('input', (e: any) => updateMargin(parseInt(e.target.value)));

    const updateExportScale = (val: number) => {
        const v = parseFloat(val.toString());
        const final = Math.max(0.5, Math.min(10, v));
        setExportScale(final);
        const el = document.getElementById('modalScaleVal');
        if (el) el.innerText = final + 'x';
        updateExportPreview();
    };
    document.getElementById('modalScaleSlider')?.addEventListener('input', (e: any) => updateExportScale(parseFloat(e.target.value)));

    updateWorkspaceView(); // Initialize state

    // Capture points outside canvas during drawing
    const mainCanvas = document.getElementById('signatureCanvas');
    if (mainCanvas) {
        mainCanvas.addEventListener('pointerdown', (e) => {
            (mainCanvas as HTMLElement).setPointerCapture(e.pointerId);
        });
    }
}

export function updateWorkspaceView() {
    paintSheet();
    if (workspace) workspace.classList.toggle('show-grid', State.showGrid);
}

function updateCanvasBackground() {
    if (!colorLayer || !container) return;
    const bgColor = container.dataset.bgColor || 'transparent';
    // If it's hex, convert to rgba. If it's already rgba, we replace the alpha.
    const finalColor = applyAlpha(bgColor, State.bgOpacity);
    colorLayer.style.backgroundColor = finalColor;
    // Keep container transparent so we see the premium background through it
    container.style.backgroundColor = 'transparent';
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

function hexToRgba(hex: string, alpha: number) {
    let r = 0, g = 0, b = 0;
    if (hex.length === 4) {
        r = parseInt(hex[1] + hex[1], 16);
        g = parseInt(hex[2] + hex[2], 16);
        b = parseInt(hex[3] + hex[3], 16);
    } else if (hex.length === 7) {
        r = parseInt(hex.slice(1, 3), 16);
        g = parseInt(hex.slice(3, 5), 16);
        b = parseInt(hex.slice(5, 7), 16);
    }
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// --- Resize Handling for SVG Border ---
const borderResizeObserver = new ResizeObserver(() => {
    updateCanvasBorder();
});

function updateCanvasBorder() {
    if (!container) return;
    
    // Connect observer if not already
    borderResizeObserver.observe(container);
    
    const style = State.currentCanvasBorderStyle;
    const color = applyAlpha(State.currentCanvasBorderColor, State.borderOpacity);
    const widthRaw = (document.getElementById('borderWidthSlider') as HTMLInputElement)?.value || '1';
    const dashRaw = (document.getElementById('borderDashSlider') as HTMLInputElement)?.value || '4';
    const offsetRaw = (document.getElementById('borderOffsetSlider') as HTMLInputElement)?.value || '0';
    
    const w = parseFloat(widthRaw);
    const dashVal = parseFloat(dashRaw);
    const offset = parseFloat(offsetRaw);
    const isNone = style === 'none';
    
    // UI Updates
    const dashSlider = document.getElementById('borderDashSlider') as HTMLInputElement;
    if (dashSlider) dashSlider.disabled = (style === 'solid' || isNone);

    const widthSlider = document.getElementById('borderWidthSlider') as HTMLInputElement;
    const borderOffsetSlider = document.getElementById('borderOffsetSlider') as HTMLInputElement;
    const borderOpacitySlider = document.getElementById('borderOpacitySlider') as HTMLInputElement;
    const borderColorPicker = document.getElementById('canvasBorderColorPicker') as HTMLElement;

    if (widthSlider) widthSlider.disabled = isNone;
    if (borderOffsetSlider) borderOffsetSlider.disabled = isNone;
    if (borderOpacitySlider) borderOpacitySlider.disabled = isNone;
    if (borderColorPicker) {
        borderColorPicker.style.pointerEvents = isNone ? 'none' : 'auto';
        borderColorPicker.style.opacity = isNone ? '0.5' : '1';
    }

    const cw = Math.round(container.offsetWidth);
    const ch = Math.round(container.offsetHeight);
    // In pixels, because a CSS percentage would round the corners as ellipses
    const radiusPx = getSheetRadius(cw, ch);
    container.style.borderRadius = radiusPx + 'px';

    if (isNone) {
        container.style.border = 'none';
        container.style.backgroundImage = 'none';
        if (colorLayer) colorLayer.style.backgroundImage = 'none';
        return;
    }

    // We remove the native border to ensure the background/lienzo fills the whole container
    container.style.border = 'none';
    container.style.backgroundImage = 'none';
    
    let dashArray = 'none';
    if (style === 'dashed') dashArray = `${dashVal}, ${dashVal}`;
    else if (style === 'dotted') dashArray = `${Math.max(1, w/2)}, ${dashVal}`;

    if (cw === 0 || ch === 0) return;

    // Technique: Draw the stroke perfectly inside the container by insetting the rect
    // Offset property: increases the inset
    const inset = (w / 2) + offset;
    const finalSvg = `
        <svg xmlns='http://www.w3.org/2000/svg' width='${cw}' height='${ch}'>
            <rect x='${inset}' y='${inset}' width='${Math.max(0, cw - w - (offset * 2))}' height='${Math.max(0, ch - w - (offset * 2))}' 
                  fill='none' stroke='${color}' stroke-width='${w}' stroke-dasharray='${dashArray}' 
                  stroke-linecap='${style === 'dotted' ? 'round' : 'butt'}'
                  rx='${Math.max(0, radiusPx - inset)}' ry='${Math.max(0, radiusPx - inset)}'/>
        </svg>
    `.trim().replace(/\n/g, '').replace(/\s+/g, ' ');

    if (colorLayer) {
        colorLayer.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(finalSvg)}")`;
        colorLayer.style.backgroundRepeat = 'no-repeat';
        colorLayer.style.backgroundPosition = 'center';
        colorLayer.style.backgroundSize = '100% 100%';
    }
}

// --- Advanced Color Picker Logic ---

// --- Floating Window Logic ---

function makeDraggable(windowId: string) {
    const picker = document.getElementById(windowId);
    if (!picker) return;

    // Use header if available, otherwise the element itself (fallback)
    const handle = picker.querySelector('.window-header') || picker;

    let isDragging = false;
    let startX = 0, startY = 0;
    // We store initial offsets relative to the viewport
    let initialLeft = 0, initialTop = 0;

    handle.addEventListener('pointerdown', (e: any) => {
        // Ignore clicks on buttons/inputs inside the header
        if (e.target.closest('button') || e.target.closest('input')) return;

        isDragging = true;
        startX = e.clientX;
        startY = e.clientY;

        const rect = picker.getBoundingClientRect();
        // Since we use transform translate(-50%, -50%) for centering, 'left' and 'top' should track the center point
        // BUT if it's not centered via transform, we need to adapt.
        // Assuming the CSS uses: top: 50%; left: 50%; transform: translate(-50%, -50%);
        // We will switch to direct pixel positioning on drag start to avoid transform complexity, or just update top/left.
        // Let's stick to updating top/left assuming they are the center point if transform is present.

        // Actually, let's keep it simple: Calculate the current visual top/left and map it.
        // If transform is present, the 'left/top' style properties might be percentage based initially.
        // We will convert them to pixels on start.

        // Simpler approach: 
        // 1. Get current visual rect.
        // 2. Set margins to 0 and transform to none to take full manual control.
        // 3. Set top/left to the current rect position.

        // However, this might break centering logic if resizing happens. 
        // Let's stick to the existing logic but clamp the result.

        // Existing logic uses: 
        // initialX = rect.left + rect.width / 2;
        // initialY = rect.top + rect.height / 2;
        // picker.style.left = ...

        // Let's refine that.
        initialLeft = rect.left;
        initialTop = rect.top;

        // We need to account for the fact that setting 'left' might move the element differently if 'transform' is active.
        // If transform is translate(-50%, -50%), then setting left=X puts the center at X.
        // The existing code: picker.style.left = `${initialX + dx}px` implies setting center.

        // Let's detect if transform is active.
        // If we want to constrain it, we need to know the dimensions.

        // If we want to constrain it, we need to know the dimensions.
        handle.setPointerCapture(e.pointerId);
    });

    handle.addEventListener('pointermove', (e: any) => {
        if (!isDragging) return;
        e.preventDefault();

        const dx = e.clientX - startX;
        const dy = e.clientY - startY;

        const rect = picker.getBoundingClientRect();
        const width = rect.width;
        const height = rect.height;

        let newLeft = initialLeft + dx;
        let newTop = initialTop + dy;

        // Constrain to viewport
        const viewportW = window.innerWidth;
        const viewportH = window.innerHeight;

        // Clamp (newLeft, newTop) ensures the top-left corner is within [0, W-w] and [0, H-h]
        newLeft = Math.max(0, Math.min(newLeft, viewportW - width));
        newTop = Math.max(0, Math.min(newTop, viewportH - height));

        // Now apply to the element. 
        // If the element has transform: translate(-50%, -50%), then 'left' needs to be center.
        // rect.left is the visual left edge.
        // If we want visual left edge to be 'newLeft', and we have translate(-50%), 
        // then style.left should be newLeft + width/2.

        picker.style.margin = '0'; // Clear auto margins if any
        picker.style.transform = 'translate(0, 0)'; // Remove centering transform to simplify positioning
        picker.style.left = `${newLeft}px`;
        picker.style.top = `${newTop}px`;
    });

    handle.addEventListener('pointerup', (e: any) => {
        isDragging = false;
        handle.releasePointerCapture(e.pointerId);
    });
}

let refreshAdvancedPicker: (() => void) | null = null;
function initAdvancedPicker() {
    const closeBtn = document.getElementById('closeAdvancedPicker');
    const addFavBtn = document.getElementById('addFavoriteBtn');

    makeDraggable('advancedColorPicker');

    closeBtn?.addEventListener('click', () => {
        closeDialog('advancedColorPicker');
    });

    addFavBtn?.addEventListener('click', () => {
        const color = hexInput.value.toLowerCase();
        if (!favoriteColors.some(favorite => favorite.toLowerCase() === color)) {
            if (favoriteColors.length >= 4) {
                showToast(translate('toastMaxFavorites'), 'warning');
                return;
            }
            setFavoriteColors([...favoriteColors, color]);
            renderAdvancedFavorites();
            renderUIComponents();
            updateGlobalReferences();
            createIcons();
        }
    });

    const canvas = document.getElementById('colorCanvas') as HTMLCanvasElement;
    const hueSlider = document.getElementById('hueSlider') as HTMLInputElement;
    const rInput = document.getElementById('rInput') as HTMLInputElement;
    const gInput = document.getElementById('gInput') as HTMLInputElement;
    const bInput = document.getElementById('bInput') as HTMLInputElement;
    const hexInput = document.getElementById('hexInput') as HTMLInputElement;
    const applyBtn = document.getElementById('applyAdvancedColor');

    function updateFromHSB() {
        const rgb = hsbToRgb(currentPickerColor.h, currentPickerColor.s, currentPickerColor.v);
        rInput.value = rgb.r.toString();
        gInput.value = rgb.g.toString();
        bInput.value = rgb.b.toString();
        const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
        hexInput.value = hex.toUpperCase();
        document.getElementById('currentColorPreview')!.style.backgroundColor = hex;
        renderColorCanvas();
        updateCursorPosition();
    }

    canvas?.addEventListener('pointerdown', (e) => {
        const onMove = (pe: PointerEvent) => {
            const rect = canvas.getBoundingClientRect();
            let x = Math.max(0, Math.min(rect.width, pe.clientX - rect.left));
            let y = Math.max(0, Math.min(rect.height, pe.clientY - rect.top));
            currentPickerColor.s = (x / rect.width) * 100;
            currentPickerColor.v = 100 - (y / rect.height) * 100;
            updateFromHSB();
        };
        onMove(e);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', () => window.removeEventListener('pointermove', onMove), { once: true });
    });

    hueSlider?.addEventListener('input', (e: any) => {
        currentPickerColor.h = parseInt(e.target.value);
        updateFromHSB();
    });

    [rInput, gInput, bInput].forEach(inp => {
        inp.addEventListener('change', () => {
            const [r, g, b] = [rInput, gInput, bInput].map(i => Math.max(0, Math.min(255, Math.round(toNumber(i.value, 0)))));
            const hsb = rgbToHsb(r, g, b);
            currentPickerColor = hsb;
            hueSlider.value = hsb.h.toString();
            updateFromHSB();
        });

        // Custom arrows logic
        const arrows = inp.parentElement!.querySelector('.input-arrows');
        arrows?.querySelector('.arrow-up')?.addEventListener('click', () => {
            inp.value = Math.min(255, parseInt(inp.value || '0') + 1).toString();
            inp.dispatchEvent(new Event('change'));
        });
        arrows?.querySelector('.arrow-down')?.addEventListener('click', () => {
            inp.value = Math.max(0, parseInt(inp.value || '0') - 1).toString();
            inp.dispatchEvent(new Event('change'));
        });
    });

    hexInput?.addEventListener('change', () => {
        const rgb = hexToRgb(hexInput.value);
        if (rgb) {
            const hsb = rgbToHsb(rgb.r, rgb.g, rgb.b);
            currentPickerColor = hsb;
            hueSlider.value = hsb.h.toString();
        }
        updateFromHSB(); // An invalid code goes back to the current colour
    });

    applyBtn?.addEventListener('click', () => {
        const color = hexInput.value;
        applySelectedColor(color);
        closeDialog('advancedColorPicker');
    });

    refreshAdvancedPicker = updateFromHSB;
    renderColorCanvas();
    renderAdvancedFavorites();
}

function renderAdvancedFavorites() {
    const container = document.getElementById('advancedFavorites');
    if (!container) return;

    container.innerHTML = favoriteColors.map((color, index) => `
        <div class="fav-item" data-index="${index}">
            <button type="button" class="fav-dot" style="background: ${color};" data-color="${color}" aria-label="${color}"></button>
            <div class="fav-controls">
                <button type="button" class="fav-action move-left" title="Mover izquierda" aria-label="Mover izquierda">
                    <i data-lucide="chevron-left"></i>
                </button>
                <button type="button" class="fav-action remove-fav" title="Eliminar" aria-label="Eliminar">
                    <i data-lucide="x"></i>
                </button>
                <button type="button" class="fav-action move-right" title="Mover derecha" aria-label="Mover derecha">
                    <i data-lucide="chevron-right"></i>
                </button>
            </div>
        </div>
    `).join('');

    createIcons();

    container.querySelectorAll('.fav-dot').forEach(dot => {
        dot.addEventListener('click', (e: any) => {
            const color = e.target.dataset.color;
            const rgb = hexToRgb(color);
            if (rgb) {
                currentPickerColor = rgbToHsb(rgb.r, rgb.g, rgb.b);
                const hueSlider = document.getElementById('hueSlider') as HTMLInputElement;
                hueSlider.value = currentPickerColor.h.toString();

                // Trigger update
                const rInput = document.getElementById('rInput') as HTMLInputElement;
                const gInput = document.getElementById('gInput') as HTMLInputElement;
                const bInput = document.getElementById('bInput') as HTMLInputElement;
                const hexInput = document.getElementById('hexInput') as HTMLInputElement;

                const rgbVal = hsbToRgb(currentPickerColor.h, currentPickerColor.s, currentPickerColor.v);
                rInput.value = rgbVal.r.toString();
                gInput.value = rgbVal.g.toString();
                bInput.value = rgbVal.b.toString();
                hexInput.value = color.toUpperCase();
                document.getElementById('currentColorPreview')!.style.backgroundColor = color;

                renderColorCanvas();
                updateCursorPosition();
            }
        });
    });

    container.querySelectorAll('.fav-action').forEach(btn => {
        btn.addEventListener('click', (e: any) => {
            e.stopPropagation();
            const item = btn.closest('.fav-item') as HTMLElement;
            const index = parseInt(item.dataset.index!);
            let newFavs = [...favoriteColors];

            if (btn.classList.contains('remove-fav')) {
                newFavs.splice(index, 1);
            } else if (btn.classList.contains('move-left') && index > 0) {
                [newFavs[index - 1], newFavs[index]] = [newFavs[index], newFavs[index - 1]];
            } else if (btn.classList.contains('move-right') && index < newFavs.length - 1) {
                [newFavs[index + 1], newFavs[index]] = [newFavs[index], newFavs[index + 1]];
            }

            setFavoriteColors(newFavs);
            renderAdvancedFavorites();
            renderUIComponents();
            updateGlobalReferences();
        });
    });
}

function renderColorCanvas() {
    const canvas = document.getElementById('colorCanvas') as HTMLCanvasElement;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    const w = canvas.width, h = canvas.height;

    ctx.fillStyle = `hsl(${currentPickerColor.h}, 100%, 50%)`;
    ctx.fillRect(0, 0, w, h);

    const whiteGrad = ctx.createLinearGradient(0, 0, w, 0);
    whiteGrad.addColorStop(0, '#fff');
    whiteGrad.addColorStop(1, 'transparent');
    ctx.fillStyle = whiteGrad;
    ctx.fillRect(0, 0, w, h);

    const blackGrad = ctx.createLinearGradient(0, 0, 0, h);
    blackGrad.addColorStop(0, 'transparent');
    blackGrad.addColorStop(1, '#000');
    ctx.fillStyle = blackGrad;
    ctx.fillRect(0, 0, w, h);
}

function updateCursorPosition() {
    const cursor = document.getElementById('colorCursor');
    if (cursor) {
        cursor.style.left = `${currentPickerColor.s}%`;
        cursor.style.top = `${100 - currentPickerColor.v}%`;
    }
}

function openAdvancedPicker() {
    if (!activePickerId) return;

    // Start from the colour in use
    const inUse: Record<string, string | undefined> = {
        colorPicker: lastBaseColor,
        canvasBgPicker: container?.dataset.bgColor,
        canvasBorderColorPicker: State.currentCanvasBorderColor
    };
    const current = customColors[activePickerId] || inUse[activePickerId] || '';
    const color = hexToRgb(current) ? current : '#ffffff';

    const rgb = hexToRgb(color);
    if (rgb) {
        currentPickerColor = rgbToHsb(rgb.r, rgb.g, rgb.b);
        const hueSlider = document.getElementById('hueSlider') as HTMLInputElement;
        if (hueSlider) hueSlider.value = currentPickerColor.h.toString();
        if (refreshAdvancedPicker) refreshAdvancedPicker();
    }

    openDialog('advancedColorPicker');
    updateCursorPosition();
}

function applySelectedColor(color: string) {
    if (!activePickerId) return;
    const picker = document.getElementById(activePickerId);
    if (!picker) return;

    // Persist in state
    customColors[activePickerId] = color;

    // Update the custom dot
    let customDot = picker.querySelector('.custom-selected-dot') as HTMLElement;
    if (customDot) {
        customDot.style.background = color;
        customDot.dataset.color = color;
        customDot.classList.remove('hidden');
        picker.querySelectorAll('.color-dot').forEach(d => d.classList.remove('active'));
        customDot.classList.add('active');
    }

    if (activePickerId === 'colorPicker') {
        markInkChosen();
        applyColor(color);
    } else if (activePickerId === 'canvasBgPicker') {
        if (container) {
            container.dataset.bgColor = color;
            updateCanvasBackground();
        }
    } else if (activePickerId === 'canvasBorderColorPicker') {
        if (container) {
            setCanvasBorderColor(color);
            updateCanvasBorder();
        }
    } else if (activePickerId === 'converterColorPicker') {
        const converter = pageRouter.getConverterInstance();
        if (converter) {
            converter.updateFilterColor(color);
        }
    }

    // Re-render UI to update dots if color was custom
    renderUIComponents();
    updateGlobalReferences();
    createIcons();
}

// Math helpers
function hsbToRgb(h: number, s: number, b: number) {
    s /= 100; b /= 100;
    const k = (n: number) => (n + h / 60) % 6;
    const f = (n: number) => b * (1 - s * Math.max(0, Math.min(k(n), 4 - k(n), 1)));
    return { r: Math.round(255 * f(5)), g: Math.round(255 * f(3)), b: Math.round(255 * f(1)) };
}

function rgbToHex(r: number, g: number, b: number) {
    return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}

function hexToRgb(hex: string) {
    const full = hex.trim().replace(/^#?([a-f\d])([a-f\d])([a-f\d])$/i, '#$1$1$2$2$3$3');
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(full);
    return result ? { r: parseInt(result[1], 16), g: parseInt(result[2], 16), b: parseInt(result[3], 16) } : null;
}

function rgbToHsb(r: number, g: number, b: number) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0, v = max;
    const d = max - min;
    s = max === 0 ? 0 : d / max;
    if (max !== min) {
        switch (max) {
            case r: h = (g - b) / d + (g < b ? 6 : 0); break;
            case g: h = (b - r) / d + 2; break;
            case b: h = (r - g) / d + 4; break;
        }
        h /= 6;
    }
    // Not rounded, so that a typed code comes back unchanged
    return { h: h * 360, s: s * 100, v: v * 100 };
}

function handleWheel(e: WheelEvent) {
    if (!State.workspaceActive || document.querySelector('.floating-window:not(.hidden)')) return;
    if (!workspace || !canvas) return;
    e.preventDefault();

    // 1. Get current physical position of drawing surface (container)
    const containerRect = container.getBoundingClientRect();

    // 2. Identify the logical "Scene" coordinate under the mouse
    // This is the invariant point we want to keep under the cursor.
    const sceneX = (e.clientX - containerRect.left) / State.workspaceScale;
    const sceneY = (e.clientY - containerRect.top) / State.workspaceScale;

    // 3. Calculate new scale
    const delta = -e.deltaY, factor = 1 + delta * 0.001;
    const newScale = Math.max(0.1, Math.min(5, State.workspaceScale * factor));

    if (newScale !== State.workspaceScale) {
        // 4. Stable "Initial" layout position (pan=0)
        // Since transform-origin is 0,0, the left edge visual position is: InitialLeft + PanX
        // So InitialLeft = current_left - current_pan
        const initialLayoutX = containerRect.left - workspacePan.x;
        const initialLayoutY = containerRect.top - workspacePan.y;

        setWorkspaceScale(newScale);

        // 5. Update Pan to keep the scene point at the same screen location
        // NewScreenPos = initialLayoutX + NewPan + (sceneX * newScale)
        // We want NewScreenPos to match e.clientX
        workspacePan.x = e.clientX - initialLayoutX - (sceneX * newScale);
        workspacePan.y = e.clientY - initialLayoutY - (sceneY * newScale);

        updateWorkspaceTransform();
        drawSelectionHighlights();

        const zInput = document.getElementById('zoomVal') as HTMLInputElement;
        const zSlider = document.getElementById('zoomSlider') as HTMLInputElement;
        if (zInput) zInput.value = Math.round(newScale * 100).toString();
        if (zSlider) zSlider.value = Math.round(newScale * 100).toString();
    }
}

let panStart = { x: 0, y: 0 }, moveStart = { x: 0, y: 0 }, selectStart = { x: 0, y: 0 }, resizeStart = { x: 0, y: 0 };
let resizeType = '', rotateStart = { angle: 0 }, initialTransformData: any = null;
const RESIZE_CURSORS: Record<string, string> = {
    t: 'ns-resize', b: 'ns-resize', l: 'ew-resize', r: 'ew-resize',
    tl: 'nwse-resize', br: 'nwse-resize', tr: 'nesw-resize', bl: 'nesw-resize'
};
const MIN_RESIZE = 0.05;
let dragFrame = 0;
let transformPivot = { x: 0, y: 0, minX: 0, minY: 0, width: 0, height: 0 };
let modeBeforeMiddleClick: string | null = null;

function updateCursor(e: PointerEvent) {
    if (!State.workspaceActive) {
        if (document.body.style.cursor !== 'default') {
            document.body.style.cursor = 'default';
        }
        return;
    }
    // 1. Priority: Active drag states (locked cursors)
    if (State.isPanning) { document.body.style.cursor = 'grabbing'; return; }
    if (State.isMoving) { document.body.style.cursor = 'move'; return; }
    if (State.isResizing) {
        document.body.style.cursor = RESIZE_CURSORS[resizeType];
        return;
    }
    if (State.isRotating) { document.body.style.cursor = 'grabbing'; return; }

    const target = e.target as HTMLElement;
    if (target.closest('.side-panel, .app-header, .floating-window')) {
        document.body.style.cursor = 'default'; return;
    }

    // 2. Hover states for different modes
    if (State.currentMode === 'pan') { document.body.style.cursor = 'grab'; }
    else if (State.currentMode === 'draw') { document.body.style.cursor = 'crosshair'; }
    else if (State.currentMode === 'select' || State.currentMode === 'transform') {
        const handle = target.closest('.resize-handle') as HTMLElement;
        if (handle) {
            const cursor = RESIZE_CURSORS[handle.dataset.type!] ?? 'grab';
            document.body.style.cursor = handle.style.cursor = cursor;
        } else {
            const { x: cx, y: cy } = getCanvasCoordinates(e);
            const bounds = getSelectedDataBounds();
            // Check if mouse is over any selected stroke or well within the selection box
            if (cx >= bounds.minX - 5 && cx <= bounds.maxX + 5 && cy >= bounds.minY - 5 && cy <= bounds.maxY + 5) {
                document.body.style.cursor = 'move';
            } else { document.body.style.cursor = 'default'; }
        }
    } else document.body.style.cursor = 'default';
}

function handlePointerDown(e: PointerEvent) {
    if (!State.workspaceActive) return;
    const target = e.target as HTMLElement;
    if (target.closest('.side-panel, .app-header, .floating-window, .settings-dropdown')) return;

    if (e.button === 1) {
        modeBeforeMiddleClick = State.currentMode; setMode('pan'); setPanning(true);
        panStart = { x: e.clientX, y: e.clientY }; return;
    }
    if (e.button !== 0) return;

    const { x: cx, y: cy } = getCanvasCoordinates(e);
    const handleEl = (e.target as HTMLElement).closest('.resize-handle') as HTMLElement;

    if (handleEl && (State.currentMode === 'select' || State.currentMode === 'transform')) {
        const bounds = getSelectedDataBounds();
        resizeType = handleEl.dataset.type!;
        initialTransformData = JSON.parse(JSON.stringify(signaturePad.toData()));
        transformPivot = {
            x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2,
            minX: bounds.minX, minY: bounds.minY, width: Math.max(1, bounds.maxX - bounds.minX), height: Math.max(1, bounds.maxY - bounds.minY)
        };
        if (resizeType === 'rotate') { setRotating(true); rotateStart.angle = Math.atan2(cy - transformPivot.y, cx - transformPivot.x); }
        else { setResizing(true, resizeType); resizeStart.x = cx; resizeStart.y = cy; }
        (e.target as HTMLElement).setPointerCapture(e.pointerId); return;
    }

    function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number) {
        const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
        if (l2 === 0) return Math.sqrt((px - x1) ** 2 + (py - y1) ** 2);
        let t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
        t = Math.max(0, Math.min(1, t));
        return Math.sqrt((px - (x1 + t * (x2 - x1))) ** 2 + (py - (y1 + t * (y2 - y1))) ** 2);
    }

    if (State.currentMode === 'select' || State.currentMode === 'transform') {
        const bounds = getSelectedDataBounds();
        const clickedInsideSelection = (cx >= bounds.minX && cx <= bounds.maxX && cy >= bounds.minY && cy <= bounds.maxY);
        const data = signaturePad.toData();
        let clickedStrokeIdx = -1;
        const actualScaleX = State.workspaceScale;

        // What is right under the pointer wins over what is only near it
        for (let i = data.length - 1; i >= 0 && clickedStrokeIdx === -1; i--) {
            if (isOnInk(data[i] as unknown as Stroke, cx, cy)) clickedStrokeIdx = i;
        }

        for (let i = data.length - 1; i >= 0 && clickedStrokeIdx === -1; i--) {
            const stroke = data[i];
            const baseSlop = 15 / actualScaleX;
            const radius = ((stroke.maxWidth + stroke.minWidth) / 2) + baseSlop;
            const tolerance = 12 / State.workspaceScale;
            const threshold = radius + tolerance;

            let sMinX = Infinity, sMinY = Infinity, sMaxX = -Infinity, sMaxY = -Infinity;
            for (const p of stroke.points) {
                if (p.x < sMinX) sMinX = p.x; if (p.x > sMaxX) sMaxX = p.x;
                if (p.y < sMinY) sMinY = p.y; if (p.y > sMaxY) sMaxY = p.y;
            }
            if (cx < sMinX - threshold || cx > sMaxX + threshold || cy < sMinY - threshold || cy > sMaxY + threshold) continue;

            if (isInsideImage(stroke, cx, cy)) { clickedStrokeIdx = i; break; }

            // Detailed Check: Distance to each segment
            for (let j = 0; j < stroke.points.length - 1; j++) {
                const p1 = stroke.points[j], p2 = stroke.points[j + 1];
                if (distToSegment(cx, cy, p1.x, p1.y, p2.x, p2.y) < threshold) {
                    clickedStrokeIdx = i; break;
                }
            }
            if (clickedStrokeIdx !== -1) break;

            // Single point stroke check
            if (stroke.points.length === 1) {
                const p = stroke.points[0];
                if (Math.sqrt((p.x - cx) ** 2 + (p.y - cy) ** 2) < threshold) {
                    clickedStrokeIdx = i; break;
                }
            }
        }

        if (clickedStrokeIdx !== -1) {
            if (!State.selectedStrokeIndices.includes(clickedStrokeIdx)) {
                if (!e.shiftKey && !e.ctrlKey) selectStrokes([clickedStrokeIdx]);
                else selectStrokes([...State.selectedStrokeIndices, clickedStrokeIdx]);
            } else if (e.ctrlKey) { selectStrokes(State.selectedStrokeIndices.filter(i => i !== clickedStrokeIdx)); return; }

            if (State.selectedStrokeIndices.includes(clickedStrokeIdx)) {
                startMoving(cx, cy);
            }
        } else {
            if (State.currentMode === 'select') {
                setSelecting(true); selectStart.x = cx; selectStart.y = cy;
                // If it's a fixed click on background, findStrokesInArea will handle deselection on Up
            } else if (clickedInsideSelection) {
                startMoving(cx, cy);
            } else {
                deselectStroke();
            }
        }
    } else if (State.currentMode === 'pan') {
        setPanning(true); panStart = { x: e.clientX, y: e.clientY };
    }
}

function startMoving(x: number, y: number) {
    setMoving(true); moveStart.x = x; moveStart.y = y;
    initialTransformData = JSON.parse(JSON.stringify(signaturePad.toData()));
}

/** Drawing that results from dragging the selection to (cx, cy) with the active handle. */
function getTransformedData(cx: number, cy: number, isFree: boolean) {
    // Only the selection is copied. The rest stay the same objects, so their shapes are not built again
    const data = [...initialTransformData];
    const selected = State.selectedStrokeIndices.filter(idx => data[idx])
        .map(idx => (data[idx] = { ...data[idx], points: data[idx].points.map((p: any) => ({ ...p })) }));

    if (State.isMoving) {
        const dx = cx - moveStart.x, dy = cy - moveStart.y;
        selected.forEach(stroke => stroke.points.forEach((p: any) => { p.x += dx; p.y += dy; }));
    } else if (State.isResizing) {
        const b = transformPivot;
        // The opposite side stays in place
        const isLeft = resizeType.includes('l'), isTop = resizeType.includes('t');
        const isSide = resizeType.length === 1;
        const width = b.width + (cx - resizeStart.x) * (isLeft ? -1 : 1);
        const height = b.height + (cy - resizeStart.y) * (isTop ? -1 : 1);
        let sx = /[lr]/.test(resizeType) ? Math.max(MIN_RESIZE, width / b.width) : 1;
        let sy = /[tb]/.test(resizeType) ? Math.max(MIN_RESIZE, height / b.height) : 1;
        // Corners keep the proportions, unless Shift is held
        if (!isSide && !isFree) {
            sx = sy = Math.max(MIN_RESIZE, (width * b.width + height * b.height) / (b.width ** 2 + b.height ** 2));
        }
        const x0 = isLeft ? b.minX + b.width : b.minX, y0 = isTop ? b.minY + b.height : b.minY;
        selected.forEach(stroke => {
            stroke.points.forEach((p: any) => { p.x = x0 + (p.x - x0) * sx; p.y = y0 + (p.y - y0) * sy; });
            stroke.minWidth *= (sx + sy) / 2; stroke.maxWidth *= (sx + sy) / 2;
        });
    } else if (State.isRotating) {
        const angle = Math.atan2(cy - transformPivot.y, cx - transformPivot.x) - rotateStart.angle;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        selected.forEach(stroke => stroke.points.forEach((p: any) => {
            const rx = p.x - transformPivot.x, ry = p.y - transformPivot.y;
            p.x = transformPivot.x + rx * cos - ry * sin; p.y = transformPivot.y + rx * sin + ry * cos;
        }));
    }
    return data;
}

function hideSelectionBox() {
    if (!selectionBox) return;
    selectionBox.style.display = 'none';
    selectionBox.style.width = '0';
    selectionBox.style.height = '0';
}

function endDrag() {
    cancelAnimationFrame(dragFrame);
    setPanning(false); setMoving(false); setResizing(false); setRotating(false); setSelecting(false);
}

/** The system took over the gesture: drop it without changing the drawing. */
function handlePointerCancel() {
    hideSelectionBox();
    if (modeBeforeMiddleClick) { setMode(modeBeforeMiddleClick); modeBeforeMiddleClick = null; }
    endDrag();
    paintSheet();
    updateSelectedBounds();
    drawSelectionHighlights();
}

function handlePointerMove(e: PointerEvent) {
    if (!State.workspaceActive) return;
    updateCursor(e);
    if (State.isPanning) {
        workspacePan.x += (e.clientX - panStart.x); workspacePan.y += (e.clientY - panStart.y);
        panStart = { x: e.clientX, y: e.clientY }; updateWorkspaceTransform(); return;
    }
    const { x: cx, y: cy } = getCanvasCoordinates(e);
    if (State.isSelecting && selectionBox) {
        const dx = Math.abs(cx - selectStart.x), dy = Math.abs(cy - selectStart.y);
        if (dx > 3 || dy > 3) {
            const x = Math.min(cx, selectStart.x), y = Math.min(cy, selectStart.y), w = Math.abs(cx - selectStart.x), h = Math.abs(cy - selectStart.y);
            selectionBox.style.display = 'block';
            selectionBox.style.left = x + 'px'; selectionBox.style.top = y + 'px'; selectionBox.style.width = w + 'px'; selectionBox.style.height = h + 'px';
        }
    } else if (State.isMoving || State.isResizing || State.isRotating) {
        // The drawing and its box move together, once per screen frame
        const isFree = e.shiftKey;
        cancelAnimationFrame(dragFrame);
        dragFrame = requestAnimationFrame(() => {
            const data = getTransformedData(cx, cy, isFree);
            paintSheet(data);
            updateSelectedBounds(data);
            drawSelectionHighlights(data);
        });
    }
}

function handlePointerUp(e: PointerEvent) {
    if (!State.workspaceActive) return;
    if (State.isPanning && modeBeforeMiddleClick) { setMode(modeBeforeMiddleClick); modeBeforeMiddleClick = null; }
    if (State.isSelecting) {
        setSelecting(false);
        hideSelectionBox();
        const { x: cx, y: cy } = getCanvasCoordinates(e);
        findStrokesInArea(selectStart.x, selectStart.y, cx, cy, e.shiftKey, e.ctrlKey);
        selectStart = { x: 0, y: 0 };
    }

    if (State.isMoving || State.isResizing || State.isRotating) {
        const { x: cx, y: cy } = getCanvasCoordinates(e);
        const data = getTransformedData(cx, cy, e.shiftKey);
        // A plain click must not add a step to the history
        if (JSON.stringify(data) !== JSON.stringify(initialTransformData)) {
            saveState();
            safeFromData(data);
        } else paintSheet();
        updateSelectedBounds();
        drawSelectionHighlights();
        syncControlsWithSelection();
    }
    endDrag();
}


function updateWorkspaceLayout() {
    const sidePanelEl = document.getElementById('sidePanel');

    // Sync Main Side Panel Width
    let panelWidth = 0;
    if (sidePanelEl && sidePanelEl.classList.contains('docked')) {
        if (sidePanelEl.classList.contains('minimized')) {
            panelWidth = 0;
        } else {
            // Always trust the stored width which is updated during resize
            panelWidth = parseInt(sidePanelEl.dataset.storedWidth || '320');
            // Apply it back to style to ensure it stays active
            sidePanelEl.style.width = panelWidth + 'px';
        }
    }
    document.documentElement.style.setProperty('--panel-width', panelWidth + 'px');

    // Reset other sidebar variables
    document.documentElement.style.setProperty('--sidebar-right-width', '0px');
    document.documentElement.style.setProperty('--sidebar-top-height', '0px');
    document.documentElement.style.setProperty('--sidebar-bottom-height', '0px');
    document.body.classList.remove('has-docked-right', 'has-docked-top', 'has-docked-bottom');

    resizeCanvas();
}

function initSidebarResizing() {
    const sideResizer = document.getElementById('sidePanelResizer'), sidePanelEl = document.getElementById('sidePanel');
    if (sideResizer && sidePanelEl) {
        let isResizing = false, startX = 0, startWidth = 0;
        sideResizer.addEventListener('pointerdown', (e) => {
            isResizing = true; startX = e.clientX; startWidth = sidePanelEl.offsetWidth;
            sideResizer.setPointerCapture(e.pointerId); document.body.classList.add('resizing'); e.preventDefault(); e.stopPropagation();
        });
        window.addEventListener('pointermove', (e) => {
            if (!isResizing) return;
            const newWidth = Math.max(260, Math.min(800, startWidth + (e.clientX - startX)));
            document.documentElement.style.setProperty('--panel-width', newWidth + 'px');
            sidePanelEl.style.width = newWidth + 'px';
            sidePanelEl.dataset.storedWidth = newWidth.toString();
            // Don't call updateWorkspaceLayout here to avoid flickering, just update the width
        });
        window.addEventListener('pointerup', (e) => {
            if (isResizing) {
                isResizing = false;
                sideResizer.releasePointerCapture(e.pointerId);
                document.body.classList.remove('resizing');
                updateWorkspaceLayout();
            }
        });
    }
}

const NON_TEXT_INPUTS = ['range', 'checkbox', 'color', 'button', 'file'];

/** True while the focus is on a field where the keys must write or choose. */
function isTyping(): boolean {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement) return !NON_TEXT_INPUTS.includes(el.type);
    return el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
}

const MODE_KEYS: Record<string, string> = { p: 'draw', v: 'select', t: 'transform', h: 'pan' };

function handleKeyDown(e: KeyboardEvent) {
    const key = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
    if (key === 'escape') closeSettingsMenu();
    // The converter page and the open windows keep the usual keys of the browser
    if (!State.workspaceActive || isTyping() || e.altKey) return;
    // Changing the drawing halfway through a stroke would leave signature_pad stuck
    if (isDrawingStroke()) { if (ctrl) e.preventDefault(); return; }

    const hasSelection = State.selectedStrokeIndices.length > 0;
    if (ctrl) {
        if (key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
        else if (key === 'y') { e.preventDefault(); redo(); }
        else if (key === 'a') {
            e.preventDefault();
            const data = signaturePad.toData();
            if (data.length === 0) return;
            if (State.currentMode !== 'transform') setMode('select');
            selectStrokes(data.map((_, i) => i));
        }
        else if (key === 'c' && hasSelection) { e.preventDefault(); copySelection(); }
        else if (key === 'v' && State.clipboardStrokes.length > 0) {
            e.preventDefault();
            if (State.currentMode !== 'transform') setMode('select');
            pasteSelection();
        }
        return;
    }
    if ((key === 'delete' || key === 'backspace') && hasSelection) { e.preventDefault(); deleteSelection(); }
    if (MODE_KEYS[key]) setMode(MODE_KEYS[key]);
    if (key === 'm') toggleSidePanel();
}

function findStrokesInArea(x1: number, y1: number, x2: number, y2: number, shift: boolean, ctrl: boolean) {
    const data = signaturePad.toData(), found: number[] = [];
    const actualScaleX = State.workspaceScale;
    const isClick = (Math.abs(x2 - x1) * actualScaleX) < 5 && (Math.abs(y2 - y1) * actualScaleX) < 5;
    const midX = (x1 + x2) / 2, midY = (y1 + y2) / 2;
    function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number) {
        const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
        if (l2 === 0) return Math.sqrt((px - x1) ** 2 + (py - y1) ** 2);
        let t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
        t = Math.max(0, Math.min(1, t));
        return Math.sqrt((px - (x1 + t * (x2 - x1))) ** 2 + (py - (y1 + t * (y2 - y1))) ** 2);
    }

    data.forEach((stroke, idx) => {
        if (!stroke) return;
        let match = false;
        const hitSlop = 15 / actualScaleX;
        const radius = (((stroke.maxWidth || 0) + (stroke.minWidth || 0)) / 2) + hitSlop;
        const tolerance = 12 / State.workspaceScale;
        const threshold = radius + tolerance;

        let sMinX = Infinity, sMinY = Infinity, sMaxX = -Infinity, sMaxY = -Infinity;
        for (const p of stroke.points) {
            if (p.x < sMinX) sMinX = p.x; if (p.x > sMaxX) sMaxX = p.x;
            if (p.y < sMinY) sMinY = p.y; if (p.y > sMaxY) sMaxY = p.y;
        }

        if (isClick) {
            if (midX >= sMinX - threshold && midX <= sMaxX + threshold && midY >= sMinY - threshold && midY <= sMaxY + threshold) {
                match = isInsideImage(stroke, midX, midY);
                for (let j = 0; !match && j < stroke.points.length - 1; j++) {
                    if (distToSegment(midX, midY, stroke.points[j].x, stroke.points[j].y, stroke.points[j + 1].x, stroke.points[j + 1].y) < threshold) {
                        match = true; break;
                    }
                }
                if (!match && stroke.points.length === 1) {
                    const p = stroke.points[0];
                    if (Math.sqrt((p.x - midX) ** 2 + (p.y - midY) ** 2) < threshold) match = true;
                }
            }
        } else {
            // Drag Selection (Marquee)
            const l = Math.min(x1, x2), r = Math.max(x1, x2), t = Math.min(y1, y2), b = Math.max(y1, y2);
            // Check if bounding boxes overlap at all
            if (sMaxX < l || sMinX > r || sMaxY < t || sMinY > b) {
                match = false;
            } else {
                // Detailed check: if any point is inside
                if (stroke.points.some((p: any) => p.x >= l && p.x <= r && p.y >= t && p.y <= b)) match = true;
            }
        }

        if (match) found.push(idx);
    });
    if (ctrl && isClick) {
        if (found.length > 0) {
            const idx = found[0], i = State.selectedStrokeIndices.indexOf(idx);
            let next = [...State.selectedStrokeIndices]; if (i > -1) next.splice(i, 1); else next.push(idx);
            selectStrokes(next);
        }
    } else if (shift) selectStrokes([...new Set([...State.selectedStrokeIndices, ...found])]);
    else { if (found.length > 0) selectStrokes(found); else if (isClick) deselectStroke(); }
}

// Selecting is not an edit: it neither adds a step to the history nor discards what can be redone
function selectStrokes(indices: number[]) {
    if (indices.length === State.selectedStrokeIndices.length && indices.every((v, i) => v === State.selectedStrokeIndices[i])) return;
    setSelectedIndices(indices);

    updateTransformPanelState();
    updateSelectionInfo();

    updateSelectedBounds(); drawSelectionHighlights(); syncControlsWithSelection();
    updateStrokeStyles();
}

function deselectStroke() {
    if (State.selectedStrokeIndices.length === 0) return;
    setSelectedIndices([]);

    updateTransformPanelState();
    updateSelectionInfo();

    updateSelectedBounds(); drawSelectionHighlights();
}
