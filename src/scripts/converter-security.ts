import { PDFDocument } from 'pdf-lib';

export type WatermarkType = 'text' | 'image';
export type WatermarkMode = 'single' | 'tiled';
export type WatermarkPosition = 'tl' | 'tc' | 'tr' | 'ml' | 'mc' | 'mr' | 'bl' | 'bc' | 'br';
export type FingerprintMode = 'both' | 'lsb' | 'metadata';

export interface WatermarkConfig {
    enabled: boolean;
    type: WatermarkType;
    mode: WatermarkMode;
    text: string;
    color: string;
    opacity: number;
    fontScale: number; // fraction of min(width, height), e.g. 0.05 = 5%
    rotation: number;  // degrees, -90..90
    position: WatermarkPosition;
    marginPercent: number; // 0..0.15
    textShadow: boolean;
    logoImage: HTMLImageElement | null;
    logoScale: number; // fraction of width, e.g. 0.25 = 25%
}

export interface FingerprintConfig {
    enabled: boolean;
    code: string;
    mode: FingerprintMode;
}

export interface ExtractedFingerprint {
    code: string;
    method: string;
}

const DFP_MAGIC = [0x44, 0x46, 0x50, 0x31] as const; // "DFP1"
const PNG_FINGERPRINT_KEYWORD = 'DigitalFingerprint';
const XMP_NAMESPACE = 'https://firmas.app/fingerprint/1.0';
const JPEG_COM_PREFIX = 'DFP1:';

// ==================== CRC32 (IEEE 802.3) ====================
const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[i] = c >>> 0;
    }
    return table;
})();

