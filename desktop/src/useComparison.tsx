import { useEffect, useRef, useState } from "react";
import { Columns2 } from "lucide-react";
import { isDesktop, type ResidualSettings } from "./desktop";
import type { Photo } from "./usePhotoPersistence";
import IconButton from "./IconButton";
import ResidualControls from "./ResidualControls";

export function useComparison(frame: React.RefObject<HTMLDivElement | null>, photo: Photo) {
  const [compare, setCompare] = useState(false);
  const [showResidual, setShowResidual] = useState(false);
  const [residualSettings, setResidualSettings] = useState<ResidualSettings>({ mode: "luminance", gain: 8 });
  const [split, setSplit] = useState(50);
  const dragging = useRef(false);
  const dividerRect = useRef<DOMRect | null>(null);
  const dividerValue = useRef(50);
  const dividerFrame = useRef<number | null>(null);
  useEffect(() => () => {
    if (dividerFrame.current !== null) cancelAnimationFrame(dividerFrame.current);
  }, []);

  function applyDividerVisual(value: number) {
    const clamped = Math.max(2, Math.min(98, value));
    dividerValue.current = clamped;
    if (dividerFrame.current !== null) return;
    dividerFrame.current = requestAnimationFrame(() => {
      dividerFrame.current = null;
      frame.current?.style.setProperty("--comparison-split", `${dividerValue.current}%`);
    });
  }
  function flushDividerVisual() {
    if (dividerFrame.current !== null) {
      cancelAnimationFrame(dividerFrame.current);
      dividerFrame.current = null;
    }
    frame.current?.style.setProperty("--comparison-split", `${dividerValue.current}%`);
  }
  function moveDivider(clientX: number, rect = dividerRect.current) {
    if (rect?.width) applyDividerVisual(((clientX - rect.left) / rect.width) * 100);
  }
  function finishDivider() {
    dragging.current = false;
    flushDividerVisual();
    setSplit(dividerValue.current);
    dividerRect.current = null;
  }

  const residual = showResidual && Boolean(photo.rawPath && photo.processed);
  const controls = (
    <>
      <IconButton
        label="Before and after"
        pressed={compare && !residual}
        onClick={() => { setShowResidual(false); setCompare(residual || !compare); }}
      >
        <Columns2 size={18} />
      </IconButton>
      {isDesktop() && photo.rawPath && (
        <ResidualControls key={photo.id} active={residual} disabled={!photo.processed} settings={residualSettings}
          toggle={() => { setShowResidual(!residual); setCompare(false); }}
          select={(settings) => { setResidualSettings(settings); setShowResidual(true); setCompare(false); }} />
      )}
    </>
  );
  const divider = (
    <button
      className="split-line"
      style={{ left: "var(--comparison-split)" }}
      role="separator"
      aria-label="Before after divider"
      aria-orientation="vertical"
      aria-valuemin={2}
      aria-valuemax={98}
      aria-valuenow={Math.round(split)}
      onPointerDown={(e) => {
        dragging.current = true;
        dividerRect.current = frame.current?.getBoundingClientRect() ?? null;
        e.currentTarget.setPointerCapture(e.pointerId);
        moveDivider(e.clientX);
      }}
      onPointerMove={(e) => {
        if (dragging.current) moveDivider(e.clientX);
      }}
      onPointerUp={(e) => {
        finishDivider();
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={finishDivider}
      onLostPointerCapture={finishDivider}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          const next = split + (e.key === "ArrowLeft" ? -2 : 2);
          applyDividerVisual(next);
          flushDividerVisual();
          setSplit(dividerValue.current);
        }
      }}
    >
      <Columns2 size={17} />
    </button>
  );
  return { compare, showResidual, residualSettings, split, resetSplit: () => setSplit(50), controls, divider };
}
