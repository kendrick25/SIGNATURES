import { State, colorLayer, container } from '@/scripts/state';
import { hexToRgba, showToast } from '@/scripts/canvas';
import { translate } from '@/scripts/data';
import { closeDialog, openDialog } from '@/scripts/dialog';
import { decodeHeic, detectFileKind } from '@/scripts/file-kind';
import { blobToDataUrl, encodeCanvas, getCanvasContext, getCanvasFitFactor, type RasterFormat } from '@/scripts/image-encoders';
import { MAX_TRACED_STROKES, type TraceResult } from '@/scripts/image-tracing';
import type { TraceRequest } from '@/scripts/image-tracing.worker';
import { createImageItem, loadImage, type SheetPicture } from '@/scripts/sheet-image';
import { paintStroke, type Stroke } from '@/scripts/stroke-engine';

const MB = 1024 * 1024;
export const IMPORT_LIMITS = {
    maxBytes: 20 * MB,
    /** Larger pictures are reduced to this side. It covers a 4K export. */
    maxSide: 3840
} as const;

/** Side of the copy that is traced. Only larger images are reduced: the tracing reads the original pixels. */
const TRACE_SIDE = 2000;
const SVG_SIDE = 2000;
const JPEG_QUALITY = 0.95;
const DEFAULT_SIZE = 80;
/** Below this difference with the sheet, out of 255, a colour is hard to see. */
const MIN_INK_CONTRAST = 72;

/** Formats that are kept. The browser cannot write the others, so they become PNG. */
const KEPT_FORMATS: Record<string, RasterFormat> = {
    'image/jpeg': 'JPG', 'image/webp': 'WEBP', 'image/heic': 'JPG', 'image/heif': 'JPG', 'image/avif': 'WEBP'
};

type ImportMode = 'original' | 'vector';
type InkSource = 'original' | 'panel';
type Status = 'empty' | 'loading' | 'ready' | 'error';

interface Source {
    picture: SheetPicture;
    format: string;
    /** Copy at the size used for tracing. Made the first time it is needed. */
    pixels?: ImageData;
}

let status: Status = 'empty';
let source: Source | null = null;
let mode: ImportMode = 'original';
let inkSource: InkSource = 'original';
/** Colours of the image whose parts are not converted. */
let removedColors: string[] = [];
let sizes: Record<ImportMode, number> = { original: DEFAULT_SIZE, vector: DEFAULT_SIZE };
let trace: TraceResult | null = null;
let traceError = false;
let tracer: Worker | null = null;
let traceRun = 0;
let isTracing = false;
let loadRun = 0;
let previewTimer: ReturnType<typeof setTimeout> | undefined;

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
const sliderValue = (id: string) => Number(byId<HTMLInputElement>(id)?.value);

export function triggerImport() {
    reset();
    openDialog('importModal');
}

function reset() {
    loadRun++;
    clearTimeout(previewTimer);
    dropTrace();
    source = null;
    setStatus('empty');
}

export function initImportDialog(onImport: (strokes: Stroke[]) => void) {
    const dialog = byId('importModal'), input = byId<HTMLInputElement>('importInput'), area = byId('importDropArea');
    const stage = byId('importPreviewStage');
    if (!dialog || !input || !area || !stage) return;

    byId('closeImportModal')?.addEventListener('click', () => closeDialog('importModal'));
    byId('importReplaceBtn')?.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
        const file = input.files?.[0];
        input.value = ''; // Choosing the same file again must also count as a change
        if (file) loadFile(file);
    });

    // The whole window takes the file: a miss would make the browser open it and lose the drawing
    dialog.addEventListener('dragover', e => { e.preventDefault(); area.classList.add('drag-over'); });
    dialog.addEventListener('dragleave', e => {
        if (!dialog.contains(e.relatedTarget as Node | null)) area.classList.remove('drag-over');
    });
    dialog.addEventListener('drop', e => {
        e.preventDefault();
        area.classList.remove('drag-over');
        const file = e.dataTransfer?.files[0];
        if (file) loadFile(file);
    });

    dialog.querySelectorAll<HTMLElement>('[data-import-mode]').forEach(button => button.addEventListener('click', () => {
        mode = button.dataset.importMode as ImportMode;
        syncControls();
        schedulePreview();
    }));
    dialog.querySelectorAll<HTMLElement>('[data-import-ink]').forEach(button => button.addEventListener('click', () => {
        inkSource = button.dataset.importInk as InkSource;
        syncControls();
        schedulePreview();
    }));
    byId('importColors')?.addEventListener('click', e => {
        const color = (e.target as HTMLElement).closest<HTMLElement>('[data-color]')?.dataset.color;
        if (!color) return;
        removedColors = removedColors.includes(color) ? removedColors.filter(other => other !== color) : [...removedColors, color];
        dropTrace();
        syncControls();
        schedulePreview();
    });
    byId('importSizeSlider')?.addEventListener('input', () => {
        sizes[mode] = sliderValue('importSizeSlider');
        syncControls();
        schedulePreview();
    });

    byId('finalImportBtn')?.addEventListener('click', () => {
        const strokes = status === 'ready' ? buildStrokes() : [];
        if (strokes.length === 0) return;
        closeDialog('importModal');
        onImport(strokes);
        showToast(translate(mode === 'vector' ? 'toastVectorImported' : 'toastPictureImported').replace('{count}', String(strokes.length)));
    });
}

