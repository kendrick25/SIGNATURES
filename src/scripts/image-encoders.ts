// Shared by the signature export and the image converter.

export type RasterFormat = 'PNG' | 'JPG' | 'WEBP' | 'BMP' | 'TIFF' | 'ICO';

const FORMAT_INFO: Record<string, { mime: string; extension: string }> = {
    PNG: { mime: 'image/png', extension: 'png' },
    JPG: { mime: 'image/jpeg', extension: 'jpg' },
    WEBP: { mime: 'image/webp', extension: 'webp' },
    BMP: { mime: 'image/bmp', extension: 'bmp' },
    TIFF: { mime: 'image/tiff', extension: 'tiff' },
    ICO: { mime: 'image/x-icon', extension: 'ico' },
    SVG: { mime: 'image/svg+xml', extension: 'svg' },
    PDF: { mime: 'application/pdf', extension: 'pdf' },
    BASE64: { mime: 'text/plain', extension: 'txt' }
};

export const getExtensionFor = (format: string) => FORMAT_INFO[format]?.extension ?? format.toLowerCase();

/** Formats saved without an alpha channel: transparent areas need a backdrop. */
export const isOpaqueFormat = (format: string) => ['JPG', 'BMP', 'TIFF'].includes(format);

// Browsers silently return an empty image above these limits
export const MAX_CANVAS_SIDE = 16384;
const MAX_CANVAS_AREA = 100_000_000;

/** Factor (0..1] that brings a size within what a canvas can hold. */
export function getCanvasFitFactor(width: number, height: number, maxSide = MAX_CANVAS_SIDE): number {
    return Math.min(1, maxSide / Math.max(width, height, 1), Math.sqrt(MAX_CANVAS_AREA / Math.max(width * height, 1)));
}

export function getCanvasContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context not available');
    return ctx;
}

export function flattenCanvas(source: HTMLCanvasElement, backdrop = '#ffffff'): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = getCanvasContext(canvas);
    ctx.fillStyle = backdrop;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0);
    return canvas;
}

const nativeBlob = (canvas: HTMLCanvasElement, mime: string, quality?: number) =>
    new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(blob => {
            // Browsers fall back to PNG when they cannot encode the requested type
            if (blob && blob.type === mime) resolve(blob);
            else reject(new Error(`This browser cannot encode ${mime}`));
        }, mime, quality);
    });

/** Encodes a canvas in the requested format. `quality` goes from 0 to 1. */
export async function encodeCanvas(
    canvas: HTMLCanvasElement,
    format: RasterFormat,
    { quality, backdrop }: { quality?: number; backdrop?: string } = {}
): Promise<Blob> {
    const source = isOpaqueFormat(format) ? flattenCanvas(canvas, backdrop) : canvas;
    switch (format) {
        case 'BMP': return encodeBmp(source);
        case 'TIFF': return encodeTiff(source);
        case 'ICO': return encodeIco(source);
        default: return nativeBlob(source, FORMAT_INFO[format].mime, quality);
    }
}

/** 24-bit uncompressed BMP. Expects an opaque canvas. */
function encodeBmp(canvas: HTMLCanvasElement): Blob {
    const { width, height } = canvas;
    const { data } = getCanvasContext(canvas).getImageData(0, 0, width, height);
    const headerSize = 54;
    const stride = Math.ceil((width * 3) / 4) * 4; // Rows are padded to 4 bytes
    const buffer = new ArrayBuffer(headerSize + stride * height);
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);

    view.setUint16(0, 0x4D42, true); // "BM"
    view.setUint32(2, buffer.byteLength, true);
    view.setUint32(10, headerSize, true); // Offset to the pixels
    view.setUint32(14, 40, true); // BITMAPINFOHEADER
    view.setInt32(18, width, true);
    view.setInt32(22, height, true); // Positive height: rows go bottom-up
    view.setUint16(26, 1, true); // Planes
    view.setUint16(28, 24, true); // Bits per pixel
    view.setUint32(34, stride * height, true);
    view.setInt32(38, 2835, true); // 72 DPI, in pixels per metre
    view.setInt32(42, 2835, true);

    for (let y = 0; y < height; y++) {
        let out = headerSize + (height - 1 - y) * stride;
        for (let i = y * width * 4, end = i + width * 4; i < end; i += 4) {
            bytes[out++] = data[i + 2];
            bytes[out++] = data[i + 1];
            bytes[out++] = data[i];
        }
    }
    return new Blob([buffer], { type: 'image/bmp' });
}

