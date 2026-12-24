export type DetectedFileKind = 'image' | 'heic' | 'video' | 'pdf' | 'txt' | 'unknown';

export interface DetectedFileInfo {
    kind: DetectedFileKind;
    normalizedMime?: string;
}

/** Looks at the content first and at the name and the declared type as a last resort. */
export async function detectFileKind(file: File): Promise<DetectedFileInfo> {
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

/** The decoder is large, so it is only downloaded when a HEIC file arrives. */
export async function decodeHeic(file: Blob): Promise<Blob> {
    const { heicTo } = await import('heic-to');
    return heicTo({ blob: file, type: 'image/png' });
}
