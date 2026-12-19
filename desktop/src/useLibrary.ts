import { useEffect, useMemo, useRef, useState } from "react";
import {
  addLibraryPaths, chooseNativePreviews, getExternalSession, isDesktop, isRawPath, listLibrary,
  listPresets, removeLibraryPaths, renderRaw, type ExternalSession,
} from "./desktop";
import { initialLayer, usePhotoPersistence, type Photo } from "./usePhotoPersistence";

function rawIdentity(path: string) {
  return /^(?:[a-z]:[\\/]|\\\\)/i.test(path) ? path.replaceAll("\\", "/") : path;
}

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

export function useLibrary({
  setNotice, defaultDenoiseModelId, defaultSharpenModelId, exportKind, recoverBatch, restorePresets, resetEditor, clearHistory,
}: {
  setNotice: (message: string) => void;
  defaultDenoiseModelId: string;
  defaultSharpenModelId: string;
  exportKind: "cfa" | "linear-rgb";
  recoverBatch: () => void;
  restorePresets: (names: string[]) => Promise<void>;
  resetEditor: () => void;
  clearHistory: (id: number) => void;
}) {
  const importing = useRef(false);
  const [photos, setPhotos] = useState<Photo[]>(() => isDesktop() ? [] : [demo]);
  const [currentId, setCurrentId] = useState(0);
  const [selectedIds, setSelection] = useState<number[]>([]);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; id: number } | null>(null);
  const [library, setLibrary] = useState(true);
  const thumbnails = useRef(new Set<number>());
  const readingThumbnail = useRef(false);
  const thumbnailSession = useRef(0);
  const [thumbnailPass, setThumbnailPass] = useState(0);
  useEffect(() => () => { thumbnailSession.current++; }, [library]);
  const selectionAnchor = useRef<number | null>(null);
  const [externalSession, setExternalSession] = useState<ExternalSession | null>(null);
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const [search, setSearch] = useState("");
  const [minimumRating, setMinimumRating] = useState(0);
  const [labelFilter, setLabelFilter] = useState("");
  const [fileType, setFileType] = useState("");
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const urls = useRef(new Set<string>());
  const nextPhoto = useRef(1);
  useEffect(() => {
    folderInput.current?.setAttribute("webkitdirectory", "");
    return () => urls.current.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  const byId = useMemo(() => new Map(photos.map(p => [p.id, p])), [photos]);
  const photo = byId.get(currentId) ?? photos[0] ?? demo;
  const persistence = usePhotoPersistence({ photo, photosRef, setPhotos, setNotice, defaultDenoiseModelId, defaultSharpenModelId, exportKind, externalSession });
  const {
    closing, markMetadataChanged, metadataLoaded, restorePhotoRecipe, restoreExternalRecipe,
    restoreMetadata, flushPreviousPhoto, flushBeforeRemoval, forgetPhoto,
  } = persistence;

  useEffect(() => {
    if (!isDesktop()) return;
    let cancelled = false;
    void Promise.all([getExternalSession(), listLibrary(), listPresets()])
      .then(async ([external, libraryResult, presetResult]) => {
        if (cancelled) return;
        setExternalSession(external);
        if (!external) recoverBatch();
        const persisted = (external?.sources ?? libraryResult.paths).filter(isRawPath);
        const restored: Photo[] = [];
        for (const path of persisted) {
          const id = nextPhoto.current++;
          const name = path.split(/[\\/]/).pop() || path;
          restored.push({ id, name, identity: rawIdentity(path), rawPath: path, url: "/raw-placeholder.svg", layers: [initialLayer()], rating: 0, labels: [], dirty: false, highlights: true, chromaticAberration: false, lensCorrection: false, preset: "", kind: "raw" });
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
            if (!external) {
              thumbnails.current.add(photo.id);
            } else if (external.recipeSource && photo === restored[0]) {
              await restoreExternalRecipe(photo, external.recipeSource, () => cancelled);
            } else await restorePhotoRecipe(photo, () => cancelled);
          }
        }
        if (!cancelled) await restorePresets(presetResult.names);
      })
      .catch((error) => setNotice(`Could not restore desktop library: ${String(error)}`));
    return () => { cancelled = true; };
  }, []);

  const filtersActive = !!search.trim() || minimumRating > 0 || !!fileType || !!labelFilter;
  const visiblePhotos = useMemo(() => {
    if (!filtersActive) return photos;
    const query = search.trim().toLowerCase();
    return photos.filter(p => p.name.toLowerCase().includes(query) && p.rating >= minimumRating
      && (!labelFilter || p.labels?.includes(labelFilter)) && (!fileType || p.kind === fileType));
  }, [photos, filtersActive, search, minimumRating, labelFilter, fileType]);
  const selection = useMemo(() => {
    if (!filtersActive) return new Set(selectedIds);
    const visibleIds = new Set(visiblePhotos.map(item => item.id));
    return new Set(selectedIds.filter(id => visibleIds.has(id)));
  }, [visiblePhotos, selectedIds, filtersActive]);
  const selectedPhotos = useMemo(() => Array.from(selection, id => byId.get(id))
    .filter((item): item is Photo => Boolean(item?.rawPath)), [selection, byId]);

  const latestById = useRef(byId);
  latestById.current = byId;
  useEffect(() => {
    if (!library || readingThumbnail.current || !thumbnails.current.size) return;
    const session = thumbnailSession.current;
    const queue = thumbnails.current;
    let pending = new Map<number, (item: Photo) => Photo>();
    let timer: number | undefined;
    function flush() {
      window.clearTimeout(timer);
      timer = undefined;
      if (!pending.size) return;
      const batch = pending;
      pending = new Map();
      if (session !== thumbnailSession.current) {
        for (const id of batch.keys()) queue.add(id);
        return;
      }
      setPhotos(items => items.map(item => item.url === "/raw-placeholder.svg"
        ? batch.get(item.id)?.(item) ?? item : item));
    }
    async function readBatch() {
      // Keep native reads serial, but show completed thumbnails even if the next read stalls.
      let remaining = Math.min(queue.size, 16);
      for (const id of queue) {
        if (remaining === 0) break;
        remaining--;
        queue.delete(id);
        const raw = latestById.current.get(id);
        if (!raw?.rawPath || raw.url !== "/raw-placeholder.svg") continue;
        try {
          const preview = await renderRaw(raw.rawPath, false, 400, true);
          pending.set(id, item => ({
            ...item, url: `data:image/png;base64,${preview.png}`, metadata: item.metadata ?? preview.metadata,
            previewWidth: item.previewWidth ?? preview.width, previewHeight: item.previewHeight ?? preview.height,
          }));
        } catch (error) {
          pending.set(id, item => item.previewWidth ? item : { ...item, error: String(error) });
          const current = latestById.current.get(id);
          if (session === thumbnailSession.current && current?.url === raw.url && !current.previewWidth)
            setNotice(`Could not read ${raw.name}: ${String(error)}`);
        }
        if (session !== thumbnailSession.current) break;
        timer ??= window.setTimeout(flush, 50);
      }
      readingThumbnail.current = false;
      const willUpdate = pending.size && session === thumbnailSession.current;
      flush();
      if (!willUpdate && queue.size) setThumbnailPass(pass => pass + 1);
    }
    readingThumbnail.current = true;
    void readBatch();
  }, [library, byId, thumbnailPass]);
  function openPhoto(id: number) {
    const selected = byId.get(id) ?? photos[0];
    if (!selected) return;
    if (photo.rawPath && photo.id !== selected.id) {
      flushPreviousPhoto(photo.rawPath);
    }
    resetEditor();
    setCurrentId(selected.id);
    setLibrary(false);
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
      urls.current.add(url);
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
        const existing = new Set(photosRef.current.map((p) => p.identity));
        const rawPhotos: Photo[] = [];
        for (const raw of result.raws) {
          const identity = rawIdentity(raw.path);
          if (existing.has(identity)) continue;
          existing.add(identity);
          rawPhotos.push({
            id: nextPhoto.current++,
            name: raw.name,
            identity,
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
          });
        }
        if (rawPhotos.length) {
          try {
            await addLibraryPaths(rawPhotos.map((p) => p.rawPath!));
          } catch (error) {
            setNotice(`Could not save library: ${String(error)}. Import the pictures again to retry.`);
            return;
          }
          setPhotos((ps) => [...ps.filter((p) => p.kind !== "demo"), ...rawPhotos]);
          setSelection(rawPhotos.map((p) => p.id));
          for (const raw of rawPhotos) {
            thumbnails.current.add(raw.id);
            void restoreMetadata(raw);
          }
          setNotice(`Imported ${rawPhotos.length} RAW photographs. Open one in Edit to view its full preview.`);
        }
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
  function showContextMenu(id: number, event: React.MouseEvent) {
    event.preventDefault();
    if (!selection.has(id)) {
      selectionAnchor.current = id;
      setSelection([id]);
    }
    setContextMenu({ x: event.clientX, y: event.clientY, id });
  }
  function pick(id: number, event: React.MouseEvent) {
    const additive = event.ctrlKey || event.metaKey;
    const range = event.shiftKey;
    const anchor = selectionAnchor.current;
    if (range && anchor !== null && visiblePhotos.some(item => item.id === anchor)) {
      const orderedIds = visiblePhotos.map(item => item.id);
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
  async function removePhotos(ids: Set<number>) {
    if (closing.current || !ids.size) return;
    const targets = visiblePhotos.filter((item) => ids.has(item.id));
    if (!targets.length) return;
    const removed = new Set(targets.map((item) => item.id));
    const paths = targets
      .map((item) => item.rawPath)
      .filter((path): path is string => Boolean(path));
    for (const path of paths) {
      if (!await flushBeforeRemoval(path)) {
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
        urls.current.delete(item.url);
      }
      clearHistory(item.id);
      forgetPhoto(item);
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
    if (!library || !selection.size) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      if (document.querySelector(".modal-backdrop")) return;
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
  function applyPhotoMetadata(values: Partial<Pick<Photo, "rating" | "labels">>) {
    if (closing.current) return;
    if (isDesktop() && photo.rawPath && !metadataLoaded(photo.id)) {
      void restoreMetadata(photo);
      setNotice("Reloading ratings and labels. Try the change again after they load.");
      return;
    }
    markMetadataChanged(photo.id);
    setPhotos((items) => items.map((item) => item.id === photo.id ? { ...item, ...values } : item));
  }

  return {
    photos, setPhotos, photo, currentId, library, setLibrary, externalSession, persistence,
    selection, selectedPhotos, pick, openPhoto, contextMenu, showContextMenu, removePhotos, applyPhotoMetadata,
    filesInput, folderInput, importFiles, choosePictures, visiblePhotos, filtersActive,
    search, setSearch, minimumRating, setMinimumRating, labelFilter, setLabelFilter, fileType, setFileType,
  };
}
