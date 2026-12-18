import { useEffect, useRef, useState } from "react";
import { isDesktop, segmentRaw, estimateDepth } from "./desktop";
import type { MaskOverlayHandle } from "./MaskOverlay";
import type { MaskGuidesHandle } from "./MaskGuides";
import type { Mark, DepthRange } from "./mask";
import type { Layer, Photo, usePhotoPersistence } from "./usePhotoPersistence";

type Options = {
  photo: Photo;
  currentId: number;
  library: boolean;
  processing: boolean;
  editLocked: boolean;
  persistence: ReturnType<typeof usePhotoPersistence>;
  patchPhoto: (values: Partial<Photo>) => void;
  change: (values: Partial<Layer>) => void;
  setProcessing: (busy: boolean) => void;
  setNotice: (message: string) => void;
  setProgress: (message: string) => void;
  setRawError: (message: string) => void;
};

export function useMaskEditor(options: Options) {
  const { photo, currentId, library, processing, editLocked, persistence, patchPhoto,
    setProcessing, setNotice, setProgress, setRawError, change } = options;
  const { closing, recipeRevision } = persistence;
  const [layerId, setLayerId] = useState(0);
  const mark = useRef<Mark | null>(null);
  const maskOverlay = useRef<MaskOverlayHandle>(null);
  const maskGuides = useRef<MaskGuidesHandle>(null);
  const maskRect = useRef<DOMRect | null>(null);
  useEffect(() => {
    const invalidate = () => { maskRect.current = null; };
    window.addEventListener("resize", invalidate);
    window.addEventListener("scroll", invalidate, true);
    return () => {
      window.removeEventListener("resize", invalidate);
      window.removeEventListener("scroll", invalidate, true);
    };
  }, []);
  const samRequest = useRef(0);
  const nextLayer = useRef(1);
  const [editingMask, setEditingMask] = useState(false);
  const [maskTool, setMaskTool] = useState("AI");
  const [depthDraft, setDepthDraft] = useState<DepthRange>();
  const [depthError, setDepthError] = useState<{ key: string; message: string } | null>(null);
  const activeMaskKey = useRef("");
  activeMaskKey.current = `${currentId}:${layerId}`;
  useEffect(() => { setDepthDraft(undefined); }, [currentId, layerId, maskTool, editingMask]);
  const [brushSizes, setBrushSizes] = useState({ Brush: 6, Erase: 6 });
  const brushKind = maskTool === "Erase" ? "Erase" : "Brush";
  const brushSize = brushSizes[brushKind];
  useEffect(() => {
    const resize = (event: KeyboardEvent) => {
      if (!editingMask || processing || mark.current || (maskTool !== "Brush" && maskTool !== "Erase")
        || (event.target as HTMLElement).closest("input,textarea,select")
        || event.ctrlKey || event.metaKey || event.altKey || !["[", "]"].includes(event.key)) return;
      event.preventDefault();
      setBrushSizes((sizes) => ({ ...sizes, [brushKind]: Math.max(.2, Math.min(50,
        sizes[brushKind] + (event.key === "]" ? 1 : -1))) }));
    };
    window.addEventListener("keydown", resize);
    return () => window.removeEventListener("keydown", resize);
  }, [editingMask, maskTool, brushKind, processing]);
  const active = photo.layers.find((l) => l.id === layerId) ?? photo.layers[0];
  useEffect(() => {
    setEditingMask(false);
    setMaskTool("AI");
  }, [currentId, library]);
  useEffect(() => {
    mark.current = null;
    maskRect.current = null;
  }, [photo.id, active.id, editingMask]);

  function cancelMark() {
    mark.current = null;
    maskRect.current = null;
    maskOverlay.current?.draw(null);
    maskGuides.current?.move([0, 0], null);
    maskGuides.current?.hide();
  }
  function onRestore(layers: Layer[]) {
    cancelMark();
    setDepthDraft(undefined);
    if (!layers.some((layer) => layer.id === layerId)) {
      setLayerId(0);
      setEditingMask(false);
    }
  }
  function handleBrushWheel(event: WheelEvent) {
    if (!event.shiftKey || !editingMask || active.id === 0 || (maskTool !== "Brush" && maskTool !== "Erase")) return false;
    event.preventDefault();
    const delta = event.deltaY || event.deltaX;
    if (!processing && !mark.current && delta)
      setBrushSizes((sizes) => ({ ...sizes,
        [brushKind]: Math.max(.2, Math.min(50, sizes[brushKind] - Math.sign(delta))) }));
    return true;
  }
  async function addSamPoint(point: [number, number], foreground: boolean) {
    if (editLocked) return;
    if (!photo.rawPath || !isDesktop()) {
      setNotice("Point masks require a RAW image in the desktop application.");
      return;
    }
    const id = photo.id,
      layer = active.id,
      revision = recipeRevision(photo.id),
      points: [number, number, boolean][] = [
        ...active.points,
        [...point, foreground],
      ];
    const token = ++samRequest.current;
    setProcessing(true);
    setProgress("Generating point mask…");
    try {
      const result = await segmentRaw(photo.rawPath, points);
      if (samRequest.current !== token || recipeRevision(id) !== revision
        || activeMaskKey.current !== `${id}:${layer}` || closing.current) return;
      patchPhoto({
        dirty: true,
        layers: photo.layers.map(l => l.id === layer ? { ...l, points, aiMask: result.mask, depth: undefined } : l),
      });
    } catch (error) {
      setNotice(String(error));
      setRawError(String(error));
    } finally {
      if (samRequest.current === token) { setProcessing(false); setProgress(""); }
    }
  }
  async function addDepthMask() {
    if (processing || editLocked || active.depth) return;
    const key = `${photo.id}:${active.id}`;
    setDepthError(null);
    if (!photo.rawPath || !isDesktop()) {
      setDepthError({ key, message: "Depth masks require a RAW image in the desktop application." });
      return;
    }
    const id = photo.id, layer = active.id, revision = recipeRevision(id);
    const token = ++samRequest.current;
    setProcessing(true);
    setProgress("Estimating depth…");
    try {
      const result = await estimateDepth(photo.rawPath);
      if (token !== samRequest.current || recipeRevision(id) !== revision
        || activeMaskKey.current !== `${id}:${layer}` || closing.current) return;
      patchPhoto({
        depthMaps: { ...photo.depthMaps, [result.key]: { png: result.png, modelId: result.modelId } },
        layers: photo.layers.map(l => l.id === layer ? { ...l, points: [], aiMask: undefined,
          depth: { map: result.key, range: [0, 0, 50, 65] } } : l),
        dirty: true,
      });
    } catch (error) {
      if (token === samRequest.current && activeMaskKey.current === key && !closing.current)
        setDepthError({ key, message: String(error) });
    } finally {
      if (token === samRequest.current) { setProcessing(false); setProgress(""); }
    }
  }

  function clearMask() {
    samRequest.current++;
    setDepthDraft(undefined);
    change({ marks: [], points: [], aiMask: undefined, depth: undefined });
  }
  return {
    active, editingMask, setEditingMask, setLayerId, onRestore,
    viewport: { editingMask, mark, maskRect, handleBrushWheel },
    frame: { photo, active, editingMask, maskTool, processing, mark, maskRect, maskOverlay,
      maskGuides, depthDraft, brushSize, addSamPoint, cancelMark, change, setNotice },
    controls: { photo, active, editingMask, setEditingMask, setLayerId, nextLayer, maskTool,
      setMaskTool, processing, brushKind, brushSize, setBrushSizes, depthDraft, setDepthDraft,
      depthError, setDepthError, addDepthMask, clearMask, change, patchPhoto, setNotice },
  };
}