/** 24-bit uncompressed RGB TIFF with a single strip. Expects an opaque canvas. */
function encodeTiff(canvas: HTMLCanvasElement): Blob {
    const { width, height } = canvas;
    const { data } = getCanvasContext(canvas).getImageData(0, 0, width, height);
    const SHORT = 3, LONG = 4, RATIONAL = 5;
    const tagCount = 12;
    const ifdOffset = 8;
    const resolutionOffset = ifdOffset + 2 + tagCount * 12 + 4;
    const bitsOffset = resolutionOffset + 16;
    const pixelOffset = bitsOffset + 6;
    const pixelBytes = width * height * 3;
    const buffer = new ArrayBuffer(pixelOffset + pixelBytes);
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);

    view.setUint16(0, 0x4949, true); // Little endian
    view.setUint16(2, 42, true);
    view.setUint32(4, ifdOffset, true);
    view.setUint16(ifdOffset, tagCount, true);

    const tags: [tag: number, type: number, count: number, value: number][] = [
        [256, LONG, 1, width],
        [257, LONG, 1, height],
        [258, SHORT, 3, bitsOffset], // BitsPerSample
        [259, SHORT, 1, 1], // No compression
        [262, SHORT, 1, 2], // RGB
        [273, LONG, 1, pixelOffset], // StripOffsets
        [277, SHORT, 1, 3], // SamplesPerPixel
        [278, LONG, 1, height], // RowsPerStrip
        [279, LONG, 1, pixelBytes], // StripByteCounts
        [282, RATIONAL, 1, resolutionOffset],
        [283, RATIONAL, 1, resolutionOffset + 8],
        [296, SHORT, 1, 2] // Resolution in inches
    ];
    tags.forEach(([tag, type, count, value], i) => {
        const at = ifdOffset + 2 + i * 12;
        view.setUint16(at, tag, true);
        view.setUint16(at + 2, type, true);
        view.setUint32(at + 4, count, true);
        view.setUint32(at + 8, value, true);
    });

    [72, 1, 72, 1].forEach((value, i) => view.setUint32(resolutionOffset + i * 4, value, true));
    [8, 8, 8].forEach((value, i) => view.setUint16(bitsOffset + i * 2, value, true));

    let out = pixelOffset;
    for (let i = 0; i < data.length; i += 4) {
        bytes[out++] = data[i];
        bytes[out++] = data[i + 1];
        bytes[out++] = data[i + 2];
    }
    return new Blob([buffer], { type: 'image/tiff' });
}

const ICO_MAX_SIDE = 256;

/** Square icon of up to 256 px, with the image centred and stored as PNG. */
async function encodeIco(source: HTMLCanvasElement): Promise<Blob> {
    const factor = Math.min(1, ICO_MAX_SIDE / Math.max(source.width, source.height));
    const w = Math.max(1, Math.round(source.width * factor));
    const h = Math.max(1, Math.round(source.height * factor));
    const side = Math.max(w, h);

    const icon = document.createElement('canvas');
    icon.width = icon.height = side;
    const ctx = getCanvasContext(icon);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, Math.floor((side - w) / 2), Math.floor((side - h) / 2), w, h);

    const png = await nativeBlob(icon, 'image/png');
    const header = new DataView(new ArrayBuffer(22));
    header.setUint16(2, 1, true); // Type: icon
    header.setUint16(4, 1, true); // One image
    header.setUint8(6, side % ICO_MAX_SIDE); // 0 stands for 256
    header.setUint8(7, side % ICO_MAX_SIDE);
    header.setUint16(10, 1, true); // Planes
    header.setUint16(12, 32, true); // Bits per pixel
    header.setUint32(14, png.size, true);
    header.setUint32(18, 22, true); // Offset to the PNG
    return new Blob([header.buffer, png], { type: 'image/x-icon' });
}

export function downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Revoking at once can cancel the download in some browsers
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'));
        reader.readAsDataURL(blob);
    });
}
