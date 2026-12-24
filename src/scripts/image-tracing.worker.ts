/** Runs the tracing apart, so that the window keeps answering while it works. */
import { traceImage } from '@/scripts/image-tracing';

export interface TraceRequest {
    id: number;
    image: ImageData;
    excluded: string[];
}

self.onmessage = ({ data: { id, image, excluded } }: MessageEvent<TraceRequest>) => {
    self.postMessage({ id, result: traceImage(image, excluded) });
};
