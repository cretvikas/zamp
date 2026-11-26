"use client";
import { FileWarning } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { EvidenceCrop } from "@/lib/types";
import { cn } from "@/lib/utils";

type PdfJs = typeof import("pdfjs-dist");
let pdfjs: Promise<PdfJs> | null = null;
const loadPdfJs = () =>
  (pdfjs ??= import("pdfjs-dist").then((m) => {
    m.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
    return m;
  }));

const cache = new Map<string, Promise<string>>();

function pageImage(url: string): Promise<string> {
  if (cache.has(url)) return cache.get(url)!;
  const p = (async () => {
    const lib = await loadPdfJs();
    const pdf = await lib.getDocument({ url }).promise;
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1.6 });
    const canvas = document.createElement("canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise;
    return canvas.toDataURL("image/jpeg", 0.85);
  })();
  cache.set(url, p);
  p.catch(() => cache.delete(url));
  return p;
}

/** A document page or a crop of it. Skeleton while rendering, a named error if the file will not open. */
export function DocPreview({
  id, mime, alt, crop, className, zoomable,
}: {
  id: string; mime: string; alt: string; crop?: Pick<EvidenceCrop, "x" | "y" | "w" | "h">; className?: string; zoomable?: boolean;
}) {
  const url = `/api/documents/${id}`;
  const [src, setSrc] = useState<string | null>(mime.startsWith("image/") ? url : null);
  const [failed, setFailed] = useState(false);
  const [aspect, setAspect] = useState(0.77);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (mime !== "application/pdf") return;
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      pageImage(url).then((s) => alive && setSrc(s)).catch(() => alive && setFailed(true));
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [url, mime]);

  const style = crop ? { aspectRatio: `${(crop.w * aspect) / crop.h}` } : { aspectRatio: `${aspect}` };
  return (
    <div ref={ref} style={style} className={cn("relative overflow-hidden rounded-md border bg-surface-2", className)}>
      {failed ? (
        <span className="flex h-full flex-col items-center justify-center gap-1 p-2 text-center text-xs text-ink-3">
          <FileWarning aria-hidden className="size-4" />
          Preview unavailable
        </span>
      ) : !src ? (
        <span className="vg-skeleton absolute inset-0" aria-label={`Loading ${alt}`} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={alt}
          onLoad={(e) => setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
          className={cn("absolute max-w-none", zoomable && "cursor-zoom-in", !crop && "inset-0 h-full w-full object-cover object-top")}
          style={crop ? { left: `${(-crop.x / crop.w) * 100}%`, top: `${(-crop.y / crop.h) * 100}%`, width: `${100 / crop.w}%`, height: `${100 / crop.h}%` } : undefined}
        />
      )}
    </div>
  );
}