function crc32(bytes: Uint8Array): number {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
        crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

function escapeXml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

// ==================== WATERMARK RENDERING ====================

export function hasActiveWatermark(config: WatermarkConfig): boolean {
    if (!config.enabled) return false;
    if (config.type === 'text') return config.text.trim().length > 0;
    return !!config.logoImage && config.logoImage.naturalWidth > 0;
}

export function applyWatermarkToCanvas(canvas: HTMLCanvasElement, config: WatermarkConfig): void {
    if (!hasActiveWatermark(config)) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    if (w <= 0 || h <= 0) return;

    ctx.save();
    ctx.globalAlpha = Math.max(0.02, Math.min(1, config.opacity));

    if (config.type === 'text') {
        drawTextWatermark(ctx, w, h, config);
    } else if (config.logoImage) {
        drawLogoWatermark(ctx, w, h, config);
    }

    ctx.restore();
}

function drawTextWatermark(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    config: WatermarkConfig
): void {
    const text = config.text.trim();
    if (!text) return;

    const baseMin = Math.min(w, h);
    let fontSize = Math.max(10, Math.round(baseMin * Math.max(0.015, Math.min(0.25, config.fontScale))));
    const fontFamily = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.font = `700 ${fontSize}px ${fontFamily}`;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = config.color || '#ffffff';

    let textWidth = ctx.measureText(text).width;
    const margin = Math.round(baseMin * Math.max(0, Math.min(0.2, config.marginPercent)));

    // A long text would leave the image: shrink it to the space along its direction
    const angle = (config.rotation * Math.PI) / 180;
    const across = Math.abs(textWidth * Math.cos(angle)) + Math.abs(fontSize * Math.sin(angle));
    const down = Math.abs(textWidth * Math.sin(angle)) + Math.abs(fontSize * Math.cos(angle));
    const shrink = Math.min(1, (w - margin * 2) / across, (h - margin * 2) / down);
    if (config.mode === 'single' && shrink < 1) {
        fontSize = Math.max(4, fontSize * shrink);
        ctx.font = `700 ${fontSize}px ${fontFamily}`;
        textWidth = ctx.measureText(text).width;
    }
    const textHeight = fontSize;

    const drawSingleAt = (x: number, y: number) => {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate((config.rotation * Math.PI) / 180);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        if (config.textShadow) {
            const isLight = isLightColor(config.color || '#ffffff');
            ctx.lineWidth = Math.max(1.5, fontSize * 0.08);
            ctx.lineJoin = 'round';
            ctx.strokeStyle = isLight ? 'rgba(0, 0, 0, 0.55)' : 'rgba(255, 255, 255, 0.55)';
            ctx.shadowColor = isLight ? 'rgba(0, 0, 0, 0.45)' : 'rgba(255, 255, 255, 0.45)';
            ctx.shadowBlur = Math.max(2, fontSize * 0.12);
            ctx.shadowOffsetX = 0;
            ctx.shadowOffsetY = Math.max(1, fontSize * 0.04);
            ctx.strokeText(text, 0, 0);
        } else {
            ctx.shadowColor = 'transparent';
            ctx.shadowBlur = 0;
        }

        ctx.fillText(text, 0, 0);
        ctx.restore();
    };

    if (config.mode === 'tiled') {
        const stepX = Math.max(120, textWidth * 1.45);
        const stepY = Math.max(70, textHeight * 3.4);
        const diag = Math.ceil(Math.hypot(w, h) * 0.65);

        ctx.translate(w / 2, h / 2);
        ctx.rotate((config.rotation * Math.PI) / 180);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        let rowIdx = 0;
        for (let y = -diag; y <= diag; y += stepY) {
            const offsetX = (rowIdx % 2 === 0 ? 0 : stepX * 0.5);
            for (let x = -diag + offsetX; x <= diag; x += stepX) {
                if (config.textShadow) {
                    const isLight = isLightColor(config.color || '#ffffff');
                    ctx.lineWidth = Math.max(1.5, fontSize * 0.08);
                    ctx.lineJoin = 'round';
                    ctx.strokeStyle = isLight ? 'rgba(0, 0, 0, 0.55)' : 'rgba(255, 255, 255, 0.55)';
                    ctx.shadowColor = isLight ? 'rgba(0, 0, 0, 0.45)' : 'rgba(255, 255, 255, 0.45)';
                    ctx.shadowBlur = Math.max(2, fontSize * 0.12);
                    ctx.strokeText(text, x, y);
                } else {
                    ctx.shadowColor = 'transparent';
                    ctx.shadowBlur = 0;
                }
                ctx.fillText(text, x, y);
            }
            rowIdx++;
        }
        return;
    }

    // Single placement at one of 9 anchor positions. (x, y) is the centre of the rotated text
    const halfW = (Math.abs(textWidth * Math.cos(angle)) + Math.abs(textHeight * Math.sin(angle))) / 2;
    const halfH = (Math.abs(textWidth * Math.sin(angle)) + Math.abs(textHeight * Math.cos(angle))) / 2;
    const { x, y } = getAnchor(config.position, w, h, halfW, halfH, margin);
    drawSingleAt(x, y);
}

/** Centre of a box of halfW x halfH placed at one of the 9 positions, inside the margin. */
function getAnchor(position: WatermarkPosition, w: number, h: number, halfW: number, halfH: number, margin: number) {
    const [vertical, horizontal] = position; // 't' | 'm' | 'b' and 'l' | 'c' | 'r'
    return {
        x: horizontal === 'l' ? margin + halfW : horizontal === 'r' ? w - margin - halfW : w / 2,
        y: vertical === 't' ? margin + halfH : vertical === 'b' ? h - margin - halfH : h / 2
    };
}

function drawLogoWatermark(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    config: WatermarkConfig
): void {
    const logo = config.logoImage!;
    const scale = Math.max(0.05, Math.min(0.95, config.logoScale));
    const logoW = Math.max(16, Math.round(w * scale));
    const aspect = logo.naturalHeight / Math.max(1, logo.naturalWidth);
    const logoH = Math.max(16, Math.round(logoW * aspect));
    const rad = (config.rotation * Math.PI) / 180;

    if (config.mode === 'tiled') {
        const stepX = Math.max(logoW * 1.45, 60);
        const stepY = Math.max(logoH * 1.55, 60);
        const diag = Math.ceil(Math.hypot(w, h) * 0.65);

        ctx.translate(w / 2, h / 2);
        ctx.rotate(rad);

        let rowIdx = 0;
        for (let y = -diag; y <= diag; y += stepY) {
            const offsetX = (rowIdx % 2 === 0 ? 0 : stepX * 0.5);
            for (let x = -diag + offsetX; x <= diag; x += stepX) {
                ctx.drawImage(logo, x - logoW / 2, y - logoH / 2, logoW, logoH);
            }
            rowIdx++;
        }
        return;
    }

    const margin = Math.round(Math.min(w, h) * Math.max(0, Math.min(0.2, config.marginPercent)));
    const cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
    const { x: cx, y: cy } = getAnchor(
        config.position, w, h, (logoW * cos + logoH * sin) / 2, (logoW * sin + logoH * cos) / 2, margin
    );

    ctx.translate(cx, cy);
    ctx.rotate(rad);
    ctx.drawImage(logo, -logoW / 2, -logoH / 2, logoW, logoH);
}

function isLightColor(hex: string): boolean {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return true;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.55;
}

// ==================== LSB STEGANOGRAPHY ====================

export function estimateLsbPixelsNeeded(code: string): number {
    const payloadBytes = new TextEncoder().encode(code.trim()).length;
    const totalBits = (12 + payloadBytes) * 8;
    return Math.ceil(totalBits / 3);
}

export function embedLsbFingerprintOnCanvas(canvas: HTMLCanvasElement, code: string): boolean {
    const clean = code.trim();
    if (!clean) return false;

    const ctx = canvas.getContext('2d');
    if (!ctx) return false;

    const width = canvas.width;
    const height = canvas.height;
    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;

    const payload = new TextEncoder().encode(clean);
    const headerAndPayload = new Uint8Array(8 + payload.length);
    headerAndPayload.set(DFP_MAGIC, 0);

    const len = payload.length;
    headerAndPayload[4] = (len >>> 24) & 0xFF;
    headerAndPayload[5] = (len >>> 16) & 0xFF;
    headerAndPayload[6] = (len >>> 8) & 0xFF;
    headerAndPayload[7] = len & 0xFF;
    headerAndPayload.set(payload, 8);

    const checksum = crc32(headerAndPayload);
    const packet = new Uint8Array(headerAndPayload.length + 4);
    packet.set(headerAndPayload, 0);
    packet[headerAndPayload.length] = (checksum >>> 24) & 0xFF;
    packet[headerAndPayload.length + 1] = (checksum >>> 16) & 0xFF;
    packet[headerAndPayload.length + 2] = (checksum >>> 8) & 0xFF;
    packet[headerAndPayload.length + 3] = checksum & 0xFF;

    const totalBits = packet.length * 8;
    const availableBits = width * height * 3;
    if (totalBits > availableBits) {
        return false;
    }

    let bitIndex = 0;
    for (let p = 0; p < width * height && bitIndex < totalBits; p++) {
        const px = p * 4;
        const r = data[px];
        const g = data[px + 1];
        const b = data[px + 2];
        const a = data[px + 3];
        // Use only opaque pixels (a === 255) so canvas premultiplied alpha never rounds LSB values
        if (a !== 255) continue;

        const rgb = [r, g, b];
        for (let c = 0; c < 3 && bitIndex < totalBits; c++) {
            const byteVal = packet[bitIndex >>> 3];
            const bitVal = (byteVal >>> (7 - (bitIndex & 7))) & 1;
            rgb[c] = (rgb[c] & 0xFE) | bitVal;
            bitIndex++;
        }
        data[px] = rgb[0];
        data[px + 1] = rgb[1];
        data[px + 2] = rgb[2];
    }

    if (bitIndex < totalBits) {
        return false;
    }

    ctx.putImageData(imageData, 0, 0);
    return true;
}

export function extractLsbFingerprintFromCanvas(canvas: HTMLCanvasElement): string | null {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const width = canvas.width;
    const height = canvas.height;
    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;

    const totalPixels = width * height;
    let pixelIdx = 0;
    let channelIdx = 0;

    const readBits = (count: number): Uint8Array | null => {
        const out = new Uint8Array(Math.ceil(count / 8));
        for (let i = 0; i < count; i++) {
            while (pixelIdx < totalPixels && data[pixelIdx * 4 + 3] !== 255) {
                pixelIdx++;
                channelIdx = 0;
            }
            if (pixelIdx >= totalPixels) return null;
            const bit = data[pixelIdx * 4 + channelIdx] & 1;
            out[i >>> 3] |= bit << (7 - (i & 7));
            channelIdx++;
            if (channelIdx === 3) {
                channelIdx = 0;
                pixelIdx++;
            }
        }
        return out;
    };

    const header = readBits(32);
    if (!header) return null;
    if (
        header[0] !== DFP_MAGIC[0] ||
        header[1] !== DFP_MAGIC[1] ||
        header[2] !== DFP_MAGIC[2] ||
        header[3] !== DFP_MAGIC[3]
    ) {
        return null;
    }

    const lenBytes = readBits(32);
    if (!lenBytes) return null;
    const payloadLen =
        ((lenBytes[0] << 24) >>> 0) +
        (lenBytes[1] << 16) +
        (lenBytes[2] << 8) +
        lenBytes[3];

    if (payloadLen === 0 || payloadLen > 16384) return null;

    const payloadBytes = readBits(payloadLen * 8);
    if (!payloadBytes) return null;

    const crcBytes = readBits(32);
    if (!crcBytes) return null;

    const expectedCrc =
        ((crcBytes[0] << 24) >>> 0) +
        (crcBytes[1] << 16) +
        (crcBytes[2] << 8) +
        crcBytes[3];

    const combined = new Uint8Array(8 + payloadLen);
    combined.set(header, 0);
    combined.set(lenBytes, 4);
    combined.set(payloadBytes, 8);

    if (crc32(combined) !== expectedCrc) {
        return null;
    }

    return new TextDecoder('utf-8').decode(payloadBytes);
}

// ==================== PNG iTXt / tEXt METADATA ====================

export async function embedPngMetadataFingerprint(blob: Blob, code: string): Promise<Blob> {
    const clean = code.trim();
    if (!clean) return blob;

    const original = new Uint8Array(await blob.arrayBuffer());
    // Verify PNG signature
    if (original.length < 20 || original[0] !== 0x89 || original[1] !== 0x50 || original[2] !== 0x4E || original[3] !== 0x47) {
        return blob;
    }

    // Locate IEND chunk
    let iendOffset = -1;
    let offset = 8;
    while (offset + 12 <= original.length) {
        const view = new DataView(original.buffer, original.byteOffset + offset, 12);
        const chunkLen = view.getUint32(0, false);
        const chunkType = String.fromCharCode(
            original[offset + 4],
            original[offset + 5],
            original[offset + 6],
            original[offset + 7]
        );
        if (chunkType === 'IEND') {
            iendOffset = offset;
            break;
        }
        offset += 12 + chunkLen;
    }

    if (iendOffset === -1) return blob;

    const keywordBytes = new TextEncoder().encode(PNG_FINGERPRINT_KEYWORD);
    const textBytes = new TextEncoder().encode(clean);

    // iTXt chunk: keyword \0 compressionFlag(0) compressionMethod(0) languageTag(\0) translatedKeyword(\0) utf8Text
    const chunkData = new Uint8Array(keywordBytes.length + 5 + textBytes.length);
    let ptr = 0;
    chunkData.set(keywordBytes, ptr); ptr += keywordBytes.length;
    chunkData[ptr++] = 0x00; // null after keyword
    chunkData[ptr++] = 0x00; // compression flag = 0 (uncompressed)
    chunkData[ptr++] = 0x00; // compression method = 0
    chunkData[ptr++] = 0x00; // empty language tag
    chunkData[ptr++] = 0x00; // empty translated keyword
    chunkData.set(textBytes, ptr);

    const typeAndData = new Uint8Array(4 + chunkData.length);
    typeAndData.set([0x69, 0x54, 0x58, 0x74], 0); // "iTXt"
    typeAndData.set(chunkData, 4);

    const chunkCrc = crc32(typeAndData);
    const fullChunk = new Uint8Array(12 + chunkData.length);
    const fullView = new DataView(fullChunk.buffer);
    fullView.setUint32(0, chunkData.length, false);
    fullChunk.set(typeAndData, 4);
    fullView.setUint32(8 + chunkData.length, chunkCrc, false);

    const result = new Uint8Array(original.length + fullChunk.length);
    result.set(original.subarray(0, iendOffset), 0);
    result.set(fullChunk, iendOffset);
    result.set(original.subarray(iendOffset), iendOffset + fullChunk.length);

    return new Blob([result], { type: 'image/png' });
}

export function extractPngMetadataFingerprint(bytes: Uint8Array): string | null {
    if (bytes.length < 20 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4E || bytes[3] !== 0x47) {
        return null;
    }

    let offset = 8;
    while (offset + 12 <= bytes.length) {
        const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 12);
        const chunkLen = view.getUint32(0, false);
        const chunkType = String.fromCharCode(
            bytes[offset + 4],
            bytes[offset + 5],
            bytes[offset + 6],
            bytes[offset + 7]
        );
        const dataStart = offset + 8;
        const dataEnd = Math.min(bytes.length, dataStart + chunkLen);

        if (chunkType === 'iTXt' || chunkType === 'tEXt') {
            const data = bytes.subarray(dataStart, dataEnd);
            const nullIdx = data.indexOf(0x00);
            if (nullIdx > 0) {
                const keyword = new TextDecoder('latin1').decode(data.subarray(0, nullIdx));
                if (keyword === PNG_FINGERPRINT_KEYWORD) {
                    if (chunkType === 'tEXt') {
                        return new TextDecoder('utf-8').decode(data.subarray(nullIdx + 1));
                    }
                    // iTXt: skip compFlag(1) + compMethod(1) + langTag(\0) + translatedKeyword(\0)
                    let p = nullIdx + 3;
                    if (p < data.length) {
                        const langEnd = data.indexOf(0x00, p);
                        if (langEnd !== -1) {
                            const transEnd = data.indexOf(0x00, langEnd + 1);
                            if (transEnd !== -1) {
                                return new TextDecoder('utf-8').decode(data.subarray(transEnd + 1));
                            }
                        }
                    }
                }
            }
        }

        if (chunkType === 'IEND') break;
        offset += 12 + chunkLen;
    }
    return null;
}

