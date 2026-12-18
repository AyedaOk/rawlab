import React from "react";
import MaskOverlay from "./MaskOverlay";
import MaskGuides from "./MaskGuides";
import type { useMaskEditor } from "./useMaskEditor";
import type { useViewport } from "./useViewport";

type Props = ReturnType<typeof useMaskEditor>["frame"] & Pick<ReturnType<typeof useViewport>,
  "frame" | "frameStyle" | "pixelZoom" | "spacePan" | "imageRatio" | "zoom" | "images">;

export default function MaskFrame({ photo, active, editingMask, maskTool, processing, mark,
  maskRect, maskOverlay, maskGuides, depthDraft, brushSize, addSamPoint, cancelMark, change,
  setNotice, frame, frameStyle, pixelZoom, spacePan, imageRatio, zoom, images }: Props) {
  function maskPoint(x: number, y: number): [number, number] {
    const r = maskRect.current ?? frame.current!.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (x - r.left) / r.width)),
      Math.max(0, Math.min(1, (y - r.top) / r.height)),
    ];
  }
  return (
    <div
      ref={frame}
      className={`photo-frame ${pixelZoom ? "pixel-zoom" : ""} ${editingMask && active.id !== 0 && !processing ? spacePan || maskTool === "Depth" ? "mask-pan" : "mask-drawing" : ""}`}
      tabIndex={0}
      onPointerDown={(e) => {
        if (
          !editingMask ||
          active.id === 0 ||
           spacePan ||
           maskTool === "Depth" ||
          processing ||
          e.button !== 0 ||
          (e.target as HTMLElement).closest("button")
        )
          return;
        e.stopPropagation();
        e.preventDefault();
        e.currentTarget.focus();
        maskRect.current = frame.current!.getBoundingClientRect();
        const p = maskPoint(e.clientX, e.clientY);
        if (maskTool === "AI") {
          maskRect.current = null;
          void addSamPoint(p, !e.shiftKey);
          return;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        mark.current = { tool: maskTool, points: [p],
          ...((maskTool === "Brush" || maskTool === "Erase") ? { radius: brushSize / 200 } : {}) };
        maskOverlay.current?.draw(mark.current);
        maskGuides.current?.move(p, mark.current);
      }}
       onPointerMove={(e) => {
         if (editingMask && active.id !== 0 && !spacePan && !processing) {
           if ((e.target as HTMLElement).closest("button")) maskGuides.current?.hide();
            else maskGuides.current?.hover(e.clientX, e.clientY);
         }
         if (mark.current) {
           e.stopPropagation();
           const p = maskPoint(e.clientX, e.clientY);
           if (mark.current.tool === "Brush" || mark.current.tool === "Erase")
             mark.current.points.push(p);
           else mark.current.points = [mark.current.points[0], p];
            maskOverlay.current?.draw(mark.current);
            maskGuides.current?.move(p, mark.current);
        }
      }}
       onPointerLeave={() => maskGuides.current?.hide()}
       onPointerUp={(e) => {
        if (mark.current) {
          e.stopPropagation();
          const p = maskPoint(e.clientX, e.clientY);
          if (mark.current.tool === "Brush" || mark.current.tool === "Erase") {
            const last = mark.current.points[mark.current.points.length - 1];
            if (last[0] !== p[0] || last[1] !== p[1]) mark.current.points.push(p);
          } else mark.current.points = [mark.current.points[0], p];
          change({ marks: [...active.marks, mark.current] });
          mark.current = null;
          maskGuides.current?.move(p, null);
          maskRect.current = null;
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            e.currentTarget.releasePointerCapture(e.pointerId);
        }
      }}
      onPointerCancel={cancelMark}
      onLostPointerCapture={() => { if (mark.current) cancelMark(); }}
      style={frameStyle}
    >
      {images}
      {editingMask && active.id !== 0 && (
        <MaskOverlay key={`${photo.id}:${active.id}`} ref={maskOverlay} {...active}
          depthPng={active.depth ? photo.depthMaps?.[active.depth.map]?.png : undefined}
          depthRange={active.depth ? depthDraft ?? active.depth.range : undefined} onError={setNotice} />
      )}
      {editingMask && active.id !== 0 && maskTool !== "Depth" && !spacePan && !processing && (
        <MaskGuides key={`guides:${photo.id}:${active.id}`} ref={maskGuides}
          tool={maskTool} radius={brushSize / 200} ratio={imageRatio} zoom={zoom} />
      )}
    </div>
  );
}
