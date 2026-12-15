import { useEffect, useRef } from 'react';

/** Draws raw RGBA pixels into a small canvas using a scratch canvas for scaling. */
export function DepthThumb(props: {
  rgba: Uint8Array | null;
  width: number;
  height: number;
  className?: string;
  alt?: string;
  testId?: string;
  pixelated?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { rgba, width, height } = props;
    canvas.width = 2;
    canvas.height = 2;
    ctx.clearRect(0, 0, 2, 2);
    if (!rgba || width <= 0 || height <= 0) return;
    const scratch = document.createElement('canvas');
    scratch.width = width;
    scratch.height = height;
    const sctx = scratch.getContext('2d');
    if (!sctx) return;
    const data = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength);
    const image = new ImageData(new Uint8ClampedArray(data), width, height);
    sctx.putImageData(image, 0, 0);
    canvas.width = width;
    canvas.height = height;
    ctx.imageSmoothingEnabled = !props.pixelated;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(scratch, 0, 0);
  }, [props.rgba, props.width, props.height, props.pixelated]);
  return <canvas ref={ref} className={props.className} data-testid={props.testId} aria-label={props.alt} />;
}