// ==================== JPEG COM MARKER ====================

export async function embedJpegFingerprint(blob: Blob, code: string): Promise<Blob> {
    const clean = code.trim();
    if (!clean) return blob;

    const original = new Uint8Array(await blob.arrayBuffer());
    // Verify JPEG SOI
    if (original.length < 4 || original[0] !== 0xFF || original[1] !== 0xD8) {
        return blob;
    }

    // Insert right after SOI (+ APP0 JFIF if present)
    let insertPos = 2;
    if (original.length >= 6 && original[2] === 0xFF && original[3] === 0xE0) {
        const app0Len = (original[4] << 8) | original[5];
        if (2 + 2 + app0Len <= original.length) {
            insertPos = 2 + 2 + app0Len;
        }
    }

    const rawText = new TextEncoder().encode(JPEG_COM_PREFIX + clean);
    // Byte-stuff any 0xFF byte inside COM payload per JPEG spec
    const escaped: number[] = [];
    for (let i = 0; i < rawText.length; i++) {
        escaped.push(rawText[i]);
        if (rawText[i] === 0xFF) escaped.push(0x00);
    }

    const segmentLen = 2 + escaped.length;
    if (segmentLen > 0xFFFF) return blob;

    const seg = new Uint8Array(2 + segmentLen);
    seg[0] = 0xFF;
    seg[1] = 0xFE; // COM marker
    seg[2] = (segmentLen >> 8) & 0xFF;
    seg[3] = segmentLen & 0xFF;
    seg.set(escaped, 4);

    const result = new Uint8Array(original.length + seg.length);
    result.set(original.subarray(0, insertPos), 0);
    result.set(seg, insertPos);
    result.set(original.subarray(insertPos), insertPos + seg.length);

    return new Blob([result], { type: 'image/jpeg' });
}

