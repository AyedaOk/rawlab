import { useEffect, useRef } from "react";
import type { Layer, Photo, usePhotoPersistence } from "./usePhotoPersistence";

function recipeEdits({layers, depthMaps, highlights, sharpenModelId, lensCorrection, chromaticAberration, preset}: Photo) {
  return {layers, depthMaps, highlights, sharpenModelId, lensCorrection, chromaticAberration, preset};
}

export function useRecipeHistory({ photo, setPhotos, library, processing, editLocked, persistence, onRestore }: {
  photo: Photo;
  library: boolean;
  setPhotos: React.Dispatch<React.SetStateAction<Photo[]>>;
  processing: boolean;
  editLocked: boolean;
  persistence: ReturnType<typeof usePhotoPersistence>;
  onRestore: (layers: Layer[]) => void;
}) {
  const { closing, markRecipeChanged, resolveRecipeModels } = persistence;
  const history = useRef(new Map<number, { undo: ReturnType<typeof recipeEdits>[]; redo: ReturnType<typeof recipeEdits>[] }>());
  useEffect(() => {
    if (library) return;
    const keydown = (event: KeyboardEvent) => {
      if (closing.current) return;
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== "z" ||
        document.querySelector(".modal-backdrop") ||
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
  function restoreHistory(redo = false) {
    if (closing.current || processing || editLocked) return;
    const h = history.current.get(photo.id);
    if (!h) return;
    const saved = (redo ? h.redo : h.undo).pop();
    if (!saved) return;
    (redo ? h.undo : h.redo).push(currentRecipeEdits());
    markRecipeChanged(photo.id);
    onRestore(saved.layers);
    setPhotos((items) => items.map((p) => p.id === photo.id
      ? { ...p, ...saved, dirty: true } : p));
  }
  function patchPhoto(values: Partial<Photo>) {
    if (closing.current) return;
    const changesRecipe = values.layers !== undefined || values.highlights !== undefined
      || values.chromaticAberration !== undefined || values.lensCorrection !== undefined
      || values.sharpenModelId !== undefined || values.depthMaps !== undefined || values.preset !== undefined;
    if (editLocked && changesRecipe) return;
    if (changesRecipe) markRecipeChanged(photo.id);
    if (changesRecipe) {
      let h = history.current.get(photo.id);
      if (!h) {
        h = { undo: [], redo: [] };
        history.current.set(photo.id, h);
      }
      h.undo.push(currentRecipeEdits());
      if (h.undo.length > 20) h.undo.shift();
      h.redo = [];
    }
    setPhotos((ps) => ps.map((p) => {
      if (p.id !== photo.id) return p;
      const edited = { ...p, ...values };
      return changesRecipe && p.rawPath ? { ...edited, ...resolveRecipeModels(edited) } : edited;
    }));
  }

  function currentRecipeEdits() {
    return recipeEdits(photo.rawPath ? { ...photo, ...resolveRecipeModels(photo) } : photo);
  }

  const current = history.current.get(photo.id);
  return {
    patchPhoto, restoreHistory, clearHistory: (id: number) => history.current.delete(id),
    canUndo: !!current?.undo.length, canRedo: !!current?.redo.length,
  };
}
