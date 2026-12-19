import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  finishExternal, isDesktop, libraryMetadata, loadRecipe, renderRaw, saveLibraryMetadata, saveRecipe,
  type DepthMap, type ExternalSession, type RawPreview,
} from "./desktop";
import { type Mark, type DepthRange } from "./mask";
import { PersistenceQueue } from "./persistence";

export type Layer = {
  marks: Mark[];
  points: [number, number, boolean][];
  aiMask?: string;
  depth?: { map: string; range: DepthRange };
  modelId: string;
  id: number;
  name: string;
  enabled: boolean;
  blend: number;
  blendMode?: "original" | "smart";
  sharpen: string;
  strength: number;
  feather: number;
  blur: number;
  inverted: boolean;
  showMask: boolean;
};
export type Photo = {
  processed?: { url: string; before: string; key: string; inferenceKey?: string; high: boolean; resultId: string; sourceVersion?: string };
  rawPath?: string;
  metadata?: RawPreview["metadata"];
  previewWidth?: number;
  previewHeight?: number;
  error?: string;
  id: number;
  name: string;
  url: string;
  identity: string;
  layers: Layer[];
  depthMaps?: Record<string, DepthMap>;
  rating: number;
  labels?: string[];
  sharpenModelId?: string;
  dirty: boolean;
  highlights: boolean;
  chromaticAberration: boolean;
  lensCorrection: boolean;
  preset: string;
  kind: string;
};

export const initialLayer = (): Layer => ({
  marks: [],
  points: [],
  modelId: "",
  id: 0,
  name: "Global",
  enabled: true,
  blend: 50,
  blendMode: "smart",
  sharpen: "Off",
  strength: 30,
  feather: 0,
  blur: 0,
  inverted: false,
  showMask: true,
});

export function restoreLayer(value: unknown, index: number): Layer {
  const layer = (value ?? {}) as Partial<Layer>;
  return {
    ...initialLayer(), id: index, ...layer,
    // Keep the defaults used by older recipes that omitted these fields.
    blend: layer.blend ?? 75,
    blendMode: layer.blendMode ?? "original",
    modelId: layer.modelId ?? "",
    marks: Array.isArray(layer.marks) ? layer.marks : [],
    points: Array.isArray(layer.points) ? layer.points : [],
  };
}

