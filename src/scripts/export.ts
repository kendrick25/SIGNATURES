import { State, signaturePad, colorLayer, setExportClipOutOfBounds } from '@/scripts/state';
import { getExportCanvas, getExportSvg, showToast } from '@/scripts/canvas';
import { getExportLayout } from '@/scripts/export-layout';
import { updateExportDpi, updateExportQuality } from '@/scripts/main';
import { createIcons, translate } from '@/scripts/data';
import { openDialog } from '@/scripts/dialog';
import {
    RasterFormat, blobToDataUrl, downloadBlob, encodeCanvas, flattenCanvas, getExtensionFor, isOpaqueFormat
} from '@/scripts/image-encoders';

const PREVIEW_MAX_SIDE = 1200;
const PREVIEW_DELAY_MS = 80;

function requireSignature(): boolean {
    if (signaturePad && signaturePad.toData().length > 0) return true;
    showToast(translate('toastSignFirst'), 'error');
    return false;
}

function getLuminance(color: string): number {
    const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color);
    const [r, g, b] = hex ? hex.slice(1).map(v => parseInt(v, 16)) : (color.match(/[\d.]+/g) ?? [0, 0, 0]).map(Number);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/** Backdrop for formats without transparency. White, unless the ink would vanish on it. */
function getBackdrop(): string {
    const background = colorLayer?.style.backgroundColor;
    if (background && background !== 'transparent' && !/,\s*0\)$/.test(background)) return '#ffffff';

    const strokes = signaturePad.toData();
    const light = strokes.filter(stroke => getLuminance(stroke.penColor || '#000000') > 0.8).length;
    return light > strokes.length / 2 ? '#000000' : '#ffffff';
}

async function buildExportBlob(format: string): Promise<Blob> {
    if (format === 'SVG') return new Blob([getExportSvg()], { type: 'image/svg+xml' });
    return encodeCanvas(getExportCanvas(), format as RasterFormat, {
        quality: State.exportQuality,
        backdrop: getBackdrop()
    });
}

async function copyImage(format: string) {
    if (format === 'SVG') {
        await navigator.clipboard.writeText(getExportSvg());
        showToast(translate('toastSvgCopied'));
        return;
    }
    // PNG is the only image type that every clipboard accepts
    const canvas = getExportCanvas();
    const png = encodeCanvas(isOpaqueFormat(format) ? flattenCanvas(canvas, getBackdrop()) : canvas, 'PNG');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    showToast(translate('toastImageCopied'));
}

/** Runs the action chosen in the export window. */
export async function runExport() {
    if (!requireSignature()) return;
    const format = State.exportFormat;
    const action = State.exportAction;

    try {
        if (action === 'copy') {
            await copyImage(format);
        } else if (action === 'base64') {
            await navigator.clipboard.writeText(await blobToDataUrl(await buildExportBlob(format)));
            showToast(translate('toastBase64Copied'));
        } else {
            downloadBlob(await buildExportBlob(format), `firma-${Date.now()}.${getExtensionFor(format)}`);
            showToast(translate('toastDownloaded').replace('{format}', format));
        }
    } catch (err) {
        console.error('Export failed:', err);
        showToast(translate(action === 'download' ? 'toastExportError' : 'toastCopyError'), 'error');
    }
}

export function triggerExport() {
    if (!requireSignature()) return;

    openDialog('exportModal');
    setExportClipOutOfBounds(true);
    const clipToggle = document.getElementById('modalClipToggle') as HTMLInputElement | null;
    if (clipToggle) clipToggle.checked = true;

    updateModalContext();
    updateExportQuality(State.exportQuality * 100);
    updateExportDpi(State.exportDpi);
    updateExportPreview();
}

/** Syncs the buttons and groups of the export window with the chosen format and action. */
export function updateModalContext() {
    const format = State.exportFormat;
    const action = State.exportAction;

    document.querySelectorAll<HTMLElement>('#modalFormatSelector .preset-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.format === format);
    });
    document.querySelectorAll<HTMLElement>('#modalActionSelector .preset-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.action === action);
    });

    const qualityGroup = document.getElementById('modalQualityGroup');
    if (qualityGroup) qualityGroup.style.display = (format === 'JPG' || format === 'WEBP') ? 'flex' : 'none';

    const textArea = document.getElementById('base64TextArea') as HTMLTextAreaElement | null;
    document.getElementById('base64OutputGroup')?.classList.toggle('hidden', action !== 'base64');
    if (textArea) textArea.disabled = action !== 'base64';

    const buttonText = document.getElementById('finalBtnText');
    if (buttonText) buttonText.textContent = translate(action === 'download' ? 'confirmExport' : 'confirmCopy');

    const button = document.getElementById('finalExportBtn');
    if (button) {
        button.querySelector('i, svg')?.remove();
        const icon = document.createElement('i');
        icon.dataset.lucide = action === 'download' ? 'download' : (action === 'copy' ? 'copy' : 'file-code');
        button.prepend(icon);
        createIcons();
    }
}

let previewTimer: ReturnType<typeof setTimeout> | undefined;
let previewRun = 0;

/** Refreshes the preview once the controls stop moving. */
export function updateExportPreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
        renderExportPreview().catch(err => console.error('Preview failed:', err));
    }, PREVIEW_DELAY_MS);
}

async function renderExportPreview() {
    const preview = document.getElementById('exportPreviewContainer');
    if (!preview || preview.offsetParent === null) return;

    const run = ++previewRun;
    const format = State.exportFormat;
    const { width, height } = getExportLayout();

    const dimensions = document.getElementById('previewDimensions');
    const formatLabel = document.getElementById('previewFormat');
    if (dimensions) dimensions.textContent = `${width} × ${height} px`;
    if (formatLabel) formatLabel.textContent = format;

    let blob: Blob;
    if (format === 'SVG') {
        blob = await buildExportBlob('SVG');
    } else {
        // A reduced render keeps the sliders fluid; the export always uses the full size
        const canvas = getExportCanvas(PREVIEW_MAX_SIDE);
        const isDisplayable = format === 'PNG' || format === 'JPG' || format === 'WEBP';
        blob = await encodeCanvas(
            isOpaqueFormat(format) ? flattenCanvas(canvas, getBackdrop()) : canvas,
            isDisplayable ? format : 'PNG',
            { quality: State.exportQuality }
        );
    }
    const image = document.createElement('img');
    image.alt = '';
    image.src = await blobToDataUrl(blob);
    if (run !== previewRun) return;
    preview.replaceChildren(image);

    const textArea = document.getElementById('base64TextArea') as HTMLTextAreaElement | null;
    if (!textArea) return;
    const code = State.exportAction === 'base64' ? await blobToDataUrl(await buildExportBlob(format)) : '';
    if (run === previewRun) textArea.value = code;
}