export function extractJpegFingerprint(bytes: Uint8Array): string | null {
    if (bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return null;

    let offset = 2;
    while (offset + 4 <= bytes.length) {
        if (bytes[offset] !== 0xFF) break;
        while (offset < bytes.length && bytes[offset] === 0xFF) offset++;
        if (offset >= bytes.length) break;

        const marker = bytes[offset++];
        // Standalone markers without length
        if (marker === 0xD8 || marker === 0xD9 || (marker >= 0xD0 && marker <= 0xD7)) {
            continue;
        }
        // Start of Scan -> stop header walk
        if (marker === 0xDA || offset + 2 > bytes.length) break;

        const segLen = (bytes[offset] << 8) | bytes[offset + 1];
        if (segLen < 2 || offset + segLen > bytes.length) break;

        if (marker === 0xFE) { // COM
            const raw = bytes.subarray(offset + 2, offset + segLen);
            // Unescape 0xFF 0x00 -> 0xFF
            const unescaped: number[] = [];
            for (let i = 0; i < raw.length; i++) {
                unescaped.push(raw[i]);
                if (raw[i] === 0xFF && i + 1 < raw.length && raw[i + 1] === 0x00) {
                    i++;
                }
            }
            const text = new TextDecoder('utf-8').decode(new Uint8Array(unescaped));
            if (text.startsWith(JPEG_COM_PREFIX)) {
                return text.slice(JPEG_COM_PREFIX.length);
            }
        }

        offset += segLen;
    }
    return null;
}

// ==================== WEBP XMP CHUNK ====================

function parseVp8Dimensions(payload: Uint8Array): { width: number; height: number } | null {
    // VP8 lossy keyframe: 3-byte frame tag + 9D 01 2A + width(14-bit LE) + height(14-bit LE)
    if (payload.length >= 10 && payload[3] === 0x9D && payload[4] === 0x01 && payload[5] === 0x2A) {
        const width = (payload[6] | (payload[7] << 8)) & 0x3FFF;
        const height = (payload[8] | (payload[9] << 8)) & 0x3FFF;
        if (width > 0 && height > 0) return { width, height };
    }
    return null;
}

function parseVp8lDimensions(payload: Uint8Array): { width: number; height: number } | null {
    // VP8L lossless: 0x2F signature + 14-bit (w-1) + 14-bit (h-1)
    if (payload.length >= 5 && payload[0] === 0x2F) {
        const b0 = payload[1];
        const b1 = payload[2];
        const b2 = payload[3];
        const b3 = payload[4];
        const width = ((b0 | (b1 << 8)) & 0x3FFF) + 1;
        const height = (((b1 >> 6) | (b2 << 2) | (b3 << 10)) & 0x3FFF) + 1;
        if (width > 0 && height > 0) return { width, height };
    }
    return null;
}

function createVp8xChunk(width: number, height: number, existingFlags = 0x00): Uint8Array {
    const chunk = new Uint8Array(18);
    // FourCC "VP8X"
    chunk.set([0x56, 0x50, 0x38, 0x58], 0);
    // Chunk size = 10 (LE)
    chunk.set([10, 0, 0, 0], 4);
    // Per WebP container spec (RFC 9649 §2.7): bit 3 (0x08) = XMP metadata present
    chunk[8] = (existingFlags | 0x08) & 0xFF;
    // Bytes 9..11 reserved = 0
    const w1 = width - 1;
    const h1 = height - 1;
    chunk[12] = w1 & 0xFF;
    chunk[13] = (w1 >> 8) & 0xFF;
    chunk[14] = (w1 >> 16) & 0xFF;
    chunk[15] = h1 & 0xFF;
    chunk[16] = (h1 >> 8) & 0xFF;
    chunk[17] = (h1 >> 16) & 0xFF;
    return chunk;
}

export async function embedWebpFingerprint(blob: Blob, code: string): Promise<Blob> {
    const clean = code.trim();
    if (!clean) return blob;

    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (
        bytes.length < 20 ||
        String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'RIFF' ||
        String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) !== 'WEBP'
    ) {
        return blob;
    }

    const chunks: { type: string; raw: Uint8Array }[] = [];
    let offset = 12;
    let canvasW = 0;
    let canvasH = 0;

    while (offset + 8 <= bytes.length) {
        const type = String.fromCharCode(
            bytes[offset],
            bytes[offset + 1],
            bytes[offset + 2],
            bytes[offset + 3]
        );
        const size = (bytes[offset + 4] | (bytes[offset + 5] << 8) | (bytes[offset + 6] << 16) | (bytes[offset + 7] << 24)) >>> 0;
        const paddedSize = size + (size % 2);
        const chunkEnd = Math.min(bytes.length, offset + 8 + paddedSize);
        const raw = bytes.slice(offset, chunkEnd);

        if (type === 'VP8X' && raw.length >= 18) {
            raw[8] = raw[8] | 0x08; // Set XMP flag (bit 3 per RFC 9649)
            canvasW = ((raw[12]) | (raw[13] << 8) | (raw[14] << 16)) + 1;
            canvasH = ((raw[15]) | (raw[16] << 8) | (raw[17] << 16)) + 1;
            chunks.push({ type, raw });
        } else if (type !== 'XMP ') {
            if (type === 'VP8 ' && canvasW === 0) {
                const dims = parseVp8Dimensions(raw.subarray(8, 8 + size));
                if (dims) { canvasW = dims.width; canvasH = dims.height; }
            } else if (type === 'VP8L' && canvasW === 0) {
                const dims = parseVp8lDimensions(raw.subarray(8, 8 + size));
                if (dims) { canvasW = dims.width; canvasH = dims.height; }
            }
            chunks.push({ type, raw });
        }
        offset += 8 + paddedSize;
    }

    if (canvasW <= 0 || canvasH <= 0) return blob;

    // Ensure VP8X is present right after WEBP
    if (chunks.length === 0 || chunks[0].type !== 'VP8X') {
        chunks.unshift({ type: 'VP8X', raw: createVp8xChunk(canvasW, canvasH) });
    }

    // Build XMP XML packet
    const xmpString = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dfp="${XMP_NAMESPACE}"><dfp:fingerprint>${escapeXml(clean)}</dfp:fingerprint></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
    const xmpBytes = new TextEncoder().encode(xmpString);
    const xmpPad = xmpBytes.length % 2;
    const xmpChunk = new Uint8Array(8 + xmpBytes.length + xmpPad);
    xmpChunk.set([0x58, 0x4D, 0x50, 0x20], 0); // "XMP "
    xmpChunk[4] = xmpBytes.length & 0xFF;
    xmpChunk[5] = (xmpBytes.length >> 8) & 0xFF;
    xmpChunk[6] = (xmpBytes.length >> 16) & 0xFF;
    xmpChunk[7] = (xmpBytes.length >> 24) & 0xFF;
    xmpChunk.set(xmpBytes, 8);

    chunks.push({ type: 'XMP ', raw: xmpChunk });

    const totalBodySize = 4 + chunks.reduce((acc, c) => acc + c.raw.length, 0); // "WEBP" + chunks
    const out = new Uint8Array(8 + totalBodySize);
    out.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
    out[4] = totalBodySize & 0xFF;
    out[5] = (totalBodySize >> 8) & 0xFF;
    out[6] = (totalBodySize >> 16) & 0xFF;
    out[7] = (totalBodySize >> 24) & 0xFF;
    out.set([0x57, 0x45, 0x42, 0x50], 8); // "WEBP"

    let pos = 12;
    for (const c of chunks) {
        out.set(c.raw, pos);
        pos += c.raw.length;
    }

    return new Blob([out], { type: 'image/webp' });
}

