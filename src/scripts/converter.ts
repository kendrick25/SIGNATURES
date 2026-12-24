/// <reference types="vite/client" />
import { createIcons, renderColorPicker } from '@/scripts/data';
import { showToast } from '@/scripts/canvas';
import { pageRouter } from '@/scripts/router';
import {
    MAX_CANVAS_SIDE, RasterFormat, blobToDataUrl, downloadBlob, encodeCanvas, flattenCanvas, getCanvasFitFactor,
    getExtensionFor, isOpaqueFormat
} from '@/scripts/image-encoders';
import JSZip from 'jszip';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, PDFEmbeddedPage, PDFImage } from 'pdf-lib';
import {
    WatermarkConfig,
    WatermarkType,
    WatermarkMode,
    WatermarkPosition,
    FingerprintConfig,
    FingerprintMode,
    hasActiveWatermark,
    applyWatermarkToCanvas,
    embedLsbFingerprintOnCanvas,
    estimateLsbPixelsNeeded,
    embedFingerprintInRasterBlob,
    applyPdfFingerprint,
    extractFingerprintFromFile
} from '@/scripts/converter-security';

// Served with the app, so reading PDFs works offline and depends on no other site
GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const PDF_POINTS_PER_INCH = 72;
const PDF_RENDER_SCALE = 2;
const MAX_PDF_MARGIN = 100;
const BASE64_REFRESH_MS = 400;
/** Formats that can carry the fingerprint and be read back by the verifier. */
const FINGERPRINT_FORMATS = ['PNG', 'JPG', 'WEBP', 'BMP', 'SVG', 'PDF', 'BASE64'];

// Sizes in points
const PDF_PAGE_SIZES: Record<string, [number, number]> = {
    A4: [595.28, 841.89],
    Letter: [612, 792],
    Legal: [612, 1008]
};

type SourceType = 'image' | 'heic' | 'video' | 'pdf' | 'base64' | 'url';
type DetectedFileKind = 'image' | 'heic' | 'video' | 'pdf' | 'txt' | 'unknown';

interface DetectedFileInfo {
    kind: DetectedFileKind;
    normalizedMime?: string;
}

interface SelectedImage {
    file: File;
    preview: string;
    originalPreview?: string;
    appliedFilterColor?: string;
    name: string;
    width: number;
    height: number;
    pageIndex?: number;
    sourceIsPdf?: boolean;
    sourceUrl?: string;
    sourceType?: SourceType;
    sourceBadge?: string;
    decodedBlob?: Blob;
}

interface PdfOptions {
    centerHorizontal: boolean;
    centerVertical: boolean;
    margin: number;
    pageSize: string;
    fitToPage: boolean;
    coverSpace: boolean;
}

interface OutputFile {
    name: string;
    blob: Blob;
}

interface ConversionJob {
    id: string;
    format: string;
    /** The images themselves: their position in the gallery changes when others are deleted. */
    images: SelectedImage[];
    quality?: number;
    width?: number;
    height?: number;
    isProcessing?: boolean;
    selected?: boolean;
    pdfOptions?: PdfOptions;
    base64Result?: string;
    base64Run?: number;
}

export class ImageConverter {
    private selectedImages: SelectedImage[] = [];
    private conversionJobs: ConversionJob[] = [];
    private quality = 85;
    private currentFormat: string | null = null;
    private conversionJobCounter = 0;
    private selectedImageIndices: Set<number> = new Set();
    private isFilterEnabled = false;
    private filterColor = '#ffffff';
    private uploadStatusTimer: ReturnType<typeof setTimeout> | null = null;
    private wmPreviewSelectedIdx = 0;
    private wmPreviewRun = 0;
    private verifyFile: File | null = null;
    private isConverting = false;
    private base64RefreshTimer: ReturnType<typeof setTimeout> | undefined;
    private watermarkConfig: WatermarkConfig = {
        enabled: false,
        type: 'text',
        mode: 'single',
        text: '© IKANDI',
        color: '#ffffff',
        opacity: 0.35,
        fontScale: 0.05,
        rotation: 0,
        position: 'br',
        marginPercent: 0.03,
        textShadow: true,
        logoImage: null,
        logoScale: 0.25
    };
    private fingerprintConfig: FingerprintConfig = {
        enabled: false,
        code: '',
        mode: 'both'
    };

    constructor() {
        this.init();
    }

    private init() {
        this.attachUploadHandlers();
        this.attachTabHandlers();
        this.attachFormatButtons();
        this.attachActionButtons();
        this.attachUrlHandlers();
        this.attachFilterHandlers();
        this.attachWatermarkHandlers();
        this.attachFingerprintHandlers();
        this.initializeIcons();
    }

    private initializeIcons() {
        setTimeout(() => {
            try {
                createIcons();
            } catch (e) {
                console.warn('Could not initialize icons:', e);
            }
        }, 0);
    }

    // ==================== UPLOAD HANDLERS ====================
    private attachUploadHandlers() {
        const uploadArea = document.getElementById('uploadArea');
        const imageInput = document.getElementById('imageInput') as HTMLInputElement;

        if (!uploadArea || !imageInput) return;

        uploadArea.addEventListener('click', () => imageInput.click());
        // The input is focusable; do not reopen the picker when the click comes from it
        imageInput.addEventListener('click', (e) => e.stopPropagation());

        imageInput.addEventListener('change', (e) => {
            const input = e.target as HTMLInputElement;
            const files = Array.from(input.files || []);
            this.handleUploadedFiles(files);
            // Reset value to allow re-uploading the same file
            input.value = '';
        });

        uploadArea.addEventListener('dragover', (e) => {
            e.preventDefault();
            uploadArea.classList.add('drag-over');
        });

        uploadArea.addEventListener('dragleave', () => {
            uploadArea.classList.remove('drag-over');
        });

        uploadArea.addEventListener('drop', (e) => {
            e.preventDefault();
            uploadArea.classList.remove('drag-over');
            const files = Array.from(e.dataTransfer?.files || []);
            if (files.length > 0) {
                this.handleUploadedFiles(files);
            }
        });

        // A file dropped beside the area would replace the app with that file
        ['dragover', 'drop'].forEach(type => window.addEventListener(type, (e) => {
            if ((e as DragEvent).dataTransfer?.types.includes('Files')) e.preventDefault();
        }));
    }

    private setUploadStatus(message: string, type: 'info' | 'success' | 'warning' | 'error' = 'info', autoHideMs = 0) {
        const statusEl = document.getElementById('uploadStatus');
        if (!statusEl) return;

        if (this.uploadStatusTimer) {
            clearTimeout(this.uploadStatusTimer);
            this.uploadStatusTimer = null;
        }

        if (!message) {
            statusEl.textContent = '';
            statusEl.className = 'upload-status hidden';
            return;
        }

        statusEl.textContent = message;
        statusEl.className = `upload-status ${type}`;

        if (autoHideMs > 0) {
            this.uploadStatusTimer = setTimeout(() => {
                statusEl.textContent = '';
                statusEl.className = 'upload-status hidden';
                this.uploadStatusTimer = null;
            }, autoHideMs);
        }
    }

    private async detectFileKind(file: File): Promise<DetectedFileInfo> {
        const lowerName = file.name.toLowerCase();
        const mime = (file.type || '').toLowerCase();

        if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
            return { kind: 'pdf' };
        }

        if (lowerName.endsWith('.txt')) {
            return { kind: 'txt' };
        }

        // Inspect magic bytes first so extensionless files and mislabeled extensions (e.g. JPEG saved as .heic) work reliably
        try {
            const headBytes = new Uint8Array(await file.slice(0, 64).arrayBuffer());
            if (headBytes.length >= 4) {
                // PDF: %PDF-
                if (headBytes[0] === 0x25 && headBytes[1] === 0x50 && headBytes[2] === 0x44 && headBytes[3] === 0x46) {
                    return { kind: 'pdf' };
                }
                // JPEG: FF D8 FF
                if (headBytes[0] === 0xFF && headBytes[1] === 0xD8 && headBytes[2] === 0xFF) {
                    return { kind: 'image', normalizedMime: 'image/jpeg' };
                }
                // PNG: 89 50 4E 47 0D 0A 1A 0A
                if (
                    headBytes.length >= 8 &&
                    headBytes[0] === 0x89 && headBytes[1] === 0x50 && headBytes[2] === 0x4E && headBytes[3] === 0x47 &&
                    headBytes[4] === 0x0D && headBytes[5] === 0x0A && headBytes[6] === 0x1A && headBytes[7] === 0x0A
                ) {
                    return { kind: 'image', normalizedMime: 'image/png' };
                }
                // GIF: GIF87a / GIF89a
                const asciiHead = String.fromCharCode(...headBytes.slice(0, 12));
                if (asciiHead.startsWith('GIF87a') || asciiHead.startsWith('GIF89a')) {
                    return { kind: 'image', normalizedMime: 'image/gif' };
                }
                // WEBP: RIFF....WEBP
                if (asciiHead.startsWith('RIFF') && asciiHead.slice(8, 12) === 'WEBP') {
                    return { kind: 'image', normalizedMime: 'image/webp' };
                }
                // BMP: BM + valid DIB header size at byte offset 14
                if (
                    headBytes.length >= 18 &&
                    headBytes[0] === 0x42 && headBytes[1] === 0x4D
                ) {
                    const view = new DataView(headBytes.buffer, headBytes.byteOffset, headBytes.byteLength);
                    const dibSize = view.getUint32(14, true);
                    if ([12, 40, 52, 56, 64, 108, 124].includes(dibSize)) {
                        return { kind: 'image', normalizedMime: 'image/bmp' };
                    }
                }
                // TIFF: II*\0 or MM\0*
                if (
                    (headBytes[0] === 0x49 && headBytes[1] === 0x49 && headBytes[2] === 0x2A && headBytes[3] === 0x00) ||
                    (headBytes[0] === 0x4D && headBytes[1] === 0x4D && headBytes[2] === 0x00 && headBytes[3] === 0x2A)
                ) {
                    return { kind: 'image', normalizedMime: 'image/tiff' };
                }
                // ICO: 00 00 01 00
                if (headBytes[0] === 0x00 && headBytes[1] === 0x00 && headBytes[2] === 0x01 && headBytes[3] === 0x00) {
                    return { kind: 'image', normalizedMime: 'image/x-icon' };
                }
                // ISO BMFF container (HEIC/HEIF/AVIF/MP4/MOV)
                if (headBytes.length >= 12 && asciiHead.slice(4, 8) === 'ftyp') {
                    const brand = asciiHead.slice(8, 12).replace(/\0/g, ' ').trim().toLowerCase();
                    const compat = String.fromCharCode(...headBytes.slice(16)).toLowerCase();
                    if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs'].includes(brand)) {
                        return { kind: 'heic', normalizedMime: 'image/heic' };
                    }
                    if (brand === 'mif1' || brand === 'msf1') {
                        if (compat.includes('avif') || compat.includes('avis')) {
                            return { kind: 'image', normalizedMime: 'image/avif' };
                        }
                        return { kind: 'heic', normalizedMime: 'image/heif' };
                    }
                    if (['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'm4v', 'msnv', 'dash', 'qt'].includes(brand)) {
                        return { kind: 'video', normalizedMime: 'video/mp4' };
                    }
                }
                // WebM / Matroska: 1A 45 DF A3
                if (headBytes[0] === 0x1A && headBytes[1] === 0x45 && headBytes[2] === 0xDF && headBytes[3] === 0xA3) {
                    return { kind: 'video', normalizedMime: 'video/webm' };
                }
                // SVG text header
                const textHead = new TextDecoder('utf-8').decode(headBytes).replace(/^\uFEFF/, '').trimStart();
                if (textHead.startsWith('<svg') || (textHead.startsWith('<?xml') && textHead.includes('<svg'))) {
                    return { kind: 'image', normalizedMime: 'image/svg+xml' };
                }
            }
        } catch (err) {
            console.warn('Could not inspect file signature:', file.name, err);
        }

