import { useEffect, useState } from "react";
import { Boxes, Cpu, SlidersHorizontal, X } from "lucide-react";
import { cancelProcessing, control, type DownloadCatalog, type ModelCatalog, type ModelInventoryDetails } from "./desktop";
import { defaultDenoiseModel } from "./useModels";

type Runtime = {
  providers: { id: string; name: string }[];
  runtimeError: string;
  runtimeVersion?: string;
};
type GpuTest = { provider: string; deviceId: number };
type Settings = ModelCatalog & Runtime & {
  sam: (ModelInventoryDetails & { id: string; name: string; folder: string; origin?: string; version?: string; available?: boolean })[];
  modelDiskUsageBytes?: number;
  activeSamModelId: string;
  runtimeLibrary: string;
  deviceId: number;
  linearDngJpegXl: boolean;
};
type Draft = Partial<Pick<Settings, "provider" | "deviceId" | "runtimeLibrary" | "activeSamModelId" |
  "activeDepthModelId" | "defaultDenoiseModelId" | "defaultSharpenModelId" | "linearDngJpegXl">>;

const pages = [
  { name: "Processing", icon: Cpu },
  { name: "Active models", icon: SlidersHorizontal },
  { name: "Model manager", icon: Boxes },
] as const;
const tasks = [
  { id: "denoise", label: "Denoising", field: "defaultDenoiseModelId", selection: "default" },
  { id: "sharpen", label: "AI sharpening", field: "defaultSharpenModelId", selection: "default" },
  { id: "mask", label: "Subject selection (SAM)", field: "activeSamModelId", selection: "active" },
  { id: "depth", label: "Depth estimation", field: "activeDepthModelId", selection: "active" },
] as const;
const defaultCatalogDenoiserId = defaultDenoiseModel.id.slice("hf:".length);

function withModelFirst<T extends { id: string }>(models: T[], id: string) {
  return [...models].sort((a, b) => Number(b.id === id) - Number(a.id === id));
}

function formatBytes(bytes: number) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }
  return `${size.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${units[unit]}`;
}

