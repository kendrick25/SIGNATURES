/**
 * Images placed on the sheet. They live among the strokes, as an item whose points are the four
 * corners of the picture, so moving, rotating, flipping, scaling, copying and undoing work as
 * with any stroke. The history only copies the key; the picture itself is stored here once.
 */
import type { Vec } from '@/scripts/curve-fitting';
import type { Placement, Stroke } from '@/scripts/stroke-engine';

export interface SheetPicture {
    element: HTMLImageElement;
    dataUrl: string;
    width: number;
    height: number;
}

const pictures = new Map<string, SheetPicture>();

export function loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('The browser cannot read this image'));
        image.src = src;
    });
}

/** Sheet item with the picture at its natural size and the top left corner at 0,0. */
export function createImageItem(picture: SheetPicture): Stroke {
    const key = `image-${pictures.size + 1}`;
    pictures.set(key, picture);
    const { width, height } = picture;
    const corners: Vec[] = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
    return {
        points: corners.map(corner => ({ ...corner, time: 0, pressure: 0.5 })),
        minWidth: 0,
        maxWidth: 0,
        image: key
    };
}

/** Matrix from the unit square to the picture on the sheet. */
function unitMatrix({ points: [origin, right, , bottom] }: Stroke) {
    return {
        a: right.x - origin.x, b: right.y - origin.y,
        c: bottom.x - origin.x, d: bottom.y - origin.y,
        e: origin.x, f: origin.y
    };
}

export function paintImageItem(ctx: CanvasRenderingContext2D, item: Stroke) {
    const picture = pictures.get(item.image!);
    if (!picture) return;
    const { a, b, c, d, e, f } = unitMatrix(item);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.transform(a / picture.width, b / picture.width, c / picture.height, d / picture.height, e, f);
    ctx.drawImage(picture.element, 0, 0, picture.width, picture.height);
    ctx.restore();
}

export function imageItemToSvg(item: Stroke, placement: Placement): string {
    const picture = pictures.get(item.image!);
    if (!picture) return '';
    const { a, b, c, d, e, f } = unitMatrix(item);
    const k = placement.scale;
    const matrix = [
        a * k / picture.width, b * k / picture.width, c * k / picture.height, d * k / picture.height,
        e * k + placement.x, f * k + placement.y
    ].map(value => Number(value.toFixed(5))).join(' ');
    // Several vector editors only read the older xlink:href
    return `<image xmlns:xlink="http://www.w3.org/1999/xlink" width="${picture.width}" height="${picture.height}" preserveAspectRatio="none" transform="matrix(${matrix})" xlink:href="${picture.dataUrl}"/>`;
}

export function isInsideImage(item: Stroke, x: number, y: number): boolean {
    if (!item.image) return false;
    const { a, b, c, d, e, f } = unitMatrix(item);
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-9) return false;
    const u = ((x - e) * d - (y - f) * c) / det;
    const v = ((y - f) * a - (x - e) * b) / det;
    return u >= 0 && u <= 1 && v >= 0 && v <= 1;
}