        // Fallback to extension and MIME type
        if (
            lowerName.endsWith('.heic') ||
            lowerName.endsWith('.heif') ||
            lowerName.endsWith('.heics') ||
            lowerName.endsWith('.heifs') ||
            mime === 'image/heic' ||
            mime === 'image/heif' ||
            mime === 'image/heic-sequence' ||
            mime === 'image/heif-sequence'
        ) {
            return { kind: 'heic', normalizedMime: 'image/heic' };
        }

        if (
            lowerName.endsWith('.mp4') ||
            lowerName.endsWith('.m4v') ||
            lowerName.endsWith('.webm') ||
            lowerName.endsWith('.mov') ||
            lowerName.endsWith('.ogv') ||
            mime.startsWith('video/')
        ) {
            return { kind: 'video', normalizedMime: mime.startsWith('video/') ? mime : 'video/mp4' };
        }

        if (
            mime.startsWith('image/') ||
            lowerName.endsWith('.png') ||
            lowerName.endsWith('.jpg') ||
            lowerName.endsWith('.jpeg') ||
            lowerName.endsWith('.webp') ||
            lowerName.endsWith('.gif') ||
            lowerName.endsWith('.bmp') ||
            lowerName.endsWith('.tif') ||
            lowerName.endsWith('.tiff') ||
            lowerName.endsWith('.svg') ||
            lowerName.endsWith('.ico') ||
            lowerName.endsWith('.avif')
        ) {
            return { kind: 'image', normalizedMime: mime.startsWith('image/') ? mime : undefined };
        }

