/** Runs the tracing apart, so that the window keeps answering while it works. */
import { traceImage, type TraceOptions } from '@/scripts/image-tracing';

export interface TraceRequest {
    id: number;
    image: ImageData;
    options: TraceOptions;
}

self.onmessage = ({ data: { id, image, options } }: MessageEvent<TraceRequest>) => {
    self.postMessage({ id, result: traceImage(image, options) });
};