// --- Loading ---

async function loadFile(file: File) {
    const run = ++loadRun;
    dropTrace();
    source = null;
    removedColors = [];
    renderColors([]);
    if (file.size > IMPORT_LIMITS.maxBytes) {
        setStatus('error', 'importTooLarge');
        return;
    }

    setStatus('loading');
    try {
        const loaded = await readSource(file);
        if (run !== loadRun) return;
        source = loaded;

        const share = Math.max(loaded.picture.width / container.offsetWidth, loaded.picture.height / container.offsetHeight);
        sizes = { original: Math.max(5, Math.min(DEFAULT_SIZE, Math.round(share * 100))), vector: DEFAULT_SIZE };
        setStatus('ready');
        schedulePreview();
    } catch (err) {
        if (run !== loadRun) return;
        console.error('Import failed:', err);
        setStatus('error', 'importUnreadable');
    }
}

async function readSource(file: File): Promise<Source> {
    const { kind, normalizedMime } = await detectFileKind(file);
    if (kind !== 'image' && kind !== 'heic') throw new Error(`Not an image: ${kind}`);
    if (normalizedMime === 'image/svg+xml' || /\.svg$/i.test(file.name)) return readSvg(await file.text());

    const element = await loadImage(await blobToDataUrl(kind === 'heic' ? await decodeHeic(file) : file));
    const { naturalWidth, naturalHeight } = element;
    const factor = getCanvasFitFactor(naturalWidth, naturalHeight, IMPORT_LIMITS.maxSide);
    const canvas = drawToCanvas(element, naturalWidth * factor, naturalHeight * factor);

    // Written again in its own format: the location and other data of a photo must not reach the exported SVG
    const format = KEPT_FORMATS[normalizedMime ?? file.type] ?? 'PNG';
    const dataUrl = await blobToDataUrl(await encodeCanvas(canvas, format, { quality: JPEG_QUALITY }));
    return { picture: { element: await loadImage(dataUrl), dataUrl, width: canvas.width, height: canvas.height }, format };
}

/** Shown as an image, an SVG runs no scripts and loads nothing from outside. */
async function readSvg(text: string): Promise<Source> {
    const svg = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
    if (svg.nodeName !== 'svg') throw new Error('Invalid SVG');

    // Without an absolute size each browser picks its own
    const absolute = (name: string) => {
        const value = svg.getAttribute(name) ?? '';
        return /^[\d.]+(px)?$/.test(value.trim()) ? parseFloat(value) : 0;
    };
    const box = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
    let width = absolute('width'), height = absolute('height');
    if (!(width > 0 && height > 0)) {
        [width, height] = box.length === 4 && box[2] > 0 && box[3] > 0 ? [box[2], box[3]] : [300, 150];
    }
    if (!svg.hasAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const factor = SVG_SIDE / Math.max(width, height);
    width *= factor;
    height *= factor;
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));

    const dataUrl = await blobToDataUrl(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
    return { picture: { element: await loadImage(dataUrl), dataUrl, width, height }, format: 'SVG' };
}

function drawToCanvas(element: HTMLImageElement, width: number, height: number): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    const ctx = getCanvasContext(canvas);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(element, 0, 0, canvas.width, canvas.height);
    return canvas;
}

// --- Strokes ---

/** Forgets the current result and stops the one on its way. */
function dropTrace() {
    trace = null;
    traceError = false;
    traceRun++;
    if (isTracing) {
        tracer?.terminate();
        tracer = null;
        isTracing = false;
    }
}

