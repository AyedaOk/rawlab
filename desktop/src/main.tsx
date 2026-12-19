import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Aperture,
  ArrowDownToLine,
  ArrowLeft,
  Check,
  FolderOpen,
  Grid2X2,
  ImagePlus,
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
  type StoredRecipe,
  loadPreset,
  savePreset,
  deletePreset,
} from "./desktop";
import ModelManager from "./ModelManager";
import { automaticDenoiseModels, defaultDenoiseModel, useModels } from "./useModels";
import { useBatchExport } from "./useBatchExport";
import { useProcessing } from "./useProcessing";
import BatchDialog from "./BatchDialog";
import { useLibrary } from "./useLibrary";
import IconButton from "./IconButton";
import { useViewport } from "./useViewport";
import { initialLayer, restoreLayer, type Layer } from "./usePhotoPersistence";
import { Section, Slider } from "./AdjustmentControls";
import { useRecipeHistory } from "./useRecipeHistory";
import { useMaskEditor } from "./useMaskEditor";
import MaskControls from "./MaskControls";
import MaskFrame from "./MaskFrame";

function App() {
  const [quality, setQuality] = useState(false);
  const [exportKind, setExportKind] = useState<"cfa" | "linear-rgb">("cfa");
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState("");
  const {
    catalog, defaultDenoiseAvailable, defaultDenoiseModelId,
    defaultSharpenModelId, refreshModels, applyModelSettings, ensureDenoiseModels, previewModelKey,
  } = useModels();
  const reportModelDownload = (name: string) => setProgress(`Downloading ${name}…`);
  const [notice, setNotice] = useState(
    "Ready · Import pictures or a folder to begin",
  );

  const batch = useBatchExport({ ensureDenoiseModels, setNotice, setProgress, reportModelDownload, processing });
  const {
    photos, setPhotos, photo, currentId, library, setLibrary, externalSession, persistence,
    selection, selectedPhotos, pick, openPhoto, contextMenu, showContextMenu, removePhotos, applyPhotoMetadata,
    filesInput, folderInput, importFiles, choosePictures, visiblePhotos, filtersActive,
    search, setSearch, minimumRating, setMinimumRating, labelFilter, setLabelFilter, fileType, setFileType,
  } = useLibrary({
    setNotice, defaultDenoiseModelId, defaultSharpenModelId, exportKind, recoverBatch: batch.recover, restorePresets,
    resetEditor, clearHistory: (id) => history.clearHistory(id),
  });
  const {
    externalPendingExit,
    recipeFor, recipeKey, recipeLoaded, restorePhotoRecipe, restoreBatchRecipes,
    schedulePreset, recipeError, setRecipeError, failedPersistenceKey, retrySave,
  } = persistence;
  useLayoutEffect(() => {
    setPhotos(items => {
      let invalidated = false;
      const next = items.map(item => {
        const result = item.processed;
        if (!result || result.modelKey === previewModelKey(JSON.parse(result.inferenceKey ?? result.key))) return item;
        invalidated = true;
        return { ...item, processed: undefined, dirty: true };
      });
      return invalidated ? next : items;
    });
  }, [catalog, setPhotos, previewModelKey]);
  const [appVersion, setAppVersion] = useState("");
  useEffect(() => {
    if (!isDesktop()) return;
    getVersion().then(setAppVersion).catch(() => {});
  }, []);
  useEffect(() => {
    if (!isDesktop()) return;
    void refreshModels().catch((error) => setNotice(String(error)));
  }, []);
  async function restorePresets(names: string[]) {
    const shared: typeof presets = [];
    for (const name of names) {
      try {
        const loaded = await loadPreset(name);
        const recipe = loaded.recipe;
        if (recipe && Array.isArray(recipe.layers)) shared.push({ ...recipe, name, layers: recipe.layers.map(restoreLayer), highlights: recipe.highlights !== false });
      } catch {
        // Keep the remaining presets available if one legacy entry is invalid.
      }
    }
    setPresets(shared);
  }
  // Lock processing controls while a Darktable export runs or its failed save awaits retry,
  // so the exported DNG and the persisted recipe cannot diverge.
  const externalLock = !!externalSession && (processing || externalPendingExit);
  const [settings, showSettings] = useState(false);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [presets, setPresets] = useState<
    (Omit<StoredRecipe, "layers"> & {
      name: string;
      layers: Layer[];
    })[]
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
              layers: p.layers.map(restoreLayer),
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
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const presetPanel = useRef<HTMLFieldSetElement>(null);
  const presetRequest = useRef(0);
  const presetButton = useRef<HTMLButtonElement>(null);
  const filterPanel = useRef<HTMLDivElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const presetDialog = useRef<HTMLDialogElement>(null);
  const editLocked = externalLock || (isDesktop() && !!photo.rawPath && !recipeLoaded);
  const history = useRecipeHistory({ photo, setPhotos, library, processing, editLocked, persistence,
    onRestore: (layers) => masks.onRestore(layers) });
  const { patchPhoto } = history;
  const masks = useMaskEditor({ photo, currentId, library, processing, editLocked, persistence,
    patchPhoto, change, setProcessing, setProgress, setNotice, setRawError: (message) => setRawError(message) });
  const { active, editingMask, setLayerId, setEditingMask } = masks;
  const {
    preview, resetViewport, canvas, frame, frameStyle, imageRatio, zoom, pixelZoom, spacePan, panning,
    panHandlers, toolbar, images,
  } = useViewport({
    photo, currentId, setPhotos, library, processing, setProgress, recipeFor, recipeKey, exportKind,
    quality, ...masks.viewport,
  });
  const {
    rawView, rawBusy, rawError, setRawError, refreshRaw, canRecomposePreview,
    processedCurrent, pendingChanges, updatingPreview, setAdjusting,
  } = preview;
  const { updateProcessing, cancel, canExport } = useProcessing({
    photo, setPhotos, externalSession, persistence, batch, preview, ensureDenoiseModels, previewModelKey,
    exportKind, quality, setProcessing, setProgress, setNotice, reportModelDownload, showSettings, patchPhoto,
  });
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (settings) dialog.current?.showModal();
  }, [settings]);
  useEffect(() => {
    if (savingPreset) presetDialog.current?.showModal();
  }, [savingPreset]);
  useEffect(() => {
    presetRequest.current++;
    setPresetsOpen(false);
  }, [currentId, library, editLocked]);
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
  const selectedRawCount = selectedPhotos.length;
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
      void updateProcessing(false, exportKind, nextLayers);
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
  function resetEditor() {
    resetViewport();
    setLayerId(0);
    setFiltersOpen(false);
  }
  function exportSelectedBatch() {
    const sources = selectedPhotos.map((item) => item.rawPath!);
    return batch.start(sources, (isCancelled) => restoreBatchRecipes(selectedPhotos, isCancelled));
  }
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
             onClick={() => setLibrary(true)}
          >
            <Grid2X2 size={16} /> Library
          </button>
          <button
             className={!library ? "tab selected" : "tab"}
            disabled={!photos.length}
            onClick={() => openPhoto(currentId)}
          >
            <SlidersHorizontal size={16} /> Edit
         </button>
          {!externalSession && batch.hasSavedBatch && (
            <button className="tab" disabled={batch.blocked} onClick={batch.open}>Saved batch</button>
          )}
        </nav>
        <IconButton label="Preferences" onClick={() => showSettings(true)}>
          <Settings2 size={18} />
        </IconButton>
      </header>
      <div
         className={`workspace ${library ? "library-workspace" : "editor-workspace"}`}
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
              <div className="library-grid">
                {visiblePhotos.map((p) => (
                  <button
                    key={p.id}
                    className={`photo-card ${selection.has(p.id) ? "selected" : ""}`}
                    aria-label={`Select ${p.name}`}
                    aria-pressed={selection.has(p.id)}
                     onClick={(e) => pick(p.id, e)}
                    onDoubleClick={() => openPhoto(p.id)}
                    onContextMenu={(e) => showContextMenu(p.id, e)}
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
                    {selection.has(p.id) && (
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
                  {selection.size} selected{" "}
                  <span className="muted">
                    · Double-click to edit · Delete or right-click to remove
                  </span>
                </span>
              </div>
            </main>
          </>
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
                {toolbar}
              </div>
              <div
                className={`canvas ${zoom > 1 || pixelZoom ? "can-pan" : ""} ${panning ? "panning" : ""} ${editingMask && active.id !== 0 ? "mask-pointing" : ""}`}
                ref={canvas}
                {...panHandlers}
              >
                <MaskFrame {...masks.frame} frame={frame} frameStyle={frameStyle} pixelZoom={pixelZoom}
                  spacePan={spacePan} imageRatio={imageRatio} zoom={zoom} images={images} />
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
                        onClick={cancel}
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
                        <button disabled={editLocked} onClick={() => void updateProcessing()}>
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
                      onClick={refreshRaw}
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
                          applyPhotoMetadata({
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
                          onClick={() => applyPhotoMetadata({ labels: active ? (photo.labels ?? []).filter((item) => item !== label) : [...(photo.labels ?? []), label] })}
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
                    aria-description={selection.has(p.id) ? "Selected for export" : undefined}
                    onClick={() => openPhoto(p.id)}
                  >
                    <img src={p.url} alt="" />
                    <span>{p.name}</span>
                    {selection.has(p.id) && <i className="filmstrip-selection-check" aria-label="Selected for export"><Check size={12} /></i>}
                  </button>
                ))}
              </div>
            </main>
            <aside className="edit-panel" aria-label="Adjustments">
              <div className="edit-heading">
                <h2>Adjustments</h2>
                <fieldset className="adjustment-actions edit-lock" ref={presetPanel} disabled={editLocked}>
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
                                const request = ++presetRequest.current;
                                const revision = persistence.recipeRevision(photo.id);
                                const apply = (recipe: StoredRecipe | null) => {
                                  if (request !== presetRequest.current || revision !== persistence.recipeRevision(photo.id)) return;
                                  const source = recipe && Array.isArray(recipe.layers) ? recipe : p;
                                  patchPhoto({
                                    layers: source.layers.map(restoreLayer),
                                     highlights: source.highlights !== false,
                                     chromaticAberration: source.chromaticAberration === true,
                                     lensCorrection: source.lensCorrection === true,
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
                           if (isDesktop()) schedulePreset(name, () => deletePreset(name));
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
                </fieldset>
              </div>
              <div className="edit-scroll">
                <fieldset className="edit-lock" disabled={editLocked}>
                <MaskControls {...masks.controls} history={history} setAdjusting={setAdjusting} />
                <Section title="Denoise" icon={<SlidersHorizontal size={16} />}>
                  <label className="field-label">Denoise model</label>
                  <select
                    aria-label="Denoise model"
                    value={active.modelId || (isDesktop() ? defaultDenoiseModelId : "demo")}
                    onChange={(e) => change({ modelId: e.target.value })}
                  >
                    {isDesktop() ? (
                      <>
                        <option value={defaultDenoiseModel.id}>
                          {defaultDenoiseModel.name}{defaultDenoiseAvailable ? "" : " (download on Update or Export)"}
                        </option>
                        {active.modelId && active.modelId !== defaultDenoiseModel.id && !catalog.denoise.some((m) => m.id === active.modelId) && (
                          <option value={active.modelId} disabled>{active.modelId} (missing)</option>
                        )}
                        {catalog.denoise.filter((m) => m.id !== defaultDenoiseModel.id).map((m) => {
                          const onDemand = automaticDenoiseModels.some(model => model.id === m.id);
                          return <option key={m.id} value={m.id} disabled={!m.available && !onDemand}>
                            {m.name}
                            {m.available ? "" : onDemand ? " (download on Update or Export)" : " (missing)"}
                          </option>;
                        })}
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
                  <div className="segmented" role="group" aria-label="Blend mode">
                    {(["original", "smart"] as const).map((mode) => (
                      <button
                        key={mode}
                        className={active.blendMode === mode ? "chosen" : ""}
                        aria-pressed={active.blendMode === mode}
                        onClick={() => {
                          if (active.blendMode !== mode) change({ blendMode: mode });
                        }}
                      >
                        {mode === "smart" ? "Smart blend" : "Original blend"}
                      </button>
                    ))}
                  </div>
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
                       value={photo.sharpenModelId || defaultSharpenModelId}
                      onChange={(e) => {
                        patchPhoto({ sharpenModelId: e.target.value, dirty: true });
                      }}
                    >
                       <option value="">Select model</option>
                       {photo.sharpenModelId && !catalog.sharpen.some(model => model.id === photo.sharpenModelId) &&
                         <option value={photo.sharpenModelId} disabled>{photo.sharpenModelId} (missing)</option>}
                      {catalog.sharpen.map((m) => (
                        <option key={m.id} value={m.id} disabled={!m.available}>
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
                      disabled={processing || editLocked}
                      onClick={() => changeExportKind("cfa")}
                    >Raw</button>
                    <button
                      className={exportKind === "linear-rgb" ? "chosen" : ""}
                      aria-pressed={exportKind === "linear-rgb"}
                      disabled={processing || editLocked}
                      onClick={() => changeExportKind("linear-rgb")}
                    >Linear RGB</button>
                  </div>
                </div>
                <button
                  className="primary wide"
                  disabled={rawBusy || batch.blocked || !canExport}
                  onClick={() => externalSession ? void updateProcessing(true, exportKind) : selectedRawCount > 1 ? void exportSelectedBatch() : void updateProcessing(true, exportKind)}
                >
                  <ArrowDownToLine size={16} /> {externalSession?.mode === "batch" ? `Export batch to Darktable (${externalSession.sources.length})` : externalSession ? "Export and return to Darktable" : selectedRawCount > 1 ? `Export selected (${selectedRawCount})` : "Export DNG"}
                </button>
              </div>
            </aside>
          </>
        )}
      </div>
      <BatchDialog {...batch.dialog} progress={progress} />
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
        {failedPersistenceKey && <button className="subtle" onClick={retrySave}>Retry save</button>}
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
               const snapshot = recipeFor(photo);
               const preset = {
                 name,
                 ...snapshot,
                 layers: isDesktop() ? snapshot.layers : photo.layers.map((l) => ({ ...l })),
              };
              setPresets((ps) =>
                ps.some((p) => p.name === name)
                  ? ps.map((p) => (p.name === name ? preset : p))
                  : [...ps, preset],
              );
               if (isDesktop()) {
                  const width = photo.previewWidth ?? 1024;
                 const height = photo.previewHeight ?? 1024;
                 schedulePreset(name, () => savePreset(name, snapshot, width, height));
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
          onCancel={(event) => {
            event.preventDefault();
            if (!settingsBusy) showSettings(false);
          }}
          onClick={() => { if (!settingsBusy) showSettings(false); }}
        >
          <section className="modal settings-modal" onClick={(e) => e.stopPropagation()}>
             {isDesktop() ? (
               <ModelManager applyModelSettings={applyModelSettings} setSettingsBusy={setSettingsBusy} close={() => showSettings(false)} />
             ) : (
               <>
                 <Aperture size={30} />
                  <h2 id="settings-title">Desktop model settings</h2>
                 <p>
                   Model management is available in the Linux desktop build.
                   Browser mode displays JPEG, PNG and WebP previews only.
                 </p>
                 <div className="preferences-footer">
                   <button className="subtle" onClick={() => showSettings(false)}>Close</button>
                 </div>
               </>
             )}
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
            onClick={() => void removePhotos(selection.has(contextMenu.id) ? selection : new Set([contextMenu.id]))}
          >
            <Trash2 size={14} /> Remove from library
          </button>
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