export default function ModelManager({ applyModelSettings, setSettingsBusy, close }: {
  applyModelSettings: (settings: ModelCatalog) => void;
  setSettingsBusy: (busy: boolean) => void;
  close: () => void;
}) {
  const [page, setPage] = useState<(typeof pages)[number]["name"]>("Processing");
  const [tab, setTab] = useState<"Installed" | "Catalog">("Installed");
  const [data, setData] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [probe, setProbe] = useState<Runtime | null>(null);
  const [gpuTest, setGpuTest] = useState<(GpuTest & { configuration: string }) | null>(null);
  const [runtimeDismissed, setRuntimeDismissed] = useState(false);
  const [catalog, setCatalog] = useState<DownloadCatalog | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState("");
  const [network, setNetwork] = useState(false);
  const [progress, setProgress] = useState<number>();
  const [add, setAdd] = useState(false);
  const [task, setTask] = useState("denoise");
  const [adapter, setAdapter] = useState("rawnind-bayer-v1");
  const [file, setFile] = useState("");
  const [name, setName] = useState("");
  const [removal, setRemoval] = useState<{
    task: typeof tasks[number]; id: string; name: string; sourceId?: string; origin?: string; version?: string;
  } | null>(null);

  async function refresh() {
    setRemoval(null);
    const settings = await control<Settings>({ operation: "settings" });
    setData(settings);
    applyModelSettings(settings);
  }
  async function run(label: string, operation: () => Promise<void>, cancellable = false) {
    setSettingsBusy(true);
    setBusy(label);
    setError("");
    setStatus("");
    setProgress(undefined);
    setNetwork(cancellable);
    try { await operation(); }
    catch (caught) { setError(String(caught)); }
    finally { setBusy(""); setNetwork(false); setSettingsBusy(false); }
  }
  useEffect(() => { void run("Reading settings…", refresh); }, []);
  useEffect(() => {
    let stopped = false;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      const cleanup = await listen<{ progress: number }>("rawlab-model-progress", ({ payload }) => setProgress(payload.progress));
      if (stopped) cleanup();
      else unlisten = cleanup;
    }).catch(() => {});
    return () => { stopped = true; unlisten?.(); };
  }, []);

  const values = data && { ...data, ...draft };
  const runtime = probe ?? (draft.runtimeLibrary === undefined ? data : null);
  const gpuProviders = runtime?.providers.filter(item => ["cuda", "tensorrt", "rocm"].includes(item.id));
  const gpuConfiguration = JSON.stringify([values?.runtimeLibrary, values?.provider, values?.deviceId]);
  const defaultDenoiserInstalled = data?.denoise.some(model => model.id === defaultDenoiseModel.id && model.available !== false);
  const selectedModels = values && [
    { key: "defaultDenoiseModelId", label: "Default denoise model",
      models: values.denoise.filter(model => model.id !== defaultDenoiseModel.id),
      fallback: defaultDenoiseModel.name + (defaultDenoiserInstalled ? "" : " (download on demand)") },
    { key: "defaultSharpenModelId", label: "Default AI sharpening model", models: data!.sharpen, fallback: "First available model" },
    { key: "activeSamModelId", label: "Active SAM model", models: data!.sam, fallback: "None" },
    { key: "activeDepthModelId", label: "Active depth model", models: data!.depth ?? [], fallback: "None" },
  ] as const;
  const installed = values && {
    sharpen: values.sharpen, mask: values.sam, depth: values.depth ?? [],
  };

  function changeRuntime(runtimeLibrary: string) {
    setDraft(current => ({ ...current, runtimeLibrary }));
    setProbe(null);
    setRuntimeDismissed(false);
  }
  async function removeModel(target: NonNullable<typeof removal>) {
    setRemoval(null);
    await control({ operation: "model_remove", task: target.task.id, id: target.id,
      ...(target.origin === "verified" ? { modelVersion: target.version } : {}) });
    const { field } = target.task;
    setDraft(current => {
      if (current[field] !== target.id) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
    if (target.origin === "verified") setCatalog(current => current && {
      ...current,
      catalog: current.catalog.map(item => item.task === target.task.id && item.id === target.sourceId
        ? { ...item, installed: false, installedVersion: "", updateAvailable: false, olderVersion: false, versionOrderUnknown: false }
        : item),
    });
    await refresh();
  }

  return (
    <div className="model-manager">
      <header className="preferences-header">
        <h2 id="settings-title">Preferences</h2>
        <button className="icon" aria-label="Close" disabled={!!busy} onClick={close}><X size={18} /></button>
      </header>
      <div className="preferences-layout">
        <nav className="preferences-nav" aria-label="Preferences sections">
          {pages.map(({ name, icon: Icon }) => (
            <button key={name} className="subtle" aria-current={name === page ? "page" : undefined} onClick={() => { setRemoval(null); setPage(name); }}>
              <Icon size={16} aria-hidden="true" />{name}
            </button>
          ))}
        </nav>
        <div className="preferences-content">
          {error && <div className="preferences-error dismissible-error" role="alert"><span>{error}</span>
            <button className="icon" aria-label="Dismiss settings error" onClick={() => setError("")}><X size={14} /></button>
          </div>}
          {!values && !busy && <button className="subtle" onClick={() => void run("Reading settings…", refresh)}>Retry</button>}
          {values && page === "Processing" && <fieldset className="preferences-section" disabled={!!busy}>
            <legend>Processing</legend>
            <div className="preferences-grid">
              <label><span>Provider</span><select value={values.provider} onChange={event => setDraft({ ...draft, provider: event.target.value })}>
                <option value="auto">Auto</option><option value="cpu">CPU</option>
                {values.provider !== "auto" && values.provider !== "cpu" && !gpuProviders?.some(item => item.id === values.provider)
                  && <option value={values.provider}>{values.provider.toUpperCase()} (unavailable)</option>}
                {gpuProviders?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select></label>
              {values.provider !== "cpu" && (values.provider !== "auto" || !!gpuProviders?.length) &&
                <label><span>GPU device ID</span><input type="number" min="0" value={values.deviceId}
                onChange={event => setDraft({ ...draft, deviceId: Math.max(0, Math.trunc(+event.target.value)) })} /></label>}
              <label className="full-field"><span>ONNX Runtime library</span><input readOnly placeholder="Bundled runtime" value={values.runtimeLibrary} /></label>
            </div>
            <div className="preferences-actions">
              <button className="subtle" onClick={() => void run("Choosing runtime…", async () => {
                const { open } = await import("@tauri-apps/plugin-dialog");
                const path = await open({ title: "Select ONNX Runtime library" });
                if (typeof path === "string") changeRuntime(path);
              })}>Browse…</button>
              {values.runtimeLibrary && <button className="subtle" onClick={() => changeRuntime("")}>Use bundled runtime</button>}
              <button className="subtle" onClick={() => void run("Checking runtime…", async () => {
                setRuntimeDismissed(false);
                setProbe(await control<Runtime>({ operation: "settings_probe", runtimeLibrary: draft.runtimeLibrary }));
              })}>Check runtime</button>
              <button className="subtle" disabled={values.provider === "cpu"} onClick={() => void run("Testing GPU inference…", async () => {
                setGpuTest(null);
                const result = await control<GpuTest>({ operation: "settings_test_gpu", runtimeLibrary: draft.runtimeLibrary,
                  provider: values.provider, deviceId: values.deviceId });
                setGpuTest({ ...result, configuration: gpuConfiguration });
              })}>Test GPU inference</button>
            </div>
            {runtime?.runtimeVersion && <p className="hint">ONNX Runtime {runtime.runtimeVersion} · Detected providers: {runtime.providers.map(item => item.name).join(", ")}</p>}
            {gpuTest?.configuration === gpuConfiguration &&
              <p className="hint" role="status">GPU inference passed on {gpuTest.provider}, device {gpuTest.deviceId}.</p>}
            {runtime?.runtimeError && !runtimeDismissed && <div className="field-error dismissible-error" role="alert"><span>{runtime.runtimeError}</span>
              <button className="icon" aria-label="Dismiss runtime error" onClick={() => setRuntimeDismissed(true)}><X size={14} /></button>
            </div>}
            <p className="hint">Changing the runtime library takes effect after restarting RawLab. Provider detection does not test GPU inference.</p>
            <hr className="preferences-divider" />
            <div className="preferences-grid">
              <label className="full-field"><span>Linear RGB DNG compression</span>
                <select value={values.linearDngJpegXl ? "jxl" : "jpeg"}
                  onChange={event => setDraft({ ...draft, linearDngJpegXl: event.target.value === "jxl" })}>
                  <option value="jpeg">Lossless JPEG (default)</option>
                  <option value="jxl">Lossless JPEG XL (experimental)</option>
                </select>
              </label>
            </div>
            {values.linearDngJpegXl && <p className="hint">Your editor needs to support JPEG XL compression in DNG 1.7. Direct Darktable handoffs use lossless JPEG.</p>}
          </fieldset>}
          {values && page === "Active models" && <fieldset className="preferences-section" disabled={!!busy}>
            <legend>Active models</legend>
            <p className="hint">Denoise and sharpening defaults apply when a recipe has no model selected. SAM and depth selections apply to new masks.</p>
            <div className="preferences-grid">
              {selectedModels?.map(({ key, label, models, fallback }) => {
                const selected = values[key] ?? "";
                const fallbackValue = key === "defaultDenoiseModelId" && selected === defaultDenoiseModel.id ? selected : "";
                return <label className="full-field" key={key}><span>{label}</span>
                  <select value={selected} onChange={event => setDraft({ ...draft, [key]: event.target.value })}>
                    <option value={fallbackValue}>{fallback}</option>
                    {selected !== fallbackValue && !models.some(model => model.id === selected) && <option value={selected} disabled>{selected} (missing)</option>}
                    {models.map(model => <option key={model.id} value={model.id} disabled={model.available === false}>{model.name}{model.available === false ? " (missing)" : ""}</option>)}
                  </select>
                </label>;
              })}
            </div>
            <button className="subtle" onClick={() => { setPage("Model manager"); setTab("Catalog"); }}>Browse available models</button>
          </fieldset>}
          {values && page === "Model manager" && <fieldset className="preferences-section" disabled={!!busy}>
            <legend>Model manager</legend>
            <div className="segmented" role="group" aria-label="Model lists">
              {(["Installed", "Catalog"] as const).map(item => <button key={item} aria-pressed={tab === item}
                className={tab === item ? "chosen" : ""} onClick={() => { setRemoval(null); setTab(item); }}>{item}</button>)}
            </div>
            {tab === "Installed" ? <>
              {values.modelDiskUsageBytes !== undefined && <p className="hint">
                Total disk usage (configured models): {formatBytes(values.modelDiskUsageBytes)}
              </p>}
              <div className="preferences-actions"><button className="subtle" onClick={() => { setAdd(true); setFile(""); setName(""); }}>Add local model…</button></div>
              {add && <div className="preferences-grid local-model-form" role="group" aria-label="Add local model">
                <label className="full-field"><span>Model type</span><select value={task} onChange={event => { setTask(event.target.value); setFile(""); setName(""); }}>
                  {tasks.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select></label>
                {task === "denoise" && <label className="full-field"><span>Model format</span><select value={adapter} onChange={event => setAdapter(event.target.value)}>
                  <option value="rawnind-bayer-v1">RawNIND</option><option value="rawforge-rgb-v1">RawForge</option>
                </select></label>}
                <label className="full-field"><span>Model name</span><input value={name} onChange={event => setName(event.target.value)} /></label>
                <div className="full-field preferences-actions">
                  <button className="subtle" onClick={() => void run("Choosing model…", async () => {
                    const { open } = await import("@tauri-apps/plugin-dialog");
                    const path = await open({ title: "Select local model", directory: task === "mask", recursive: task === "mask",
                      filters: task === "mask" ? undefined : [{ name: "ONNX model", extensions: ["onnx"] }] });
                    if (typeof path === "string") { setFile(path); setName(name || path.split(/[\\/]/).pop() || task); }
                  })}>{task === "mask" ? "Choose SAM folder…" : "Choose ONNX file…"}</button>
                  <button className="subtle" onClick={() => setAdd(false)}>Cancel</button>
                  <button className="subtle" disabled={!file || !name.trim()} onClick={() => void run("Adding local model…", async () => {
                    await control({ operation: "model_add", path: file, name: name.trim(), task,
                      adapter: task === "mask" ? "sam21-split-v1" : task === "depth" ? "depth-anything-v2-v1" : task === "sharpen" ? "rawforge-rgb-v1" : adapter });
                    setAdd(false);
                    await refresh();
                  })}>Add model</button>
                </div>
                {file && <small className="full-field">{file}</small>}
              </div>}
              {removal && <div className="preferences-confirm" role="group" aria-label="Confirm model removal">
                <p>Delete the downloaded files for {removal.name}?</p>
                <button className="subtle" onClick={() => setRemoval(null)}>Keep model</button>
                <button className="subtle" onClick={() => void run("Removing model…", () => removeModel(removal))}>Delete files</button>
              </div>}
              <div role="group" aria-label="Configured models">
                {tasks.map(item => {
                   const models = item.id === "denoise" ? withModelFirst(values.denoise, defaultDenoiseModel.id)
                     : installed?.[item.id] ?? [];
                  const explicit = models.find(model => model.available !== false && model.id === values[item.field]);
                  const fallback = item.id === "denoise" ? defaultDenoiseModel.id
                    : item.id === "sharpen" ? models.find(model => model.available !== false)?.id : undefined;
                  const effective = explicit?.id ?? fallback;
                  return <section className="model-group" key={item.id}>
                    <h3>{item.label}</h3>
                    {!models.length && <p className="empty-models">No models configured</p>}
                    {models.map(model => {
                      const missing = model.available === false;
                      const selected = !missing && model.id === effective;
                      const release = model.version && model.version !== "local" ? model.version : "";
                      const source = model.origin === "verified" ? "Downloaded" : model.origin === "default" ? "Configured" : "Local";
                      const selectLabel = `Set as ${item.selection}`;
                      return <div className="model-row" key={model.id}>
                        <div>
                          <span>{model.name}</span>
                          <small>{[
                            source, release, missing && "Missing", selected && (item.selection === "default" ? "Default" : "Active"),
                            model.sizeBytes !== undefined && formatBytes(model.sizeBytes),
                          ].filter(Boolean).join(" · ")}</small>
                          <details className="model-details">
                            <summary aria-label={`Model details for ${model.name}`}>Model details</summary>
                            {model.description && <p>{model.description}</p>}
                            {model.adapter && <p>Format: {model.adapter}</p>}
                            {model.files?.map(entry => <p key={entry.path}>
                              {entry.path} · {entry.sizeBytes === null ? "Missing" : formatBytes(entry.sizeBytes)}
                            </p>)}
                            {model.modelFolder && <button className="subtle" aria-label={`Open model folder for ${model.name}`}
                              onClick={() => void run("Opening model folder…", async () => {
                                await control({ operation: "model_open_folder", task: item.id, id: model.id });
                              })}>Open model folder</button>}
                          </details>
                        </div>
                        <div className="model-row-actions">
                          {!missing && !selected && <button className="subtle" aria-label={`${selectLabel}: ${model.name}`}
                            onClick={() => setDraft(current => ({ ...current, [item.field]: model.id }))}>{selectLabel}</button>}
                          <button className="subtle" onClick={() => {
                            const target = { task: item, ...model };
                            if (model.origin === "verified") setRemoval(target);
                            else void run("Removing model…", () => removeModel(target));
                          }}>{model.origin === "verified" ? "Remove" : "Remove from list"}</button>
                        </div>
                      </div>;
                    })}
                  </section>;
                })}
              </div>
            </> : <>
              <div className="preferences-actions"><button className="subtle" onClick={() => void run("Fetching catalog…", async () => {
                setCatalog(await control<DownloadCatalog>({ operation: "catalog" }));
                await refresh();
              }, true)}>Refresh catalog</button></div>
              {catalog?.cached && <p className="hint">Showing the last saved catalog.</p>}
              {!catalog?.catalog.length && <p className="hint">{catalog ? "No models found." : "Refresh the catalog to find downloadable models."}</p>}
              {tasks.map(item => {
                const matches = catalog?.catalog.filter(model => model.task === item.id) ?? [];
                const models = item.id === "denoise" ? withModelFirst(matches, defaultCatalogDenoiserId) : matches;
                return models.length > 0 && <section className="model-group" key={item.id}>
                  <h3>{item.label}</h3>
                  {models.map(model => <div className="model-row" key={`${model.id}:${model.version}`}>
                    <div>
                      <span>{model.name}</span>
                      <small>{[
                        model.version, model.license,
                        model.installed ? "Installed" : model.available === false ? "Unavailable" : "",
                        model.updateAvailable && `Update available${model.installedVersion ? ` · ${model.installedVersion} installed` : ""}`,
                        model.olderVersion && "Previous version",
                        model.versionOrderUnknown && "Version order unknown",
                      ].filter(Boolean).join(" · ")}</small>
                      {model.description && <small>{model.description}</small>}
                    </div>
                    {!model.installed && model.available !== false && !model.olderVersion && !model.versionOrderUnknown &&
                      <button className="subtle" aria-label={`${model.updateAvailable ? "Update" : "Install"} ${model.name}`}
                        onClick={() => void run(`Downloading ${model.name}…`, async () => {
                          setCatalog(await control<DownloadCatalog>({ operation: "model_download", id: model.id, modelVersion: model.version }));
                          await refresh();
                        }, true)}>{model.updateAvailable ? "Update" : "Install"}</button>}
                  </div>)}
                </section>;
              })}
            </>}
          </fieldset>}
        </div>
      </div>
      <footer className="preferences-footer">
        <div className="preferences-status" role="status">
          {busy || (Object.keys(draft).length ? "Unsaved changes" : status)}
          {network && <progress aria-label="Model download progress" max={100} value={progress} />}
          {network && <button className="subtle" onClick={() => void cancelProcessing("models").catch(caught => setError(String(caught)))}>Cancel request</button>}
        </div>
        {Object.keys(draft).length > 0 && <button className="subtle" disabled={!!busy} onClick={() => {
          setDraft({});
          setProbe(null);
          setRuntimeDismissed(false);
        }}>Discard changes</button>}
        <button className="primary" disabled={!values || !!busy} onClick={() => void run("Saving settings…", async () => {
          const { provider, deviceId, activeSamModelId, activeDepthModelId, defaultDenoiseModelId, defaultSharpenModelId } = values!;
          await control({ operation: "settings_save", provider, deviceId, runtimeLibrary: draft.runtimeLibrary, activeSamModelId,
            linearDngJpegXl: draft.linearDngJpegXl,
            activeDepthModelId: activeDepthModelId ?? "", defaultDenoiseModelId: defaultDenoiseModelId ?? "",
            defaultSharpenModelId: defaultSharpenModelId ?? "" });
          setDraft({});
          setProbe(null);
          setRuntimeDismissed(false);
          await refresh();
          setStatus("Settings saved");
        })}>Save changes</button>
      </footer>
    </div>
  );
}