        return { kind: 'unknown' };
    }

    private getExtension(filename: string): string {
        const lastDot = filename.lastIndexOf('.');
        return lastDot > 0 ? filename.slice(lastDot + 1).toLowerCase() : '';
    }

    private stripExtension(filename: string): string {
        const lastDot = filename.lastIndexOf('.');
        return lastDot > 0 ? filename.slice(0, lastDot) : filename;
    }

    private escapeHtmlAttr(value: string): string {
        return value
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    private async handleUploadedFiles(files: File[]) {
        const imageEntries: File[] = [];
        const heicFiles: File[] = [];
        const videoFiles: File[] = [];
        const pdfFiles: File[] = [];
        const txtFiles: File[] = [];
        const unsupportedFiles: string[] = [];

        for (const file of files) {
            const detected = await this.detectFileKind(file);
            switch (detected.kind) {
                case 'image': {
                    // Normalize missing or mismatched MIME types (e.g., JPEG with .heic extension)
                    const effectiveMime = detected.normalizedMime;
                    if (effectiveMime && file.type.toLowerCase() !== effectiveMime) {
                        imageEntries.push(new File([file], file.name, { type: effectiveMime }));
                    } else {
                        imageEntries.push(file);
                    }
                    break;
                }
                case 'heic':
                    heicFiles.push(file);
                    break;
                case 'video':
                    videoFiles.push(file);
                    break;
                case 'pdf':
                    pdfFiles.push(file);
                    break;
                case 'txt':
                    txtFiles.push(file);
                    break;
                default:
                    unsupportedFiles.push(file.name);
                    break;
            }
        }

        let loadedCount = 0;
        const failedFiles: string[] = [];

        if (imageEntries.length > 0) {
            const res = await this.handleImageFiles(imageEntries);
            loadedCount += res.loaded;
            failedFiles.push(...res.failed);
        }

        if (pdfFiles.length > 0) {
            const res = await this.handlePdfFiles(pdfFiles);
            loadedCount += res.loaded;
            failedFiles.push(...res.failed);
        }

        if (txtFiles.length > 0) {
            for (const file of txtFiles) {
                try {
                    await this.addFromText(await file.text(), this.stripExtension(file.name));
                    loadedCount++;
                } catch {
                    failedFiles.push(file.name);
                }
            }
        }

        if (heicFiles.length > 0) {
            const res = await this.handleHeicFiles(heicFiles);
            loadedCount += res.loaded;
            failedFiles.push(...res.failed);
        }

        if (videoFiles.length > 0) {
            const res = await this.handleVideoFiles(videoFiles);
            loadedCount += res.loaded;
            failedFiles.push(...res.failed);
        }

        if (failedFiles.length > 0 || unsupportedFiles.length > 0) {
            const parts: string[] = [];
            if (loadedCount > 0) {
                parts.push(`${loadedCount} cargado(s)`);
            }
            if (failedFiles.length > 0) {
                parts.push(`${failedFiles.length} no se pudo(ieron) leer: ${failedFiles.slice(0, 3).join(', ')}${failedFiles.length > 3 ? '…' : ''}`);
            }
            if (unsupportedFiles.length > 0) {
                parts.push(`${unsupportedFiles.length} no compatible(s): ${unsupportedFiles.slice(0, 3).join(', ')}${unsupportedFiles.length > 3 ? '…' : ''}`);
            }
            this.setUploadStatus(parts.join(' · '), failedFiles.length > 0 && loadedCount === 0 ? 'error' : 'warning', 8000);
        } else if (loadedCount > 0) {
            this.setUploadStatus(`${loadedCount} archivo(s) cargado(s) correctamente`, 'success', 4000);
        }
    }

    /** Turns pasted text (data URL, raw Base64 or SVG code) into a file. */
    private async textToFile(text: string, name: string): Promise<File> {
        const clean = text.trim();
        if (/^(<\?xml|<svg|<!--)/i.test(clean)) {
            return new File([clean], name, { type: 'image/svg+xml' });
        }
        if (/^data:/i.test(clean) && !/^data:[^,]*;base64,/i.test(clean)) {
            const blob = await (await fetch(clean)).blob();
            return new File([blob], name, { type: blob.type });
        }
        const [, mime = '', body] = /^data:([^;,]*)[^,]*,([\s\S]*)$/i.exec(clean) ?? [null, '', clean];
        const binary = atob(body.replace(/\s+/g, ''));
        return new File([Uint8Array.from(binary, char => char.charCodeAt(0))], name, { type: mime });
    }

    /** Loads an image or a PDF given as text. Rejects when the text holds neither. */
    private async addFromText(text: string, name: string) {
        const file = await this.textToFile(text, name);
        const { kind, normalizedMime } = await this.detectFileKind(file);
        const typed = new File([file], name, { type: normalizedMime ?? file.type });
        const loaders: Partial<Record<DetectedFileKind, (files: File[]) => Promise<{ loaded: number }>>> = {
            image: files => this.handleImageFiles(files, 'base64', 'BASE64'),
            heic: files => this.handleHeicFiles(files),
            pdf: files => this.handlePdfFiles(files)
        };
        const result = await loaders[kind]?.([typed]);
        if (!result?.loaded) throw new Error('The text is not an image or a PDF');
    }

    private async importText(input: HTMLTextAreaElement) {
        if (!input.value.trim()) return;
        try {
            await this.addFromText(input.value, `texto-${Date.now()}`);
            input.value = '';
            this.setUploadStatus('');
            showToast('Imagen cargada');
        } catch (err) {
            console.warn('Invalid Base64 text:', err);
            showToast('El texto no es un Base64 válido de una imagen o un PDF', 'error');
        }
    }

    private attachTabHandlers() {
        const tabs = document.querySelectorAll('.upload-tab');
        tabs.forEach(tab => {
            tab.addEventListener('click', () => {
                const targetTab = tab.getAttribute('data-tab');

                // Update buttons
                tabs.forEach(t => t.classList.remove('active'));
                tab.classList.add('active');

                // Update content
                document.querySelectorAll('.upload-tab-content').forEach(content => {
                    content.classList.remove('active');
                });

                if (targetTab === 'files') {
                    document.getElementById('filesTab')?.classList.add('active');
                } else if (targetTab === 'url') {
                    document.getElementById('urlTab')?.classList.add('active');
                } else {
                    document.getElementById('textTab')?.classList.add('active');
                }
            });
        });

        const btnProcessText = document.getElementById('btnProcessText');
        const textInput = document.getElementById('base64TextInput') as HTMLTextAreaElement;

        if (btnProcessText && textInput) {
            btnProcessText.addEventListener('click', () => this.importText(textInput));
        }
    }

    private attachUrlHandlers() {
        const btnProcessUrl = document.getElementById('btnProcessUrl');
        const urlInput = document.getElementById('imageUrlInput') as HTMLInputElement;

        if (btnProcessUrl && urlInput) {
            btnProcessUrl.addEventListener('click', () => this.importUrl(urlInput));
            urlInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') this.importUrl(urlInput);
            });
        }
    }

    private async importUrl(input: HTMLInputElement) {
        const url = input.value.trim();
        if (!url) return;

        try {
            if (url.startsWith('data:')) {
                await this.addFromText(url, `url-${Date.now()}`);
            } else {
                const { protocol, pathname } = new URL(url);
                if (protocol !== 'https:' && protocol !== 'http:') throw new Error(`Unsupported protocol: ${protocol}`);

                this.setUploadStatus('Descargando la imagen…', 'info');
                const response = await fetch(url);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const blob = await response.blob();
                const name = this.safeDecode(pathname.split('/').pop() || '') || `url-${Date.now()}`;

                const file = new File([blob], name, { type: blob.type });
                const { kind, normalizedMime } = await this.detectFileKind(file);
                const typed = new File([blob], name, { type: normalizedMime ?? blob.type });
                const result = kind === 'image' ? await this.handleImageFiles([typed], 'url', 'URL')
                    : kind === 'pdf' ? await this.handlePdfFiles([typed])
                    : kind === 'heic' ? await this.handleHeicFiles([typed])
                    : null;
                if (!result?.loaded) throw new Error('The address does not hold an image or a PDF');
            }
            input.value = '';
            this.setUploadStatus('');
            showToast('Imagen cargada');
        } catch (err) {
            console.warn('Could not load the URL:', err);
            this.setUploadStatus('');
            showToast('No se pudo cargar la URL. Comprueba la dirección; algunos sitios no permiten descargar sus imágenes desde otra página.', 'error');
        }
    }

    private safeDecode(value: string): string {
        try { return decodeURIComponent(value); } catch { return value; }
    }

    private async handleImageFiles(files: File[], sourceType: SourceType = 'image', sourceBadge?: string): Promise<{ loaded: number; failed: string[] }> {
        let loaded = 0;
        const failed: string[] = [];

        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            if (files.length > 1) {
                this.setUploadStatus(`Cargando imágenes (${i + 1}/${files.length}): ${file.name}...`, 'info');
            }
            try {
                const preview = await blobToDataUrl(file);
                const dimensions = await new Promise<{ width: number; height: number }>((resolve, reject) => {
                    const img = new Image();
                    img.onload = () => resolve({ width: img.width, height: img.height });
                    img.onerror = () => reject(new Error(`No se pudo decodificar ${file.name}`));
                    img.src = preview;
                });

                const ext = this.getExtension(file.name);
                const badge = ext ? (ext === 'jpeg' ? 'JPG' : ext.toUpperCase()) : 'IMG';

                this.selectedImages.push({
                    file,
                    preview,
                    name: file.name,
                    width: dimensions.width,
                    height: dimensions.height,
                    sourceType,
                    sourceBadge: sourceBadge ?? badge
                });
                loaded++;
            } catch (err) {
                console.error('Error loading image file:', file.name, err);
                failed.push(file.name);
            }
        }

        if (loaded > 0) {
            this.updateGallery();
            this.updateImageSelectionList();
        }

        return { loaded, failed };
    }

    private async handleHeicFiles(files: File[]): Promise<{ loaded: number; failed: string[] }> {
        let loaded = 0;
        const failed: string[] = [];

        this.setUploadStatus(`Preparando decodificador HEIC para ${files.length} archivo(s)...`, 'info');

        let heicTo: typeof import('heic-to')['heicTo'];
        try {
            const mod = await import('heic-to');
            heicTo = mod.heicTo;
        } catch (err) {
            console.error('Error al cargar el decodificador HEIC:', err);
            return { loaded: 0, failed: files.map(f => f.name) };
        }

        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            this.setUploadStatus(`Convirtiendo HEIC (${i + 1}/${files.length}): ${file.name}...`, 'info');
            try {
                const pngBlob = await heicTo({ blob: file, type: 'image/png' });
                const preview = await blobToDataUrl(pngBlob);
                const dimensions = await new Promise<{ width: number; height: number }>((resolve, reject) => {
                    const img = new Image();
                    img.onload = () => resolve({ width: img.width, height: img.height });
                    img.onerror = () => reject(new Error('Error al cargar la vista previa HEIC'));
                    img.src = preview;
                });

                this.selectedImages.push({
                    file,
                    decodedBlob: pngBlob,
                    preview,
                    name: file.name,
                    width: dimensions.width,
                    height: dimensions.height,
                    sourceType: 'heic',
                    sourceBadge: 'HEIC'
                });
                loaded++;
                this.updateGallery();
                this.updateImageSelectionList();
            } catch (err) {
                console.error('Error decodificando archivo HEIC:', file.name, err);
                failed.push(file.name);
            }
        }

        return { loaded, failed };
    }

    private async handleVideoFiles(files: File[]): Promise<{ loaded: number; failed: string[] }> {
        let loaded = 0;
        const failed: string[] = [];

        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            this.setUploadStatus(`Extrayendo fotograma de video (${i + 1}/${files.length}): ${file.name}...`, 'info');
            try {
                const frame = await this.extractVideoFrame(file);
                this.selectedImages.push({
                    file,
                    decodedBlob: frame.blob,
                    preview: frame.preview,
                    name: file.name,
                    width: frame.width,
                    height: frame.height,
                    sourceType: 'video',
                    sourceBadge: this.getExtension(file.name).toUpperCase() || 'VIDEO'
                });
                loaded++;
                this.updateGallery();
                this.updateImageSelectionList();
            } catch (err) {
                console.error('Error extrayendo fotograma de video:', file.name, err);
                failed.push(file.name);
            }
        }

        return { loaded, failed };
    }

    private extractVideoFrame(file: File): Promise<{ blob: Blob; preview: string; width: number; height: number }> {
        return new Promise((resolve, reject) => {
            const video = document.createElement('video');
            const objectUrl = URL.createObjectURL(file);
            video.muted = true;
            video.playsInline = true;
            video.preload = 'auto';

            let settled = false;
            const cleanup = () => {
                clearTimeout(timeoutId);
                video.removeAttribute('src');
                video.load();
                URL.revokeObjectURL(objectUrl);
            };

            const fail = (msg: string) => {
                if (settled) return;
                settled = true;
                cleanup();
                reject(new Error(msg));
            };

            const captureFrame = () => {
                if (settled) return;
                try {
                    const width = video.videoWidth;
                    const height = video.videoHeight;
                    if (!width || !height) {
                        fail('No se pudo determinar la resolución del video');
                        return;
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) {
                        fail('No se pudo inicializar el lienzo');
                        return;
                    }
                    ctx.drawImage(video, 0, 0, width, height);
                    const preview = canvas.toDataURL('image/png');
                    canvas.toBlob((blob) => {
                        if (settled) return;
                        settled = true;
                        cleanup();
                        if (!blob) {
                            reject(new Error('Error al exportar el fotograma'));
                            return;
                        }
                        resolve({ blob, preview, width, height });
                    }, 'image/png');
                } catch (err) {
                    fail(err instanceof Error ? err.message : 'Error al capturar el fotograma');
                }
            };

            const timeoutId = setTimeout(() => {
                fail('Tiempo de espera agotado al leer el video');
            }, 25000);

            video.addEventListener('loadeddata', () => {
                const targetTime = Number.isFinite(video.duration) && video.duration > 0.25 ? 0.1 : 0;
                if (targetTime > 0 && Math.abs(video.currentTime - targetTime) > 0.001) {
                    video.currentTime = targetTime;
                } else {
                    captureFrame();
                }
            }, { once: true });

            video.addEventListener('seeked', () => {
                captureFrame();
            }, { once: true });

            video.addEventListener('error', () => {
                fail('El navegador no pudo decodificar este formato de video');
            }, { once: true });

            video.src = objectUrl;
        });
    }

    async handlePdfFiles(files: File[]): Promise<{ loaded: number; failed: string[] }> {
        let loaded = 0;
        const failed: string[] = [];

        for (let idx = 0; idx < files.length; idx++) {
            const file = files[idx];
            this.setUploadStatus(`Procesando PDF (${idx + 1}/${files.length}): ${file.name}...`, 'info');
            try {
                const arrayBuffer = await file.arrayBuffer();
                const pdfData = new Uint8Array(arrayBuffer);
                const pdf = await getDocument({ data: pdfData }).promise;

                for (let i = 1; i <= pdf.numPages; i++) {
                    const page = await pdf.getPage(i);
                    const viewport = page.getViewport({ scale: PDF_RENDER_SCALE }); // High quality preview
                    const canvas = document.createElement('canvas');
                    const context = canvas.getContext('2d')!;
                    canvas.height = viewport.height;
                    canvas.width = viewport.width;

                    await (page as any).render({ canvasContext: context, viewport }).promise;

                    const preview = canvas.toDataURL('image/png');
                    this.selectedImages.push({
                        file: file, // Keep the original file reference
                        preview,
                        name: pdf.numPages > 1 ? `${this.stripExtension(file.name)} (pág ${i}).pdf` : file.name,
                        width: canvas.width,
                        height: canvas.height,
                        pageIndex: i - 1,
                        sourceIsPdf: true,
                        sourceType: 'pdf',
                        sourceBadge: pdf.numPages > 1 ? `PDF ${i}/${pdf.numPages}` : 'PDF'
                    });
                    loaded++;
                }
                this.updateGallery();
                this.updateImageSelectionList();
            } catch (err) {
                console.error('Detailed PDF processing error:', err);
                failed.push(file.name);
            }
        }

        return { loaded, failed };
    }

    // ==================== GALLERY ====================
    private updateGallery() {
        const miniGallery = document.getElementById('miniGallery');

        if (!miniGallery) return;

        if (this.selectedImages.length === 0) {
            miniGallery.innerHTML = '<p class="empty-gallery" id="emptyGallery" data-i18n="noImages">Aún no hay imágenes. Cárgalas en el paso 1.</p>';
            this.updateAddConversionButton();
            this.updateWatermarkPreviewOptions();
            return;
        }

        const allChecked = this.selectedImages.length > 0 && this.selectedImageIndices.size === this.selectedImages.length;
        const hasSelection = this.selectedImageIndices.size > 0;

        let html = `
            <div class="gallery-controls-bar">
                <div class="gallery-select-all">
                    <label class="gallery-check-label">
                        <input type="checkbox" id="gallerySelectAll"  ${allChecked ? 'checked' : ''}>
                        <span>Seleccionar todo</span>
                    </label>
                </div>
                <div class="gallery-bulk-actions">
                    <button id="deleteSelectedBtn" class="btn-bulk-delete ${hasSelection ? '' : 'hidden'}" title="Eliminar seleccionadas">
                        <i data-lucide="trash-2"></i> Eliminar (${this.selectedImageIndices.size})
                    </button>
                </div>
            </div>
            <div class="gallery-grid">
        `;

        html += this.selectedImages.map((img, idx) => {
            const ext = this.escapeHtmlAttr(this.getExtension(img.name));
            const base = this.stripExtension(img.name);
            const safeName = this.escapeHtmlAttr(img.name);
            const safeBase = this.escapeHtmlAttr(base);
            const badge = img.sourceBadge || (ext ? (ext === 'jpeg' ? 'JPG' : ext.toUpperCase()) : 'IMG');
            const isChecked = this.selectedImageIndices.has(idx);
            return `
            <div class="gallery-item ${isChecked ? 'selected' : ''}">
                <div class="gallery-item-check">
                    <input type="checkbox" class="gallery-image-checkbox" aria-label="Seleccionar ${safeName}" data-index="${idx}" ${isChecked ? 'checked' : ''}>
                </div>
                <button type="button" class="btn-remove-overlay" data-index="${idx}" title="Eliminar" aria-label="Eliminar ${safeName}">
                    <i data-lucide="trash-2"></i>
                </button>
                <img src="${img.preview}" alt="${safeName}">
                <span class="gallery-source-badge">${this.escapeHtmlAttr(badge)}</span>
                <div class="gallery-info">
                    <div class="gallery-name-section">
                        <input type="text" class="gallery-name-input" data-index="${idx}" data-ext="${ext}" value="${safeBase}" placeholder="Nombre" aria-label="Nombre del archivo">
                        <span class="gallery-ext">${ext ? '.' + ext : ''}</span>
                    </div>
                </div>
            </div>
        `}).join('');

        html += '</div>';

        miniGallery.innerHTML = html;
        createIcons();
        this.updateWatermarkPreviewOptions();

        // Rename listeners (only edit basename; extension kept)
        document.querySelectorAll('.gallery-name-input').forEach(input => {
            (input as HTMLInputElement).addEventListener('change', (e) => {
                const el = e.target as HTMLInputElement;
                const index = parseInt(el.getAttribute('data-index')!);
                const ext = el.getAttribute('data-ext') || '';
                const newBase = el.value.trim();
                if (!newBase || !this.selectedImages[index]) return;

                // Preserve extension and update model
                this.selectedImages[index].name = ext ? `${newBase}.${ext}` : newBase;

                // Keep all UI pieces in sync
                this.updateImageSelectionList();
                this.updateConversionsList();
            });
        });

        // Remove listeners
        document.querySelectorAll('.btn-remove-overlay').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const target = e.currentTarget as HTMLElement;
                const index = parseInt(target.getAttribute('data-index')!);
                this.removeImages([index]);
            });
        });

        // Gallery checkboxes
        document.querySelectorAll('.gallery-image-checkbox').forEach(checkbox => {
            checkbox.addEventListener('change', (e) => {
                const cb = e.target as HTMLInputElement;
                const idx = parseInt(cb.getAttribute('data-index')!);
                if (cb.checked) {
                    this.selectedImageIndices.add(idx);
                } else {
                    this.selectedImageIndices.delete(idx);
                }
                this.syncSelection();
            });
        });

        // Gallery Select All
        const selectAll = document.getElementById('gallerySelectAll') as HTMLInputElement;
        if (selectAll) {
            selectAll.addEventListener('change', () => {
                if (selectAll.checked) {
                    this.selectedImages.forEach((_, idx) => this.selectedImageIndices.add(idx));
                } else {
                    this.selectedImageIndices.clear();
                }
                this.syncSelection();
            });
        }

        // Delete Selected
        const deleteBtn = document.getElementById('deleteSelectedBtn');
        if (deleteBtn) {
            deleteBtn.addEventListener('click', () => {
                this.removeImages(Array.from(this.selectedImageIndices));
            });
        }
    }

    /** Redraws every view that shows which images are selected. */
    private syncSelection() {
        this.updateGallery();
        this.updateImageSelectionList();
        this.updateAddConversionButton();
    }

    /** Deletes images from the gallery and from the conversions that used them. */
    private removeImages(indices: number[]) {
        const removed = new Set(indices.map(idx => this.selectedImages[idx]));
        const stillSelected = new Set(Array.from(this.selectedImageIndices, idx => this.selectedImages[idx]));

        this.selectedImages = this.selectedImages.filter(img => !removed.has(img));
        this.selectedImageIndices = new Set(
            this.selectedImages.flatMap((img, idx) => (stillSelected.has(img) ? [idx] : []))
        );
        this.conversionJobs.forEach(job => { job.images = job.images.filter(img => !removed.has(img)); });
        this.conversionJobs = this.conversionJobs.filter(job => job.images.length > 0);

        this.syncSelection();
        this.updateConversionsList();
    }

    private attachFilterHandlers() {
        const toggle = document.getElementById('enableColorFilter') as HTMLInputElement;
        const panel = document.getElementById('colorFilterPanel');

        if (toggle && panel) {
            toggle.addEventListener('change', () => {
                this.isFilterEnabled = toggle.checked;
                panel.classList.toggle('hidden', !this.isFilterEnabled);

                if (this.isFilterEnabled) {
                    renderColorPicker('converterColorPicker');
                    this.refreshAllFilters();
                } else {
                    this.resetImagesToOriginal();
                }
                this.refreshBase64Jobs();
            });
        }
    }

    public updateFilterColor(color: string) {
        this.filterColor = color;
        // Only apply to selected if filter is enabled
        if (this.isFilterEnabled) {
            this.applyFilterToSelected();
        }
    }

    private async refreshAllFilters() {
        if (!this.isFilterEnabled) return;
        
        let changed = false;
        for (const img of this.selectedImages) {
            if (img.appliedFilterColor) {
                if (!img.originalPreview) img.originalPreview = img.preview;
                img.preview = await this.applyColorFilter(img.originalPreview!, img.appliedFilterColor);
                changed = true;
            }
        }
        if (changed) {
            this.updateGallery();
        }
    }

    private async applyFilterToSelected() {
        if (!this.isFilterEnabled) return;

        const images = Array.from(this.selectedImageIndices, idx => this.selectedImages[idx]).filter(Boolean);
        if (images.length === 0) {
            showToast('Marca en la galería las imágenes que quieres teñir', 'info');
            return;
        }

        const color = this.filterColor;
        images.forEach(img => {
            img.originalPreview ??= img.preview;
            // Tinting with "transparent" would erase the image: it removes the filter instead
            img.appliedFilterColor = color === 'transparent' ? undefined : color;
        });
        await Promise.all(images.map(async img => {
            const preview = color === 'transparent'
                ? img.originalPreview!
                : await this.applyColorFilter(img.originalPreview!, color);
            // Another colour, or switching the filter off, may have arrived meanwhile
            const isCurrent = color === 'transparent' ? !img.appliedFilterColor : img.appliedFilterColor === color;
            if (this.isFilterEnabled && isCurrent) img.preview = preview;
        }));
        this.updateGallery();
        this.refreshBase64Jobs();
    }

    private resetImagesToOriginal() {
        for (const img of this.selectedImages) {
            if (img.originalPreview) {
                img.preview = img.originalPreview;
            }
        }
        this.updateGallery();
        this.refreshWatermarkPreview();
    }

    private applyColorFilter(dataUrl: string, color: string): Promise<string> {
        return new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                    resolve(dataUrl);
                    return;
                }

                ctx.drawImage(img, 0, 0);

                // Tint logic
                ctx.globalCompositeOperation = 'source-in';
                ctx.fillStyle = color;
                ctx.fillRect(0, 0, canvas.width, canvas.height);

                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(dataUrl);
            img.src = dataUrl;
        });
    }

    // ==================== WATERMARK HANDLERS ====================
    private attachWatermarkHandlers() {
        const toggle = document.getElementById('enableWatermark') as HTMLInputElement;
        const panel = document.getElementById('watermarkPanel');

        if (toggle && panel) {
            toggle.addEventListener('change', () => {
                this.watermarkConfig.enabled = toggle.checked;
                panel.classList.toggle('hidden', !toggle.checked);
                if (toggle.checked) {
                    this.refreshWatermarkPreview();
                }
                this.onProtectionChange();
            });
        }

        // Every control of the panel can change the badges and the Base64 results
        ['input', 'change', 'click'].forEach(type => panel?.addEventListener(type, () => this.onProtectionChange()));

        // Type selector (text vs image/logo)
        document.querySelectorAll('#wmTypeSelector .wm-seg-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const type = (btn as HTMLElement).getAttribute('data-wm-type') as WatermarkType | null;
                if (!type) return;
                this.watermarkConfig.type = type;
                document.querySelectorAll('#wmTypeSelector .wm-seg-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                document.getElementById('wmTextGroup')?.classList.toggle('hidden', type !== 'text');
                document.getElementById('wmImageGroup')?.classList.toggle('hidden', type !== 'image');
                this.refreshWatermarkPreview();
            });
        });

        // Mode selector (single vs tiled)
        document.querySelectorAll('#wmModeSelector .wm-seg-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const mode = (btn as HTMLElement).getAttribute('data-wm-mode') as WatermarkMode | null;
                if (!mode) return;
                this.watermarkConfig.mode = mode;
                document.querySelectorAll('#wmModeSelector .wm-seg-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                document.getElementById('wmPositionGroup')?.classList.toggle('hidden', mode !== 'single');
                if (mode === 'tiled' && this.watermarkConfig.rotation === 0) {
                    this.setWatermarkRotation(-30);
                }
                this.refreshWatermarkPreview();
            });
        });

        // Text controls
        const textInput = document.getElementById('wmTextInput') as HTMLInputElement;
        textInput?.addEventListener('input', () => {
            this.watermarkConfig.text = textInput.value;
            this.refreshWatermarkPreview();
        });

        const fontSizeSlider = document.getElementById('wmFontSizeSlider') as HTMLInputElement;
        const fontSizeVal = document.getElementById('wmFontSizeVal');
        fontSizeSlider?.addEventListener('input', () => {
            const pct = parseFloat(fontSizeSlider.value);
            this.watermarkConfig.fontScale = pct / 100;
            if (fontSizeVal) fontSizeVal.textContent = `${pct}%`;
            this.refreshWatermarkPreview();
        });

        // Color swatches + custom picker
        const colorInput = document.getElementById('wmColorInput') as HTMLInputElement;
        document.querySelectorAll('#wmColorSwatches .wm-color-dot').forEach(dot => {
            dot.addEventListener('click', () => {
                const color = (dot as HTMLElement).getAttribute('data-wm-color');
                if (!color) return;
                this.watermarkConfig.color = color;
                if (colorInput) colorInput.value = color;
                document.querySelectorAll('#wmColorSwatches .wm-color-dot').forEach(d => d.classList.remove('active'));
                dot.classList.add('active');
                this.refreshWatermarkPreview();
            });
        });

        colorInput?.addEventListener('input', () => {
            this.watermarkConfig.color = colorInput.value;
            document.querySelectorAll('#wmColorSwatches .wm-color-dot').forEach(d => {
                d.classList.toggle('active', (d as HTMLElement).getAttribute('data-wm-color')?.toLowerCase() === colorInput.value.toLowerCase());
            });
            this.refreshWatermarkPreview();
        });

        const shadowCheck = document.getElementById('wmTextShadow') as HTMLInputElement;
        shadowCheck?.addEventListener('change', () => {
            this.watermarkConfig.textShadow = shadowCheck.checked;
            this.refreshWatermarkPreview();
        });

        // Logo upload
        const logoUploadArea = document.getElementById('wmLogoUploadArea');
        const logoInput = document.getElementById('wmLogoInput') as HTMLInputElement;
        logoUploadArea?.addEventListener('click', () => logoInput?.click());
        logoInput?.addEventListener('click', (e) => e.stopPropagation());
        logoInput?.addEventListener('change', () => {
            const file = logoInput.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = (e) => {
                const src = e.target?.result as string;
                const img = new Image();
                img.onload = () => {
                    this.watermarkConfig.logoImage = img;
                    const info = document.getElementById('wmLogoInfo');
                    const thumb = document.getElementById('wmLogoThumb') as HTMLImageElement;
                    const nameEl = document.getElementById('wmLogoName');
                    if (thumb) thumb.src = src;
                    if (nameEl) nameEl.textContent = file.name;
                    info?.classList.remove('hidden');
                    this.refreshWatermarkPreview();
                };
                img.src = src;
            };
            reader.readAsDataURL(file);
            logoInput.value = '';
        });

        document.getElementById('wmLogoClearBtn')?.addEventListener('click', () => {
            this.watermarkConfig.logoImage = null;
            document.getElementById('wmLogoInfo')?.classList.add('hidden');
            this.refreshWatermarkPreview();
        });

        const logoScaleSlider = document.getElementById('wmLogoScaleSlider') as HTMLInputElement;
        const logoScaleVal = document.getElementById('wmLogoScaleVal');
        logoScaleSlider?.addEventListener('input', () => {
            const pct = parseFloat(logoScaleSlider.value);
            this.watermarkConfig.logoScale = pct / 100;
            if (logoScaleVal) logoScaleVal.textContent = `${pct}%`;
            this.refreshWatermarkPreview();
        });

        // Position 3x3 grid
        document.querySelectorAll('#wmPositionGrid .wm-pos-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const pos = (btn as HTMLElement).getAttribute('data-wm-pos') as WatermarkPosition | null;
                if (!pos) return;
                this.watermarkConfig.position = pos;
                document.querySelectorAll('#wmPositionGrid .wm-pos-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                this.refreshWatermarkPreview();
            });
        });

        // Margin, Opacity, Rotation sliders
        const marginSlider = document.getElementById('wmMarginSlider') as HTMLInputElement;
        const marginVal = document.getElementById('wmMarginVal');
        marginSlider?.addEventListener('input', () => {
            const pct = parseFloat(marginSlider.value);
            this.watermarkConfig.marginPercent = pct / 100;
            if (marginVal) marginVal.textContent = `${pct}%`;
            this.refreshWatermarkPreview();
        });

        const opacitySlider = document.getElementById('wmOpacitySlider') as HTMLInputElement;
        const opacityVal = document.getElementById('wmOpacityVal');
        opacitySlider?.addEventListener('input', () => {
            const pct = parseFloat(opacitySlider.value);
            this.watermarkConfig.opacity = pct / 100;
            if (opacityVal) opacityVal.textContent = `${pct}%`;
            this.refreshWatermarkPreview();
        });

        const rotationSlider = document.getElementById('wmRotationSlider') as HTMLInputElement;
        rotationSlider?.addEventListener('input', () => {
            this.setWatermarkRotation(parseFloat(rotationSlider.value));
            this.refreshWatermarkPreview();
        });

        document.querySelectorAll('#wmAnglePresets .wm-angle-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const angle = parseFloat((btn as HTMLElement).getAttribute('data-wm-angle') || '0');
                this.setWatermarkRotation(angle);
                this.refreshWatermarkPreview();
            });
        });

        // Preview image switcher
        const previewSelect = document.getElementById('wmPreviewImageSelect') as HTMLSelectElement;
        previewSelect?.addEventListener('change', () => {
            this.wmPreviewSelectedIdx = parseInt(previewSelect.value, 10) || 0;
            this.refreshWatermarkPreview();
        });
    }

    private setWatermarkRotation(deg: number) {
        const clamped = Math.max(-90, Math.min(90, Math.round(deg)));
        this.watermarkConfig.rotation = clamped;
        const slider = document.getElementById('wmRotationSlider') as HTMLInputElement | null;
        const valEl = document.getElementById('wmRotationVal');
        if (slider) slider.value = clamped.toString();
        if (valEl) valEl.textContent = `${clamped > 0 ? '+' : ''}${clamped}°`;
        document.querySelectorAll('#wmAnglePresets .wm-angle-btn').forEach(b => {
            const a = parseFloat((b as HTMLElement).getAttribute('data-wm-angle') || '0');
            b.classList.toggle('active', a === clamped);
        });
    }

    private updateWatermarkPreviewOptions() {
        const select = document.getElementById('wmPreviewImageSelect') as HTMLSelectElement | null;
        if (!select) return;

        if (this.selectedImages.length === 0) {
            this.wmPreviewSelectedIdx = 0;
            select.innerHTML = '';
            select.classList.add('hidden');
            this.refreshWatermarkPreview();
            return;
        }

        if (this.wmPreviewSelectedIdx >= this.selectedImages.length) {
            this.wmPreviewSelectedIdx = 0;
        }

        select.innerHTML = this.selectedImages.map((img, idx) =>
            `<option value="${idx}" ${idx === this.wmPreviewSelectedIdx ? 'selected' : ''}>${idx + 1}. ${this.escapeHtmlAttr(img.name)}</option>`
        ).join('');
        select.classList.toggle('hidden', this.selectedImages.length <= 1);
        this.refreshWatermarkPreview();
    }

    private refreshWatermarkPreview() {
        const panel = document.getElementById('watermarkPanel');
        const canvas = document.getElementById('wmPreviewCanvas') as HTMLCanvasElement | null;
        const placeholder = document.getElementById('wmPreviewPlaceholder');
        if (!panel || !canvas || !placeholder) return;

        if (panel.classList.contains('hidden')) return;

        const run = ++this.wmPreviewRun;
        const image = this.selectedImages[this.wmPreviewSelectedIdx] || this.selectedImages[0];
        if (!image) {
            canvas.classList.add('hidden');
            placeholder.classList.remove('hidden');
            return;
        }

        const img = new Image();
        img.onload = () => {
            if (run !== this.wmPreviewRun) return;
            const maxDim = 720;
            const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight, 1));
            canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            if (hasActiveWatermark(this.watermarkConfig)) {
                applyWatermarkToCanvas(canvas, this.watermarkConfig);
            }
            canvas.classList.remove('hidden');
            placeholder.classList.add('hidden');
        };
        img.src = image.preview;
    }

    // ==================== DIGITAL FINGERPRINT HANDLERS ====================
    private attachFingerprintHandlers() {
        const toggle = document.getElementById('enableFingerprint') as HTMLInputElement;
        const panel = document.getElementById('fingerprintPanel');

        if (toggle && panel) {
            toggle.addEventListener('change', () => {
                this.fingerprintConfig.enabled = toggle.checked;
                panel.classList.toggle('hidden', !toggle.checked);
                this.onProtectionChange();
            });
        }

        const codeInput = document.getElementById('fingerprintCodeInput') as HTMLInputElement;
        codeInput?.addEventListener('input', () => {
            this.fingerprintConfig.code = codeInput.value;
            this.updateFingerprintHint();
            this.onProtectionChange();
        });

        document.getElementById('btnGenerateFingerprint')?.addEventListener('click', () => {
            const now = new Date();
            const datePart = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
            const randPart = this.generateRandomCode(6);
            const generated = `IKANDI-${datePart}-${randPart}`;
            if (codeInput) codeInput.value = generated;
            this.fingerprintConfig.code = generated;
            this.updateFingerprintHint();
            this.onProtectionChange();
        });

        document.querySelectorAll('#fingerprintModeSelector .wm-seg-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const mode = (btn as HTMLElement).getAttribute('data-fp-mode') as FingerprintMode | null;
                if (!mode) return;
                this.fingerprintConfig.mode = mode;
                document.querySelectorAll('#fingerprintModeSelector .wm-seg-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                this.updateFingerprintHint();
                this.onProtectionChange();
            });
        });

        // Verifier / extractor
        const verifyInput = document.getElementById('fingerprintVerifyInput') as HTMLInputElement;
        const verifyFileName = document.getElementById('verifyFileName');
        const extractBtn = document.getElementById('btnExtractFingerprint') as HTMLButtonElement | null;
        const resultBox = document.getElementById('fingerprintVerifyResult');

        document.getElementById('btnPickVerifyFile')?.addEventListener('click', () => verifyInput?.click());

        verifyInput?.addEventListener('change', () => {
            this.verifyFile = verifyInput.files?.[0] || null;
            if (verifyFileName) {
                verifyFileName.textContent = this.verifyFile ? this.verifyFile.name : 'Ningún archivo seleccionado';
            }
            if (extractBtn) {
                extractBtn.disabled = !this.verifyFile;
            }
            if (resultBox) {
                resultBox.classList.add('hidden');
                resultBox.innerHTML = '';
            }
            verifyInput.value = '';
        });

        extractBtn?.addEventListener('click', async () => {
            if (!this.verifyFile || !resultBox) return;
            extractBtn.disabled = true;
            resultBox.className = 'fp-verify-result';
            resultBox.innerHTML = `<span class="fp-result-method">Analizando archivo…</span>`;

            try {
                const found = await extractFingerprintFromFile(this.verifyFile);
                if (found) {
                    resultBox.className = 'fp-verify-result found';
                    resultBox.innerHTML = `
                        <span class="fp-result-method">Huella detectada · ${this.escapeHtmlAttr(found.method)}</span>
                        <div class="fp-result-code-row">
                            <code>${this.escapeHtmlAttr(found.code)}</code>
                            <button type="button" class="btn-secondary-action" id="btnCopyExtractedFp">
                                <i data-lucide="copy"></i> Copiar
                            </button>
                        </div>
                    `;
                    createIcons();
                    document.getElementById('btnCopyExtractedFp')?.addEventListener('click', async () => {
                        try {
                            await navigator.clipboard.writeText(found.code);
                            const btn = document.getElementById('btnCopyExtractedFp');
                            if (btn) {
                                btn.innerHTML = '<i data-lucide="check"></i> Copiado';
                                createIcons();
                                setTimeout(() => {
                                    btn.innerHTML = '<i data-lucide="copy"></i> Copiar';
                                    createIcons();
                                }, 1800);
                            }
                        } catch {
                            // ignore clipboard errors
                        }
                    });
                } else {
                    resultBox.className = 'fp-verify-result not-found';
                    resultBox.innerHTML = `<span class="fp-result-method">Sin huella digital</span><span>No se encontró ningún código de huella digital compatible en este archivo.</span>`;
                }
            } catch (err) {
                console.error('Error extrayendo huella digital:', err);
                resultBox.className = 'fp-verify-result error';
                resultBox.innerHTML = `<span class="fp-result-method">Error al leer archivo</span><span>No se pudo analizar la huella digital de este archivo.</span>`;
            } finally {
                extractBtn.disabled = !this.verifyFile;
            }
        });
    }

    private generateRandomCode(length: number): string {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        const bytes = new Uint8Array(length);
        if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
            crypto.getRandomValues(bytes);
        } else {
            for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        let out = '';
        for (let i = 0; i < length; i++) {
            out += chars[bytes[i] % chars.length];
        }
        return out;
    }

    private updateFingerprintHint() {
        const hint = document.getElementById('fingerprintHint');
        if (!hint) return;
        const code = this.fingerprintConfig.code.trim();
        if (!code) {
            hint.textContent = 'Imperceptible al ojo humano · 0 caracteres';
            return;
        }
        const pxNeeded = estimateLsbPixelsNeeded(code);
        const modeLabel = this.fingerprintConfig.mode === 'lsb'
            ? `~${pxNeeded} px LSB necesarios en PNG/BMP`
            : this.fingerprintConfig.mode === 'metadata'
                ? 'Bloques internos (PNG, JPG, WEBP, PDF, SVG)'
                : `~${pxNeeded} px LSB + bloques internos`;
        hint.textContent = `Invisible · ${code.length} caracteres · ${modeLabel}`;
    }

    private protectionKey = '';

    /** Refreshes what depends on the watermark or the fingerprint, only if either changed. */
    private onProtectionChange() {
        const { logoImage, ...watermark } = this.watermarkConfig;
        const key = JSON.stringify([watermark, logoImage?.src.length, logoImage?.src.slice(-64), this.fingerprintConfig]);
        if (key === this.protectionKey) return;
        this.protectionKey = key;
        if (this.isConverting) return;
        this.updateConversionsList();
        this.refreshBase64Jobs();
    }

    /** The Base64 text is generated in advance, so it is rebuilt when the result would differ. */
    private refreshBase64Jobs() {
        clearTimeout(this.base64RefreshTimer);
        this.base64RefreshTimer = setTimeout(() => {
            this.conversionJobs.filter(job => job.format === 'BASE64').forEach(job => this.generateBase64Data(job));
        }, BASE64_REFRESH_MS);
    }

    // ==================== FORMAT SELECTION ====================
    private attachFormatButtons() {
        const formatBtns = document.querySelectorAll('#formatOptions .format-btn');
        formatBtns.forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                const format = (e.currentTarget as HTMLElement).getAttribute('data-format');
                if (format) {
                    this.selectFormat(format);
                }
            });
        });
    }

    private selectFormat(format: string) {
        // Update UI
        document.querySelectorAll('#formatOptions .format-btn').forEach(btn => {
            btn.classList.remove('selected', 'active');
        });

        const selectedBtn = document.querySelector(`#formatOptions .format-btn[data-format="${format}"]`);
        if (selectedBtn) selectedBtn.classList.add('selected', 'active');

        this.currentFormat = format;

        // Show/hide quality slider
        const qualityGroup = document.getElementById('qualityGroup');
        if (qualityGroup) {
            qualityGroup.classList.toggle('hidden', !this.usesQuality(format));
        }

        this.updateImageSelectionList();
        this.updateAddConversionButton();
    }

    private usesQuality(format: string): boolean {
        return format === 'JPG' || format === 'WEBP';
    }

    private updateImageSelectionList() {
        const listContainer = document.getElementById('imageSelectionList');
        if (!listContainer) return;
        if (this.selectedImages.length === 0) {
            listContainer.innerHTML = '<p class="no-images-hint">Aún no hay imágenes. Cárgalas en el paso 1.</p>';
            return;
        }

        const allChecked = this.selectedImageIndices.size === this.selectedImages.length;

        let html = `
            <div class="selection-header-all">
                <label class="image-selection-item select-all-label">
                    <input type="checkbox" id="selectAllImages"  ${allChecked ? 'checked' : ''}>
                    <span class="select-all-text">Seleccionar todo (${this.selectedImages.length})</span>
                </label>
            </div>
            <div class="selection-items-scroll">
        `;

        html += this.selectedImages.map((img, idx) => {
            const ext = this.escapeHtmlAttr(this.getExtension(img.name));
            const base = this.stripExtension(img.name);
            const safeBase = this.escapeHtmlAttr(base);
            const isChecked = this.selectedImageIndices.has(idx);
            return `
            <label class="image-selection-item">
                <input type="checkbox" class="image-checkbox" data-index="${idx}" ${isChecked ? 'checked' : ''}>
                <div class="input-group-row">
                    <input type="text" class="selection-name-input styled-input" data-index="${idx}" data-ext="${ext}" value="${safeBase}" aria-label="Nombre del archivo">
                    <span class="selection-ext">${ext ? '.' + ext : ''}</span>
                </div>
            </label>
        `}).join('');

        html += '</div>';

        listContainer.innerHTML = html;

        // Select All handler
        const selectAllCb = document.getElementById('selectAllImages') as HTMLInputElement;
        if (selectAllCb) {
            selectAllCb.addEventListener('change', () => {
                const checked = selectAllCb.checked;
                if (checked) {
                    this.selectedImages.forEach((_, idx) => this.selectedImageIndices.add(idx));
                } else {
                    this.selectedImageIndices.clear();
                }
                this.syncSelection();
            });
        }

        // checkboxes: enable/disable add button
        document.querySelectorAll('.image-checkbox').forEach(checkbox => {
            checkbox.addEventListener('change', (e) => {
                const cb = e.target as HTMLInputElement;
                const idx = parseInt(cb.getAttribute('data-index')!);
                if (cb.checked) {
                    this.selectedImageIndices.add(idx);
                } else {
                    this.selectedImageIndices.delete(idx);
                }

                // Update Select All checkbox state without re-rendering everything
                if (selectAllCb) {
                    selectAllCb.checked = this.selectedImageIndices.size === this.selectedImages.length;
                    document.querySelector('.select-all-text')!.textContent = `Seleccionar todo (${this.selectedImages.length})`;
                }

                this.updateGallery();
                this.updateAddConversionButton();
            });
        });

        // allow rename from the selection list too (preserve extension)
        document.querySelectorAll('.selection-name-input').forEach(input => {
            (input as HTMLInputElement).addEventListener('change', (e) => {
                const el = e.target as HTMLInputElement;
                const idx = parseInt(el.getAttribute('data-index')!);
                const ext = el.getAttribute('data-ext') || '';
                const base = el.value.trim();
                if (!base || !this.selectedImages[idx]) return;
                this.selectedImages[idx].name = ext ? `${base}.${ext}` : base;
                // sync UI
                this.updateGallery();
                this.updateConversionsList();
            });
        });
    }

    private updateAddConversionButton() {
        const btn = document.getElementById('btnAddConversion') as HTMLButtonElement;
        if (!btn) return;

        const hasFormat = !!this.currentFormat;
        const selectedImages = this.selectedImageIndices.size > 0;

        btn.disabled = !(hasFormat && selectedImages);
    }

    // ==================== CONVERSION JOBS ====================
    private addConversionJob() {
        if (!this.currentFormat) {
            showToast('Selecciona un formato', 'warning');
            return;
        }

        const selectedIndices = Array.from(this.selectedImageIndices).sort((a, b) => a - b);

        if (selectedIndices.length === 0) {
            showToast('Selecciona al menos una imagen', 'warning');
            return;
        }

        const images = selectedIndices.map(idx => this.selectedImages[idx]);

        if (this.currentFormat === 'BASE64') {
            // Create a separate job for each selected image
            images.forEach(image => {
                const jobId = `job-${++this.conversionJobCounter}`;
                const job: ConversionJob = {
                    id: jobId,
                    format: 'BASE64',
                    images: [image],
                    isProcessing: true,
                    selected: true
                };
                this.conversionJobs.push(job);
                this.generateBase64Data(job);
            });
        } else {
            // Normal behavior for other formats (one job for multiple images)
            const jobId = `job-${++this.conversionJobCounter}`;
            const firstImg = images[0];
            const isSingle = images.length === 1;
            const job: ConversionJob = {
                id: jobId,
                format: this.currentFormat,
                images,
                quality: this.usesQuality(this.currentFormat) ? this.quality : undefined,
                // With several images each one keeps its own size unless a limit is typed
                width: isSingle ? firstImg.width : undefined,
                height: isSingle ? firstImg.height : undefined,
                selected: true,
                pdfOptions: this.currentFormat === 'PDF' ? this.getDefaultPdfOptions(firstImg) : undefined
            };
            this.conversionJobs.push(job);
        }

        this.selectedImageIndices.clear();
        this.updateConversionsList();

        // Reset format selection
        this.currentFormat = null;
        document.querySelectorAll('#formatOptions .format-btn').forEach(btn => {
            btn.classList.remove('selected', 'active');
        });

        document.getElementById('qualityGroup')?.classList.add('hidden');
        this.syncSelection();
    }

    private isFingerprintActive(): boolean {
        return this.fingerprintConfig.enabled && this.fingerprintConfig.code.trim().length > 0;
    }

    /** What the canvas must start from: the preview when it is the only drawable or tinted version. */
    private getDrawableSource(image: SelectedImage): string | Blob {
        const isTinted = this.isFilterEnabled && !!image.appliedFilterColor;
        return image.sourceIsPdf || isTinted ? image.preview : (image.decodedBlob || image.file);
    }

    /** Needs new pixels: the original file cannot be used as it is. */
    private isAltered(image: SelectedImage): boolean {
        return hasActiveWatermark(this.watermarkConfig) || (this.isFilterEnabled && !!image.appliedFilterColor);
    }

    /** The image at the requested size, with the tint and the watermark applied. */
    private async renderImage(image: SelectedImage, width?: number, height?: number): Promise<HTMLCanvasElement> {
        const canvas = await this.drawToCanvas(this.getDrawableSource(image), width, height);
        applyWatermarkToCanvas(canvas, this.watermarkConfig);
        return canvas;
    }

    private async encodeWithFingerprint(canvas: HTMLCanvasElement, format: RasterFormat, quality?: number): Promise<Blob> {
        if (!this.isFingerprintActive()) return encodeCanvas(canvas, format, { quality });

        const source = isOpaqueFormat(format) ? flattenCanvas(canvas) : canvas;
        const { code, mode } = this.fingerprintConfig;
        if (format === 'BMP') {
            if (!embedLsbFingerprintOnCanvas(source, code)) throw new Error('The image is too small for the fingerprint');
            return encodeCanvas(source, format);
        }
        return embedFingerprintInRasterBlob(await encodeCanvas(source, format, { quality }), format, code, mode, source);
    }

    private async buildSvg(image: SelectedImage): Promise<Blob> {
        const source = this.isAltered(image)
            ? (await this.renderImage(image)).toDataURL('image/png')
            : image.preview;
        const metadata = this.isFingerprintActive()
            ? `\n    <metadata id="digital-fingerprint"><dfp:fingerprint xmlns:dfp="https://firmas.app/fingerprint/1.0">${this.escapeHtmlAttr(this.fingerprintConfig.code.trim())}</dfp:fingerprint></metadata>`
            : '';
        return new Blob([`<svg xmlns="http://www.w3.org/2000/svg" width="${image.width}" height="${image.height}" viewBox="0 0 ${image.width} ${image.height}">${metadata}
    <image href="${source}" width="100%" height="100%" />
</svg>`], { type: 'image/svg+xml' });
    }

    private async embedInPdf(doc: PDFDocument, image: SelectedImage): Promise<PDFImage | PDFEmbeddedPage> {
        if (!this.isAltered(image)) {
            if (image.sourceIsPdf) {
                const [page] = await doc.embedPdf(await image.file.arrayBuffer(), [image.pageIndex ?? 0]);
                return page;
            }
            // JPG and PNG go in as they are; anything else needs the canvas
            const blob = image.decodedBlob || image.file;
            try {
                if (blob.type === 'image/jpeg') return await doc.embedJpg(await blob.arrayBuffer());
                if (blob.type === 'image/png') return await doc.embedPng(await blob.arrayBuffer());
            } catch (err) {
                console.warn('Embedding through a canvas:', image.name, err);
            }
        }
        const png = await encodeCanvas(await this.renderImage(image), 'PNG');
        return doc.embedPng(await png.arrayBuffer());
    }

    private async buildPdf(image: SelectedImage, options: PdfOptions): Promise<Uint8Array> {
        const doc = await PDFDocument.create();
        const embedded = await this.embedInPdf(doc, image);
        const isVectorPage = embedded instanceof PDFEmbeddedPage;

        const sourceBlob = image.decodedBlob || image.file;
        const dpi = isVectorPage ? PDF_POINTS_PER_INCH
            : image.sourceIsPdf ? PDF_POINTS_PER_INCH * PDF_RENDER_SCALE
            : this.getImageDPI(await sourceBlob.arrayBuffer(), sourceBlob.type);
        let width = embedded.width * PDF_POINTS_PER_INCH / dpi;
        let height = embedded.height * PDF_POINTS_PER_INCH / dpi;

        const margin = options.coverSpace ? 0 : options.margin;
        const [pageWidth, pageHeight] = PDF_PAGE_SIZES[options.pageSize] ?? [width + margin * 2, height + margin * 2];
        const page = doc.addPage([pageWidth, pageHeight]);

        let scale = 1;
        if (options.coverSpace) scale = Math.max(pageWidth / width, pageHeight / height);
        else if (options.fitToPage) scale = Math.min(1, (pageWidth - margin * 2) / width, (pageHeight - margin * 2) / height);
        width *= scale;
        height *= scale;

        const placement = {
            x: options.centerHorizontal ? (pageWidth - width) / 2 : margin,
            y: options.centerVertical ? (pageHeight - height) / 2 : pageHeight - height - margin,
            width, height
        };
        if (isVectorPage) page.drawPage(embedded, placement);
        else page.drawImage(embedded, placement);

        if (this.isFingerprintActive()) applyPdfFingerprint(doc, this.fingerprintConfig.code);
        return doc.save();
    }

    private getDefaultPdfOptions(image: SelectedImage): PdfOptions {
        const isPdf = !!image.sourceIsPdf;
        return {
            pageSize: isPdf ? 'Original' : 'A4',
            margin: isPdf ? 0 : 20,
            centerHorizontal: !isPdf,
            centerVertical: !isPdf,
            fitToPage: !isPdf,
            coverSpace: false
        };
    }

    private async getBase64Data(image: SelectedImage): Promise<string> {
        // A PDF page stays a PDF, with that page alone
        if (image.sourceIsPdf) {
            const bytes = await this.buildPdf(image, this.getDefaultPdfOptions(image));
            return blobToDataUrl(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
        }
        if (!this.isAltered(image) && !this.isFingerprintActive()) return image.preview;
        return blobToDataUrl(await this.encodeWithFingerprint(await this.renderImage(image), 'PNG'));
    }

    private async generateBase64Data(job: ConversionJob) {
        const [image] = job.images;
        if (!image) return;

        job.isProcessing = true;
        this.updateConversionsList();
        const run = job.base64Run = (job.base64Run ?? 0) + 1;
        let result = '';
        try {
            result = await this.getBase64Data(image);
        } catch (err) {
            console.error('Error al generar Base64:', image.name, err);
            showToast(`No se pudo generar el Base64 de ${image.name}`, 'error');
        }
        if (run !== job.base64Run) return; // A newer request replaces this one
        job.base64Result = result;
        job.isProcessing = false;
        this.updateConversionsList();
    }

    private updateConversionsList() {
        const conversionsList = document.getElementById('conversionsList');
        if (!conversionsList) return;

        if (this.conversionJobs.length === 0) {
            conversionsList.innerHTML = '<p class="no-conversions">La lista está vacía. Agrega conversiones desde el paso 5.</p>';
            this.updateDownloadButton();
            this.setProgress(0, 0);
            return;
        }

        const allSelected = this.conversionJobs.every(j => j.selected);
        const headerHtml = `
            <div class="conversions-header-selection">
                <label class="custom-checkbox"><input type="checkbox" id="selectAllConversions" aria-label="Seleccionar todo" ${allSelected ? 'checked' : ''}></label>
                <span class="selection-text">Seleccionar todo</span>
            </div>
        `;

        const listHtml = this.conversionJobs.map((job) => {
            const isBase64 = job.format === 'BASE64';
            const isSVG = job.format === 'SVG';
            const base64Content = this.escapeHtmlAttr(job.base64Result || '');
            const isSingle = job.images.length === 1;

            return `
            <div class="conversion-item ${job.selected ? 'selected' : ''}">
                <div class="conversion-item-header">
                    <label class="custom-checkbox"><input type="checkbox" class="job-checkbox" aria-label="Incluir conversión a ${job.format}" data-job-id="${job.id}" ${job.selected ? 'checked' : ''}></label>
                    <span class="conversion-format">${job.format}</span>
                    <span class="conversion-count">${job.images.length} ${isSingle ? 'imagen' : 'imágenes'}</span>
                    <button class="btn-remove-conversion" data-job-id="${job.id}" title="Quitar de la lista" aria-label="Quitar de la lista"><i data-lucide="x"></i></button>
                </div>
                <div class="conversion-item-images">
                    ${job.images.map(img => `<span>${this.escapeHtmlAttr(img.name)}</span>`).join('')}
                </div>
                ${hasActiveWatermark(this.watermarkConfig) || (this.fingerprintConfig.enabled && this.fingerprintConfig.code.trim()) ? `
                <div class="job-protection-badges">
                    ${hasActiveWatermark(this.watermarkConfig) ? `
                        <span class="job-protection-badge">
                            <i data-lucide="droplet"></i> Marca de agua (${this.watermarkConfig.mode === 'tiled' ? 'Mosaico' : this.watermarkConfig.type === 'image' ? 'Logo' : 'Texto'})
                        </span>
                    ` : ''}
                    ${this.fingerprintConfig.enabled && this.fingerprintConfig.code.trim() ? `
                        <span class="job-protection-badge">
                            <i data-lucide="fingerprint"></i> Huella: <code>${this.escapeHtmlAttr(this.fingerprintConfig.code.trim())}</code>
                        </span>
                    ` : ''}
                </div>
                ` : ''}
                ${!isBase64 && !isSVG && job.format !== 'PDF' ? `
                <div class="conversion-item-dimensions">
                    <div class="dimension-input-group">
                        <label>Ancho</label>
                        <input type="number" class="dimension-input width-input" aria-label="Ancho en píxeles" data-job-id="${job.id}" value="${job.width || ''}" min="1" max="${MAX_CANVAS_SIDE}" placeholder="${isSingle ? 'Ancho' : 'Original'}">
                    </div>
                    <div class="dimension-input-group">
                        <label>Alto</label>
                        <input type="number" class="dimension-input height-input" aria-label="Alto en píxeles" data-job-id="${job.id}" value="${job.height || ''}" min="1" max="${MAX_CANVAS_SIDE}" placeholder="${isSingle ? 'Alto' : 'Original'}">
                    </div>
                    <span class="dimension-hint">${isSingle ? 'px' : 'px como máximo'}</span>
                </div>
                ` : ''}
                ${job.format === 'PDF' && job.pdfOptions ? `
                <div class="conversion-item-pdf-options">
                    <div class="pdf-options-row">
                        <div class="pdf-option-group">
                            <label>Tamaño</label>
                            <select class="pdf-select page-size-select" aria-label="Tamaño de página" data-job-id="${job.id}">
                                <option value="A4" ${job.pdfOptions.pageSize === 'A4' ? 'selected' : ''}>A4</option>
                                <option value="Letter" ${job.pdfOptions.pageSize === 'Letter' ? 'selected' : ''}>Carta (Letter)</option>
                                <option value="Legal" ${job.pdfOptions.pageSize === 'Legal' ? 'selected' : ''}>Legal</option>
                                <option value="Original" ${job.pdfOptions.pageSize === 'Original' ? 'selected' : ''}>Original (DPI)</option>
                            </select>
                        </div>
                        <div class="pdf-option-group">
                            <label>Margen</label>
                            <input type="number" class="pdf-input margin-input" aria-label="Margen" data-job-id="${job.id}" value="${job.pdfOptions.margin}" min="0" max="100">
                        </div>
                    </div>
                    <div class="pdf-options-row wrap">
                        <label class="pdf-check-label" title="Centrar horizontalmente">
                            <input type="checkbox" class="pdf-checkbox center-h-check" data-job-id="${job.id}" ${job.pdfOptions.centerHorizontal ? 'checked' : ''}>
                            <i data-lucide="align-center-horizontal"></i> <span>H</span>
                        </label>
                        <label class="pdf-check-label" title="Centrar verticalmente">
                            <input type="checkbox" class="pdf-checkbox center-v-check" data-job-id="${job.id}" ${job.pdfOptions.centerVertical ? 'checked' : ''}>
                            <i data-lucide="align-center-vertical"></i> <span>V</span>
                        </label>
                        <label class="pdf-check-label" title="Redimensionar para ajustar">
                            <input type="checkbox" class="pdf-checkbox fit-check" data-job-id="${job.id}" ${job.pdfOptions.fitToPage ? 'checked' : ''}>
                            <i data-lucide="maximize-2"></i> <span>Ajustar</span>
                        </label>
                        <label class="pdf-check-label" title="Abarcar todo el espacio">
                            <input type="checkbox" class="pdf-checkbox cover-check" data-job-id="${job.id}" ${job.pdfOptions.coverSpace ? 'checked' : ''}>
                            <i data-lucide="copy"></i> <span>Cubrir</span>
                        </label>
                    </div>
                </div>
                ` : ''}
                ${isBase64 ? (job.isProcessing ? `
                <div class="conversion-progress-inline">
                    <span class="processing-text">Generando Base64…</span>
                </div>
                ` : `
                <div class="conversion-base64-area">
                    <textarea class="inline-base64-textarea" aria-label="Resultado en Base64" readonly>${base64Content}</textarea>
                    <button class="btn-copy-inline">
                        <i data-lucide="copy"></i> Copiar Base64
                    </button>
                </div>
                `) : ''}
            </div>
        `}).join('');

        conversionsList.innerHTML = headerHtml + '<div class="conversions-items-container">' + listHtml + '</div>';
        createIcons();

        if (!this.isConverting) {
            this.setProgress(0, this.conversionJobs.filter(j => j.selected).reduce((acc, job) => acc + job.images.length, 0));
        }
        this.updateDownloadButton();

        // Select All listener
        const selectAllCb = document.getElementById('selectAllConversions') as HTMLInputElement;
        if (selectAllCb) {
            selectAllCb.addEventListener('change', () => {
                const checked = selectAllCb.checked;
                this.conversionJobs.forEach(j => j.selected = checked);
                this.updateConversionsList();
            });
        }

        // Individual job checkbox listeners
        document.querySelectorAll('.job-checkbox').forEach(cb => {
            cb.addEventListener('change', (e) => {
                const el = e.target as HTMLInputElement;
                const jobId = el.getAttribute('data-job-id');
                const job = this.conversionJobs.find(j => j.id === jobId);
                if (job) {
                    job.selected = el.checked;
                    this.updateConversionsList();
                }
            });
        });

        document.querySelectorAll('.btn-remove-conversion').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const jobId = (e.currentTarget as HTMLElement).getAttribute('data-job-id');
                this.conversionJobs = this.conversionJobs.filter(j => j.id !== jobId);
                this.updateConversionsList();
            });
        });

        // Dimension inputs listeners
        document.querySelectorAll('.dimension-input').forEach(input => {
            input.addEventListener('change', (e) => {
                const el = e.target as HTMLInputElement;
                const jobId = el.getAttribute('data-job-id');
                const job = this.conversionJobs.find(j => j.id === jobId);
                if (!job) return;

                const side = el.classList.contains('width-input') ? 'width' : 'height';
                const value = Math.min(MAX_CANVAS_SIDE, parseInt(el.value) || 0);
                // Empty means the original size
                job[side] = value > 0 ? value : (job.images.length === 1 ? job.images[0][side] : undefined);
                el.value = job[side]?.toString() ?? '';
            });
        });

        // PDF inputs listeners
        document.querySelectorAll('.pdf-checkbox, .pdf-select, .pdf-input').forEach(input => {
            input.addEventListener('change', (e) => {
                const el = e.target as HTMLInputElement | HTMLSelectElement;
                const jobId = el.getAttribute('data-job-id');
                const job = this.conversionJobs.find(j => j.id === jobId);
                if (job && job.pdfOptions) {
                    if (el.classList.contains('center-h-check')) job.pdfOptions.centerHorizontal = (el as HTMLInputElement).checked;
                    else if (el.classList.contains('center-v-check')) job.pdfOptions.centerVertical = (el as HTMLInputElement).checked;
                    else if (el.classList.contains('fit-check')) job.pdfOptions.fitToPage = (el as HTMLInputElement).checked;
                    else if (el.classList.contains('cover-check')) job.pdfOptions.coverSpace = (el as HTMLInputElement).checked;
                    else if (el.classList.contains('margin-input')) job.pdfOptions.margin = Math.max(0, Math.min(MAX_PDF_MARGIN, parseInt(el.value) || 0));
                    else if (el.classList.contains('page-size-select')) job.pdfOptions.pageSize = el.value;

                    this.updateConversionsList();
                }
            });
        });

        // Copy BASE64 for a specific conversion job (inline)
        document.querySelectorAll('.btn-copy-inline').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                const button = e.currentTarget as HTMLButtonElement;
                const area = button.closest('.conversion-base64-area');
                const textArea = area?.querySelector('textarea') as HTMLTextAreaElement;
                if (!textArea) return;

                const base64Output = textArea.value;

                try {
                    await navigator.clipboard.writeText(base64Output);
                    const originalHTML = button.innerHTML;
                    button.innerHTML = '<i data-lucide="check"></i> Copiado';
                    createIcons();
                    setTimeout(() => {
                        button.innerHTML = originalHTML;
                        createIcons();
                    }, 2000);
                } catch (err) {
                    console.error(err);
                    textArea.select();
                }
            });
        });
    }

    private updateDownloadButton() {
        const button = document.getElementById('btnDownload') as HTMLButtonElement | null;
        if (button) button.disabled = this.isConverting || !this.conversionJobs.some(job => job.selected);
    }

    private setProgress(done: number, total: number) {
        const fill = document.getElementById('progressFill');
        const label = document.getElementById('progressText');
        if (fill) fill.style.width = `${total ? (done / total) * 100 : 0}%`;
        if (label) label.textContent = `${done} / ${total} archivos`;
    }

    // ==================== EXECUTION ====================
    private async convertImage(image: SelectedImage, job: ConversionJob): Promise<OutputFile> {
        // Slashes would create folders inside the ZIP
        const baseName = this.stripExtension(image.name).replace(/[\\/:*?"<>|]/g, '-') || 'imagen';
        const name = `${baseName}.${getExtensionFor(job.format)}`;

        switch (job.format) {
            case 'BASE64':
                return { name, blob: new Blob([await this.getBase64Data(image)], { type: 'text/plain' }) };
            case 'SVG':
                return { name, blob: await this.buildSvg(image) };
            case 'PDF': {
                const bytes = await this.buildPdf(image, job.pdfOptions ?? this.getDefaultPdfOptions(image));
                return { name, blob: new Blob([bytes as BlobPart], { type: 'application/pdf' }) };
            }
            default: {
                const { width, height } = this.getOutputSize(image, job);
                const canvas = await this.renderImage(image, width, height);
                const quality = job.quality === undefined ? undefined : job.quality / 100;
                return { name, blob: await this.encodeWithFingerprint(canvas, job.format as RasterFormat, quality) };
            }
        }
    }

    /** One image takes the typed size as it is. Several share it as a maximum and keep their proportions. */
    private getOutputSize(image: SelectedImage, job: ConversionJob): { width: number; height: number } {
        let width = image.width, height = image.height;
        if (job.images.length === 1) {
            width = job.width ?? width;
            height = job.height ?? height;
        } else if (job.width || job.height) {
            const scale = Math.min((job.width ?? Infinity) / width, (job.height ?? Infinity) / height);
            width *= scale;
            height *= scale;
        }
        const fit = getCanvasFitFactor(width, height);
        return { width: Math.max(1, Math.round(width * fit)), height: Math.max(1, Math.round(height * fit)) };
    }

    private async executeConversions() {
        const jobs = this.conversionJobs.filter(job => job.selected);
        if (this.isConverting || jobs.length === 0) return;

        this.isConverting = true;
        this.updateDownloadButton();

        const files: OutputFile[] = [];
        const failed: string[] = [];
        const total = jobs.reduce((acc, job) => acc + job.images.length, 0);
        let done = 0;
        this.setProgress(0, total);

        try {
            for (const job of jobs) {
                for (const image of [...job.images]) {
                    try {
                        files.push(await this.convertImage(image, job));
                    } catch (err) {
                        // One bad image must not lose the rest
                        console.error('Error converting:', image.name, job.format, err);
                        failed.push(`${image.name} (${job.format})`);
                    }
                    this.setProgress(++done, total);
                    await new Promise(r => setTimeout(r)); // Lets the progress bar paint
                }
            }

            if (files.length === 1) downloadBlob(files[0].blob, files[0].name);
            else if (files.length > 1) downloadBlob(await this.zipFiles(files), 'conversiones.zip');
            this.reportResult(files.length, failed, jobs);
        } catch (err) {
            console.error('Error preparing the download:', err);
            showToast('No se pudo preparar la descarga', 'error');
        } finally {
            this.isConverting = false;
            this.updateDownloadButton();
        }
    }

    private reportResult(converted: number, failed: string[], jobs: ConversionJob[]) {
        const unmarked = this.isFingerprintActive()
            ? [...new Set(jobs.map(job => job.format).filter(format => !FINGERPRINT_FORMATS.includes(format)))]
            : [];
        if (failed.length > 0) {
            const names = failed.slice(0, 3).join(', ') + (failed.length > 3 ? '…' : '');
            showToast(`No se pudo convertir: ${names}`, converted > 0 ? 'warning' : 'error');
        } else if (unmarked.length > 0) {
            showToast(`${unmarked.join(' y ')} no admite huella digital: se descargó sin ella`, 'warning');
        } else if (this.fingerprintConfig.enabled && !this.isFingerprintActive()) {
            showToast('Se descargó sin huella digital: falta escribir el código', 'warning');
        } else {
            showToast(converted === 1 ? '1 archivo convertido' : `${converted} archivos convertidos`);
        }
    }

    private zipFiles(files: OutputFile[]): Promise<Blob> {
        const zip = new JSZip();
        for (const { name, blob } of files) {
            const ext = this.getExtension(name);
            let unique = name;
            for (let i = 1; zip.file(unique); i++) unique = `${this.stripExtension(name)}_(${i}).${ext}`;
            zip.file(unique, blob);
        }
        return zip.generateAsync({ type: 'blob' });
    }

    private async drawToCanvas(source: string | Blob, targetWidth?: number, targetHeight?: number): Promise<HTMLCanvasElement> {
        const img = new Image();
        img.src = typeof source === 'string' ? source : await blobToDataUrl(source);
        await img.decode();

        const canvas = document.createElement('canvas');
        canvas.width = targetWidth || img.width;
        canvas.height = targetHeight || img.height;
        const ctx = canvas.getContext('2d')!;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas;
    }

    private getImageDPI(buffer: ArrayBuffer, type: string): number {
        const view = new DataView(buffer);
        const isTag = (at: number, tag: string) => [...tag].every((char, i) => view.getUint8(at + i) === char.charCodeAt(0));
        let dpi = 0;

        if (type === 'image/jpeg' && view.byteLength > 18) {
            // The JFIF header, when present, is the first segment
            if (view.getUint16(2) === 0xFFE0 && isTag(6, 'JFIF')) {
                const unit = view.getUint8(13);
                if (unit === 1) dpi = view.getUint16(14); // pixels per inch
                if (unit === 2) dpi = view.getUint16(14) * 2.54; // pixels per cm
            }
        } else if (type === 'image/png') {
            // Walk the chunks up to the pixels looking for pHYs
            for (let at = 8; at + 21 <= view.byteLength && !isTag(at + 4, 'IDAT'); at += 12 + view.getUint32(at)) {
                if (isTag(at + 4, 'pHYs') && view.getUint8(at + 16) === 1) {
                    dpi = view.getUint32(at + 8) * 0.0254; // pixels per metre
                    break;
                }
            }
        }
        return dpi >= 1 ? Math.round(dpi) : PDF_POINTS_PER_INCH;
    }

    // ==================== BUTTONS ====================
    private attachActionButtons() {
        const btnAddConversion = document.getElementById('btnAddConversion');
        if (btnAddConversion) {
            btnAddConversion.addEventListener('click', () => this.addConversionJob());
        }

        const btnDownload = document.getElementById('btnDownload');
        if (btnDownload) {
            btnDownload.addEventListener('click', () => this.executeConversions());
        }

        const btnCancel = document.getElementById('btnCancel');
        if (btnCancel) {
            btnCancel.addEventListener('click', () => {
                pageRouter.navigateTo('/Workspace'); // Reloading would lose the signature
            });
        }

        const qualitySlider = document.getElementById('qualitySlider') as HTMLInputElement;
        if (qualitySlider) {
            qualitySlider.addEventListener('input', (e) => {
                this.quality = parseInt((e.target as HTMLInputElement).value);
                const qualityValue = document.getElementById('qualityValue');
                if (qualityValue) qualityValue.textContent = `${this.quality}%`;
            });
        }
    }
}