export function usePhotoPersistence({
  photo, photosRef, setPhotos, setNotice, defaultDenoiseModelId, defaultSharpenModelId, exportKind, externalSession,
}: {
  photo: Photo;
  photosRef: React.RefObject<Photo[]>;
  setPhotos: React.Dispatch<React.SetStateAction<Photo[]>>;
  setNotice: (message: string) => void;
  defaultDenoiseModelId: string;
  defaultSharpenModelId: string;
  exportKind: "cfa" | "linear-rgb";
  externalSession: ExternalSession | null;
}) {
  const externalSessionRef = useRef(externalSession);
  const pendingExternalExit = useRef<number | undefined>(undefined);
  const [externalPendingExit, setExternalPendingExit] = useState(false);
  externalSessionRef.current = externalSession;
  const changedRecipes = useRef(new Set<number>());
  const changedMetadata = useRef(new Set<number>());
  const photoRevisions = useRef(new Map<number, number>());
  const metadataRevisions = useRef(new Map<number, number>());
  const loadedRecipes = useRef(new Set<number>());
  const loadedMetadata = useRef(new Set<number>());
  const persistence = useRef<PersistenceQueue | null>(null);
  const closing = useRef(false);
  const closeFailed = useRef(false);
  const [, setRestoreEpoch] = useState(0);
  const recipeRevision = (id: number) => photoRevisions.current.get(id) ?? 0;
  useEffect(() => () => {
    void persistence.current?.flushAll();
  }, []);
  const loadingRecipes = useRef(new Map<number, Promise<void>>());
  const recipeLoadTokens = useRef(new Map<number, number>());
  const [recipeError, setRecipeError] = useState<{ id: number; message: string } | null>(null);
  const [failedPersistenceKey, setFailedPersistenceKey] = useState("");
  if (!persistence.current) persistence.current = new PersistenceQueue((key, error) => {
    setFailedPersistenceKey(key);
    setNotice(`Could not save ${key.startsWith("recipe:") ? "recipe" : key.startsWith("preset:") ? "preset" : "photo metadata"}: ${String(error)}`);
  }, (key) => {
    closeFailed.current = false;
    setFailedPersistenceKey((failed) => {
      if (failed !== key) return failed;
      return persistence.current?.failedKeys().find((candidate) => candidate !== key) ?? "";
    });
  });
  useEffect(() => {
    if (!isDesktop()) return;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
      const currentWindow = getCurrentWindow();
      unlisten = await currentWindow.onCloseRequested(async (event) => {
        event.preventDefault();
        if (closing.current) return;
        if (closeFailed.current) {
          closeFailed.current = false;
          closing.current = true;
          try {
            if (externalSessionRef.current) await finishExternal(3);
            else await currentWindow.destroy();
          } finally {
            closing.current = false;
          }
          return;
        }
        closing.current = true;
        setNotice("Saving changes before closing...");
        let timeout: number | undefined;
        try {
          const save = persistence.current!.flushAll();
          const timeoutReached = new Promise<"timeout">((resolve) => {
            timeout = window.setTimeout(() => resolve("timeout"), 10_000);
          });
          const saved = await Promise.race([save, timeoutReached]);
          if (timeout) window.clearTimeout(timeout);
          if (saved === "timeout") {
            closeFailed.current = true;
            setNotice("Saving timed out. Close again to leave without saving.");
          } else if (saved) {
            if (externalSessionRef.current) await finishExternal(3);
            else await currentWindow.destroy();
          } else {
            closeFailed.current = true;
            setNotice("Some changes could not be saved. Press the close button again to close without saving.");
          }
        } catch (error) {
          if (timeout) window.clearTimeout(timeout);
          closeFailed.current = true;
          setNotice(`Could not close safely: ${String(error)} Press the close button again to close without saving.`);
        } finally {
          closing.current = false;
        }
      });
    }).catch((error) => setNotice(`Could not install safe-close handling: ${String(error)}`));
    return () => unlisten?.();
  }, []);

  function recipeFor(p: Photo, outputKind?: "cfa" | "linear-rgb", resolveDefaults = true) {
    const depthMaps = Object.fromEntries(Object.entries(p.depthMaps ?? {})
      .filter(([key]) => p.layers.some(layer => layer.depth?.map === key)));
    return {
      ...(Object.keys(depthMaps).length ? { depthMaps } : {}),
      layers: p.layers.map((l) => ({
        ...l,
        modelId: l.modelId || (resolveDefaults ? defaultDenoiseModelId : ""),
      })),
      highlights: p.highlights,
      chromaticAberration: p.chromaticAberration,
      lensCorrection: p.lensCorrection,
      ...(outputKind ? { outputKind } : {}),
      sharpenModelId: p.sharpenModelId || (resolveDefaults ? defaultSharpenModelId : ""),
    };
  }
  const recipeKey = useMemo(
    () => JSON.stringify(recipeFor(photo, exportKind)),
    [photo, defaultDenoiseModelId, defaultSharpenModelId, exportKind],
  );

  function scheduleRecipe(item: Photo, delay: number) {
    if (!isDesktop() || !item.rawPath || !loadedRecipes.current.has(item.id) || loadingRecipes.current.has(item.id)) return;
    const path = item.rawPath;
    // Keep inherited model selections in editable recipes; exports and presets pin the models they use.
    const snapshot = recipeFor(item, undefined, !!externalSession);
    persistence.current!.schedule(`recipe:${path}`, delay, () =>
      saveRecipe(path, snapshot, item.previewWidth ?? 1024, item.previewHeight ?? 1024));
  }
  function scheduleMetadata(item: Photo, delay: number) {
    if (!item.rawPath) return;
    const path = item.rawPath;
    const labels = [...(item.labels ?? [])];
    persistence.current!.schedule(`metadata:${path}`, delay, () => saveLibraryMetadata(path, item.rating, labels));
  }
  // Transfer edits to the retryable queue before a switch or window close.
  useLayoutEffect(() => {
    if (changedRecipes.current.delete(photo.id)) scheduleRecipe(photo, 700);
    if (changedMetadata.current.delete(photo.id)) scheduleMetadata(photo, 300);
  }, [photo]);

  async function restoreExternalRecipe(photo: Photo, source: string, cancelled: () => boolean) {
    const { id } = photo;
    const revision = recipeRevision(id);
    const task = restore();
    loadingRecipes.current.set(id, task);
    try {
      await task;
    } finally {
      if (loadingRecipes.current.get(id) === task) loadingRecipes.current.delete(id);
    }

    async function restore() {
      try {
        const preview = await renderRaw(photo.rawPath!, false, 400, true);
        if (cancelled()) return;
        const { recipe } = await loadRecipe(source, preview.width, preview.height);
        if (cancelled() || loadingRecipes.current.get(id) !== task || recipeRevision(id) !== revision) return;
        if (!recipe) return readPhotoRecipe(photo, photo.rawPath!, cancelled);
        loadedRecipes.current.add(id);
        setPhotos((items) => items.map((item) => item.id === id ? {
          ...item, layers: recipe.layers.map(restoreLayer),
          highlights: recipe.highlights !== false, sharpenModelId: recipe.sharpenModelId,
          chromaticAberration: recipe.chromaticAberration === true,
          lensCorrection: recipe.lensCorrection === true,
          depthMaps: recipe.depthMaps,
        } : item));
      } catch (error) {
        if (!cancelled() && loadingRecipes.current.get(id) === task)
          setRecipeError({ id, message: `Could not restore external recipe from ${source}: ${String(error)}` });
      }
    }
  }
  async function restoreMetadata(item: Photo, cancelled = () => false) {
    if (!item.rawPath) return;
    const revision = metadataRevisions.current.get(item.id);
    try {
      const stored = await libraryMetadata(item.rawPath);
      if (cancelled() || metadataRevisions.current.get(item.id) !== revision) return;
      // Unrated imports already have these defaults. Avoid a full library render per photo.
      if (stored.rating !== item.rating || stored.labels?.length || item.labels?.length)
        flushSync(() => setPhotos(items => items.map(p => p.id === item.id ? {...p, ...stored} : p)));
      loadedMetadata.current.add(item.id);
    } catch (error) {
      if (!cancelled()) setNotice(`Could not read ratings and labels for ${item.name}: ${String(error)}`);
    }
  }
  function restorePhotoRecipe(selected: Photo, cancelled = () => false): Promise<void> {
    if (!selected.rawPath || loadedRecipes.current.has(selected.id)) return Promise.resolve();
    const existing = loadingRecipes.current.get(selected.id);
    if (existing) return existing;
    const task = readPhotoRecipe(selected, selected.rawPath, cancelled);
    loadingRecipes.current.set(selected.id, task);
    return task;
  }
  async function readPhotoRecipe(selected: Photo, path: string, cancelled: () => boolean) {
    const id = selected.id;
    const revision = recipeRevision(id);
    const token = (recipeLoadTokens.current.get(id) ?? 0) + 1;
    recipeLoadTokens.current.set(id, token);
    let loadSucceeded = false;
    try {
      let width = selected.previewWidth;
      let height = selected.previewHeight;
      if (!width || !height) {
        const preview = await renderRaw(path, false, 400, true);
        width = preview.width;
        height = preview.height;
        if (!cancelled() && recipeLoadTokens.current.get(id) === token)
          setPhotos((items) => items.map((item) => item.id === id && item.rawPath === path
            ? { ...item, url: `data:image/png;base64,${preview.png}`, metadata: preview.metadata, previewWidth: width, previewHeight: height }
            : item));
      }
      if (cancelled()) return;
      const stored = (await loadRecipe(path, width, height)).recipe;
      loadSucceeded = true;
      if (recipeLoadTokens.current.get(id) === token && !cancelled())
        setRecipeError((error) => error?.id === id ? null : error);
      if (!stored || !Array.isArray(stored.layers) || recipeRevision(id) !== revision
        || recipeLoadTokens.current.get(id) !== token || cancelled()) return;
      flushSync(() => setPhotos((items) => items.map((item) => item.id === id && item.rawPath === path ? {
        ...item,
        layers: stored.layers.map(restoreLayer),
        highlights: stored.highlights !== false,
        chromaticAberration: stored.chromaticAberration === true,
        lensCorrection: stored.lensCorrection === true,
        sharpenModelId: stored.sharpenModelId,
        depthMaps: stored.depthMaps,
      } : item)));
    } catch (error) {
      if (recipeLoadTokens.current.get(id) === token) {
        if (!cancelled()) setRecipeError({ id,
          message: `Could not restore recipe for ${selected.name}: ${String(error).trim() || "No error details from the worker"}` });
      }
    } finally {
      if (recipeLoadTokens.current.get(id) === token) {
        loadingRecipes.current.delete(id);
        if (loadSucceeded && !cancelled() && recipeRevision(id) === revision) {
          loadedRecipes.current.add(id);
          setRestoreEpoch((value) => value + 1);
        }
      }
    }
  }

  async function restoreBatchRecipes(selectedPhotos: Photo[], isCancelled: () => boolean) {
    for (const item of selectedPhotos) {
      if (isCancelled()) throw new Error("Cancelled");
      await restorePhotoRecipe(item);
    }
    const byId = new Map(photosRef.current.map(item => [item.id, item]));
    return selectedPhotos.map(({id, name}) => {
      const current = byId.get(id);
      if (!current || !loadedRecipes.current.has(id)) throw new Error(`Could not restore recipe for ${name}`);
      return recipeFor(current, exportKind);
    });
  }
  function forgetPhoto(item: Photo) {
    changedRecipes.current.delete(item.id);
    changedMetadata.current.delete(item.id);
    photoRevisions.current.delete(item.id);
    metadataRevisions.current.delete(item.id);
    loadedRecipes.current.delete(item.id);
    loadedMetadata.current.delete(item.id);
    recipeLoadTokens.current.delete(item.id);
    loadingRecipes.current.delete(item.id);
  }
  function markRecipeChanged(id: number) {
    changedRecipes.current.add(id);
    photoRevisions.current.set(id, recipeRevision(id) + 1);
  }
  function markMetadataChanged(id: number) {
    changedMetadata.current.add(id);
    metadataRevisions.current.set(id, (metadataRevisions.current.get(id) ?? 0) + 1);
  }
  function flushPreviousPhoto(path: string) {
    void persistence.current!.flush(`recipe:${path}`);
    void persistence.current!.flush(`metadata:${path}`);
  }
  async function flushBeforeRemoval(path: string) {
    return await persistence.current!.flush(`recipe:${path}`) && persistence.current!.flush(`metadata:${path}`);
  }
  async function flushBeforeExport(photo: Photo) {
    if (externalSession) scheduleRecipe(photo, 0);
    if (!await persistence.current!.flushAll()) throw new Error("Could not save changes. Retry save before exporting.");
  }
  async function finishSavedExternal(code: number) {
    pendingExternalExit.current = code;
    setExternalPendingExit(true);
    if (!await persistence.current?.flushAll()) throw new Error("Could not save changes. Retry save before returning to Darktable.");
    await finishExternal(code);
    pendingExternalExit.current = undefined;
    setExternalPendingExit(false);
  }
  async function retrySave() {
    setNotice("Retrying save...");
    try {
      if (await persistence.current!.retry(failedPersistenceKey)) {
        setFailedPersistenceKey(persistence.current!.failedKeys()[0] ?? "");
        if (pendingExternalExit.current !== undefined) await finishSavedExternal(pendingExternalExit.current);
      }
    } catch (error) {
      setNotice(String(error));
    }
  }
  function schedulePreset(name: string, task: () => Promise<unknown>) {
    persistence.current!.schedule(`preset:${name}`, 0, task);
  }

  return {
    closing, externalPendingExit, pendingExternalExit, finishSavedExternal,
    recipeFor, recipeKey, recipeRevision, markRecipeChanged, markMetadataChanged,
    recipeLoaded: loadedRecipes.current.has(photo.id),
    metadataLoaded: (id: number) => loadedMetadata.current.has(id),
    restorePhotoRecipe, restoreExternalRecipe, restoreBatchRecipes, restoreMetadata,
    schedulePreset, flushPreviousPhoto, flushBeforeRemoval, flushBeforeExport, forgetPhoto,
    recipeError, setRecipeError, failedPersistenceKey, retrySave,
  };
}
