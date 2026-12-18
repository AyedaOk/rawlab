import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import {
  Aperture,
  ArrowDownToLine,
  ArrowLeft,
  Blend,
  Check,
  ChevronDown,
  Columns2,
  Eye,
  EyeOff,
  FolderOpen,
  Grid2X2,
  ImagePlus,
  Layers,
  Maximize,
  Minus,
  Plus,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import "./style.css";
import { getVersion } from "@tauri-apps/api/app";
import {
  isDesktop,
  chooseNativePreviews,
  renderRaw,
  renderProcessed,
  renderRawDetail,
  rawSourceVersion,
  type RawPreview,
  type ResidualSettings,
  processRaw,
  recomposeRaw,
  supersedePreviews,
  exportDestination,
  exportLinearDestination,
  chooseOutputDirectory,
  cancelProcessing,
  processBatch,
  batchStatus as loadBatchStatus,
  runBatch,
  retryBatch,
  cancelBatch,
  discardBatch,
  cancelBatchProcessing,
  type BatchStatus,
  segmentRaw,
  estimateDepth,
  type DepthMap,
  listLibrary,
  libraryMetadata,
  saveLibraryMetadata,
  addLibraryPaths,
  removeLibraryPaths,
  loadRecipe,
  saveRecipe,
  listPresets,
  loadPreset,
  savePreset,
  deletePreset,
  getExternalSession,
  runExternalBatch,
  finishExternal,
  type ExternalSession,
} from "./desktop";
import ModelManager from "./ModelManager";
import { defaultDenoiseModel, useModels } from "./useModels";
import { PersistenceQueue } from "./persistence";
import MaskOverlay, { type MaskOverlayHandle } from "./MaskOverlay";
import MaskGuides, { type MaskGuidesHandle } from "./MaskGuides";
import { type Mark, type DepthRange } from "./mask";
import DepthRangeControls from "./DepthRangeControls";

type Layer = {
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
type Photo = {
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
function recipeEdits({layers, depthMaps, highlights, sharpenModelId, lensCorrection, chromaticAberration, preset}: Photo) {
  return {layers, depthMaps, highlights, sharpenModelId, lensCorrection, chromaticAberration, preset};
}
const initialLayer = (): Layer => ({
  marks: [],
  points: [],
  modelId: "",
  id: 0,
  name: "Global",
  enabled: true,
  blend: 75,
  blendMode: "original",
  sharpen: "Off",
  strength: 30,
  feather: 0,
  blur: 0,
  inverted: false,
  showMask: true,
});
const demo: Photo = {
  id: 0,
  name: "Alpine lake · demo illustration",
  url: "/demo.svg",
  identity: "demo",
  layers: [initialLayer()],
  rating: 0,
  dirty: false,
  highlights: true,
  chromaticAberration: false,
  lensCorrection: false,
  preset: "",
  kind: "demo",
};

function IconButton({
  label,
  children,
  onClick,
  pressed,
}: {
  label: string;
  children: React.ReactNode;
  onClick: () => void;
  pressed?: boolean;
}) {
  return (
    <button
      className={`icon ${pressed ? "active" : ""}`}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function ResidualControls({ active, disabled, settings, toggle, select }: {
  active: boolean;
  disabled: boolean;
  settings: ResidualSettings;
  toggle: () => void;
  select: (settings: ResidualSettings) => void;
}) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div className="residual-controls" ref={panel}>
      <button className={`icon ${active ? "active" : ""}`} aria-label="Denoise residual"
        title="Denoise residual" aria-pressed={active} disabled={disabled} onClick={toggle}>
        <Blend size={18} />
      </button>
      <button ref={trigger} className="icon residual-options" aria-label="Residual settings"
        title="Residual settings" aria-expanded={open} aria-controls="residual-settings"
        disabled={disabled} onClick={() => setOpen(!open)}>
        <ChevronDown size={14} />
      </button>
      {open && !disabled && (
        <div className="preset-popover residual-popover" id="residual-settings" role="region" aria-label="Denoise residual settings">
          <strong>Denoise residual</strong>
          <div className="segmented" role="group" aria-label="Residual view">
            {([["luminance", "Luminance"], ["chroma", "Chroma"], ["rgb", "RGB"]] as const).map(([mode, label]) => (
              <button key={mode} className={settings.mode === mode ? "chosen" : ""} aria-pressed={settings.mode === mode}
                onClick={() => select({ ...settings, mode })}>{label}</button>
            ))}
          </div>
          <strong>Amplification</strong>
          <div className="segmented" role="group" aria-label="Amplification">
            {([2, 4, 8, 16] as const).map((gain) => (
              <button key={gain} className={settings.gain === gain ? "chosen" : ""} aria-pressed={settings.gain === gain}
                onClick={() => select({ ...settings, gain })}>{gain}×</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
function App() {
  const importing = useRef(false);
  const [photos, setPhotos] = useState<Photo[]>(() => isDesktop() ? [] : [demo]);
  const [currentId, setCurrentId] = useState(0);
  const [selection, setSelection] = useState<number[]>([]);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; id: number } | null>(null);
  const [library, setLibrary] = useState(true);
  const [batchView, setBatchView] = useState(false);
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const [layerId, setLayerId] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pixelZoom, setPixelZoom] = useState(false);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const panPosition = useRef({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const [spacePan, setSpacePan] = useState(false);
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
  const [compare, setCompare] = useState(false);
  const [showResidual, setShowResidual] = useState(false);
  const [residualSettings, setResidualSettings] = useState<ResidualSettings>({ mode: "luminance", gain: 8 });
  const [residualPreview, setResidualPreview] = useState<{ identity: string; key: string; url: string } | null>(null);
  const [split, setSplit] = useState(50);
  const [quality, setQuality] = useState(false);
  const selectionAnchor = useRef<number | null>(null);
  const [exportKind, setExportKind] = useState<"cfa" | "linear-rgb">("cfa");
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
  const rawViewRef = useRef(rawView);
  rawViewRef.current = rawView;
  const [detailView, setDetailView] = useState<{
    key: string; url: string; beforeUrl?: string; x: number; y: number; width: number; height: number; residualDisplay?: string;
  } | null>(null);
  const [rawBusy, setRawBusy] = useState(false);
  const [rawError, setRawError] = useState("");
  const [failedPreviewKey, setFailedPreviewKey] = useState("");
  const [draftPreview, setDraftPreview] = useState<{ identity: string; recipe: string; url: string } | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const [processing, setProcessing] = useState(false);
  const sliderRelease = useRef(false);
  const draftQueue = useRef(Promise.resolve());
  const dragGeneration = useRef(0);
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
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("blur", finish);
    };
  }, [adjusting, library, processing, currentId]);
  const processingRequest = useRef(false);
  const preparationCancelled = useRef(false);
  const batchCancelled = useRef(false);
  const editorOperation = useRef<"editor" | "external" | "preparing" | null>(null);
  const samRequest = useRef(0);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchDialogOpen, setBatchDialogOpen] = useState(false);
  const [batchQueue, setBatchQueue] = useState<BatchStatus | null>(null);
  const [batchRecoveryError, setBatchRecoveryError] = useState("");
  const [progress, setProgress] = useState("");
  const { catalog, defaultDenoiseAvailable, defaultSharpenModelId, refreshModels, ensureDenoiseModels } = useModels();
  const [appVersion, setAppVersion] = useState("");
  useEffect(() => {
    if (!isDesktop()) return;
    getVersion().then(setAppVersion).catch(() => {});
  }, []);
  const [externalSession, setExternalSession] = useState<ExternalSession | null>(null);
  const externalSessionRef = useRef(externalSession);
  const pendingExternalExit = useRef<number | undefined>(undefined);
  const [externalPendingExit, setExternalPendingExit] = useState(false);
  externalSessionRef.current = externalSession;
  // Lock processing controls while a Darktable export runs or its failed save awaits retry,
  // so the exported DNG and the persisted recipe cannot diverge.
  const externalLock = !!externalSession && (processing || externalPendingExit);
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const history = useRef(new Map<number, { undo: ReturnType<typeof recipeEdits>[]; redo: ReturnType<typeof recipeEdits>[] }>());
  const photoRevisions = useRef(new Map<number, number>());
  const metadataRevisions = useRef(new Map<number, number>());
  const loadedRecipes = useRef(new Set<number>());
  const loadedMetadata = useRef(new Set<number>());
  const persistence = useRef<PersistenceQueue | null>(null);
  const closing = useRef(false);
  const closeFailed = useRef(false);
  const [restoreEpoch, setRestoreEpoch] = useState(0);
  const recipeRevision = (id: number) => photoRevisions.current.get(id) ?? 0;
  useEffect(() => () => {
    void persistence.current?.flushAll();
  }, []);
  const loadingRecipes = useRef(new Map<number, Promise<void>>());
  const recipeLoadTokens = useRef(new Map<number, number>());
  const rawPreviewCache = useRef(new Map<string, RawPreview>());
  const processedPreviewCache = useRef(new Map<string, RawPreview>());
  const detailCache = useRef(new Map<string, string>());
  const detailRequest = useRef(0);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (closing.current) return;
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== "z" ||
        (event.target as HTMLElement).closest("input,textarea,select") ||
        processing
      )
        return;
      event.preventDefault();
      restoreHistory(event.shiftKey);
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });
  useEffect(() => {
    if (!isDesktop()) return;
    refreshEditorModels();
    let stopped = false;
    let cleanup: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(async ({ listen }) => {
        const unlisten = await listen<{ progress: number; total: number; stage?: string; jobs?: BatchStatus["jobs"]; snapshot?: string; completed?: number; remaining?: number }>(
          "rawlab-progress",
          (e) => {
            if (e.payload.jobs && e.payload.snapshot)
              setBatchQueue({snapshot:e.payload.snapshot,jobs:e.payload.jobs,
                completed:e.payload.completed ?? 0,remaining:e.payload.remaining ?? 0});
            const stage = e.payload.stage ?? "Processing tile";
            setProgress(e.payload.total > 1
              ? `${stage} ${e.payload.progress} of ${e.payload.total}`
              : `${stage}…`);
          },
        );
        if (stopped) unlisten();
        else cleanup = unlisten;
      })
      .catch(() => {});
    return () => {
      stopped = true;
      cleanup?.();
    };
  }, []);
  useEffect(() => {
    if (!isDesktop()) return;
    let cancelled = false;
    void Promise.all([getExternalSession(), listLibrary(), listPresets()])
      .then(async ([external, libraryResult, presetResult]) => {
        if (cancelled) return;
        setExternalSession(external);
        if (!external)
          void loadBatchStatus().then((status) => {
            setBatchQueue(status); setBatchRecoveryError("");
            if (status.snapshot) setBatchDialogOpen(true);
          }).catch((error) => { setBatchRecoveryError(String(error)); });
        const persisted = (external?.sources ?? libraryResult.paths).filter((path) => /\.(arw|cr2|cr3|dng|nef|nrw|orf|rw2|pef|raf|srw|raw)$/i.test(path));
        const restored: Photo[] = [];
        for (const path of persisted) {
          const id = nextPhoto.current++;
          const name = path.split(/[\\/]/).pop() || path;
            restored.push({ id, name, identity: path, rawPath: path, url: "/raw-placeholder.svg", layers: [initialLayer()], rating: 0, labels: [], dirty: false, highlights: true, chromaticAberration: false, lensCorrection: false, preset: "", kind: "raw" });
        }
        if (restored.length) {
           setPhotos((photos) => [...photos.filter((photo) => photo.kind !== "demo"), ...restored]);
            setSelection(external ? restored.map((photo) => photo.id) : []);
            if (external) {
              setCurrentId(restored[0].id);
              setLibrary(false);
              setNotice(external.mode === "batch" ? "Darktable batch · adjust the first photo, then export" : "Darktable external edit");
            }
           for (const photo of restored) {
             void restoreMetadata(photo, () => cancelled);
             if (external?.recipeSource && photo === restored[0]) {
               const preview = await renderRaw(photo.rawPath!, false, 400, true);
               const stored = (await loadRecipe(external.recipeSource, preview.width, preview.height)).recipe;
               if (stored && !cancelled) {
                 loadedRecipes.current.add(photo.id);
                 setPhotos((items) => items.map((item) => item.id === photo.id ? {
                   ...item, layers: stored.layers.map((layer, index) => ({ ...initialLayer(), id: index, ...(layer as Partial<Layer>) })),
                    highlights: stored.highlights !== false, sharpenModelId: stored.sharpenModelId,
                    chromaticAberration: stored.chromaticAberration === true,
                    lensCorrection: stored.lensCorrection === true,
                    depthMaps: stored.depthMaps,
                 } : item));
               }
             } else await restorePhotoRecipe(photo, () => cancelled);
          }
        }
        if (!cancelled) {
          const names = presetResult.names;
          const shared: typeof presets = [];
          for (const name of names) {
            try {
              const loaded = await loadPreset(name);
              const recipe = loaded.recipe;
              if (recipe && Array.isArray(recipe.layers)) shared.push({ name, layers: recipe.layers.map((layer) => ({ ...initialLayer(), ...(layer as Partial<Layer>) })), highlights: recipe.highlights !== false, sharpenModelId: recipe.sharpenModelId, depthMaps: recipe.depthMaps });
            } catch {
              // Keep the remaining presets available if one legacy entry is invalid.
            }
          }
          setPresets(shared);
        }
      })
      .catch((error) => setNotice(`Could not restore desktop library: ${String(error)}`));
    return () => { cancelled = true; };
  }, []);
  const [notice, setNotice] = useState(
    "Ready · Import pictures or a folder to begin",
  );
  function refreshEditorModels() {
    void refreshModels().catch((error) => setNotice(String(error)));
  }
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
          const save = (async () => {
            while (loadingRecipes.current.size)
              await new Promise((resolve) => window.setTimeout(resolve, 10));
            for (const item of photosRef.current) enqueuePhotoPersistence(item, 0);
            return persistence.current?.flushAll();
          })();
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
  const [settings, showSettings] = useState(false);
  const [presets, setPresets] = useState<
    {
      name: string;
      layers: Layer[];
      highlights: boolean;
      sharpenModelId?: string;
      depthMaps?: Record<string, DepthMap>;
    }[]
  >(() => {
    if (isDesktop()) return [];
    try {
      const saved = JSON.parse(
        localStorage.getItem("rawlab-desktop-presets-v1") ?? "[]",
      );
      return Array.isArray(saved)
        ? saved
            .filter(
              (p) => typeof p.name === "string" && Array.isArray(p.layers),
            )
            .map((p) => ({
              ...p,
              layers: p.layers.map((l: Partial<Layer>) => ({
                ...initialLayer(),
                ...l,
              })),
            }))
        : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    if (!isDesktop())
      try {
        localStorage.setItem(
          "rawlab-desktop-presets-v1",
          JSON.stringify(presets),
        );
      } catch {
        setNotice("Could not save desktop presets: storage is full.");
      }
  }, [presets]);
  const [presetName, setPresetName] = useState("");
  const [search, setSearch] = useState("");
  const [minimumRating, setMinimumRating] = useState(0);
  const [labelFilter, setLabelFilter] = useState("");
  const [fileType, setFileType] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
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
  const presetPanel = useRef<HTMLDivElement>(null);
  const presetButton = useRef<HTMLButtonElement>(null);
  const filterPanel = useRef<HTMLDivElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const presetDialog = useRef<HTMLDialogElement>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 600 });
  const [imageSize, setImageSize] = useState({ width: 1600, height: 1060 });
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
    if (event.shiftKey && editingMask && active.id !== 0 && (maskTool === "Brush" || maskTool === "Erase")) {
      event.preventDefault();
      const delta = event.deltaY || event.deltaX;
      if (!processing && !mark.current && delta)
        setBrushSizes((sizes) => ({ ...sizes,
          [brushKind]: Math.max(.2, Math.min(50, sizes[brushKind] - Math.sign(delta))) }));
      return;
    }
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
    if (dividerFrame.current !== null) cancelAnimationFrame(dividerFrame.current);
    if (wheelFrame.current !== null) cancelAnimationFrame(wheelFrame.current);
  }, []);
  const dialog = useRef<HTMLDialogElement>(null);
  const urls = useRef<string[]>([]);
  const nextPhoto = useRef(1);
  const nextLayer = useRef(1);
  const dragging = useRef(false);
  const dividerRect = useRef<DOMRect | null>(null);
  const dividerValue = useRef(50);
  const dividerFrame = useRef<number | null>(null);
  useEffect(() => {
    folderInput.current?.setAttribute("webkitdirectory", "");
    return () => urls.current.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  useEffect(() => {
    if (settings) dialog.current?.showModal();
  }, [settings]);
  useEffect(() => {
    if (savingPreset) presetDialog.current?.showModal();
  }, [savingPreset]);
  useEffect(() => {
    setEditingMask(false);
    setMaskTool("AI");
    setPresetsOpen(false);
  }, [currentId, library]);
  useEffect(() => {
    if (!presetsOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (!presetPanel.current?.contains(event.target as Node))
        setPresetsOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPresetsOpen(false);
        presetButton.current?.focus();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [presetsOpen]);
  useEffect(() => {
    if (!filtersOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (!filterPanel.current?.contains(event.target as Node))
        setFiltersOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setFiltersOpen(false);
        filterButton.current?.focus();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [filtersOpen]);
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
  const photo = photos.find((p) => p.id === currentId) ?? photos[0] ?? demo;
  const editLocked = externalLock || (isDesktop() && !!photo.rawPath && !loadedRecipes.current.has(photo.id));
  const selectedRawCount = selection.filter((id) => photos.find((item) => item.id === id)?.rawPath).length;
  const active = photo.layers.find((l) => l.id === layerId) ?? photo.layers[0];
  useEffect(() => {
    mark.current = null;
    maskRect.current = null;
  }, [photo.id, active.id, editingMask]);
  const previewDimension = Math.max(128, Math.min(4096, Math.ceil(
    Math.max(canvasSize.width, canvasSize.height) * Math.min(window.devicePixelRatio || 1, 2))));
  function retainPreview(cache: Map<string, RawPreview>, key: string, value: RawPreview, limit: number) {
    cache.delete(key);
    cache.set(key, value);
    while (cache.size > limit) cache.delete(cache.keys().next().value!);
  }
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
  function recipeFor(p: Photo, outputKind?: "cfa" | "linear-rgb") {
    const depthMaps = Object.fromEntries(Object.entries(p.depthMaps ?? {})
      .filter(([key]) => p.layers.some(layer => layer.depth?.map === key)));
    return {
      ...(Object.keys(depthMaps).length ? { depthMaps } : {}),
      layers: p.layers.map((l) => ({
        ...l,
        modelId: l.modelId || defaultDenoiseModel.id,
      })),
      highlights: p.highlights,
      chromaticAberration: p.chromaticAberration,
      lensCorrection: p.lensCorrection,
      ...(outputKind ? { outputKind } : {}),
      sharpenModelId: p.sharpenModelId ?? defaultSharpenModelId,
    };
  }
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
  function enqueuePhotoPersistence(item: Photo, delay: number) {
    if (!isDesktop() || !item.rawPath) return;
    const path = item.rawPath;
    if (loadedRecipes.current.has(item.id) && !loadingRecipes.current.has(item.id)) {
      const snapshot = recipeFor(item);
      persistence.current!.schedule(`recipe:${path}`, delay, () =>
        saveRecipe(path, snapshot, item.previewWidth ?? 1024, item.previewHeight ?? 1024));
    }
    if (loadedMetadata.current.has(item.id)) {
      const labels = [...(item.labels ?? [])];
      persistence.current!.schedule(`metadata:${path}`, delay, () =>
        saveLibraryMetadata(path, item.rating, labels));
    }
  }
  const recipeKey = useMemo(
    () => JSON.stringify(recipeFor(photo, exportKind)),
    [photo, defaultSharpenModelId, exportKind],
  );
  useEffect(() => {
    if (!isDesktop() || !photo.rawPath || !loadedRecipes.current.has(photo.id) || loadingRecipes.current.has(photo.id)) return;
    const path = photo.rawPath;
     const snapshot = recipeFor(photo);
     const width = photo.previewWidth ?? 1024;
     const height = photo.previewHeight ?? 1024;
     persistence.current!.schedule(`recipe:${path}`, 700, () => saveRecipe(path, snapshot, width, height));
  }, [photo.id, photo.rawPath, photo.previewWidth, photo.previewHeight, recipeKey, restoreEpoch]);
  useEffect(() => {
    if (!isDesktop() || !photo.rawPath || !loadedMetadata.current.has(photo.id)) return;
    const path = photo.rawPath;
    const rating = photo.rating;
    const labels = [...(photo.labels ?? [])];
    persistence.current!.schedule(`metadata:${path}`, 300, () => saveLibraryMetadata(path, rating, labels));
  }, [photo.id, photo.rawPath, photo.rating, photo.labels]);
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
  async function finishSavedExternal(code: number) {
    pendingExternalExit.current = code;
    setExternalPendingExit(true);
    if (!await persistence.current?.flushAll()) throw new Error("Could not save changes. Retry save before returning to Darktable.");
    await finishExternal(code);
    pendingExternalExit.current = undefined;
    setExternalPendingExit(false);
  }
  const reportModelDownload = (name: string) => setProgress(`Downloading ${name}…`);
  async function updateProcessing(exporting = false, outputKind: "cfa" | "linear-rgb" = exportKind,
    selectedPhoto: Photo = photo) {
    const photo = selectedPhoto;
    if (!isDesktop() || !photo.rawPath) {
      if (exporting) showSettings(true);
      else {
        patchPhoto({ dirty: false });
        setNotice(
          "Preview interaction confirmed. No denoise or sharpening was performed.",
        );
      }
      return;
    }
    if (processingRequest.current) return;
    if (exporting && pendingExternalExit.current !== undefined) {
      await finishSavedExternal(pendingExternalExit.current).catch((error) => setNotice(String(error)));
      return;
    }
    processingRequest.current = true;
    preparationCancelled.current = false;
    editorOperation.current = "preparing";
    const externalBatch = exporting && externalSession?.mode === "batch";
    const id = photo.id,
      path = photo.rawPath,
      recipe = recipeFor(photo, outputKind),
      key = JSON.stringify(recipe),
      high = quality;
    setProcessing(true);
    setProgress(
      exporting ? "Preparing DNG export…" : "Processing enabled layers…",
    );
    setRawError("");
    try {
      const destination = exporting && !externalBatch
        ? externalSession?.mode === "single"
          ? externalSession.output
          : outputKind === "linear-rgb"
          ? await exportLinearDestination(photo.name)
          : await exportDestination(photo.name)
        : undefined;
      if (exporting && !externalBatch && !destination) return;
      if (exporting) {
        enqueuePhotoPersistence(photo, 0);
        if (!await persistence.current?.flushAll()) throw new Error("Could not save changes. Retry save before exporting.");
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
       }
      else {
        setPhotos((ps) =>
          ps.map((p) =>
            p.id === id
              ? {
                  ...p,
                   dirty: JSON.stringify(recipeFor(p, outputKind)) !== key
                     || Boolean(result.sourceVersion && rawViewRef.current?.sourceVersion
                       && result.sourceVersion !== rawViewRef.current.sourceVersion),
                   processed: {
                     url: `data:image/png;base64,${result.png}`,
                     before: `data:image/png;base64,${result.before}`,
                      key,
                      inferenceKey: key,
                     high,
                     resultId: result.resultId ?? "",
                     sourceVersion: result.sourceVersion,
                   },
                 }
               : p,
          ),
        );
        setNotice(
          "Processing complete. Before / After compares original and processed RAW.",
        );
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
  useEffect(() => {
    if (!pixelZoom || rawView?.id !== photo.id) setDetailView(null);
    if (!editingMask || !correctedGeometry) setMaskGeometryView(null);
    if (!isDesktop()) return;
    if (library || !photo.rawPath || rawView?.id !== photo.id || processing) {
      void supersedePreviews().catch(() => {});
      if (!processing) setProgress("");
      return;
    }
    const path = photo.rawPath;
    const processed = previewSource;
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
    const detailRecipe = editingMask && correctedGeometry
      ? { ...recipeFor(photo, exportKind), chromaticAberration: false, lensCorrection: false }
      : recipeFor(photo, exportKind);
    const geometryKey = JSON.stringify(detailRecipe);
    const detailIdentity = `${identity}:${residualDisplay ?? target}:${quality}:${detailRecipe.outputKind}:${detailRecipe.chromaticAberration}:${detailRecipe.lensCorrection}`;
    const detailKey = `${detailIdentity}:${geometryKey}:${x}:${y}:${width}:${height}`;
    const beforeKey = target === "processed"
      ? `${originalIdentity}:original:${quality}:${detailRecipe.outputKind}:${detailRecipe.chromaticAberration}:${detailRecipe.lensCorrection}:${x}:${y}:${width}:${height}` : detailKey;
    const key = `${detailKey}:${beforeKey}`;
    if (pixelZoom) setDetailView((current) => current?.key.startsWith(`${detailIdentity}:`)
      ? current : null);
    const token = ++detailRequest.current;
    const released = sliderRelease.current && !adjusting;
    sliderRelease.current = adjusting;
    setFailedPreviewKey("");
    let cancelled = false;
    const current = () => !cancelled && detailRequest.current === token;
    if (adjusting) {
      if (processed && (residual || !rendered)) {
        const generation = dragGeneration.current;
        setDetailView(null);
        // Serialize drafts so a burst of input queues only the latest live recipe.
        draftQueue.current = draftQueue.current.then(async () => {
          if (!current()) return;
          const draft = await recomposeRaw(path, detailRecipe, false, Math.min(1024, previewDimension), processed.resultId,
            residual ? residualSettings : undefined);
          if (generation !== dragGeneration.current) return;
          setDraftPreview({ identity: draftIdentity, recipe: recipeKey, url: `data:image/png;base64,${draft.png}` });
        }).catch(() => { /* The final CFA render handles errors on release. */ });
      }
      return () => { cancelled = true; };
    }
    const refresh = async () => {
      await supersedePreviews();
      if (!current()) return;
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
      // One sequence owns the processing worker: visible detail first, comparison
      // only when requested, then the overview. A new sequence supersedes it.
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
      if (!processed) return;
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
        retainPreview(processedPreviewCache.current, previewKey, after, 4);
      }
      if (!current()) return;
      const preview = after;
      setDraftPreview(null);
      setPhotos((items) => items.map((item) => item.id === photo.id ? {
        ...item, dirty: false, processed: {
          url: `data:image/png;base64,${preview.png}`,
          before: preview.before ? `data:image/png;base64,${preview.before}` : processed.before,
           key: recipeKey, high: quality, resultId: processed.resultId,
           inferenceKey: processed.inferenceKey ?? processed.key,
          sourceVersion: preview.sourceVersion ?? processed.sourceVersion,
        },
      } : item));
    };
    const timer = window.setTimeout(() => {
      void refresh().catch((error) => {
        if (current()) {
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
  function restoreHistory(redo = false) {
    if (closing.current || processing || editLocked) return;
    const h = history.current.get(photo.id);
    if (!h) return;
    const saved = (redo ? h.redo : h.undo).pop();
    if (!saved) return;
    (redo ? h.undo : h.redo).push(recipeEdits(photo));
    photoRevisions.current.set(photo.id, recipeRevision(photo.id) + 1);
    mark.current = null;
    setDepthDraft(undefined);
    maskRect.current = null;
    maskOverlay.current?.draw(null);
    maskGuides.current?.move([0, 0], null);
    maskGuides.current?.hide();
    setPhotos((items) => items.map((p) => p.id === photo.id
      ? { ...p, ...saved, dirty: true } : p));
    if (!saved.layers.some((layer) => layer.id === layerId)) {
      setLayerId(0);
      setEditingMask(false);
    }
  }
  function patchPhoto(values: Partial<Photo>) {
    if (closing.current) return;
    if (isDesktop() && photo.rawPath && !loadedMetadata.current.has(photo.id)
        && (values.rating !== undefined || values.labels !== undefined)) {
      void restoreMetadata(photo);
      setNotice("Reloading ratings and labels. Try the change again after they load.");
      return;
    }
    const changesRecipe = values.layers !== undefined || values.highlights !== undefined
      || values.chromaticAberration !== undefined || values.lensCorrection !== undefined
      || values.sharpenModelId !== undefined || values.depthMaps !== undefined || values.preset !== undefined;
    if (editLocked && changesRecipe) return;
    if (changesRecipe) photoRevisions.current.set(photo.id, recipeRevision(photo.id) + 1);
    if (values.rating !== undefined || values.labels !== undefined)
      metadataRevisions.current.set(photo.id, (metadataRevisions.current.get(photo.id) ?? 0) + 1);
    if (changesRecipe) {
      let h = history.current.get(photo.id);
      if (!h) {
        h = { undo: [], redo: [] };
        history.current.set(photo.id, h);
      }
      h.undo.push(recipeEdits(photo));
      if (h.undo.length > 20) h.undo.shift();
      h.redo = [];
    }
    setPhotos((ps) =>
      ps.map((p) => (p.id === photo.id ? { ...p, ...values } : p)),
    );
  }
  function change(values: Partial<Layer>) {
    if (editLocked) return;
    const nextLayers = photo.layers.map((l) =>
      l.id === active.id ? { ...l, ...values } : l,
    );
    patchPhoto({
      layers: nextLayers,
      dirty: true,
    });
    if (values.sharpen === "Normal" && isDesktop() && photo.rawPath
      && (!photo.processed || !canRecomposePreview(photo.processed))) {
      void updateProcessing(false, exportKind, { ...photo, layers: nextLayers });
      return;
    }
  }
  function changeOptics(key: "chromaticAberration" | "lensCorrection", enabled: boolean) {
    if (editLocked) return;
    patchPhoto({ [key]: enabled, dirty: true });
  }
  function changeExportKind(kind: "cfa" | "linear-rgb") {
    if (editLocked || kind === exportKind) return;
    setExportKind(kind);
    if (!photo.processed || photo.dirty || !processedCurrent) return;
    const hasLinearEffects = photo.chromaticAberration || photo.lensCorrection
      || photo.layers.some((layer) => layer.enabled && layer.blend > 0 && layer.sharpen === "AI" && layer.strength > 0);
    if (!hasLinearEffects) {
      patchPhoto({ processed: { ...photo.processed, key: JSON.stringify(recipeFor(photo, kind)) } });
      return;
    }
  }
  async function restoreMetadata(item: Photo, cancelled = () => false) {
    if (!item.rawPath) return;
    const revision = metadataRevisions.current.get(item.id);
    try {
      const stored = await libraryMetadata(item.rawPath);
      if (cancelled() || metadataRevisions.current.get(item.id) !== revision) return;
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
        layers: stored.layers.map((layer, index) => {
          const storedLayer = layer as Partial<Layer>;
          return { ...initialLayer(), id: index, ...storedLayer, marks: Array.isArray(storedLayer.marks) ? storedLayer.marks : [], points: Array.isArray(storedLayer.points) ? storedLayer.points : [] };
        }),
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
  function openPhoto(id: number) {
    const selected = photos.find((item) => item.id === id) ?? photos[0];
    if (!selected) return;
    setBatchView(false);
    if (photo.rawPath && photo.id !== selected.id) {
      void persistence.current?.flush(`recipe:${photo.rawPath}`);
      void persistence.current?.flush(`metadata:${photo.rawPath}`);
    }
    setPan({ x: 0, y: 0 });
    panStart.current = null;
    setPanning(false);
    setCurrentId(selected.id);
    setLayerId(0);
    setZoom(1);
    setPixelZoom(false);
    setSplit(50);
    setLibrary(false);
    setFiltersOpen(false);
    if (selected.rawPath && isDesktop()) void restorePhotoRecipe(selected);
  }
  function importFiles(files: FileList | File[]) {
    const existing = new Set(photos.map((p) => p.identity));
    const imported: Photo[] = [];
    let skipped = 0;
    for (const file of Array.from(files)) {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        skipped++;
        continue;
      }
      const identity = `${file.webkitRelativePath || file.name}:${file.size}:${file.lastModified}`;
      if (existing.has(identity)) continue;
      existing.add(identity);
      const url = URL.createObjectURL(file);
      urls.current.push(url);
      imported.push({
        id: nextPhoto.current++,
        name: file.webkitRelativePath || file.name,
        url,
        identity,
        layers: [initialLayer()],
        rating: 0,
        dirty: false,
        highlights: true,
        chromaticAberration: false,
        lensCorrection: false,
        preset: "",
        kind: file.type.split("/")[1],
      });
    }
    if (imported.length) {
      setPhotos((ps) => [...ps.filter((p) => p.kind !== "demo"), ...imported]);
      setSelection(imported.map((p) => p.id));
    }
    setNotice(
      `Imported ${imported.length} preview${imported.length === 1 ? "" : "s"}${skipped ? ` · ${skipped} unsupported files skipped (RAW decoding comes later)` : ""}. Images stay on this device.`,
    );
  }
  async function choosePictures(folder: boolean) {
    if (!isDesktop()) {
      (folder ? folderInput : filesInput).current?.click();
      return;
    }
    if (importing.current) return;
    importing.current = true;
    try {
      const result = await chooseNativePreviews(folder);
      if (result) {
        importFiles(result.files);
        const existing = new Set(photos.map((p) => p.identity));
        const rawPhotos: Photo[] = result.raws
          .filter((raw) => !existing.has(raw.identity))
          .map((raw) => ({
            id: nextPhoto.current++,
            name: raw.name,
            identity: raw.identity,
            rawPath: raw.path,
            url: "/raw-placeholder.svg",
            layers: [initialLayer()],
            rating: 0,
            dirty: false,
            highlights: true,
            chromaticAberration: false,
            lensCorrection: false,
            preset: "",
            kind: "raw",
          }));
         if (rawPhotos.length) {
           setPhotos((ps) => [...ps.filter((p) => p.kind !== "demo"), ...rawPhotos]);
           setSelection(rawPhotos.map((p) => p.id));
           void addLibraryPaths(rawPhotos.map((p) => p.rawPath!)).catch((error) => setNotice(`Could not save library: ${String(error)}`));
           for (const raw of rawPhotos) void restoreMetadata(raw);
         }
        let failures = 0;
         for (const [index, raw] of rawPhotos.entries()) {
          if (!libraryRef.current) break;
          setNotice(
            `Reading RAW thumbnail ${index + 1} of ${rawPhotos.length} · ${raw.name}`,
          );
          try {
            const preview = await renderRaw(raw.rawPath!, false, 400, true);
            setPhotos((ps) =>
              ps.map((p) =>
                p.id === raw.id
                  ? {
                      ...p,
                      url: `data:image/png;base64,${preview.png}`,
                      metadata: preview.metadata,
                      previewWidth: preview.width,
                      previewHeight: preview.height,
                    }
                  : p,
              ),
            );
          } catch (error) {
            failures++;
            setPhotos((ps) =>
              ps.map((p) =>
                p.id === raw.id ? { ...p, error: String(error) } : p,
              ),
            );
            setNotice(`Could not read ${raw.name}: ${String(error)}`);
          }
        }
        if (rawPhotos.length && !failures)
          setNotice(
            `Imported ${rawPhotos.length} RAW photographs. Open one in Edit to view its full preview.`,
          );
        if (result.skipped)
          setNotice(
            `Imported previews · ${result.skipped} unsupported, unreadable or oversized entries skipped.`,
          );
      }
    } catch (error) {
      setNotice(`Could not open previews: ${String(error)}`);
    } finally {
      importing.current = false;
    }
  }
  async function exportSelectedBatch() {
    if (!isDesktop()) {
      setNotice("Batch export requires the desktop application.");
      return;
    }
    const selectedPhotos = selection
      .map((id) => photos.find((item) => item.id === id))
      .filter((item): item is Photo => Boolean(item?.rawPath));
    const sources = selectedPhotos.map((item) => item.rawPath!);
    if (!sources.length) {
      setNotice("Select at least one RAW photograph first.");
      return;
    }
    const directory = await chooseOutputDirectory();
    if (!directory) return;
    setBatchDialogOpen(true);
    setBatchBusy(true);
    batchCancelled.current = false;
    setProgress("Preparing export…");
    let prepared = false;
    try {
      for (const item of selectedPhotos) {
        if (batchCancelled.current) throw new Error("Cancelled");
        await restorePhotoRecipe(item);
      }
      const recipes = selectedPhotos.map(({id, name}) => {
        const current = photosRef.current.find(item => item.id === id);
        if (!current || !loadedRecipes.current.has(id)) throw new Error(`Could not restore recipe for ${name}`);
        return recipeFor(current, exportKind);
      });
      await ensureDenoiseModels(recipes, {
        scope: "batch",
        isCancelled: () => batchCancelled.current,
        onDownload: reportModelDownload,
      });
      prepared = true;
      setProgress("Creating batch queue…");
      const result = await processBatch(
        sources,
        directory,
        recipes,
        () => batchCancelled.current,
        (status) => { setBatchQueue(status); setNotice(`Batch export: ${status.completed}/${status.jobs.length} complete`); },
      );
      setBatchQueue(result);
      setNotice(batchCancelled.current ? "Batch cancelled." : `Batch export finished: ${result.completed}/${result.jobs.length} complete`);
    } catch (error) {
      if (!prepared) setBatchDialogOpen(false);
      setNotice(!prepared && batchCancelled.current ? "Batch cancelled." : `Batch export failed: ${String(error)}`);
    } finally {
      setProgress("");
      setBatchBusy(false);
    }
  }
  async function closeBatchDialog() {
    if (batchBusy) {
      await stopBatch();
      return;
    }
    setBatchDialogOpen(false);
  }
  async function continueBatch(retry = false) {
    batchCancelled.current = false;
    setBatchBusy(true);
    try {
      if (retry) setBatchQueue(await retryBatch());
      const result = await (batchCancelled.current ? cancelBatch() : runBatch());
      setBatchQueue(result);
      setBatchRecoveryError("");
      setNotice(batchCancelled.current ? "Batch cancelled." : `Batch export: ${result.completed}/${result.jobs.length} complete`);
    } catch (error) {
      setNotice(`Batch export failed: ${String(error)}`);
      void loadBatchStatus().then(setBatchQueue).catch(() => {});
    } finally {
      setBatchBusy(false);
    }
  }
  async function discardBrokenBatch() {
    try {
      setBatchQueue(await discardBatch());
      setBatchRecoveryError("");
      setBatchDialogOpen(false);
      setNotice("Damaged batch recovery data was discarded.");
    } catch (error) {
      setNotice(`Could not discard batch recovery data: ${String(error)}`);
    }
  }
  async function stopBatch() {
    try {
      if (batchBusy) {
        batchCancelled.current = true;
        setNotice("Cancelling batch after the current processing checkpoint…");
        await cancelBatchProcessing();
      }
      else {
        setBatchQueue(await cancelBatch());
        setNotice("Batch cancelled.");
      }
    } catch (error) {
      setNotice(`Could not cancel batch: ${String(error)}`);
    }
  }
  function pick(id: number, event: React.MouseEvent) {
    const additive = event.ctrlKey || event.metaKey;
    const range = event.shiftKey;
    const orderedIds = visiblePhotos.map((item) => item.id);
    const anchor = selectionAnchor.current;
    if (range && anchor !== null && orderedIds.includes(anchor)) {
      const start = orderedIds.indexOf(anchor);
      const end = orderedIds.indexOf(id);
      const rangeIds = orderedIds.slice(Math.min(start, end), Math.max(start, end) + 1);
      setSelection((ids) => additive ? [...new Set([...ids, ...rangeIds])] : rangeIds);
      return;
    }
    selectionAnchor.current = id;
    setSelection((ids) => {
      return additive
        ? ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]
        : [id];
    });
  }
  async function removePhotos(ids: number[]) {
    if (closing.current || !ids.length) return;
    const targets = photosRef.current.filter((item) => ids.includes(item.id));
    if (!targets.length) return;
    const removed = new Set(targets.map((item) => item.id));
    const paths = targets
      .map((item) => item.rawPath)
      .filter((path): path is string => Boolean(path));
    for (const path of paths) {
      if (!await persistence.current?.flush(`recipe:${path}`) ||
          !await persistence.current?.flush(`metadata:${path}`)) {
        setContextMenu(null);
        setNotice("Could not remove photos. Retry save before removing them.");
        return;
      }
    }
    if (isDesktop() && paths.length) {
      try {
        await removeLibraryPaths(paths);
      } catch (error) {
        setNotice(`Could not remove from library: ${String(error)}`);
        return;
      }
    }
    for (const item of targets) {
      if (item.url.startsWith("blob:")) {
        URL.revokeObjectURL(item.url);
        urls.current = urls.current.filter((entry) => entry !== item.url);
      }
      history.current.delete(item.id);
      photoRevisions.current.delete(item.id);
      metadataRevisions.current.delete(item.id);
      loadedRecipes.current.delete(item.id);
      loadedMetadata.current.delete(item.id);
      recipeLoadTokens.current.delete(item.id);
      loadingRecipes.current.delete(item.id);
    }
    const remaining = photosRef.current.filter((item) => !removed.has(item.id));
    setPhotos(remaining);
    setSelection((current) => current.filter((id) => !removed.has(id)));
    setContextMenu(null);
    if (removed.has(currentId) || !remaining.length) {
      setCurrentId(remaining[0]?.id ?? demo.id);
      setLibrary(true);
    }
    setNotice(`Removed ${removed.size} photograph${removed.size === 1 ? "" : "s"} from the library. Files stay on disk.`);
  }
  useEffect(() => {
    if (!library || !selection.length) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      const target = event.target as HTMLElement;
      if (target.closest("input,textarea,select") || target.isContentEditable) return;
      event.preventDefault();
      void removePhotos(selection);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [library, selection, currentId]);
  useEffect(() => {
    if (!contextMenu) return;
    const dismiss = () => setContextMenu(null);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", escape);
    };
  }, [contextMenu]);
  async function applySelectedMetadata(values: Partial<Pick<Photo, "rating" | "labels">>) {
    if (closing.current) return;
    const ids = new Set(selection);
    if (isDesktop()) {
      for (const item of photosRef.current.filter(item => ids.has(item.id) && item.rawPath)) {
        if (!loadedMetadata.current.has(item.id)) await restoreMetadata(item);
        if (!loadedMetadata.current.has(item.id)) return;
      }
    }
    if (closing.current) return;
    const updates = photosRef.current
      .filter((item) => ids.has(item.id))
      .map((item) => ({ ...item, ...values }));
    for (const next of updates) {
      metadataRevisions.current.set(next.id, (metadataRevisions.current.get(next.id) ?? 0) + 1);
      if (next.rawPath) {
        const path = next.rawPath;
        const labels = [...(next.labels ?? [])];
        persistence.current!.schedule(`metadata:${path}`, 0, () => saveLibraryMetadata(path, next.rating, labels));
      }
    }
    const byId = new Map(updates.map((item) => [item.id, item]));
    setPhotos((items) => items.map((item) => byId.get(item.id) ?? item));
  }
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
  function maskPoint(x: number, y: number): [number, number] {
    const r = maskRect.current ?? frame.current!.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (x - r.left) / r.width)),
      Math.max(0, Math.min(1, (y - r.top) / r.height)),
    ];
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
  const filtersActive = !!search.trim() || minimumRating > 0 || !!fileType || !!labelFilter;
  const visiblePhotos = photos.filter(
    (p) =>
      p.name.toLowerCase().includes(search.trim().toLowerCase()) &&
      p.rating >= minimumRating &&
      (!labelFilter || (p.labels ?? []).includes(labelFilter)) &&
      (!fileType || p.kind === fileType),
  );
  return (
    <div className="app">
      <input
        ref={filesInput}
        aria-label="Import picture files"
        hidden
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          if (e.target.files) importFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={folderInput}
        aria-label="Import folder files"
        hidden
        type="file"
        multiple
        onChange={(e) => {
          if (e.target.files) importFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <header className="topbar">
        <div className="brand">
          <span>RawLab</span>
          <small>{appVersion ? `v${appVersion}` : "preview"}</small>
        </div>
        <nav aria-label="Workspace">
          <button
            className={library ? "tab selected" : "tab"}
             onClick={() => { setBatchView(false); setLibrary(true); }}
          >
            <Grid2X2 size={16} /> Library
          </button>
          <button
             className={!library && !batchView ? "tab selected" : "tab"}
            disabled={!photos.length}
            onClick={() => openPhoto(currentId)}
          >
            <SlidersHorizontal size={16} /> Edit
         </button>
          {!externalSession && (batchQueue?.snapshot || batchRecoveryError) && (
            <button className="tab" onClick={() => setBatchDialogOpen(true)}>Saved batch</button>
          )}
        </nav>
        <IconButton label="Preferences" onClick={() => showSettings(true)}>
          <Settings2 size={18} />
        </IconButton>
      </header>
      <div
         className={`workspace ${library ? "library-workspace" : batchView ? "batch-workspace" : "editor-workspace"}`}
      >
        {library ? (
          <>
            <aside className="import-rail" aria-label="Library imports">
              <IconButton
                label="Import Pictures"
                onClick={() => void choosePictures(false)}
              >
                <ImagePlus size={20} />
              </IconButton>
              <IconButton
                label="Import Folder"
                onClick={() => void choosePictures(true)}
              >
                <FolderOpen size={20} />
              </IconButton>
            </aside>
            <main
              className="library-panel"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                importFiles(e.dataTransfer.files);
              }}
            >
              <div className="library-header">
                <div>
                  <h1>Library</h1>
                  <p>
                    {photos.length} photograph{photos.length === 1 ? "" : "s"} ·
                    Preview collection
                  </p>
                </div>
                 <div className="library-actions" ref={filterPanel}>
                   <button
                    ref={filterButton}
                    className={`icon filter-toggle ${filtersActive ? "active" : ""}`}
                    aria-label="Filter photographs"
                    title="Filter photographs"
                    aria-expanded={filtersOpen}
                    aria-controls="library-filters"
                    onClick={() => setFiltersOpen(!filtersOpen)}
                  >
                    <SlidersHorizontal size={19} />
                    {filtersActive && <span className="filter-dot" />}
                  </button>
                  {filtersOpen && (
                    <div
                      className="filter-popover"
                      id="library-filters"
                      role="region"
                      aria-label="Photograph filters"
                    >
                      <strong>Filters</strong>
                      <label>
                        Filename
                        <input
                          autoFocus
                          aria-label="Filter filename"
                          placeholder="Contains…"
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                        />
                      </label>
                      <label>
                        Minimum rating
                        <select
                          aria-label="Minimum rating"
                          value={minimumRating}
                          onChange={(e) => setMinimumRating(+e.target.value)}
                        >
                          <option value={0}>Any rating</option>
                          {[1, 2, 3, 4, 5].map((n) => (
                            <option key={n} value={n}>
                              {n} star{n === 1 ? "" : "s"} or more
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        File type
                        <select
                          aria-label="File type"
                          value={fileType}
                          onChange={(e) => setFileType(e.target.value)}
                        >
                          <option value="">All types</option>
                          <option value="jpeg">JPEG</option>
                          <option value="png">PNG</option>
                          <option value="webp">WebP</option>
                          {photos.some((p) => p.kind === "demo") && <option value="demo">Demo illustration</option>}
                          <option value="raw">RAW</option>
                        </select>
                      </label>
                      <label>
                        Color label
                        <select aria-label="Color label" value={labelFilter} onChange={(e) => setLabelFilter(e.target.value)}>
                          <option value="">Any label</option>
                          {["red", "yellow", "green", "blue", "purple"].map((label) => <option key={label} value={label}>{label}</option>)}
                        </select>
                      </label>
                      <button
                        className="subtle wide"
                        onClick={() => {
                          setSearch("");
                           setMinimumRating(0);
                           setFileType("");
                           setLabelFilter("");
                         }}
                      >
                        Reset filters
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {false && batchRecoveryError && (
                <section className="batch-queue" aria-label="Batch recovery error">
                  <div className="batch-summary">
                    <div><strong>Batch recovery needs attention</strong><span>{batchRecoveryError}</span></div>
                    <button className="button" onClick={() => void discardBrokenBatch()}>Discard recovery</button>
                  </div>
                </section>
              )}
              {false && batchQueue?.snapshot && batchQueue!.jobs.length > 0 && (
                <section className="batch-queue" aria-label="Batch queue">
                  <div className="batch-summary">
                    <div><strong>Batch queue</strong><span>{batchQueue!.completed}/{batchQueue!.jobs.length} complete</span>{batchBusy && <span>{progress}</span>}</div>
                    <div className="batch-actions">
                      {batchQueue!.remaining > 0 && !batchBusy && <button className="button" onClick={() => void continueBatch(false)}>Resume</button>}
                      {batchQueue!.jobs.some((job) => job.state === 3 || job.state === 4) && !batchBusy
                        && <button className="button" onClick={() => void continueBatch(true)}>Retry failed</button>}
                      {batchQueue!.remaining > 0 && <button className="button secondary" onClick={() => void stopBatch()}>{batchBusy ? "Cancel running" : "Cancel queue"}</button>}
                    </div>
                  </div>
                  <div className="batch-jobs">
                    {batchQueue!.jobs.map((job) => (
                      <div className="batch-job" key={`${job.source}:${job.output}`}>
                        <span className={`batch-state state-${job.state}`}>{["Pending","Running","Completed","Failed","Cancelled"][job.state]}</span>
                        <span title={job.source}>{job.source.split(/[\\/]/).pop()}</span>
                        <span className="batch-output" title={job.output}>{job.output.split(/[\\/]/).pop()}</span>
                        {job.message && <span className="batch-error">{job.message}</span>}
                      </div>
                    ))}
                  </div>
                </section>
              )}
              <div className="library-grid">
                {visiblePhotos.map((p) => (
                  <button
                    key={p.id}
                    className={`photo-card ${selection.includes(p.id) ? "selected" : ""}`}
                    aria-label={`Select ${p.name}`}
                    aria-pressed={selection.includes(p.id)}
                     onClick={(e) => pick(p.id, e)}
                    onDoubleClick={() => openPhoto(p.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (!selection.includes(p.id)) {
                        selectionAnchor.current = p.id;
                        setSelection([p.id]);
                      }
                      setContextMenu({ x: e.clientX, y: e.clientY, id: p.id });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        openPhoto(p.id);
                      }
                    }}
                  >
                    <img src={p.url} alt="" loading="lazy" />
                    <span className="card-name">{p.name}</span>
                    {(p.labels?.length || p.rating > 0) ? <span className="thumb-metadata">{p.rating ? `${"*".repeat(p.rating)} ` : ""}{(p.labels ?? []).join(" / ")}</span> : null}
                    {p.error && (
                      <span className="card-error" title={p.error}>
                        Preview unavailable
                      </span>
                    )}
                    {selection.includes(p.id) && (
                      <i className="selection-check">
                        <Check size={14} />
                      </i>
                    )}
                  </button>
                ))}
                {!visiblePhotos.length && (
                  <p className="empty-state">
                    {photos.length ? "No photographs match this filter." : "Import pictures or a folder to begin."}
                  </p>
                )}
              </div>
              <div className="library-footer">
                <span>
                  {selection.length} selected{" "}
                  <span className="muted">
                    · Double-click to edit · Delete or right-click to remove
                  </span>
                </span>
              </div>
            </main>
          </>
        ) : batchView ? (
          <section className="batch-panel" role="region" aria-label="Batch queue">
            <div className="batch-view-header">
              <div><h1>Batch queue</h1><p>Recoverable exports and processing jobs</p></div>
              <div className="batch-actions">
                {batchQueue?.remaining && !batchBusy && <button className="button" onClick={() => void continueBatch(false)}>Resume</button>}
                {batchQueue?.jobs.some((job) => job.state === 3 || job.state === 4) && !batchBusy && <button className="button" onClick={() => void continueBatch(true)}>Retry failed</button>}
                {batchQueue?.remaining ? <button className="button secondary" onClick={() => void stopBatch()}>{batchBusy ? "Cancel running" : "Cancel queue"}</button> : null}
                {batchQueue?.snapshot && !batchBusy && <button className="button secondary" onClick={() => void discardBrokenBatch()}>Clear queue</button>}
              </div>
            </div>
            {batchRecoveryError && <div className="batch-alert" role="region" aria-label="Batch recovery error"><strong>Recovery unavailable</strong><span>{batchRecoveryError}</span><button className="button" onClick={() => void discardBrokenBatch()}>Discard recovery</button></div>}
            {batchQueue && batchQueue.snapshot ? <>
              <div className="batch-progress" role="status"><strong>{batchQueue.completed}/{batchQueue.jobs.length} complete</strong>{batchBusy && <span>{progress}</span>}</div>
              <div className="batch-jobs batch-jobs-large">{batchQueue.jobs.map((job) => <div className="batch-job" key={`${job.source}:${job.output}`}>
                <span className={`batch-state state-${job.state}`}>{["Pending","Running","Completed","Failed","Cancelled"][job.state]}</span><span title={job.source}>{job.source.split(/[\\/]/).pop()}</span><span className="batch-output" title={job.output}>{job.output.split(/[\\/]/).pop()}</span>{job.message && <span className="batch-error">{job.message}</span>}
              </div>)}</div>
            </> : !batchRecoveryError && <div className="batch-empty"><Layers size={28}/><strong>No saved batch queue</strong><span>Select photographs in the Library and choose Batch export.</span></div>}
          </section>
        ) : (
          <>
            <main className="main">
              <div className="canvas-toolbar">
                <div className="breadcrumb">
                  <IconButton
                    label="Back to library"
                    onClick={() => setLibrary(true)}
                  >
                    <ArrowLeft size={17} />
                  </IconButton>
                  <span>{photo.name}</span>
                </div>
                <div className="tools">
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
              </div>
              <div
                  className={`canvas ${zoom > 1 || pixelZoom ? "can-pan" : ""} ${panning ? "panning" : ""} ${editingMask && active.id !== 0 ? "mask-pointing" : ""}`}
                 ref={canvas}
                 onPointerDown={(e) => {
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
                }}
                onPointerMove={(e) => {
                  const start = panStart.current;
                  if (start)
                    applyPanVisual(boundPan(
                      start.originX + e.clientX - start.x,
                      start.originY + e.clientY - start.y,
                    ));
                }}
                onPointerUp={(e) => {
                  finishPan();
                  if (e.currentTarget.hasPointerCapture(e.pointerId))
                    e.currentTarget.releasePointerCapture(e.pointerId);
                }}
                onPointerCancel={finishPan}
                onLostPointerCapture={finishPan}
              >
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
                  onPointerCancel={() => {
                    mark.current = null;
                    maskGuides.current?.move([0, 0], null);
                    maskGuides.current?.hide();
                    maskRect.current = null;
                    maskOverlay.current?.draw(null);
                  }}
                  onLostPointerCapture={() => {
                    if (!mark.current) return;
                    mark.current = null;
                    maskGuides.current?.move([0, 0], null);
                    maskGuides.current?.hide();
                    maskRect.current = null;
                    maskOverlay.current?.draw(null);
                  }}
                  style={{
                    "--comparison-split": `${split}%`,
                    backgroundColor: residual ? "#808080" : undefined,
                    width: frameWidth,
                    height: frameHeight,
                  } as React.CSSProperties}
                >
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
                          dragging.current = false;
                          flushDividerVisual();
                          setSplit(dividerValue.current);
                          dividerRect.current = null;
                          e.currentTarget.releasePointerCapture(e.pointerId);
                        }}
                        onPointerCancel={() => {
                          dragging.current = false;
                          flushDividerVisual();
                          setSplit(dividerValue.current);
                          dividerRect.current = null;
                        }}
                        onLostPointerCapture={() => {
                          dragging.current = false;
                          flushDividerVisual();
                          setSplit(dividerValue.current);
                          dividerRect.current = null;
                        }}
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
                    </>
                  )}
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
                {(processing || rawBusy || rawError) && (
                  <div className="raw-progress" role="status">
                    {processing
                      ? progress
                      : rawBusy
                        ? `Rendering ${quality ? "High Quality" : "Fast"} RAW preview…`
                         : rawError}
                    {!processing && !rawBusy && rawError && <IconButton label="Dismiss preview error"
                      onClick={() => setRawError("")}><X size={14} /></IconButton>}
                    {processing && (
                      <button
                        className="subtle"
                        onClick={() => {
                          preparationCancelled.current = true;
                          setProgress("Cancelling at the next checkpoint…");
                          if (editorOperation.current === "preparing") return;
                          void cancelProcessing(editorOperation.current).catch((error) =>
                            setNotice(String(error)),
                          );
                        }}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                )}
                {pendingChanges && !processing && (
                    <div className="update-pill">
                      <span className="pending-dot" />
                      {updatingPreview ? "Updating preview…" : <>
                        Changes pending
                        <button onClick={() => void updateProcessing()}>
                          <RotateCcw size={13} /> Update
                        </button>
                      </>}
                    </div>
                  )}
              </div>
              <div className="photo-info">
                {photo.metadata ? (
                  <span
                    title={[
                      photo.metadata.make,
                      photo.metadata.model,
                      photo.metadata.lens,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  >
                    {photo.metadata.make} {photo.metadata.model} ·{" "}
                    {photo.metadata.rawWidth} × {photo.metadata.rawHeight}
                    {photo.metadata.iso != null &&
                      ` · ISO ${photo.metadata.iso}`}
                    {photo.metadata.aperture != null &&
                      ` · f/${photo.metadata.aperture.toFixed(1)}`}
                    {photo.metadata.exposureBiasEv != null &&
                      ` · ${photo.metadata.exposureBiasEv > 0 ? "+" : ""}${photo.metadata.exposureBiasEv.toFixed(1)} EV`}
                    {photo.metadata.exposureSeconds != null &&
                      photo.metadata.exposureSeconds > 0 &&
                      ` · ${photo.metadata.exposureSeconds < 1 ? `1/${Math.round(1 / photo.metadata.exposureSeconds)}` : photo.metadata.exposureSeconds.toFixed(1)} s`}
                    {photo.metadata.focalLengthMm != null &&
                      ` · ${Math.round(photo.metadata.focalLengthMm)} mm`}
                  </span>
                ) : (
                   <span>Preview only</span>
                )}
                <div className="photo-info-controls">
                  {photo.rawPath && (
                    <IconButton
                      label="Refresh RAW preview"
                      onClick={() => setRawRefresh((n) => n + 1)}
                    >
                      <RotateCcw size={14} />
                    </IconButton>
                  )}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={quality}
                    className={`quality-toggle ${quality ? "on" : ""}`}
                    onClick={() => setQuality((enabled) => !enabled)}
                  >
                    <span className="quality-track"><span /></span>
                    <span>High Quality</span>
                  </button>
                  <div className="rating" aria-label="Rating">
                    {Array.from({ length: 5 }, (_, i) => (
                      <button
                        key={i}
                        aria-label={`Rate ${i + 1} stars`}
                        onClick={() =>
                          patchPhoto({
                            rating: i + 1 === photo.rating ? 0 : i + 1,
                          })
                        }
                      >
                        <Star
                          size={14}
                          fill={i < photo.rating ? "currentColor" : "none"}
                        />
                      </button>
                    ))}
                  </div>
                  <div className="color-labels" aria-label="Color labels">
                    {(["red", "yellow", "green", "blue", "purple"] as const).map((label) => {
                      const active = (photo.labels ?? []).includes(label);
                      return (
                        <button
                          key={label}
                          type="button"
                          className={`color-label color-label-${label} ${active ? "active" : ""}`}
                          aria-label={`${active ? "Remove" : "Add"} ${label} color label`}
                          aria-pressed={active}
                          onClick={() => patchPhoto({ labels: active ? (photo.labels ?? []).filter((item) => item !== label) : [...(photo.labels ?? []), label] })}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="filmstrip">
                {photos.map((p) => (
                  <button
                    key={p.id}
                   className={`thumb ${photo.id === p.id ? "selected" : ""}`}
                    aria-label={`Edit ${p.name}`}
                    aria-current={photo.id === p.id ? "true" : undefined}
                    aria-description={selection.includes(p.id) ? "Selected for export" : undefined}
                    onClick={() => openPhoto(p.id)}
                  >
                    <img src={p.url} alt="" />
                    <span>{p.name}</span>
                    {selection.includes(p.id) && <i className="filmstrip-selection-check" aria-label="Selected for export"><Check size={12} /></i>}
                  </button>
                ))}
              </div>
            </main>
            <aside className="edit-panel" aria-label="Adjustments">
              <div className="edit-heading">
                <h2>Adjustments</h2>
                <div className="adjustment-actions" ref={presetPanel}>
                  <button
                    ref={presetButton}
                    className={`icon ${presetsOpen ? "active" : ""}`}
                    aria-label="Presets"
                    title="Presets"
                    aria-expanded={presetsOpen}
                    aria-controls="preset-popover"
                    onClick={() => setPresetsOpen(!presetsOpen)}
                  >
                    <Star size={17} />
                  </button>
                  {presetsOpen && (
                    <div
                      className="preset-popover"
                      id="preset-popover"
                      role="region"
                      aria-label="Saved presets"
                    >
                      <strong>Presets</strong>
                      <div className="preset-list">
                        {presets.length ? (
                          presets.map((p) => (
                            <button
                              className={`preset-choice ${photo.preset === p.name ? "selected" : ""}`}
                              key={p.name}
                              aria-pressed={photo.preset === p.name}
                              onClick={() => {
                                const apply = (recipe: { layers: unknown[]; highlights?: boolean; sharpenModelId?: string; depthMaps?: Record<string, DepthMap> } | null) => {
                                  const source = recipe && Array.isArray(recipe.layers) ? recipe : p;
                                  patchPhoto({
                                    layers: source.layers.map((layer, index) => {
                                      const storedLayer = layer as Partial<Layer>;
                                      return { ...initialLayer(), id: index, ...storedLayer, marks: Array.isArray(storedLayer.marks) ? storedLayer.marks : [], points: Array.isArray(storedLayer.points) ? storedLayer.points : [] };
                                    }),
                                     highlights: source.highlights !== false,
                                     sharpenModelId: source.sharpenModelId,
                                     depthMaps: source.depthMaps,
                                     preset: p.name,
                                     dirty: true,
                                   });
                                  setLayerId(0);
                                  setEditingMask(false);
                                  setPresetsOpen(false);
                                };
                                if (isDesktop()) void loadPreset(p.name, photo.previewWidth ?? 1024, photo.previewHeight ?? 1024).then((result) => apply(result.recipe)).catch(() => apply(null));
                                else apply(p);
                              }}
                            >
                              <span>{p.name}</span>
                              {photo.preset === p.name && <Check size={14} />}
                            </button>
                          ))
                        ) : (
                          <p className="hint">No saved presets yet.</p>
                        )}
                      </div>
                      <button
                        className="subtle wide"
                        onClick={() => {
                          setPresetName(photo.preset);
                          setPresetsOpen(false);
                          setSavingPreset(true);
                        }}
                      >
                        Save current settings…
                      </button>
                      <button
                        className="subtle wide"
                        disabled={!photo.preset}
                        onClick={() => {
                          const name = photo.preset;
                          setPresets((ps) => ps.filter((p) => p.name !== name));
                           if (isDesktop()) persistence.current!.schedule(`preset:${name}`, 0, () => deletePreset(name));
                          setPhotos((ps) =>
                            ps.map((p) =>
                              p.preset === name ? { ...p, preset: "" } : p,
                            ),
                          );
                          setNotice(
                            `Preset “${name}” deleted. Image settings kept.`,
                          );
                        }}
                      >
                        <Trash2 size={14} /> Delete selected preset
                      </button>
                    </div>
                  )}
                  <IconButton
                    label="Reset settings"
                    onClick={() => {
                      patchPhoto({
                        layers: [initialLayer()],
                        dirty: false,
                        highlights: true,
                        chromaticAberration: false,
                        lensCorrection: false,
                        preset: "",
                      });
                      setLayerId(0);
                    }}
                  >
                    <RotateCcw size={17} />
                  </IconButton>
                </div>
              </div>
              <div className="edit-scroll">
                <fieldset className="edit-lock" disabled={editLocked}>
                <Section title="Layers" icon={<Layers size={16} />}>
                  <div className="layer-list">
                    {photo.layers.map((layer) => (
                      <div
                        key={layer.id}
                        className={`layer ${active.id === layer.id ? "selected" : ""}`}
                      >
                        <button
                          className="layer-select"
                          onClick={() => { setLayerId(layer.id); setEditingMask(false); }}
                        >
                          <Aperture size={17} />
                          <span>
                            {layer.name}
                            <small>
                              {layer.id === 0
                                ? "Entire photograph"
                                : "Local adjustment"}
                            </small>
                          </span>
                        </button>
                        <IconButton
                          label={
                            layer.enabled
                              ? `Disable ${layer.name}`
                              : `Enable ${layer.name}`
                          }
                          onClick={() =>
                            patchPhoto({
                              layers: photo.layers.map((l) =>
                                l.id === layer.id
                                  ? { ...l, enabled: !l.enabled }
                                  : l,
                              ),
                              dirty: true,
                            })
                          }
                        >
                          {layer.enabled ? (
                            <Eye size={16} />
                          ) : (
                            <EyeOff size={16} />
                          )}
                        </IconButton>
                      </div>
                    ))}
                  </div>
                  <div className="layer-actions">
                    <button
                      className="subtle"
                      onClick={() => {
                        const id = nextLayer.current++;
                        patchPhoto({
                          layers: [
                            ...photo.layers,
                            { ...initialLayer(), id, name: `Mask ${id}` },
                          ],
                          dirty: true,
                        });
                        setLayerId(id);
                        setEditingMask(true);
                      }}
                    >
                      <Plus size={14} /> Add mask
                    </button>
                    <button
                      className="subtle"
                      disabled={active.id === 0}
                      onClick={() => { setEditingMask(true); if (active.depth) setMaskTool("Depth"); }}
                    >
                      <Sparkles size={14} /> Edit Mask
                    </button>
                    <button
                      className="icon"
                      aria-label="Delete selected mask"
                      title="Delete selected mask"
                      disabled={active.id === 0}
                      onClick={() => {
                        patchPhoto({
                          layers: photo.layers.filter(
                            (l) => l.id !== active.id,
                          ),
                          dirty: true,
                        });
                        setLayerId(0);
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </Section>
                {editingMask && active.id !== 0 && (
                  <section
                    className="mask-edit-panel"
                    aria-label="Mask editing"
                  >
                    <div className="mask-edit-heading">
                      <strong>Editing {active.name}</strong>
                      <button
                        className="subtle"
                        onClick={() => setEditingMask(false)}
                      >
                        <Check size={14} /> Done
                      </button>
                    </div>
                    <div
                      className="mask-tools segmented"
                      role="group"
                      aria-label="Mask tools"
                    >
                      {["AI", "Depth", "Brush", "Erase", "Gradient", "Ellipse"].map(
                        (tool) => (
                          <button
                            className={maskTool === tool ? "chosen" : ""}
                            aria-pressed={maskTool === tool}
                            key={tool}
                            disabled={processing}
                            onClick={() => {
                              setMaskTool(tool);
                              if (tool === "Depth") { void addDepthMask(); return; }
                              setNotice(
                                "Draw on the image. Hold Space to pan; Shift-click adds a negative point.",
                              );
                            }}
                          >
                            {tool === "AI" ? "Point" : tool}
                          </button>
                        ),
                      )}
                    </div>
                    {(maskTool === "Brush" || maskTool === "Erase") && <label className="brush-size">
                      <span>Size <output>{brushSize.toFixed(1)}%</output></span>
                      <input type="range" aria-label="Brush size" min="0.2" max="50" step="0.2"
                        value={brushSize} onChange={(event) => setBrushSizes((sizes) => ({ ...sizes, [brushKind]: +event.target.value }))} />
                    </label>}
                    {maskTool === "Depth" ? active.depth ? <DepthRangeControls
                      key={`${photo.id}:${active.id}`} value={depthDraft ?? active.depth.range}
                      preview={setDepthDraft} disabled={processing}
                      commit={range => {
                        if (active.depth && range.some((v, i) => v !== active.depth!.range[i]))
                          change({ depth: { ...active.depth, range } });
                      }} /> : !processing && <button className="subtle" onClick={() => void addDepthMask()}>Create depth mask</button> : <>{!active.depth && <Slider
                      label="Feather"
                      adjusting={setAdjusting}
                      value={active.feather}
                      change={(feather) => change({ feather })}
                    />}
                    <Slider
                      label="Blur"
                      adjusting={setAdjusting}
                      value={active.blur}
                      change={(blur) => change({ blur })}
                    /></>}
                    {maskTool === "Depth" && depthError?.key === `${photo.id}:${active.id}` && (
                      <div className="field-error dismissible-error" role="alert" aria-label="Depth mask error">
                        <span>{depthError.message}</span>
                        <IconButton label="Dismiss depth error" onClick={() => setDepthError(null)}><X size={14} /></IconButton>
                      </div>
                    )}
                    <button type="button" role="switch" aria-checked={active.inverted}
                      className={`quality-toggle ${active.inverted ? "on" : ""}`}
                      onClick={() => change({ inverted: !active.inverted })}>
                      <span className="quality-track"><span /></span><span>Invert mask</span>
                    </button>
                    <button type="button" role="switch" aria-checked={active.showMask}
                      className={`quality-toggle ${active.showMask ? "on" : ""}`}
                      onClick={() => change({ showMask: !active.showMask })}>
                      <span className="quality-track"><span /></span><span>Show mask</span>
                    </button>
                    <div className="mask-history" role="group" aria-label="Mask history">
                      <button className="subtle" disabled={processing || !history.current.get(photo.id)?.undo.length}
                        onClick={() => restoreHistory()}>Undo</button>
                      <button className="subtle" disabled={processing || !history.current.get(photo.id)?.redo.length}
                        onClick={() => restoreHistory(true)}>Redo</button>
                      <button className="subtle" disabled={processing || (!active.marks.length && !active.points.length && !active.aiMask && !active.depth)}
                        onClick={() => { samRequest.current++; setDepthDraft(undefined); change({ marks: [], points: [], aiMask: undefined, depth: undefined }); }}>
                        Clear mask
                      </button>
                    </div>
                  </section>
                )}
                <Section title="Denoise" icon={<SlidersHorizontal size={16} />}>
                  <label className="field-label">Denoise model</label>
                  <select
                    aria-label="Denoise model"
                    value={active.modelId || (isDesktop() ? defaultDenoiseModel.id : "demo")}
                    onChange={(e) => change({ modelId: e.target.value })}
                  >
                    {isDesktop() ? (
                      <>
                        <option value={defaultDenoiseModel.id}>
                          {defaultDenoiseModel.name}{defaultDenoiseAvailable ? "" : " (download on Update or Export)"}
                        </option>
                        {active.modelId && active.modelId !== defaultDenoiseModel.id && !catalog.denoise.some((m) => m.id === active.modelId) && (
                          <option value={active.modelId}>{active.modelId} (missing)</option>
                        )}
                        {catalog.denoise.filter((m) => m.id !== defaultDenoiseModel.id).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                            {m.available ? "" : " (missing)"}
                          </option>
                        ))}
                      </>
                    ) : (
                      <option value="demo">RawNIND · Bayer</option>
                    )}
                  </select>
                  <Slider
                    label="Blend with denoised"
                    adjusting={setAdjusting}
                    value={active.blend}
                    change={(blend) => change({ blend })}
                  />
                  <select aria-label="Blend mode" value={active.blendMode ?? "original"}
                    onChange={(event) => change({ blendMode: event.target.value as "original" | "smart" })}>
                    <option value="original">Original blend</option>
                    <option value="smart">Smart blend</option>
                  </select>
                  <div className="field-label">Preserve highlights</div>
                  <div
                    className="segmented"
                    role="group"
                    aria-label="Preserve highlights"
                  >
                    {[false, true].map((enabled) => (
                      <button
                        key={String(enabled)}
                        aria-pressed={photo.highlights === enabled}
                        className={photo.highlights === enabled ? "chosen" : ""}
                        onClick={() =>
                          patchPhoto({ highlights: enabled, dirty: true })
                        }
                      >
                        {enabled ? "On" : "Off"}
                      </button>
                    ))}
                  </div>
                </Section>
                <Section title="Sharpen" icon={<Sparkles size={16} />}>
                  <fieldset className="output-dependent">
                  {exportKind === "cfa" && <p className="hint">AI sharpening requires Linear RGB output.</p>}
                  {isDesktop() && active.sharpen === "AI" && exportKind === "linear-rgb" && (
                    <select
                      aria-label="AI sharpening model"
                      value={photo.sharpenModelId ?? defaultSharpenModelId}
                      onChange={(e) => {
                        patchPhoto({ sharpenModelId: e.target.value, dirty: true });
                      }}
                    >
                      <option value="">Select model</option>
                      {catalog.sharpen.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                          {m.available ? "" : " (missing)"}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="field-label">Mode</div>
                  <div
                    className="segmented"
                    role="group"
                    aria-label="Sharpening mode"
                  >
                    {["Off", "Normal", "AI"].map((mode) => (
                      <button
                        key={mode}
                        disabled={mode === "AI" && exportKind === "cfa"}
                        aria-pressed={active.sharpen === mode}
                        className={active.sharpen === mode ? "chosen" : ""}
                        onClick={() => change({ sharpen: mode })}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                  <Slider
                    label="Strength"
                    adjusting={setAdjusting}
                    value={active.strength}
                    disabled={active.sharpen === "Off" || (active.sharpen === "AI" && exportKind === "cfa")}
                    change={(strength) => change({ strength })}
                  />
                  </fieldset>
                </Section>
                <Section title="Optics" icon={<Aperture size={16} />}>
                  <fieldset className="output-dependent" disabled={exportKind === "cfa"}>
                    {exportKind === "cfa" && <p className="hint">Available with Linear RGB output.</p>}
                    {([
                      ["Chromatic aberration", "chromaticAberration"],
                      ["Lens correction", "lensCorrection"],
                    ] as const).map(([label, key]) => {
                      const available = !isDesktop() || (key === "chromaticAberration"
                        ? photo.metadata?.optics?.chromaticAberrationAvailable
                        : photo.metadata?.optics?.lensCorrectionAvailable) === true;
                      return <div className="optics-control" key={key}>
                      <div className="field-label">{label}</div>
                      <div className="segmented" role="group" aria-label={label}>
                        {[false, true].map((enabled) => <button key={String(enabled)}
                          disabled={enabled && !available}
                          aria-pressed={photo[key] === enabled}
                          className={photo[key] === enabled ? "chosen" : ""}
                          onClick={() => changeOptics(key, enabled)}>
                          {enabled ? "On" : "Off"}
                        </button>)}
                      </div>
                    </div>})}
                    {isDesktop() && exportKind === "linear-rgb" &&
                      <p className="hint optics-status">{photo.metadata?.optics?.message ?? "Checking lens profile..."}</p>}
                  </fieldset>
                </Section>
                </fieldset>
              </div>
              <div className="export-footer">
                <div className="export-format">
                  <span>Export format</span>
                  <div className="segmented" role="group" aria-label="Export format">
                    <button
                      className={exportKind === "cfa" ? "chosen" : ""}
                      aria-pressed={exportKind === "cfa"}
                      disabled={processing}
                      onClick={() => changeExportKind("cfa")}
                    >Raw</button>
                    <button
                      className={exportKind === "linear-rgb" ? "chosen" : ""}
                      aria-pressed={exportKind === "linear-rgb"}
                      disabled={processing}
                      onClick={() => changeExportKind("linear-rgb")}
                    >Linear RGB</button>
                  </div>
                </div>
                <button
                  className="primary wide"
                  disabled={processing || rawBusy || batchBusy}
                  onClick={() => externalSession ? void updateProcessing(true, exportKind) : selectedRawCount > 1 ? void exportSelectedBatch() : void updateProcessing(true, exportKind)}
                >
                  <ArrowDownToLine size={16} /> {externalSession?.mode === "batch" ? `Export batch to Darktable (${externalSession.sources.length})` : externalSession ? "Export and return to Darktable" : selectedRawCount > 1 ? `Export selected (${selectedRawCount})` : "Export DNG"}
                </button>
              </div>
            </aside>
          </>
        )}
      </div>
      {batchDialogOpen && (batchBusy || batchQueue || batchRecoveryError) && (
        <div className="modal-backdrop" role="presentation">
          <section className="export-dialog" role="dialog" aria-modal="true" aria-labelledby="export-dialog-title">
            <div className="export-dialog-header">
              <div><h2 id="export-dialog-title">Batch export</h2><p>{batchBusy ? progress || "Preparing export…" : `${batchQueue?.completed ?? 0} complete`}</p></div>
              <button className="subtle" onClick={() => void closeBatchDialog()}>{batchBusy ? "Cancel" : "Close"}</button>
            </div>
            <div className="export-dialog-jobs">
              {batchRecoveryError && <p role="alert">{batchRecoveryError}</p>}
              {batchQueue?.jobs.map((job) => <div className="export-dialog-job" key={`${job.source}:${job.output}`}>
                <span className={`batch-state state-${job.state}`}>{["Pending","Running","Completed","Failed","Cancelled"][job.state]}</span>
                <span>{job.source.split(/[\\/]/).pop()}</span>
                {job.message && <small>{job.message}</small>}
              </div>)}
            </div>
            {!batchBusy && <div className="dialog-actions">
              {!batchRecoveryError && !!batchQueue?.remaining && <button className="button" onClick={() => void continueBatch(true)}>Retry unfinished</button>}
              <button className="button secondary" onClick={() => void discardBrokenBatch()}>Discard recovery</button>
            </div>}
          </section>
        </div>
      )}
      <footer className="status" aria-live="polite">
        <span className="status-message" title={recipeError?.id === photo.id ? recipeError.message : notice}>
          {recipeError?.id === photo.id ? recipeError.message : notice}
        </span>
        {recipeError?.id === photo.id && <button className="subtle"
          onClick={() => void restorePhotoRecipe(photo)}>Retry restore</button>}
        {(notice || recipeError?.id === photo.id) && <IconButton label="Dismiss notification"
          onClick={() => { setNotice(""); setRecipeError((error) => error?.id === photo.id ? null : error); }}>
          <X size={14} />
        </IconButton>}
        {failedPersistenceKey && <button className="subtle" onClick={() => {
          setNotice("Retrying save...");
          void persistence.current?.retry(failedPersistenceKey).then(async (saved) => {
            if (saved) {
              setFailedPersistenceKey(persistence.current?.failedKeys()[0] ?? "");
              if (pendingExternalExit.current !== undefined) await finishSavedExternal(pendingExternalExit.current);
            }
          }).catch((error) => setNotice(String(error)));
        }}>Retry save</button>}
        <span className={`status-state ${pendingChanges ? "pending" : "ready"}`}>
          {progress || (updatingPreview ? "Updating preview…" : pendingChanges ? "Changes pending" : "Visual preview ready")}
        </span>
      </footer>
      {savingPreset && (
        <dialog
          ref={presetDialog}
          aria-labelledby="save-preset-title"
          className="modal-backdrop"
          onCancel={() => setSavingPreset(false)}
          onClick={() => setSavingPreset(false)}
        >
          <form
            className="modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              const name = presetName.trim();
              if (!name) return;
              const preset = {
                sharpenModelId: photo.sharpenModelId ?? defaultSharpenModelId,
                name,
                layers: photo.layers.map((l) => ({ ...l })),
                depthMaps: photo.depthMaps,
                highlights: photo.highlights,
              };
              setPresets((ps) =>
                ps.some((p) => p.name === name)
                  ? ps.map((p) => (p.name === name ? preset : p))
                  : [...ps, preset],
              );
               if (isDesktop()) {
                 const snapshot = recipeFor({ ...photo, preset: name });
                 const width = photo.previewWidth ?? 1024;
                 const height = photo.previewHeight ?? 1024;
                 persistence.current!.schedule(`preset:${name}`, 0, () => savePreset(name, snapshot, width, height));
               }
              patchPhoto({ preset: name });
              setSavingPreset(false);
              setNotice(`Preset “${name}” saved${isDesktop() ? " to RawLab" : " for this session"}.`);
            }}
          >
            <h2 id="save-preset-title">Save preset</h2>
            <label className="preset-name-label">
              Preset name
              <input
                autoFocus
                aria-label="Preset name"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
              />
            </label>
            {presets.some((p) => p.name === presetName.trim()) && (
              <p>This will replace the existing preset.</p>
            )}
            <div className="dialog-actions">
              <button
                type="button"
                className="subtle"
                onClick={() => setSavingPreset(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="primary"
                disabled={!presetName.trim()}
              >
                Save
              </button>
            </div>
          </form>
        </dialog>
      )}
      {settings && (
        <dialog
          ref={dialog}
           aria-labelledby="settings-title"
          className="modal-backdrop"
          onCancel={() => showSettings(false)}
          onClick={() => showSettings(false)}
        >
          <section className="modal settings-modal" onClick={(e) => e.stopPropagation()}>
             {isDesktop() ? (
               <ModelManager refreshEditorModels={refreshEditorModels} />
             ) : (
               <>
                 <Aperture size={30} />
                  <h2 id="settings-title">Desktop model settings</h2>
                 <p>
                   Model management is available in the Linux desktop build.
                   Browser mode displays JPEG, PNG and WebP previews only.
                 </p>
               </>
             )}
             <div className="preferences-footer">
               <button className="subtle" onClick={() => showSettings(false)}>Close</button>
             </div>
          </section>
        </dialog>
      )}
      {contextMenu && (
        <div
          className="context-menu"
          role="menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            role="menuitem"
            onClick={() => void removePhotos(selection.includes(contextMenu.id) ? selection : [contextMenu.id])}
          >
            <Trash2 size={14} /> Remove from library
          </button>
        </div>
      )}
    </div>
  );
}
function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <details className="section" open>
      <summary>
        {icon}
        <span>{title}</span>
        <ChevronDown size={14} />
      </summary>
      <div className="section-content">{children}</div>
    </details>
  );
}
function Slider({
  label,
  value,
  change,
  adjusting,
  disabled = false,
}: {
  label: string;
  value: number;
  change: (value: number) => void;
  adjusting: (active: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className={`slider-field ${disabled ? "disabled" : ""}`}>
      <span>
        {label}
        <output>{Math.round(value)}%</output>
      </span>
      <input
        type="range"
        aria-label={label}
        min="0"
        max="100"
        value={value}
        disabled={disabled}
        onPointerDown={(event) => { if (event.button === 0) adjusting(true); }}
        onLostPointerCapture={() => adjusting(false)}
        onBlur={() => adjusting(false)}
        onKeyDown={(event) => {
          if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key))
            adjusting(true);
          else if (event.key === "Escape") adjusting(false);
        }}
        onKeyUp={() => adjusting(false)}
        onChange={(e) => change(+e.target.value)}
      />
    </label>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
