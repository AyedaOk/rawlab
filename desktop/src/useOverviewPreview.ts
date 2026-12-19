import { useEffect, useRef, useState } from "react";
import {
  isDesktop, rawSourceVersion, recomposeRaw, renderProcessed, renderRaw, supersedePreviews,
  type RawPreview, type ResidualSettings,
} from "./desktop";
import type { Photo, usePhotoPersistence } from "./usePhotoPersistence";

type RecipeFor = ReturnType<typeof usePhotoPersistence>["recipeFor"];

function retainPreview(cache: Map<string, RawPreview>, key: string, value: RawPreview, limit: number) {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > limit) cache.delete(cache.keys().next().value!);
}

export function useOverviewPreview({
  photo, currentId, setPhotos, library, processing, setProgress, recipeFor, recipeKey, exportKind,
  quality, editingMask, showResidual, residualSettings, canvasSize, pixelZoom, compare, pan, zoom,
  clearDetail, prepareDetail,
}: {
  photo: Photo;
  currentId: number;
  setPhotos: React.Dispatch<React.SetStateAction<Photo[]>>;
  library: boolean;
  processing: boolean;
  setProgress: (message: string) => void;
  recipeFor: RecipeFor;
  recipeKey: string;
  exportKind: "cfa" | "linear-rgb";
  quality: boolean;
  editingMask: boolean;
  showResidual: boolean;
  residualSettings: ResidualSettings;
  canvasSize: { width: number; height: number };
  pixelZoom: boolean;
  compare: boolean;
  pan: { x: number; y: number };
  zoom: number;
  clearDetail: () => void;
  prepareDetail: (path: string, processed: Photo["processed"], recipe: ReturnType<RecipeFor>) =>
    (current: () => boolean) => Promise<void>;
}) {
  const [residualPreview, setResidualPreview] = useState<{ identity: string; key: string; url: string } | null>(null);
  const [rawRefresh, setRawRefresh] = useState(0);
  const [rawView, setRawView] = useState<{
    id: number;
    high: boolean;
    url: string;
    sourceWidth: number;
    sourceHeight: number;
    sourceVersion?: string;
  } | null>(null);
  const [maskGeometryView, setMaskGeometryView] = useState<{ key: string; url: string; before?: string } | null>(null);
  const [rawBusy, setRawBusy] = useState(false);
  const [rawError, setRawError] = useState("");
  const [failedPreviewKey, setFailedPreviewKey] = useState("");
  const [draftPreview, setDraftPreview] = useState<{ identity: string; recipe: string; url: string } | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const sliderRelease = useRef(false);
  const draftQueue = useRef(Promise.resolve());
  const pendingDraft = useRef<(() => Promise<void>) | null>(null);
  const dragGeneration = useRef(0);
  const rawPreviewCache = useRef(new Map<string, RawPreview>());
  const processedPreviewCache = useRef(new Map<string, RawPreview>());

  useEffect(() => {
    if (!adjusting) return;
    setDraftPreview(null);
    if (isDesktop() && !library && !processing) draftQueue.current = supersedePreviews().then(() => {}, () => {});
    const finish = () => setAdjusting(false);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    window.addEventListener("blur", finish);
    return () => {
      ++dragGeneration.current;
      pendingDraft.current = null;
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("blur", finish);
    };
  }, [adjusting, library, processing, currentId]);
  const previewDimension = Math.max(128, Math.min(4096, Math.ceil(
    Math.max(canvasSize.width, canvasSize.height) * Math.min(window.devicePixelRatio || 1, 2))));
  useEffect(() => {
    if (library || !photo.rawPath) {
      setRawBusy(false);
      setRawError("");
      return;
    }
    let obsolete = false;
    const id = photo.id;
    const requestedSize = previewDimension;
    const cacheKey = `${photo.rawPath}:${quality ? "high" : "fast"}:${requestedSize}:${rawRefresh}`;
    setRawBusy(true);
    setRawError("");
    const cached = rawPreviewCache.current.get(cacheKey);
    const timer = window.setTimeout(() => {
      const request = cached
        ? rawSourceVersion(photo.rawPath!)
            .then((version) => version && cached.sourceVersion === version
              ? cached : renderRaw(photo.rawPath!, quality, requestedSize))
        : renderRaw(photo.rawPath!, quality, requestedSize);
      void request.then((result) => {
        if (obsolete) return;
        if (result !== cached) retainPreview(rawPreviewCache.current, cacheKey, result, 8);
        setRawView({
          id,
          high: quality,
          url: `data:image/png;base64,${result.png}`,
          sourceWidth: result.sourceWidth ?? result.metadata.rawWidth ?? result.width,
          sourceHeight: result.sourceHeight ?? result.metadata.rawHeight ?? result.height,
          sourceVersion: result.sourceVersion,
        });
        setPhotos((ps) =>
          ps.map((p) =>
            p.id === id
               ? { ...p, metadata: result.metadata, previewWidth: result.width, previewHeight: result.height,
                   processed: p.processed?.sourceVersion && result.sourceVersion
                     && p.processed.sourceVersion !== result.sourceVersion ? undefined : p.processed,
                   dirty: p.processed?.sourceVersion && result.sourceVersion
                     && p.processed.sourceVersion !== result.sourceVersion ? true : p.dirty,
                   error: undefined }
              : p,
          ),
        );
        setRawBusy(false);
      })
      .catch((error) => {
        if (!obsolete) {
          setRawError(String(error));
          setRawBusy(false);
        }
      });
    }, 40);
    return () => {
      obsolete = true;
      window.clearTimeout(timer);
    };
  }, [library, photo.id, photo.rawPath, quality, rawRefresh, canvasSize.width, canvasSize.height]);
  const originalUrl =
    photo.rawPath && rawView?.id === photo.id && rawView.high === quality
      ? rawView.url
      : photo.url;
  function canRecomposePreview(processed: NonNullable<Photo["processed"]>, denoiseOnly = false) {
    try {
      const previous = JSON.parse(processed.inferenceKey ?? processed.key) as ReturnType<typeof recipeFor>;
      const next = recipeFor(photo, exportKind);
      return next.layers.every((layer) => !layer.enabled || previous.layers.some((cached) =>
        cached.enabled && cached.modelId === layer.modelId
        && (denoiseOnly || layer.sharpen !== "AI" || exportKind === "cfa"
          || (cached.sharpen === "AI" && previous.outputKind === "linear-rgb"
            && previous.sharpenModelId === next.sharpenModelId))));
    } catch {
      return false;
    }
  }
  const processedCurrent =
    photo.processed?.key === recipeKey
      && (!rawView?.sourceVersion || !photo.processed.sourceVersion
        || rawView.sourceVersion === photo.processed.sourceVersion)
      ? photo.processed
      : undefined;
  const rendered = processedCurrent?.high === quality ? processedCurrent : undefined;
  const residual = showResidual && Boolean(photo.rawPath && photo.processed);
  const residualDisplay = residual ? `${residualSettings.mode}:${residualSettings.gain}` : undefined;
  const previewSource = photo.processed && rawView?.id === photo.id && canRecomposePreview(photo.processed, residual)
    && (!rawView.sourceVersion || !photo.processed.sourceVersion || rawView.sourceVersion === photo.processed.sourceVersion)
    ? photo.processed : undefined;
  const correctedGeometry = exportKind === "linear-rgb"
    && (photo.chromaticAberration || photo.lensCorrection);
  const previewIdentity = `${photo.id}:${photo.processed?.resultId ?? ""}:${quality}:${previewDimension}`;
  const draftIdentity = `${previewIdentity}:${editingMask && correctedGeometry}:${residualDisplay ?? ""}`;
  const previewKey = `${previewSource?.resultId ?? ""}:${recipeKey}:${quality}:${previewDimension}`;
  const residualKey = `${draftIdentity}:${recipeKey}`;
  const activePreviewKey = residual ? residualKey : previewKey;
  const pendingChanges = residual ? !previewSource || residualPreview?.key !== residualKey
    : photo.rawPath ? !processedCurrent : photo.dirty;
  // Derive this before effects run so the debounce never flashes a manual Update.
  const updatingPreview = isDesktop() && !library && !processing && pendingChanges
    && !!previewSource && failedPreviewKey !== activePreviewKey;
  const maskGeometryKey = `${previewIdentity}:${recipeKey}`;
  const draftUrl = (residual || !rendered) && previewSource && draftPreview?.identity === draftIdentity
    && (adjusting || draftPreview.recipe === recipeKey) ? draftPreview.url : undefined;
  const residualUrl = previewSource && residualPreview?.identity === draftIdentity ? residualPreview.url : undefined;
  const displayUrl = residual ? draftUrl ?? residualUrl ?? originalUrl : draftUrl ?? (editingMask && correctedGeometry
    ? maskGeometryView?.key === maskGeometryKey ? maskGeometryView.url : originalUrl
    : rendered?.url ?? photo.processed?.url ?? originalUrl);
  const beforeUrl = editingMask && correctedGeometry
    ? (maskGeometryView?.key === maskGeometryKey ? maskGeometryView.before : undefined) ?? originalUrl
    : rendered?.before ?? photo.processed?.before ?? originalUrl;
  useEffect(() => {
    const image = new Image();
    image.src = beforeUrl;
    void image.decode().catch(() => {});
  }, [beforeUrl]);

  useEffect(() => {
    if (!pixelZoom || rawView?.id !== photo.id) clearDetail();
    if (!editingMask || !correctedGeometry) setMaskGeometryView(null);
    if (!isDesktop()) return;
    if (library || !photo.rawPath || rawView?.id !== photo.id || processing) {
      void supersedePreviews().catch(() => {});
      if (!processing) setProgress("");
      return;
    }
    const path = photo.rawPath;
    const processed = previewSource;
    const makeDetailRecipe = () => editingMask && correctedGeometry
      ? { ...recipeFor(photo, exportKind), chromaticAberration: false, lensCorrection: false }
      : recipeFor(photo, exportKind);
    const released = sliderRelease.current && !adjusting;
    sliderRelease.current = adjusting;
    setFailedPreviewKey("");
    let cancelled = false;
    const current = () => !cancelled;
    if (adjusting) {
      if (processed && (residual || !rendered)) {
        const generation = dragGeneration.current;
        clearDetail();
        // Keep one replaceable waiting draft while the worker is busy.
        if (!pendingDraft.current) {
          draftQueue.current = draftQueue.current.then(() => {
            if (generation !== dragGeneration.current) return;
            const run = pendingDraft.current;
            pendingDraft.current = null;
            return run?.();
          }).catch(() => { /* The final CFA render handles errors on release. */ });
        }
        pendingDraft.current = async () => {
          if (!current()) return;
          const draft = await recomposeRaw(path, makeDetailRecipe(), false, Math.min(1024, previewDimension), processed.resultId,
            residual ? residualSettings : undefined);
          if (generation !== dragGeneration.current) return;
          setDraftPreview({ identity: draftIdentity, recipe: recipeKey, url: `data:image/png;base64,${draft.png}` });
        };
      }
      return () => { cancelled = true; };
    }
    const detailRecipe = makeDetailRecipe();
    const renderDetail = prepareDetail(path, processed, detailRecipe);
    const refresh = async () => {
      await supersedePreviews();
      if (!current()) return;
      // One sequence owns the processing worker: visible detail first, comparison
      // only when requested, then the overview. A new sequence supersedes it.
      await renderDetail(current);
      if (!current() || !processed) return;
      if (residual) {
        if (residualPreview?.key === residualKey) {
          setDraftPreview(null);
          return;
        }
        const preview = await renderProcessed(path, quality, processed.resultId, detailRecipe, previewDimension, residualSettings);
        if (!current()) return;
        setDraftPreview(null);
        setResidualPreview({ identity: draftIdentity, key: residualKey, url: `data:image/png;base64,${preview.png}` });
        return;
      }
      if (editingMask && correctedGeometry && maskGeometryView?.key !== maskGeometryKey) {
        const mask = await renderProcessed(path, quality, processed.resultId, detailRecipe, previewDimension);
        if (!current()) return;
        setMaskGeometryView({key: maskGeometryKey, url: `data:image/png;base64,${mask.png}`,
          before: mask.before ? `data:image/png;base64,${mask.before}` : undefined});
      }
      if (rawView.high !== quality || (processed.key === recipeKey && processed.high === quality)) return;
      let after = processedPreviewCache.current.get(previewKey);
      if (!after) {
        const previous = JSON.parse(processed.key);
        const sameGeometry = previous.outputKind === exportKind
          && previous.chromaticAberration === photo.chromaticAberration && previous.lensCorrection === photo.lensCorrection;
        if (!released && processed.high === quality && sameGeometry && !(editingMask && correctedGeometry)) {
          const draft = await recomposeRaw(path, recipeFor(photo, exportKind), quality, previewDimension, processed.resultId);
          if (!current()) return;
          setDraftPreview({ identity: draftIdentity, recipe: recipeKey, url: `data:image/png;base64,${draft.png}` });
          await new Promise((resolve) => window.setTimeout(resolve, 240));
          if (!current()) return;
        }
        after = await renderProcessed(path, quality, processed.resultId, recipeFor(photo, exportKind), previewDimension);
        // A quality toggle can reuse this result even if its request lost display ownership.
        retainPreview(processedPreviewCache.current, previewKey, after, 4);
      }
      if (!current()) return;
      const preview = after;
      setDraftPreview(null);
      setPhotos((items) => items.map((item) => item.id === photo.id && item.processed?.resultId === processed.resultId ? {
        ...item, dirty: false, processed: {
          url: `data:image/png;base64,${preview.png}`,
          before: preview.before ? `data:image/png;base64,${preview.before}` : processed.before,
           key: recipeKey, high: quality, resultId: processed.resultId,
          inferenceKey: processed.inferenceKey ?? processed.key,
          modelKey: processed.modelKey,
          sourceVersion: preview.sourceVersion ?? processed.sourceVersion,
        },
      } : item));
    };
    const timer = window.setTimeout(() => {
      void refresh().catch((error) => {
        if (current()) {
          if (processed && String(error).includes("Processed result is stale or was evicted")) {
            setPhotos((items) => items.map((item) =>
              item.id === photo.id && item.processed?.resultId === processed.resultId
                ? { ...item, processed: undefined, dirty: true } : item));
            return;
          }
          setFailedPreviewKey(activePreviewKey);
          setRawError(String(error));
        }
      })
        .finally(() => { if (current()) setProgress(""); });
    }, released ? 0 : pixelZoom ? 60 : 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [library, processing, pixelZoom, compare, photo.id, photo.rawPath, rawView?.id, rawView?.sourceWidth,
       rawView?.sourceHeight, rawView?.sourceVersion, rawView?.high, photo.processed?.resultId,
       photo.processed?.key, photo.processed?.high, quality, previewDimension,
      canvasSize.width, canvasSize.height, pan.x, pan.y, zoom, editingMask,
       correctedGeometry, recipeKey, exportKind, adjusting, residualDisplay]);

  return {
    rawView, rawBusy, rawError, setRawError, refreshRaw: () => setRawRefresh((n) => n + 1),
    previewDimension, canRecomposePreview, processedCurrent, rendered, pendingChanges, updatingPreview,
    residual, residualDisplay, draftUrl, residualUrl, displayUrl, beforeUrl, setAdjusting,
  };
}
