import { useCallback, useRef, useState } from "react";
import { configuredModels, control, type ModelCatalog } from "./desktop";
import type { usePhotoPersistence } from "./usePhotoPersistence";

type PreviewRecipe = ReturnType<ReturnType<typeof usePhotoPersistence>["recipeFor"]>;

export const defaultDenoiseModel = { id: "hf:rawdenoise-okeinla-v1.1", name: "Okeinla 1.1" };
export const automaticDenoiseModels = [
  defaultDenoiseModel,
  { id: "hf:rawdenoise-okeinla", name: "Okeinla" },
];

function hasDenoiseModel(catalog: ModelCatalog, id: string) {
  return catalog.denoise.some((model) => model.id === id && model.available);
}

export function useModels() {
  const [catalog, setCatalog] = useState<ModelCatalog>({ denoise: [], sharpen: [], provider: "cpu" });
  const catalogRevision = useRef(0);
  const latestCatalog = useRef(catalog);

  const previewModelKey = useCallback((recipe: PreviewRecipe) => {
    const { denoise, sharpen } = latestCatalog.current;
    const enabled = recipe.layers.filter(layer => layer.enabled);
    const identity = (model: ModelCatalog["denoise"][number] | undefined) =>
      [model?.path, model?.version, model?.available];
    return JSON.stringify([
      ...[...new Set(enabled.map(layer => layer.modelId))].map(id => identity(denoise.find(model => model.id === id))),
      recipe.outputKind === "linear-rgb" && enabled.some(layer => layer.sharpen === "AI")
        ? identity(sharpen.find(model => model.id === recipe.sharpenModelId)) : null,
    ]);
  }, []);

  function publishCatalog(models: ModelCatalog) {
    latestCatalog.current = models;
    setCatalog(models);
  }

  function applyModelSettings(settings: ModelCatalog) {
    ++catalogRevision.current;
    publishCatalog(settings);
  }

  async function refreshModels() {
    const revision = ++catalogRevision.current;
    const models = await configuredModels();
    if (revision === catalogRevision.current) publishCatalog(models);
    return models;
  }

  async function ensureDenoiseModels(
    recipes: { layers: { enabled: boolean; modelId: string }[] }[],
    { scope, isCancelled, onDownload }: {
      scope: "editor" | "batch";
      isCancelled: () => boolean;
      onDownload: (name: string) => void;
    },
  ) {
    if (isCancelled()) throw new Error("Cancelled");
    const required = automaticDenoiseModels.filter(({ id }) =>
      recipes.some(({ layers }) => layers.some((layer) => layer.enabled && layer.modelId === id)));
    if (!required.length) return;
    let models = await refreshModels();
    if (isCancelled()) throw new Error("Cancelled");
    for (const { id, name } of required) {
      if (hasDenoiseModel(models, id)) continue;
      onDownload(name);
      await control({ operation: "model_download", id: id.slice(3), scope });
      if (isCancelled()) throw new Error("Cancelled");
      models = await refreshModels();
      if (isCancelled()) throw new Error("Cancelled");
      if (!hasDenoiseModel(models, id)) {
        throw new Error(`${name} download did not install a usable model. Retry or install it in Preferences.`);
      }
    }
  }

  return {
    catalog,
    defaultDenoiseAvailable: hasDenoiseModel(catalog, defaultDenoiseModel.id),
    defaultDenoiseModelId: catalog.denoise.find((model) => model.available && model.id === catalog.defaultDenoiseModelId)?.id ?? defaultDenoiseModel.id,
    defaultSharpenModelId: (catalog.sharpen.find((model) => model.available && model.id === catalog.defaultSharpenModelId)
      ?? catalog.sharpen.find((model) => model.available))?.id ?? "",
    refreshModels,
    applyModelSettings,
    previewModelKey,
    ensureDenoiseModels,
  };
}