export function extractWebpFingerprint(bytes: Uint8Array): string | null {
    if (
        bytes.length < 20 ||
        String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'RIFF' ||
        String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) !== 'WEBP'
    ) {
        return null;
    }

    let offset = 12;
    while (offset + 8 <= bytes.length) {
        const type = String.fromCharCode(
            bytes[offset],
            bytes[offset + 1],
            bytes[offset + 2],
            bytes[offset + 3]
        );
        const size = (bytes[offset + 4] | (bytes[offset + 5] << 8) | (bytes[offset + 6] << 16) | (bytes[offset + 7] << 24)) >>> 0;
        if (type === 'XMP ') {
            const xmlText = new TextDecoder('utf-8').decode(bytes.subarray(offset + 8, Math.min(bytes.length, offset + 8 + size)));
            const match = xmlText.match(/<dfp:fingerprint[^>]*>([\s\S]*?)<\/dfp:fingerprint>/i);
            if (match && match[1]) {
                const decoded = match[1]
                    .replace(/&apos;/g, "'")
                    .replace(/&quot;/g, '"')
                    .replace(/&gt;/g, '>')
                    .replace(/&lt;/g, '<')
                    .replace(/&amp;/g, '&');
                return decoded;
            }
        }
        offset += 8 + size + (size % 2);
    }
    return null;
}

