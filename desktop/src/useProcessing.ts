import { useEffect, useRef } from "react";
import {
  isDesktop,
  processRaw,
  exportDestination,
  exportLinearDestination,
  cancelProcessing,
  type BatchStatus,
  runExternalBatch,
} from "./desktop";
import type { useBatchExport } from "./useBatchExport";
import type { useLibrary } from "./useLibrary";
import type { useModels } from "./useModels";
import type { Photo } from "./usePhotoPersistence";
import type { useViewport } from "./useViewport";

type ProcessingOptions = Pick<
  ReturnType<typeof useLibrary>,
  "photo" | "setPhotos" | "externalSession" | "persistence"
> & {
  batch: ReturnType<typeof useBatchExport>;
  preview: ReturnType<typeof useViewport>["preview"];
  ensureDenoiseModels: ReturnType<typeof useModels>["ensureDenoiseModels"];
  previewModelKey: ReturnType<typeof useModels>["previewModelKey"];
  exportKind: "cfa" | "linear-rgb";
  quality: boolean;
  setProcessing: (busy: boolean) => void;
  setProgress: (message: string) => void;
  setNotice: (message: string) => void;
  reportModelDownload: (name: string) => void;
  showSettings: (open: boolean) => void;
  patchPhoto: (values: Partial<Photo>) => void;
};

export function useProcessing({
  photo,
  setPhotos,
  externalSession,
  persistence,
  batch,
  preview,
  ensureDenoiseModels,
  previewModelKey,
  exportKind,
  quality,
  setProcessing,
  setProgress,
  setNotice,
  reportModelDownload,
  showSettings,
  patchPhoto,
}: ProcessingOptions) {
  const { pendingExternalExit, finishSavedExternal, recipeFor, flushBeforeExport } = persistence;
  const canExport = persistence.externalPendingExit || (
    (!isDesktop() || !photo.rawPath || persistence.recipeLoaded) &&
    (externalSession?.mode !== "single" || photo.rawPath === externalSession.sources[0])
  );
  const { rawView, setRawError, previewDimension } = preview;
  const rawViewRef = useRef(rawView);
  rawViewRef.current = rawView;
  const activeId = useRef(photo.id);
  activeId.current = photo.id;
  const lastProcessedId = useRef<number | undefined>(undefined);
  const processingRequest = useRef(false);
  const preparationCancelled = useRef(false);
  const editorOperation = useRef<"editor" | "external" | "preparing" | null>(null);

  useEffect(() => {
    if (!isDesktop()) return;
    let stopped = false;
    let cleanup: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(async ({ listen }) => {
        const unlisten = await listen<
          { progress: number; total: number; stage?: string } & Partial<BatchStatus>
        >("rawlab-progress", (e) => {
          batch.onProgress(e.payload);
          const stage = e.payload.stage ?? "Processing tile";
          setProgress(
            e.payload.total > 1 ? `${stage} ${e.payload.progress} of ${e.payload.total}` : `${stage}…`,
          );
        });
        if (stopped) unlisten();
        else cleanup = unlisten;
      })
      .catch(() => {});
    return () => {
      stopped = true;
      cleanup?.();
    };
  }, []);

  function cancel() {
    preparationCancelled.current = true;
    setProgress("Cancelling at the next checkpoint…");
    if (editorOperation.current === "preparing") return;
    void cancelProcessing(editorOperation.current).catch((error) => setNotice(String(error)));
  }

  async function updateProcessing(
    exporting = false,
    outputKind: "cfa" | "linear-rgb" = exportKind,
    layers = photo.layers,
  ) {
    if (processingRequest.current || batch.batchBusy) return;
    if (exporting && pendingExternalExit.current !== undefined) {
      await finishSavedExternal(pendingExternalExit.current).catch((error) => setNotice(String(error)));
      return;
    }
    if (exporting && !canExport) return;
    if (!isDesktop() || !photo.rawPath) {
      if (exporting) showSettings(true);
      else {
        patchPhoto({ dirty: false });
        setNotice("Preview interaction confirmed. No denoise or sharpening was performed.");
      }
      return;
    }
    if (!persistence.recipeLoaded || persistence.externalPendingExit) return;
    processingRequest.current = true;
    preparationCancelled.current = false;
    editorOperation.current = "preparing";
    const externalBatch = exporting && externalSession?.mode === "batch";
    const id = photo.id,
      path = photo.rawPath,
      recipe = recipeFor({ ...photo, layers }, outputKind),
      key = JSON.stringify(recipe),
      high = quality;
    setProcessing(true);
    setProgress(exporting ? "Preparing DNG export…" : "Processing enabled layers…");
    setRawError("");
    try {
      const destination =
        exporting && !externalBatch
          ? externalSession?.mode === "single"
            ? externalSession.output
            : outputKind === "linear-rgb"
              ? await exportLinearDestination(photo.name)
              : await exportDestination(photo.name)
          : undefined;
      if (exporting && !externalBatch && !destination) return;
      if (exporting) {
        await flushBeforeExport(photo);
      }
      editorOperation.current = "editor";
      await ensureDenoiseModels([recipe], {
        scope: "editor",
        isCancelled: () => preparationCancelled.current,
        onDownload: reportModelDownload,
      });
      editorOperation.current = externalBatch ? "external" : null;
      if (externalBatch) {
        setProgress("Processing Darktable batch…");
        const result = await runExternalBatch(externalSession.request!, recipe);
        await finishSavedExternal(result.complete ? 0 : 3);
        return;
      }
      setProgress(exporting ? "Exporting DNG…" : "Processing enabled layers…");
      const modelKey = previewModelKey(recipe);
      const result = await processRaw(
        path,
        recipe,
        high,
        destination ?? undefined,
        outputKind,
        previewDimension,
      );
      if (exporting) {
        setNotice(`DNG exported: ${result.output}`);
        if (externalSession?.mode === "single") await finishSavedExternal(0);
      } else {
        if (modelKey !== previewModelKey(recipe)) {
          setNotice("A model changed during processing. Update the preview again.");
          return;
        }
        // Match the worker's two-result limit, protecting a photo opened mid-request.
        const keepId = activeId.current === id ? lastProcessedId.current : activeId.current;
        lastProcessedId.current = id;
        setPhotos((ps) =>
          ps.map((p) =>
            p.id === id
              ? {
                  ...p,
                  dirty:
                    JSON.stringify(recipeFor(p, outputKind)) !== key ||
                    Boolean(
                      result.sourceVersion &&
                      rawViewRef.current?.id === id &&
                      rawViewRef.current.sourceVersion &&
                      result.sourceVersion !== rawViewRef.current.sourceVersion,
                    ),
                  processed: {
                    url: `data:image/png;base64,${result.png}`,
                    before: `data:image/png;base64,${result.before}`,
                    key,
                   inferenceKey: key,
                   modelKey,
                    high,
                    resultId: result.resultId ?? "",
                    sourceVersion: result.sourceVersion,
                  },
                }
              : p.processed && p.id !== keepId ? { ...p, processed: undefined, dirty: true } : p,
          ),
        );
        setNotice("Processing complete. Before / After compares original and processed RAW.");
      }
    } catch (error) {
      setRawError(String(error));
      setNotice(String(error));
    } finally {
      processingRequest.current = false;
      editorOperation.current = null;
      setProcessing(false);
      setProgress("");
    }
  }

  return { updateProcessing, cancel, canExport };
}
