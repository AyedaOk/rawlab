import { useRef, useState } from "react";
import { configuredModels, control, type ModelCatalog } from "./desktop";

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

  function applyModelSettings(settings: ModelCatalog) {
    ++catalogRevision.current;
    setCatalog(settings);
  }

  async function refreshModels() {
    const revision = ++catalogRevision.current;
    const models = await configuredModels();
    if (revision === catalogRevision.current) setCatalog(models);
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
    ensureDenoiseModels,
  };
}