// ==================== PDF METADATA ====================

export function applyPdfFingerprint(pdfDoc: PDFDocument, code: string): void {
    const clean = code.trim();
    if (!clean) return;
    pdfDoc.setSubject(clean);
    pdfDoc.setKeywords([PNG_FINGERPRINT_KEYWORD, clean]);
    pdfDoc.setProducer('FIRMAS /Convertir');
}

export async function extractPdfFingerprint(bytes: Uint8Array): Promise<string | null> {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    // pdf-lib joins the keywords with spaces. The subject alone proves nothing: any PDF can have one
    const prefix = `${PNG_FINGERPRINT_KEYWORD} `;
    const keywords = doc.getKeywords()?.trim();
    return keywords?.startsWith(prefix) ? keywords.slice(prefix.length).trim() || null : null;
}

// ==================== SVG METADATA ====================

export function extractSvgFingerprint(svgText: string): string | null {
    const match = svgText.match(/<dfp:fingerprint[^>]*>([\s\S]*?)<\/dfp:fingerprint>/i);
    if (!match || !match[1]) return null;
    return match[1]
        .replace(/&apos;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&gt;/g, '>')
        .replace(/&lt;/g, '<')
        .replace(/&amp;/g, '&');
}

// ==================== UNIFIED BLOB EMBEDDING ====================

