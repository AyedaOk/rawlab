import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Maximize, Minus, Plus } from "lucide-react";
import { renderRawDetail } from "./desktop";
import type { Photo } from "./usePhotoPersistence";
import IconButton from "./IconButton";
import { useComparison } from "./useComparison";
import { useOverviewPreview } from "./useOverviewPreview";

type ViewportOptions = Omit<Parameters<typeof useOverviewPreview>[0],
  "showResidual" | "residualSettings" | "canvasSize" | "pixelZoom" | "compare" | "pan" | "zoom" | "clearDetail" | "prepareDetail"> & {
  maskRect: React.MutableRefObject<DOMRect | null>;
  mark: React.RefObject<unknown>;
  handleBrushWheel: (event: WheelEvent) => boolean;
};

export function useViewport({ maskRect, mark, handleBrushWheel, ...options }: ViewportOptions) {
  const { photo, currentId, recipeFor, library, quality } = options;
  const [zoom, setZoom] = useState(1);
  const [pixelZoom, setPixelZoom] = useState(false);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const panPosition = useRef({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const [spacePan, setSpacePan] = useState(false);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (
        e.code === "Space" &&
        !(e.target as HTMLElement).closest("input,textarea,select,button")
      ) {
        e.preventDefault();
        setSpacePan(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePan(false);
    };
    const blur = () => setSpacePan(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);
  const panStart = useRef<{
    x: number;
    y: number;
    originX: number;
    originY: number;
  } | null>(null);
  const panFrame = useRef<number | null>(null);
  const wheelFrame = useRef<number | null>(null);
  const wheelPending = useRef<{ delta: number; x: number; y: number } | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 600 });
  const [imageSize, setImageSize] = useState({ width: 1600, height: 1060 });
  const [detailView, setDetailView] = useState<{
    key: string; url: string; beforeUrl?: string; x: number; y: number; width: number; height: number; residualDisplay?: string;
  } | null>(null);
  const detailCache = useRef(new Map<string, string>());
  const { compare, showResidual, residualSettings, split, resetSplit, controls, divider } = useComparison(frame, photo);
  const preview = useOverviewPreview({
    ...options, showResidual, residualSettings, canvasSize, pixelZoom, compare, pan, zoom,
    clearDetail: () => setDetailView(null), prepareDetail,
  });
  const { rawView, rendered, residual, residualDisplay, draftUrl, residualUrl, displayUrl, beforeUrl } = preview;
  const sourceSize = rawView?.id === currentId
    ? { width: rawView.sourceWidth, height: rawView.sourceHeight } : imageSize;
  const imageRatio = sourceSize.width / sourceSize.height;
  const fitWidth = Math.min(canvasSize.width, canvasSize.height * imageRatio);
  const frameWidth = pixelZoom ? sourceSize.width : fitWidth;
  const frameHeight = frameWidth / imageRatio;
  function boundPan(x: number, y: number, zoomValue = zoom, pixelMode = pixelZoom) {
    const width = pixelMode ? sourceSize.width : fitWidth;
    const height = width / imageRatio;
    const maxX = Math.max(0, (width * zoomValue - canvasSize.width) / 2);
    const maxY = Math.max(
      0,
      (height * zoomValue - canvasSize.height) / 2,
    );
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  }
  function applyPanVisual(value: { x: number; y: number }) {
    panPosition.current = value;
    maskRect.current = null;
    if (panFrame.current !== null) return;
    panFrame.current = requestAnimationFrame(() => {
      panFrame.current = null;
      if (frame.current)
        frame.current.style.transform = `translate(${panPosition.current.x}px, ${panPosition.current.y}px) scale(${zoom})`;
    });
  }
  function flushPanVisual() {
    if (panFrame.current !== null) {
      cancelAnimationFrame(panFrame.current);
      panFrame.current = null;
    }
    if (frame.current)
      frame.current.style.transform = `translate(${panPosition.current.x}px, ${panPosition.current.y}px) scale(${zoom})`;
  }
  function finishPan() {
    if (!panStart.current) return;
    panStart.current = null;
    setPanning(false);
    panPosition.current = boundPan(panPosition.current.x, panPosition.current.y);
    flushPanVisual();
    setPan(panPosition.current);
  }
  function changeZoom(value: number, pixelMode = pixelZoom, anchor = { x: 0, y: 0 }) {
    if (wheelFrame.current !== null) cancelAnimationFrame(wheelFrame.current);
    wheelFrame.current = null;
    wheelPending.current = null;
    if (value === zoom && pixelMode === pixelZoom) return;
    finishPan();
    const factor = (pixelMode ? sourceSize.width : fitWidth) * value / (frameWidth * zoom);
    const nextPan = boundPan(
      anchor.x - (anchor.x - panPosition.current.x) * factor,
      anchor.y - (anchor.y - panPosition.current.y) * factor, value, pixelMode);
    setPixelZoom(pixelMode);
    setZoom(value);
    setPan(nextPan);
  }
  function fitImage() {
    changeZoom(1, false);
    setPan({ x: 0, y: 0 });
  }
  function handlePreviewWheel(event: WheelEvent) {
    if (handleBrushWheel(event)) return;
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    if (mark.current) return;
    const pending = wheelPending.current;
    wheelPending.current = {
      delta: (pending?.delta ?? 0) + event.deltaY,
      x: event.clientX,
      y: event.clientY,
    };
    if (wheelFrame.current !== null) return;
    wheelFrame.current = requestAnimationFrame(() => {
      wheelFrame.current = null;
      const next = wheelPending.current;
      wheelPending.current = null;
      if (!next || !frame.current) return;
      const currentZoom = zoom;
      const minimumZoom = pixelZoom ? Math.min(1, fitWidth / sourceSize.width) : 0.5;
      let nextZoom = Math.max(minimumZoom, Math.min(3, currentZoom * Math.pow(1.0015, -next.delta)));
      if (nextZoom === currentZoom) return;
      let nextPixelZoom = pixelZoom;
      if (!pixelZoom && rawView?.id === currentId) {
        if (fitWidth * nextZoom >= imageSize.width) {
          nextZoom = fitWidth * nextZoom / rawView.sourceWidth;
          nextPixelZoom = true;
        }
      }
      const bounds = canvas.current!.getBoundingClientRect();
      changeZoom(nextZoom, nextPixelZoom, {
        x: next.x - bounds.left - bounds.width / 2,
        y: next.y - bounds.top - bounds.height / 2,
      });
    });
  }
  useEffect(() => {
    const element = canvas.current;
    element?.addEventListener("wheel", handlePreviewWheel, { passive: false });
    return () => element?.removeEventListener("wheel", handlePreviewWheel);
  });
  useLayoutEffect(() => {
    // Dragging owns the live transform; preview renders must not restore the
    // last committed pan. Commit zoom/resize changes before the next paint.
    if (panStart.current) return;
    const bounded = boundPan(pan.x, pan.y);
    panPosition.current = bounded;
    maskRect.current = null;
    flushPanVisual();
    if (bounded.x !== pan.x || bounded.y !== pan.y) setPan(bounded);
  }, [pan, zoom, frameWidth, frameHeight, canvasSize.width, canvasSize.height, library]);
  useEffect(() => () => {
    if (panFrame.current !== null) cancelAnimationFrame(panFrame.current);
    if (wheelFrame.current !== null) cancelAnimationFrame(wheelFrame.current);
  }, []);
  useEffect(() => {
    if (!canvas.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setCanvasSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    );
    observer.observe(canvas.current);
    return () => observer.disconnect();
  }, [library]);

  function prepareDetail(path: string, processed: Photo["processed"], detailRecipe: ReturnType<typeof recipeFor>) {
    if (!rawView) throw new Error("Missing RAW preview");
    const sourceWidth = rawView.sourceWidth;
    const sourceHeight = rawView.sourceHeight;
    const sourceScale = Math.max(zoom, 0.0001);
    const overscan = 96 / sourceScale;
    const frameLeft = (canvasSize.width - sourceWidth * sourceScale) / 2 + pan.x;
    const frameTop = (canvasSize.height - sourceHeight * sourceScale) / 2 + pan.y;
    const x = Math.max(0, Math.floor(-frameLeft / sourceScale - overscan));
    const y = Math.max(0, Math.floor(-frameTop / sourceScale - overscan));
    const width = Math.min(sourceWidth - x, Math.ceil(canvasSize.width / sourceScale + overscan * 2), 4096);
    const height = Math.min(sourceHeight - y, Math.ceil(canvasSize.height / sourceScale + overscan * 2), 4096);
    const target = residual && processed ? "residual" : processed?.resultId ? "processed" : "original";
    const originalIdentity = `${path}:${rawView.sourceVersion ?? ""}`;
    const identity = processed?.resultId || originalIdentity;
    const geometryKey = JSON.stringify(detailRecipe);
    const detailIdentity = `${identity}:${residualDisplay ?? target}:${quality}:${detailRecipe.outputKind}:${detailRecipe.chromaticAberration}:${detailRecipe.lensCorrection}`;
    const detailKey = `${detailIdentity}:${geometryKey}:${x}:${y}:${width}:${height}`;
    const beforeKey = target === "processed"
      ? `${originalIdentity}:original:${quality}:${detailRecipe.outputKind}:${detailRecipe.chromaticAberration}:${detailRecipe.lensCorrection}:${x}:${y}:${width}:${height}` : detailKey;
    const key = `${detailKey}:${beforeKey}`;
    if (pixelZoom) setDetailView((current) => current?.key.startsWith(`${detailIdentity}:`)
      ? current : null);
    return async (current: () => boolean) => {
      const load = async (cacheKey: string, requestTarget: typeof target | "original", resultId?: string) => {
        let url = detailCache.current.get(cacheKey);
        if (!url) {
          const result = await renderRawDetail(path, requestTarget, resultId, x, y, width, height, detailRecipe, quality,
            requestTarget === "residual" ? residualSettings : undefined);
          if (result.sourceVersion && rawView.sourceVersion && result.sourceVersion !== rawView.sourceVersion)
            throw new Error("Source changed while rendering detail; retry");
          url = `data:image/png;base64,${result.png}`;
        }
        const image = new Image();
        image.src = url;
        await image.decode();
        detailCache.current.delete(cacheKey);
        detailCache.current.set(cacheKey, url);
        let bytes = [...detailCache.current.values()].reduce((sum, value) => sum + value.length, 0);
        while (detailCache.current.size > 12 || bytes > 32 * 1024 * 1024) {
          const oldest = detailCache.current.keys().next().value!;
          bytes -= detailCache.current.get(oldest)!.length;
          detailCache.current.delete(oldest);
        }
        return url;
      };
      if (pixelZoom && width > 0 && height > 0 && (!residual || processed)) {
        const url = await load(detailKey, target, processed?.resultId);
        if (!current()) return;
        setDetailView({key, url, beforeUrl: detailCache.current.get(beforeKey), x, y, width, height, residualDisplay});
        if (compare && target === "processed") {
          const beforeUrl = await load(beforeKey, "original");
          if (!current()) return;
          setDetailView({key, url, beforeUrl, x, y, width, height});
        }
      }
    };
  }

  function resetViewport() {
    setPan({ x: 0, y: 0 });
    panStart.current = null;
    setPanning(false);
    setZoom(1);
    setPixelZoom(false);
    resetSplit();
  }

  const panHandlers: React.HTMLAttributes<HTMLDivElement> = {
    onPointerDown: (e) => {
      if (
        e.button !== 0 ||
        (zoom <= 1 && !pixelZoom) ||
        (e.target as HTMLElement).closest("button,input")
      )
        return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      panStart.current = {
        x: e.clientX,
        y: e.clientY,
        originX: panPosition.current.x,
        originY: panPosition.current.y,
      };
      setPanning(true);
    },
    onPointerMove: (e) => {
      const start = panStart.current;
      if (start)
        applyPanVisual(boundPan(
          start.originX + e.clientX - start.x,
          start.originY + e.clientY - start.y,
        ));
    },
    onPointerUp: (e) => {
      finishPan();
      if (e.currentTarget.hasPointerCapture(e.pointerId))
        e.currentTarget.releasePointerCapture(e.pointerId);
    },
    onPointerCancel: finishPan,
    onLostPointerCapture: finishPan,
  };
  const toolbar = (
    <div className="tools">
      {controls}
      <span className="separator" />
      <IconButton
        label="Zoom out"
        onClick={() => changeZoom(Math.max(pixelZoom ? Math.min(1, fitWidth / sourceSize.width) : 0.5, zoom - 0.25))}
      >
        <Minus size={17} />
      </IconButton>
      <button className="zoom" onClick={fitImage}>
        {!pixelZoom && zoom === 1 ? "Fit" : `${Math.round(frameWidth * zoom / sourceSize.width * 100)}%`}
      </button>
      <IconButton
        label="Zoom in"
        onClick={() => changeZoom(Math.min(3, zoom + 0.25))}
      >
        <Plus size={17} />
      </IconButton>
      <IconButton label="Fit image" onClick={fitImage}>
        <Maximize size={17} />
      </IconButton>
      <IconButton
        label="1:1"
        pressed={pixelZoom && zoom === 1}
        onClick={() => changeZoom(1, true)}
      >
        <span className="zoom-one-to-one">1:1</span>
      </IconButton>
    </div>
  );
  const frameStyle = {
    "--comparison-split": `${split}%`,
    backgroundColor: residual ? "#808080" : undefined,
    width: frameWidth,
    height: frameHeight,
  } as React.CSSProperties;
  const images = (
    <>
      <img
        className="main-photo"
        draggable={false}
        onLoad={(e) => {
          setImageSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight });
        }}
        src={displayUrl}
        alt={residual ? `Denoise residual for ${photo.name}` : photo.name}
        style={residual && !draftUrl && !residualUrl ? { visibility: "hidden" } : undefined}
      />
      {pixelZoom && detailView && detailView.residualDisplay === residualDisplay && (
        <img
          className="detail-tile"
          src={detailView.url}
          alt="Source-resolution detail"
          draggable={false}
          style={{left: detailView.x, top: detailView.y, width: detailView.width, height: detailView.height}}
        />
      )}
      {compare && !residual && (
        <>
          <span className="before-tag">Before</span>
          <span className="after-tag">
            {rendered ? "After" : "After · no processing yet"}
          </span>
          <div
            className="comparison-shade"
            style={{
              width: "100%",
              clipPath: "inset(0 calc(100% - var(--comparison-split)) 0 0)",
            }}
          >
            <img
              src={beforeUrl}
              alt="Original before processing"
              draggable={false}
            />
            {pixelZoom && detailView?.beforeUrl && (
              <img
                className="detail-tile"
                src={detailView.beforeUrl}
                alt="Original source-resolution detail"
                draggable={false}
                style={{left: detailView.x, top: detailView.y, width: detailView.width, height: detailView.height}}
              />
            )}
          </div>
          {divider}
        </>
      )}
    </>
  );
  return {
    preview, resetViewport, canvas, frame, frameStyle, imageRatio, zoom, pixelZoom, spacePan, panning,
    panHandlers, toolbar, images,
  };
}
