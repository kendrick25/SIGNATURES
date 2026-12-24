import { createIcons, renderColorPicker } from '@/scripts/data';
import JSZip from 'jszip';
import { getDocument, GlobalWorkerOptions, version } from 'pdfjs-dist';
import { PDFDocument } from 'pdf-lib';
import {
    WatermarkConfig,
    WatermarkType,
    WatermarkMode,
    WatermarkPosition,
    FingerprintConfig,
    FingerprintMode,
    hasActiveWatermark,
    applyWatermarkToCanvas,
    estimateLsbPixelsNeeded,
    embedFingerprintInRasterBlob,
    applyPdfFingerprint,
    extractFingerprintFromFile
} from '@/scripts/converter-security';

// Set up PDF.js worker using unpkg as a more reliable fallback
GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${version}/build/pdf.worker.min.mjs`;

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

interface ConversionJob {
    id: string;
    format: string;
    imageIndices: number[];
    quality?: number;
    width?: number;
    height?: number;
    isProcessing?: boolean;
    progress?: number;
    selected?: boolean;
    pdfOptions?: {
        centerHorizontal: boolean;
        centerVertical: boolean;
        margin: number;
        pageSize: string;
        fitToPage: boolean;
        coverSpace: boolean;
    };
    base64Result?: string;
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
    private verifyFile: File | null = null;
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
                    if (['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'm4v ', 'msnv', 'dash', 'qt  '].includes(brand)) {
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

    private readBlobAsDataUrl(blob: Blob): Promise<string> {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = () => reject(new Error('Error al leer el archivo'));
            reader.readAsDataURL(blob);
        });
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
                    const text = await file.text();
                    this.processBase64String(text, this.stripExtension(file.name));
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

    private async processBase64String(base64: string, originalName: string = 'imported-b64') {
        const cleanBase64 = base64.trim();
        if (!cleanBase64) return;

        // Basic validation: check if it looks like a data URL or raw base64
        let dataUrl = cleanBase64;
        if (!cleanBase64.startsWith('data:image/')) {
            // Check if it's SVG XML
            if (cleanBase64.trim().startsWith('<svg')) {
                dataUrl = `data:image/svg+xml;base64,${btoa(cleanBase64)}`;
            } else {
                // Assume it might be raw base64 and try to wrap it (defaulting to PNG if unknown)
                dataUrl = `data:image/png;base64,${cleanBase64}`;
            }
        }

        const img = new Image();
        img.onload = () => {
            // Convert to a File object to keep it consistent with the existing system
            fetch(dataUrl)
                .then(res => res.blob())
                .then(blob => {
                    const file = new File([blob], originalName, { type: blob.type });
                    this.selectedImages.push({
                        file,
                        preview: dataUrl,
                        name: originalName,
                        width: img.width,
                        height: img.height,
                        sourceType: 'base64',
                        sourceBadge: 'BASE64'
                    });
                    this.updateGallery();
                    this.updateImageSelectionList();
                });
        };
        img.onerror = () => {
            console.error('Invalid Base64 string');
            alert('El texto Base64 no es válido o no representa una imagen.');
        };
        img.src = dataUrl;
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
            btnProcessText.addEventListener('click', () => {
                const text = textInput.value;
                if (text) {
                    this.processBase64String(text, `text-import-${Date.now()}`);
                    textInput.value = ''; // Clear after processing
                }
            });
        }
    }

    private attachUrlHandlers() {
        const btnProcessUrl = document.getElementById('btnProcessUrl');
        const urlInput = document.getElementById('imageUrlInput') as HTMLInputElement;

        if (btnProcessUrl && urlInput) {
            btnProcessUrl.addEventListener('click', () => {
                const url = urlInput.value.trim();
                if (url) {
                    this.processImageUrl(url);
                    urlInput.value = '';
                }
            });

            urlInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    const url = urlInput.value.trim();
                    if (url) {
                        this.processImageUrl(url);
                        urlInput.value = '';
                    }
                }
            });
        }
    }

    private async processImageUrl(url: string) {
        try {
            // Check if it's already a base64/data URL
            if (url.startsWith('data:')) {
                this.processBase64String(url, `url-import-${Date.now()}`);
                return;
            }

            const img = new Image();
            img.crossOrigin = 'anonymous'; // Try to handle CORS
            img.onload = () => {
                // To avoid CORS issues when downloading/converting, we draw it to a canvas and get data URL
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                if (ctx) {
                    ctx.drawImage(img, 0, 0);
                    try {
                        const dataUrl = canvas.toDataURL('image/png');
                        const urlFilename = url.split('/').pop()?.split('?')[0] || `url-import-${Date.now()}`;

                        fetch(dataUrl)
                            .then(res => res.blob())
                            .then(blob => {
                                const file = new File([blob], urlFilename, { type: blob.type });
                                this.selectedImages.push({
                                    file,
                                    preview: dataUrl,
                                    name: urlFilename,
                                    width: img.width,
                                    height: img.height,
                                    sourceUrl: url,
                                    sourceType: 'url',
                                    sourceBadge: 'URL'
                                });
                                this.updateGallery();
                                this.updateImageSelectionList();
                            });
                    } catch (e) {
                        console.error('CORS error or invalid image data:', e);
                        alert('No se pudo procesar la imagen de la URL debido a restricciones de seguridad (CORS) o formato inválido.');
                    }
                }
            };
            img.onerror = () => {
                console.error('Failed to load image from URL:', url);
                alert('No se pudo cargar la imagen desde la URL proporcionada. Asegúrate de que la URL sea válida y accesible.');
            };
            img.src = url;
        } catch (err) {
            console.error('Error processing URL:', err);
            alert('Ocurrió un error al procesar la URL.');
        }
    }

    private async handleImageFiles(files: File[]): Promise<{ loaded: number; failed: string[] }> {
        let loaded = 0;
        const failed: string[] = [];

        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            if (files.length > 1) {
                this.setUploadStatus(`Cargando imágenes (${i + 1}/${files.length}): ${file.name}...`, 'info');
            }
            try {
                const preview = await this.readBlobAsDataUrl(file);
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
                    sourceType: 'image',
                    sourceBadge: badge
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
                const preview = await this.readBlobAsDataUrl(pngBlob);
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
                    sourceBadge: 'MP4'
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
                    const viewport = page.getViewport({ scale: 2.0 }); // High quality preview
                    const canvas = document.createElement('canvas');
                    const context = canvas.getContext('2d')!;
                    canvas.height = viewport.height;
                    canvas.width = viewport.width;

                    await (page as any).render({ canvasContext: context, viewport }).promise;

                    const preview = canvas.toDataURL('image/png');
                    this.selectedImages.push({
                        file: file, // Keep the original file reference
                        preview,
                        name: pdf.numPages > 1 ? `${file.name} (Pág. ${i})` : file.name,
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
            this.selectedImageIndices.clear();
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
            const ext = this.getExtension(img.name);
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
                <span class="gallery-source-badge">${badge}</span>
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
                this.selectedImages.splice(index, 1);
                this.selectedImageIndices.delete(index);
                // Adjust remaining indices
                const newIndices = new Set<number>();
                this.selectedImageIndices.forEach(idx => {
                    if (idx < index) newIndices.add(idx);
                    else if (idx > index) newIndices.add(idx - 1);
                });
                this.selectedImageIndices = newIndices;

                this.updateGallery();
                this.updateImageSelectionList();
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
                this.updateGallery(); // Re-render to update selected classes
                this.updateImageSelectionList();
                this.updateAddConversionButton();
                this.updateBase64Availability();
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
                this.updateGallery();
                this.updateImageSelectionList();
                this.updateAddConversionButton();
                this.updateBase64Availability();
            });
        }

        // Delete Selected
        const deleteBtn = document.getElementById('deleteSelectedBtn');
        if (deleteBtn) {
            deleteBtn.addEventListener('click', () => {
                const sortedIndices = Array.from(this.selectedImageIndices).sort((a, b) => b - a);
                sortedIndices.forEach(idx => {
                    this.selectedImages.splice(idx, 1);
                });
                this.selectedImageIndices.clear();
                this.updateGallery();
                this.updateImageSelectionList();
                this.updateAddConversionButton();
                this.updateBase64Availability();
            });
        }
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

        const indicesToFilter = this.selectedImageIndices.size > 0 
            ? Array.from(this.selectedImageIndices) 
            : [];

        if (indicesToFilter.length === 0) return;

        for (const idx of indicesToFilter) {
            const img = this.selectedImages[idx];
            if (!img) continue;

            if (!img.originalPreview) {
                img.originalPreview = img.preview;
            }
            img.appliedFilterColor = this.filterColor;
            img.preview = await this.applyColorFilter(img.originalPreview!, this.filterColor);
        }
        this.updateGallery();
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
                this.updateConversionsList();
            });
        }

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

        const image = this.selectedImages[this.wmPreviewSelectedIdx] || this.selectedImages[0];
        if (!image) {
            canvas.classList.add('hidden');
            placeholder.classList.remove('hidden');
            return;
        }

        const img = new Image();
        img.onload = () => {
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
                this.updateConversionsList();
            });
        }

        const codeInput = document.getElementById('fingerprintCodeInput') as HTMLInputElement;
        codeInput?.addEventListener('input', () => {
            this.fingerprintConfig.code = codeInput.value;
            this.updateFingerprintHint();
        });

        document.getElementById('btnGenerateFingerprint')?.addEventListener('click', () => {
            const now = new Date();
            const datePart = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
            const randPart = this.generateRandomCode(6);
            const generated = `IKANDI-${datePart}-${randPart}`;
            if (codeInput) codeInput.value = generated;
            this.fingerprintConfig.code = generated;
            this.updateFingerprintHint();
        });

        document.querySelectorAll('#fingerprintModeSelector .wm-seg-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const mode = (btn as HTMLElement).getAttribute('data-fp-mode') as FingerprintMode | null;
                if (!mode) return;
                this.fingerprintConfig.mode = mode;
                document.querySelectorAll('#fingerprintModeSelector .wm-seg-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                this.updateFingerprintHint();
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
            qualityGroup.classList.toggle('hidden', format !== 'JPG');
        }

        this.updateImageSelectionList();
        this.updateAddConversionButton();
    }

    private updateImageSelectionList() {
        const listContainer = document.getElementById('imageSelectionList');
        if (!listContainer) return;
        // If no images are loaded, ensure BASE64 state is updated and exit
        if (this.selectedImages.length === 0) {
            this.updateBase64Availability();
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
            const ext = this.getExtension(img.name);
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
                this.updateImageSelectionList();
                this.updateAddConversionButton();
                this.updateBase64Availability();
            });
        }

        // checkboxes: enable/disable add button and update BASE64 availability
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

                this.updateAddConversionButton();
                this.updateBase64Availability();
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

        // Make sure BASE64 button state reflects current selection
        this.updateBase64Availability();
    }

    private updateAddConversionButton() {
        const btn = document.getElementById('btnAddConversion') as HTMLButtonElement;
        if (!btn) return;

        const hasFormat = !!this.currentFormat;
        const selectedImages = this.selectedImageIndices.size > 0;

        btn.disabled = !(hasFormat && selectedImages);
    }

    // Disable/enable the BASE64 format button depending on how many images are selected
    private updateBase64Availability() {
        const base64Btn = document.querySelector('#formatOptions .format-btn[data-format="BASE64"]') as HTMLButtonElement | null;
        if (!base64Btn) return;

        // Removed restriction: BASE64 now allows multiple images by creating individual jobs
        base64Btn.disabled = false;
    }

    // ==================== CONVERSION JOBS ====================
    private addConversionJob() {
        if (!this.currentFormat) {
            alert('Selecciona un formato');
            return;
        }

        const selectedIndices = Array.from(this.selectedImageIndices).sort((a, b) => a - b);

        if (selectedIndices.length === 0) {
            alert('Selecciona al menos una imagen');
            return;
        }

        if (this.currentFormat === 'BASE64') {
            // Create a separate job for each selected image
            selectedIndices.forEach(idx => {
                const jobId = `job-${++this.conversionJobCounter}`;
                const job: ConversionJob = {
                    id: jobId,
                    format: 'BASE64',
                    imageIndices: [idx],
                    isProcessing: true,
                    progress: 0,
                    selected: true
                };
                this.conversionJobs.push(job);
                this.generateBase64Data(jobId);
            });
        } else {
            // Normal behavior for other formats (one job for multiple images)
            const jobId = `job-${++this.conversionJobCounter}`;
            const firstImg = this.selectedImages[selectedIndices[0]];
            const job: ConversionJob = {
                id: jobId,
                format: this.currentFormat,
                imageIndices: selectedIndices,
                quality: this.currentFormat === 'JPG' ? this.quality : undefined,
                width: firstImg?.width,
                height: firstImg?.height,
                selected: true,
                pdfOptions: this.currentFormat === 'PDF' ? {
                    pageSize: (firstImg?.sourceIsPdf) ? 'Original' : 'A4',
                    margin: (firstImg?.sourceIsPdf) ? 0 : 20,
                    centerHorizontal: !(firstImg?.sourceIsPdf),
                    centerVertical: !(firstImg?.sourceIsPdf),
                    fitToPage: !(firstImg?.sourceIsPdf),
                    coverSpace: false
                } : undefined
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
        this.updateImageSelectionList();
    }

    private async getBase64Data(image: SelectedImage): Promise<string> {
        try {
            const wmActive = hasActiveWatermark(this.watermarkConfig);
            const fpActive = this.fingerprintConfig.enabled && this.fingerprintConfig.code.trim().length > 0;

            // If it's a PDF, extract exactly that page as its own PDF
            if (image.sourceIsPdf) {
                const pdfBytes = await image.file.arrayBuffer();
                const srcDoc = await PDFDocument.load(pdfBytes);
                const singlePageDoc = await PDFDocument.create();

                const pageIdx = image.pageIndex !== undefined ? image.pageIndex : 0;
                const [copiedPage] = await singlePageDoc.copyPages(srcDoc, [pageIdx]);
                singlePageDoc.addPage(copiedPage);

                if (fpActive) {
                    applyPdfFingerprint(singlePageDoc, this.fingerprintConfig.code);
                }

                return await singlePageDoc.saveAsBase64({ dataUri: true });
            }

            // If watermark, filter, or invisible fingerprint is active, render through canvas and embed
            if (wmActive || fpActive || this.isFilterEnabled) {
                const usePreview = this.isFilterEnabled;
                const canvas = await this.imageToCanvas(image.file, undefined, undefined, usePreview ? image.preview : undefined, image.decodedBlob);
                if (wmActive) {
                    applyWatermarkToCanvas(canvas, this.watermarkConfig);
                }
                if (fpActive) {
                    const rawBlob = await new Promise<Blob>((resolve, reject) => {
                        canvas.toBlob((b) => b ? resolve(b) : reject(new Error('Error generando PNG')), 'image/png');
                    });
                    const fpBlob = await embedFingerprintInRasterBlob(rawBlob, 'PNG', this.fingerprintConfig.code, this.fingerprintConfig.mode, canvas);
                    return await this.readBlobAsDataUrl(fpBlob);
                }
                return canvas.toDataURL('image/png');
            }

            // Regular image or already a data URL
            if (image.preview.startsWith('data:')) {
                return image.preview;
            } else {
                // Convert blob URL to data URL
                const response = await fetch(image.preview);
                const blob = await response.blob();
                return await this.readBlobAsDataUrl(blob);
            }
        } catch (err) {
            console.error('Error in getBase64Data:', err);
            return image.preview; // Fallback
        }
    }

    private async generateBase64Data(jobId: string) {
        const job = this.conversionJobs.find(j => j.id === jobId);
        if (!job) return;

        const results: string[] = [];
        for (const idx of job.imageIndices) {
            const img = this.selectedImages[idx];
            if (!img) continue;

            try {
                const b64 = await this.getBase64Data(img);
                results.push(b64);

                // Update progress incrementally
                const currentIdx = job.imageIndices.indexOf(idx);
                job.progress = ((currentIdx + 1) / job.imageIndices.length) * 100;
                this.updateConversionsList();
            } catch (err) {
                console.error('Error al generar Base64:', err);
                results.push('Error al generar Base64');
            }
        }

        job.base64Result = results.join('\n\n---\n\n');
        job.progress = 100;
        job.isProcessing = false;
        this.updateConversionsList();
    }

    private updateConversionsList() {
        const conversionsList = document.getElementById('conversionsList');
        if (!conversionsList) return;

        if (this.conversionJobs.length === 0) {
            conversionsList.innerHTML = '<p class="no-conversions">La lista está vacía. Agrega conversiones desde el paso 5.</p>';
            (document.getElementById('btnDownload') as HTMLButtonElement).disabled = true;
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
            let base64Content = '';
            if (isBase64) {
                base64Content = job.base64Result || '';
                // Fallback while generating if not available yet but single image
                if (!base64Content && job.imageIndices.length === 1) {
                    const img = this.selectedImages[job.imageIndices[0]];
                    if (img) base64Content = img.preview;
                }
            }

            return `
            <div class="conversion-item ${job.selected ? 'selected' : ''}">
                <div class="conversion-item-header">
                    <label class="custom-checkbox"><input type="checkbox" class="job-checkbox" aria-label="Incluir conversión a ${job.format}" data-job-id="${job.id}" ${job.selected ? 'checked' : ''}></label>
                    <span class="conversion-format">${job.format}</span>
                    <span class="conversion-count">${job.imageIndices.length} imagen(es)</span>
                    <button class="btn-remove-conversion" data-job-id="${job.id}" title="Quitar de la lista" aria-label="Quitar de la lista"><i data-lucide="x"></i></button>
                </div>
                <div class="conversion-item-images">
                    ${job.imageIndices.map(idx => `<span>${this.selectedImages[idx]?.name || '—'}</span>`).join('')}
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
                        <input type="number" class="dimension-input width-input" aria-label="Ancho en píxeles" data-job-id="${job.id}" value="${job.width || ''}" placeholder="Ancho">
                    </div>
                    <div class="dimension-input-group">
                        <label>Alto</label>
                        <input type="number" class="dimension-input height-input" aria-label="Alto en píxeles" data-job-id="${job.id}" value="${job.height || ''}" placeholder="Alto">
                    </div>
                    <span class="dimension-hint">px</span>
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
                    <div class="progress-bar-small">
                        <div class="progress-fill" style="width: ${job.progress || 0}%"></div>
                    </div>
                    <span class="processing-text">Generando Base64… ${Math.round(job.progress || 0)}%</span>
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

        // Update progress bar preview based ONLY on selected jobs
        const selectedJobs = this.conversionJobs.filter(j => j.selected);
        const totalItems = selectedJobs.reduce((acc, job) => acc + job.imageIndices.length, 0);
        const progressText = document.getElementById('progressText');
        const progressFill = document.getElementById('progressFill') as HTMLElement;
        if (progressText) {
            progressText.textContent = `${totalItems} / ${totalItems} archivos`;
        }
        if (progressFill) {
            progressFill.style.width = '0%';
        }

        // Update Download button state
        (document.getElementById('btnDownload') as HTMLButtonElement).disabled = selectedJobs.length === 0;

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
                let value = parseInt(el.value);
                const job = this.conversionJobs.find(j => j.id === jobId);

                if (job) {
                    const firstImg = this.selectedImages[job.imageIndices[0]];
                    if (el.classList.contains('width-input')) {
                        if (isNaN(value) || value <= 0) {
                            value = firstImg?.width || 0;
                            el.value = value.toString();
                        }
                        job.width = value;
                    } else {
                        if (isNaN(value) || value <= 0) {
                            value = firstImg?.height || 0;
                            el.value = value.toString();
                        }
                        job.height = value;
                    }
                }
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
                    else if (el.classList.contains('margin-input')) job.pdfOptions.margin = parseInt(el.value) || 0;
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

        (document.getElementById('btnDownload') as HTMLButtonElement).disabled = this.conversionJobs.length === 0;
    }

    // ==================== EXECUTION ====================
    private async executeConversions() {
        if (this.conversionJobs.length === 0) {
            alert('No hay conversiones para ejecutar');
            return;
        }

        const selectedJobs = this.conversionJobs.filter(j => j.selected);
        if (selectedJobs.length === 0) {
            alert('Por favor, selecciona al menos una conversión de la lista');
            return;
        }

        const zip = new JSZip();
        const downloadedFiles: { name: string; blob: Blob }[] = [];

        // Count total individual images across all SELECTED jobs for progress tracking
        const totalItems = selectedJobs.reduce((acc, job) => acc + job.imageIndices.length, 0);
        let processedCount = 0;

        for (const job of selectedJobs) {
            job.isProcessing = true;
            job.progress = 0;
            this.updateConversionsList();

            for (const imgIdx of job.imageIndices) {
                const image = this.selectedImages[imgIdx];
                if (!image) {
                    processedCount++;
                    continue;
                }

                const filename = this.stripExtension(image.name);
                const wmActive = hasActiveWatermark(this.watermarkConfig);
                const fpCode = this.fingerprintConfig.enabled ? this.fingerprintConfig.code.trim() : '';
                const fpActive = fpCode.length > 0;

                if (job.format === 'BASE64') {
                    // Handle BASE64 as .txt file
                    const b64Data = job.base64Result || await this.getBase64Data(image);
                    const blob = new Blob([b64Data], { type: 'text/plain' });
                    downloadedFiles.push({
                        name: `${filename}.txt`,
                        blob
                    });
                } else if (job.format === 'SVG') {
                    // Handle SVG export (preserving filter + watermark + invisible fingerprint)
                    let embeddedSrc = image.preview;
                    if (!image.sourceIsPdf && (wmActive || this.isFilterEnabled)) {
                        const canvas = await this.imageToCanvas(
                            image.file,
                            image.width,
                            image.height,
                            this.isFilterEnabled ? image.preview : undefined,
                            image.decodedBlob
                        );
                        if (wmActive) {
                            applyWatermarkToCanvas(canvas, this.watermarkConfig);
                        }
                        embeddedSrc = canvas.toDataURL('image/png');
                    }

                    const metadataBlock = fpActive
                        ? `\n    <metadata id="digital-fingerprint"><dfp:fingerprint xmlns:dfp="https://firmas.app/fingerprint/1.0">${this.escapeHtmlAttr(fpCode)}</dfp:fingerprint></metadata>`
                        : '';

                    const svgString = `<svg xmlns="http://www.w3.org/2000/svg" width="${image.width}" height="${image.height}" viewBox="0 0 ${image.width} ${image.height}">${metadataBlock}
    <image href="${embeddedSrc}" width="100%" height="100%" />
</svg>`;
                    const blob = new Blob([svgString], { type: 'image/svg+xml' });
                    downloadedFiles.push({
                        name: `${filename}.svg`,
                        blob
                    });
                } else if (job.format === 'PDF') {
                    // Handle PDF export
                    const pdfDoc = await PDFDocument.create();
                    const options = job.pdfOptions || {
                        centerHorizontal: true,
                        centerVertical: true,
                        margin: 20,
                        pageSize: 'A4',
                        fitToPage: true,
                        coverSpace: false
                    };

                    const isPdf = !!image.sourceIsPdf;
                    const sourceBlob = image.decodedBlob || image.file;
                    let imgBytes;
                    let pdfObject: any;

                    if (isPdf && !wmActive) {
                        imgBytes = await image.file.arrayBuffer();
                        const pageIdx = image.pageIndex !== undefined ? image.pageIndex : 0;
                        const [embeddedPage] = await pdfDoc.embedPdf(imgBytes, [pageIdx]);
                        pdfObject = embeddedPage;
                    } else if (!isPdf && (wmActive || this.isFilterEnabled)) {
                        // Render through canvas so watermark and/or color filter are baked into PDF cleanly
                        const canvas = await this.imageToCanvas(
                            image.file,
                            undefined,
                            undefined,
                            this.isFilterEnabled ? image.preview : undefined,
                            image.decodedBlob
                        );
                        if (wmActive) {
                            applyWatermarkToCanvas(canvas, this.watermarkConfig);
                        }
                        const dataUrl = canvas.toDataURL('image/png');
                        imgBytes = await (await fetch(dataUrl)).arrayBuffer();
                        pdfObject = await pdfDoc.embedPng(imgBytes);
                    } else {
                        imgBytes = await sourceBlob.arrayBuffer();
                        const isJpg = sourceBlob.type === 'image/jpeg' || (!image.decodedBlob && (image.name.toLowerCase().endsWith('.jpg') || image.name.toLowerCase().endsWith('.jpeg')));

                        try {
                            if (isJpg) {
                                pdfObject = await pdfDoc.embedJpg(imgBytes);
                            } else {
                                // Try PNG, if fail try JPG (sometimes extensions are wrong)
                                try {
                                    pdfObject = await pdfDoc.embedPng(imgBytes);
                                } catch {
                                    pdfObject = await pdfDoc.embedJpg(imgBytes);
                                }
                            }
                        } catch (e) {
                            console.error('Error embedding image in PDF:', e);
                            // Fallback: draw to canvas and then embed
                            const canvas = await this.imageToCanvas(image.file, undefined, undefined, undefined, image.decodedBlob);
                            if (wmActive) {
                                applyWatermarkToCanvas(canvas, this.watermarkConfig);
                            }
                            const dataUrl = canvas.toDataURL('image/png');
                            const fallbackBytes = await (await fetch(dataUrl)).arrayBuffer();
                            pdfObject = await pdfDoc.embedPng(fallbackBytes);
                        }
                    }

                    // Define page sizes in points (72 points per inch)
                    const pageSizes: { [key: string]: [number, number] } = {
                        'A4': [595.28, 841.89],
                        'Letter': [612, 792],
                        'Legal': [612, 1008]
                    };

                    let pageWidth, pageHeight;
                    if (options.pageSize === 'Original') {
                        // Assuming 72 DPI if we can't detect it, or use image size
                        pageWidth = pdfObject.width;
                        pageHeight = pdfObject.height;
                    } else {
                        [pageWidth, pageHeight] = pageSizes[options.pageSize] || pageSizes['A4'];
                    }

                    const page = pdfDoc.addPage([pageWidth, pageHeight]);

                    const dpi = isPdf ? 72 : this.getImageDPI(imgBytes, sourceBlob.type);
                    const scaleFactor = 72 / dpi;

                    let imgWidth = pdfObject.width * scaleFactor;
                    let imgHeight = pdfObject.height * scaleFactor;

                    if (options.coverSpace) {
                        const scale = Math.max(pageWidth / imgWidth, pageHeight / imgHeight);
                        imgWidth *= scale;
                        imgHeight *= scale;
                    } else if (options.fitToPage) {
                        const maxWidth = pageWidth - (options.margin * 2);
                        const maxHeight = pageHeight - (options.margin * 2);
                        const scale = Math.min(maxWidth / imgWidth, maxHeight / imgHeight, 1);
                        imgWidth *= scale;
                        imgHeight *= scale;
                    }

                    let x = options.margin;
                    let y = pageHeight - imgHeight - options.margin;

                    if (options.centerHorizontal) {
                        x = (pageWidth - imgWidth) / 2;
                    }
                    if (options.centerVertical) {
                        y = (pageHeight - imgHeight) / 2;
                    }

                    if (isPdf && !wmActive) {
                        page.drawPage(pdfObject, {
                            x, y,
                            width: imgWidth,
                            height: imgHeight,
                        });
                    } else {
                        page.drawImage(pdfObject, {
                            x, y,
                            width: imgWidth,
                            height: imgHeight,
                        });
                    }

                    if (fpActive) {
                        applyPdfFingerprint(pdfDoc, fpCode);
                    }

                    const pdfBytes = await pdfDoc.save();
                    const blob = new Blob([pdfBytes.buffer as any], { type: 'application/pdf' });
                    downloadedFiles.push({
                        name: `${filename}.pdf`,
                        blob
                    });
                } else {
                    // Handle regular formats via canvas
                    const isPdfInput = !!image.sourceIsPdf;
                    const usePreview = isPdfInput || this.isFilterEnabled;
                    const canvas = await this.imageToCanvas(image.file, job.width, job.height, usePreview ? image.preview : undefined, image.decodedBlob);
                    if (wmActive) {
                        applyWatermarkToCanvas(canvas, this.watermarkConfig);
                    }
                    const newFileName = this.getFileName(filename, job.format);
                    const mimeType = this.getMimeType(job.format);

                    try {
                        let exportCanvasForBlob: HTMLCanvasElement = canvas;
                        if (mimeType === 'image/jpeg') {
                            const tmp = document.createElement('canvas');
                            tmp.width = canvas.width;
                            tmp.height = canvas.height;
                            const tctx = tmp.getContext('2d')!;
                            tctx.fillStyle = '#fff';
                            tctx.fillRect(0, 0, tmp.width, tmp.height);
                            tctx.drawImage(canvas, 0, 0);
                            exportCanvasForBlob = tmp;
                        }

                        let blob = await new Promise<Blob>((resolve, reject) => {
                            exportCanvasForBlob.toBlob((blobData) => {
                                if (blobData) resolve(blobData);
                                else reject(new Error('Error al generar imagen'));
                            }, mimeType, job.quality ? job.quality / 100 : undefined);
                        });

                        if (fpActive) {
                            blob = await embedFingerprintInRasterBlob(
                                blob,
                                job.format,
                                fpCode,
                                this.fingerprintConfig.mode,
                                exportCanvasForBlob
                            );
                        }

                        downloadedFiles.push({ name: newFileName, blob });
                    } catch (error) {
                        console.error('Error converting:', error);
                    }
                }

                processedCount++;

                // Update global progress bar
                const progressFill = document.getElementById('progressFill') as HTMLElement;
                const progressText = document.getElementById('progressText');
                if (progressFill && progressText) {
                    const percentage = (processedCount / totalItems) * 100;
                    progressFill.style.width = `${percentage}%`;
                    const remaining = totalItems - processedCount;
                    progressText.textContent = `${remaining} / ${totalItems} archivos`;
                }

                // Update job progress if needed (optional)
                job.progress = (job.imageIndices.indexOf(imgIdx) + 1) / job.imageIndices.length * 100;

                // Small delay to make the process visible
                await new Promise(r => setTimeout(r, 40));
            }

            job.isProcessing = false;
            this.updateConversionsList();
        }

        // Final Download Logic
        if (downloadedFiles.length > 1) {
            for (const file of downloadedFiles) {
                // Handle duplicate names in zip
                let finalName = file.name;
                let counter = 1;
                while (zip.file(finalName)) {
                    const parts = file.name.split('.');
                    const ext = parts.pop();
                    finalName = `${parts.join('.')}_(${counter}).${ext}`;
                    counter++;
                }
                zip.file(finalName, file.blob);
            }
            const zipBlob = await zip.generateAsync({ type: 'blob' });
            this.downloadFile(zipBlob, 'conversiones.zip');
        } else if (downloadedFiles.length === 1) {
            this.downloadFile(downloadedFiles[0].blob, downloadedFiles[0].name);
        }

        // Reset for next time after a short delay
        setTimeout(() => {
            const progressFill = document.getElementById('progressFill') as HTMLElement;
            const progressText = document.getElementById('progressText');
            if (progressFill) progressFill.style.width = '0%';
            if (progressText) progressText.textContent = '0 / 0 archivos';
        }, 1500);
    }



    private downloadFile(blob: Blob, filename: string) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    private async imageToCanvas(file: File, targetWidth?: number, targetHeight?: number, dataUrl?: string, blob?: Blob): Promise<HTMLCanvasElement> {
        return new Promise((resolve, reject) => {
            const src = dataUrl || null;
            const sourceBlob = blob || file;

            const handleImage = (imageUrl: string) => {
                const img = new Image();
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    const width = targetWidth || img.width;
                    const height = targetHeight || img.height;
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d')!;
                    ctx.imageSmoothingEnabled = true;
                    ctx.imageSmoothingQuality = 'high';
                    ctx.drawImage(img, 0, 0, width, height);
                    resolve(canvas);
                };
                img.onerror = () => reject(new Error('Error al cargar la imagen'));
                img.src = imageUrl;
            };

            if (src) {
                handleImage(src);
            } else {
                const reader = new FileReader();
                reader.onload = (e) => handleImage(e.target?.result as string);
                reader.onerror = () => reject(new Error('Error al leer el archivo'));
                reader.readAsDataURL(sourceBlob);
            }
        });
    }

    private getMimeType(format: string): string {
        const mimeTypes: { [key: string]: string } = {
            PNG: 'image/png',
            JPG: 'image/jpeg',
            WEBP: 'image/webp',
            BMP: 'image/bmp',
            TIFF: 'image/tiff',
            SVG: 'image/svg+xml',
            ICO: 'image/x-icon'
        };
        return mimeTypes[format] || 'image/png';
    }

    private getFileName(baseName: string, format: string): string {
        const extensions: { [key: string]: string } = {
            PNG: 'png',
            JPG: 'jpg',
            WEBP: 'webp',
            BMP: 'bmp',
            TIFF: 'tiff',
            SVG: 'svg',
            ICO: 'ico'
        };
        return `${baseName}.${extensions[format] || format.toLowerCase()}`;
    }

    private getImageDPI(buffer: ArrayBuffer, type: string): number {
        const view = new DataView(buffer);
        if (type === 'image/jpeg' || type === 'image/jpg') {
            // Check JFIF APP0
            for (let i = 0; i < view.byteLength - 16; i++) {
                if (view.getUint8(i) === 0xFF && view.getUint8(i + 1) === 0xE0) {
                    const unit = view.getUint8(i + 13);
                    const x = view.getUint16(i + 14);
                    if (unit === 1) return x; // pixels per inch
                    if (unit === 2) return Math.round(x * 2.54); // pixels per cm to inch
                }
            }
        } else if (type === 'image/png') {
            // Check pHYs chunk
            for (let i = 0; i < view.byteLength - 20; i++) {
                if (view.getUint8(i) === 0x70 && view.getUint8(i + 1) === 0x48 && view.getUint8(i + 2) === 0x79 && view.getUint8(i + 3) === 0x53) {
                    const x = view.getUint32(i + 4);
                    const unit = view.getUint8(i + 12);
                    if (unit === 1) return Math.round(x * 0.0254); // pixels per meter to inch
                }
            }
        }
        return 72; // Default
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
                window.location.pathname = '/Workspace';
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