function requestTrace() {
    if (!source || isTracing) return;
    if (!source.pixels) {
        const { element, width, height } = source.picture;
        const factor = Math.min(1, TRACE_SIDE / Math.max(width, height));
        const canvas = drawToCanvas(element, width * factor, height * factor);
        source.pixels = getCanvasContext(canvas).getImageData(0, 0, canvas.width, canvas.height);
    }

    if (!tracer) {
        tracer = new Worker(new URL('./image-tracing.worker.ts', import.meta.url), { type: 'module' });
        tracer.onmessage = ({ data }: MessageEvent<{ id: number; result: TraceResult }>) => {
            if (data.id === traceRun) finishTrace(data.result);
        };
        tracer.onerror = event => {
            console.error('Tracing failed:', event.message);
            dropTrace();
            traceError = true;
            renderPreview();
        };
    }
    isTracing = true;
    const request: TraceRequest = { id: traceRun, image: source.pixels, excluded: removedColors };
    tracer.postMessage(request);
}

function finishTrace(result: TraceResult) {
    isTracing = false;
    trace = result;
    renderColors(result.colors);
    renderPreview();
}

/** What would land on the sheet with the chosen settings, centred and at its final size. */
function buildStrokes(): Stroke[] {
    if (!source) return [];
    if (mode === 'original') return fitToSheet([createImageItem(source.picture)]);
    const strokes = trace?.strokes ?? [];
    if (inkSource === 'original') return fitToSheet(strokes);
    const ink = hexToRgba(State.lastBaseColor, State.currentAlpha);
    return fitToSheet(strokes.map(stroke => ({ ...stroke, penColor: ink, color: ink })));
}

function fitToSheet(strokes: Stroke[]): Stroke[] {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    strokes.forEach(({ points, maxWidth }) => points.forEach(({ x, y }) => {
        const reach = maxWidth / 2;
        minX = Math.min(minX, x - reach); minY = Math.min(minY, y - reach);
        maxX = Math.max(maxX, x + reach); maxY = Math.max(maxY, y + reach);
    }));
    if (minX === Infinity) return [];

    const { offsetWidth, offsetHeight } = container;
    const factor = Math.min(offsetWidth / (maxX - minX), offsetHeight / (maxY - minY)) * sizes[mode] / 100;
    return strokes.map(stroke => ({
        ...stroke,
        minWidth: stroke.minWidth * factor,
        maxWidth: stroke.maxWidth * factor,
        points: stroke.points.map(p => ({
            ...p,
            x: offsetWidth / 2 + (p.x - (minX + maxX) / 2) * factor,
            y: offsetHeight / 2 + (p.y - (minY + maxY) / 2) * factor
        }))
    }));
}

function getSheetColor(): string {
    const background = colorLayer?.style.backgroundColor;
    return background && background !== 'transparent' && !/,\s*0\)$/.test(background)
        ? background
        : getComputedStyle(document.body).getPropertyValue('--paper').trim();
}

function isEasyToSee(color: string): boolean {
    if (color === 'transparent') return false;
    const channels = (value: string) => (value.startsWith('#')
        ? [1, 3, 5].map(at => parseInt(value.slice(at, at + 2), 16))
        : (value.match(/[\d.]+/g) ?? [0, 0, 0]).map(Number));
    const ink = channels(color), sheet = channels(getSheetColor());
    return [0, 1, 2].some(k => Math.abs(ink[k] - sheet[k]) >= MIN_INK_CONTRAST);
}

// --- Window ---

function setStatus(next: Status, errorKey?: string) {
    status = next;
    const isReady = next === 'ready';
    byId('importDropArea')?.classList.toggle('hidden', isReady);
    byId('importPreview')?.classList.toggle('hidden', !isReady);
    byId('importReplaceBtn')?.classList.toggle('hidden', !isReady);
    byId('importDropArea')?.classList.toggle('is-error', next === 'error');
    byId('importDropArea')?.setAttribute('aria-busy', String(next === 'loading'));

    const titleKey = next === 'loading' ? 'importLoading' : errorKey ?? 'importDrop';
    const megabytes = String(IMPORT_LIMITS.maxBytes / MB);
    const title = byId('importDropTitle'), hint = byId('importDropHint');
    if (title) title.textContent = translate(titleKey).replace('{size}', megabytes);
    if (hint) hint.textContent = translate(next === 'error' ? 'importRetry' : 'importFormats').replace('{size}', megabytes);

    byId('importPreview')?.replaceChildren();
    setDetails(next === 'error' ? translate(titleKey).replace('{size}', megabytes) : '—');
    syncControls();
}