export async function embedFingerprintInRasterBlob(
    blob: Blob,
    format: string,
    code: string,
    mode: FingerprintMode,
    canvas?: HTMLCanvasElement
): Promise<Blob> {
    const clean = code.trim();
    if (!clean) return blob;

    const upper = format.toUpperCase();

    if (upper === 'PNG') {
        let outBlob = blob;
        if (mode !== 'metadata' && canvas) {
            const lsbOk = embedLsbFingerprintOnCanvas(canvas, clean);
            if (lsbOk) {
                outBlob = await new Promise<Blob>((resolve) => {
                    canvas.toBlob((b) => resolve(b || blob), 'image/png');
                });
            }
        }
        if (mode !== 'lsb') {
            outBlob = await embedPngMetadataFingerprint(outBlob, clean);
        }
        return outBlob;
    }

    if (upper === 'JPG') {
        return embedJpegFingerprint(blob, clean);
    }

    if (upper === 'WEBP') {
        return embedWebpFingerprint(blob, clean);
    }

    return blob;
}

// ==================== UNIFIED EXTRACTOR / VERIFIER ====================

export async function extractFingerprintFromFile(file: File): Promise<ExtractedFingerprint | null> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const ext = file.name.toLowerCase().split('.').pop() || '';

    // 1. PNG (metadata + pixel LSB)
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
        const meta = extractPngMetadataFingerprint(bytes);
        if (meta) return { code: meta, method: 'Metadatos internos PNG (iTXt)' };
    }

    // 2. JPEG (COM marker)
    if (bytes.length >= 4 && bytes[0] === 0xFF && bytes[1] === 0xD8) {
        const jpegCode = extractJpegFingerprint(bytes);
        if (jpegCode) return { code: jpegCode, method: 'Marcador interno JPEG (COM)' };
    }

    // 3. WEBP (XMP chunk)
    if (
        bytes.length >= 20 &&
        String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'RIFF' &&
        String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === 'WEBP'
    ) {
        const webpCode = extractWebpFingerprint(bytes);
        if (webpCode) return { code: webpCode, method: 'Metadatos internos WEBP (XMP)' };
    }

    // 4. PDF (Document metadata)
    if (
        (bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-') ||
        ext === 'pdf' ||
        file.type === 'application/pdf'
    ) {
        try {
            const pdfCode = await extractPdfFingerprint(bytes);
            if (pdfCode) return { code: pdfCode, method: 'Metadatos internos PDF' };
        } catch {
            // fall through
        }
    }

    // 5. SVG / TXT (Base64 text or SVG metadata)
    if (ext === 'svg' || ext === 'txt' || file.type === 'image/svg+xml' || file.type.startsWith('text/')) {
        const text = new TextDecoder('utf-8').decode(bytes);
        const svgCode = extractSvgFingerprint(text);
        if (svgCode) return { code: svgCode, method: 'Metadatos internos SVG' };

        // A Base64 export: look inside the file it holds
        const [, mime, body] = /^\s*data:([\w/+.-]+);base64,([\s\S]+)$/.exec(text) ?? [];
        if (body) {
            const inner = Uint8Array.from(atob(body.replace(/\s+/g, '')), char => char.charCodeAt(0));
            return extractFingerprintFromFile(new File([inner], 'base64', { type: mime }));
        }
        return null;
    }

    // 6. Fallback: check pixel-level LSB for raster images (PNG / BMP)
    if (
        (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50) ||
        (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4D) ||
        ext === 'png' ||
        ext === 'bmp'
    ) {
        const objectUrl = URL.createObjectURL(file);
        try {
            const img = await new Promise<HTMLImageElement>((resolve, reject) => {
                const el = new Image();
                el.onload = () => resolve(el);
                el.onerror = () => reject(new Error('No se pudo cargar la imagen'));
                el.src = objectUrl;
            });
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext('2d');
            if (ctx) {
                ctx.drawImage(img, 0, 0);
                const lsbCode = extractLsbFingerprintFromCanvas(canvas);
                if (lsbCode) {
                    return { code: lsbCode, method: 'Esteganografía en píxeles (LSB)' };
                }
            }
        } catch {
            // not decodable or no LSB payload
        } finally {
            URL.revokeObjectURL(objectUrl);
        }
    }

    return null;
}