function setDetails(text: string, label = '') {
    const details = byId('importDetails'), format = byId('importFormat');
    if (details) details.textContent = text;
    if (format) format.textContent = label;
}

function syncControls() {
    const press = (selector: string, isActive: (button: HTMLElement) => boolean) =>
        document.querySelectorAll<HTMLElement>(selector).forEach(button => {
            button.classList.toggle('active', isActive(button));
            button.setAttribute('aria-pressed', String(isActive(button)));
        });
    press('[data-import-mode]', button => button.dataset.importMode === mode);
    press('#importColors [data-color]', button => !removedColors.includes(button.dataset.color!));

    press('[data-import-ink]', button => button.dataset.importInk === inkSource);
    byId('importPanelSwatch')?.style.setProperty('--swatch', State.lastBaseColor);
    syncInkWarning();

    byId('importVectorFields')?.classList.toggle('hidden', mode !== 'vector');
    const hint = byId('importModeHint');
    if (hint) hint.textContent = translate(mode === 'vector' ? 'importVectorHint' : 'importOriginalHint');

    const slider = byId<HTMLInputElement>('importSizeSlider');
    if (slider) slider.value = String(sizes[mode]);
    const sizeValue = byId('importSizeVal');
    if (sizeValue) sizeValue.textContent = `${sizes[mode]}%`;

    const button = byId<HTMLButtonElement>('finalImportBtn');
    if (button) button.disabled = status !== 'ready' || (mode === 'vector' && !trace?.strokes.length);
}

/** The chosen colours are kept even when they are close to the sheet's, but the person is told. */
function syncInkWarning() {
    const warning = byId('importInkWarning');
    if (!warning) return;
    const used = (trace?.colors ?? []).filter(color => !removedColors.includes(color));
    const isPanel = inkSource === 'panel';
    const isHard = used.length > 0 && (isPanel ? !isEasyToSee(State.lastBaseColor) : used.some(color => !isEasyToSee(color)));
    warning.textContent = isHard ? translate(isPanel ? 'importPanelInkHidden' : 'importOriginalInkHidden') : '';
}

function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreview);
}

/** One button per colour of the image. */
function renderColors(colors: string[]) {
    const list = byId('importColors');
    if (!list) return;
    byId('importColorFields')?.classList.toggle('hidden', colors.length === 0);
    if (colors.join() === [...list.children].map(button => (button as HTMLElement).dataset.color).join()) return;
    list.replaceChildren(...colors.map(color => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'import-color';
        button.dataset.color = color;
        button.style.setProperty('--swatch', color);
        button.title = color;
        button.setAttribute('aria-label', color);
        return button;
    }));
    syncControls();
}

function renderPreview() {
    const preview = byId('importPreview');
    if (!preview || !source || status !== 'ready') return;
    if (mode === 'vector' && !trace && !traceError) {
        requestTrace();
        setDetails(translate('importTracing'), translate('importVectorLabel'));
        return; // The last preview stays until the new one is ready
    }

    const strokes = buildStrokes();
    const { offsetWidth, offsetHeight } = container;
    const ratio = window.devicePixelRatio || 1;
    const canvas = document.createElement('canvas');
    canvas.width = offsetWidth * ratio;
    canvas.height = offsetHeight * ratio;
    canvas.style.backgroundColor = getSheetColor();
    const ctx = getCanvasContext(canvas);
    ctx.scale(ratio, ratio);
    strokes.forEach(stroke => paintStroke(ctx, stroke));
    preview.replaceChildren(canvas);

    const { width, height } = source.picture;
    if (mode === 'original') setDetails(`${Math.round(width)} × ${Math.round(height)} px`, source.format);
    else setDetails(describeTrace(), translate('importVectorLabel'));
    syncControls();
}

function describeTrace(): string {
    if (!trace) return translate('importTraceError');
    const { strokes, isTruncated } = trace;
    if (strokes.length === 0) return translate(removedColors.length ? 'importAllRemoved' : 'importNoInk');
    if (isTruncated) return translate('importTooManyStrokes').replace('{count}', String(MAX_TRACED_STROKES));
    return translate(strokes.length === 1 ? 'importOneStroke' : 'importStrokes').replace('{count}', String(strokes.length));
}
