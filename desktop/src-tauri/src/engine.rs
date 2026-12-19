use std::{
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::{Arc, Mutex, atomic::{AtomicBool, AtomicU64, Ordering}},
};
use tauri::Emitter;
use tauri_plugin_fs::FsExt;
use std::time::UNIX_EPOCH;

fn worker_response(response: serde_json::Value) -> Result<serde_json::Value, String> {
    // A missing recipe/preset is a normal load outcome, with an explanatory message.
    if response["outcome"].as_str() == Some("missing") {
        return Ok(response);
    }
    if let Some(error) = response["error"].as_str().filter(|error| !error.is_empty()) {
        return Err(error.to_string());
    }
    Ok(response)
}

const INLINE_RECIPE_BYTES: usize = 8 * 1024 * 1024;
const MAX_RECIPE_BYTES: usize = 64 * 1024 * 1024;

fn validate_runtime_override(value: Option<&serde_json::Value>, allowed: impl FnOnce(&Path) -> bool) -> Result<(), String> {
    if let Some(value) = value {
        let path = value.as_str().ok_or("Invalid runtime library path")?;
        let file = Path::new(path);
        if !path.is_empty() && (!file.is_absolute() || !file.is_file() || !allowed(file)) {
            return Err("Select the runtime library first".into());
        }
    }
    Ok(())
}

fn prepare_worker_request(mut request: serde_json::Value, directory: &std::path::Path) -> Result<serde_json::Value, String> {
    let fields = request.as_object_mut().ok_or("Invalid worker request")?;
    // Only bridge-owned paths may bypass the inline worker request limit.
    fields.remove("recipePath");
    fields.remove("recipesPath");
    if let Some(recipe) = fields.get("recipe") {
        if !recipe.is_object() { return Err("Recipe must be an object".into()); }
        let bytes = serde_json::to_vec(recipe).map_err(|e| e.to_string())?;
        if bytes.len() > MAX_RECIPE_BYTES { return Err("Recipe exceeds 64 MiB".into()); }
        if bytes.len() > INLINE_RECIPE_BYTES {
            let path = directory.join("recipe.json");
            std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
            fields.remove("recipe");
            fields.insert("recipePath".into(), serde_json::json!(path));
        }
    }
    if fields.get("operation").and_then(|op| op.as_str()) == Some("batch_create") {
        if let Some(recipes) = fields.remove("recipes") {
            if !recipes.is_array() { return Err("Batch recipes must be an array".into()); }
            let path = directory.join("recipes.json");
            std::fs::write(&path, serde_json::to_vec(&recipes).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
            fields.insert("recipesPath".into(), serde_json::json!(path));
        }
    }
    Ok(request)
}

#[cfg(test)]
mod response_tests {
    use super::{prepare_worker_request, validate_runtime_override, worker_response};
    use serde_json::json;

    #[test]
    fn custom_runtime_overrides_require_an_allowed_file() {
        let file = tempfile::NamedTempFile::new().unwrap();
        let path = json!(file.path());
        assert!(validate_runtime_override(None, |_| false).is_ok());
        assert!(validate_runtime_override(Some(&json!("")), |_| false).is_ok());
        assert!(validate_runtime_override(Some(&json!(null)), |_| true).is_err());
        assert!(validate_runtime_override(Some(&json!("relative.dll")), |_| true).is_err());
        assert!(validate_runtime_override(Some(&path), |_| false).is_err());
        assert!(validate_runtime_override(Some(&path), |candidate| candidate == file.path()).is_ok());
    }

    #[test]
    fn single_recipes_use_only_owned_paths_across_workers() {
        let directory = tempfile::tempdir().unwrap();
        let prepare = |request| prepare_worker_request(request, directory.path());
        let small = prepare(json!({"operation":"recipe_save", "recipe":{}, "recipePath":"caller"})).unwrap();
        assert!(small.get("recipePath").is_none());
        assert_eq!(small["recipe"], json!({}));
        assert!(prepare(json!({"operation":"process", "recipe":[]})).is_err());
        let recipe = json!({"mask":"x".repeat(super::INLINE_RECIPE_BYTES)});
        for operation in ["recipe_save", "process", "processed_preview", "detail"] {
            let request = prepare(json!({"operation":operation, "recipe":recipe, "recipePath":"caller"})).unwrap();
            assert!(request.get("recipe").is_none());
            let path = directory.path().join("recipe.json");
            assert_eq!(request["recipePath"], json!(path));
            assert_eq!(std::fs::read(path).unwrap(), serde_json::to_vec(&recipe).unwrap());
        }
        assert!(prepare(json!({"operation":"process", "recipe":{"mask":"x".repeat(super::MAX_RECIPE_BYTES)}})).is_err());
    }

    #[test]
    fn large_batch_recipes_use_owned_temporary_storage() {
        let directory = tempfile::tempdir().unwrap();
        let recipes = json!((0..32).map(|index| json!({
            "layers": [{"id": index}], "depthMaps": {"depth": {"png": "x".repeat(512 * 1024)}}
        })).collect::<Vec<_>>());
        assert!(serde_json::to_vec(&recipes).unwrap().len() > 16 * 1024 * 1024);
        let request = prepare_worker_request(json!({
            "operation": "batch_create", "recipes": recipes, "recipe": recipes[0],
            "recipesPath": "/caller-supplied.json"
        }), directory.path()).unwrap();
        assert!(serde_json::to_vec(&request).unwrap().len() < 16 * 1024 * 1024);
        assert!(request.get("recipes").is_none());
        let path = std::path::PathBuf::from(request["recipesPath"].as_str().unwrap());
        assert_eq!(path.parent(), Some(directory.path()));
        let stored: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(stored, recipes);
        let request = prepare_worker_request(json!({"operation": "batch_create", "recipesPath": "/caller-supplied.json"}), directory.path()).unwrap();
        assert!(request.get("recipesPath").is_none());
        assert!(prepare_worker_request(json!({"operation": "batch_create", "recipes": {}}), directory.path()).is_err());
        drop(directory);
        assert!(!path.exists());
    }

    #[test]
    fn recipe_outcomes_and_worker_errors() {
        for response in [
            json!({"outcome": "loaded", "error": "", "recipe": {"layers": []}}),
            json!({"outcome": "missing", "error": "Recipe does not exist", "recipe": null}),
            json!({"saved": true}),
        ] {
            assert_eq!(worker_response(response.clone()), Ok(response));
        }
        assert_eq!(worker_response(json!({"error": "Recipe JSON is invalid"})),
                   Err("Recipe JSON is invalid".to_owned()));
    }

    #[test]
    fn cancellation_only_marks_the_requested_worker_operation() {
        use super::{control_scope, Engine, Scope};
        let control = Engine::default();
        let processing = Engine::default();
        let directory = tempfile::tempdir().unwrap();
        let path = |name: &str| directory.path().join(name);
        for scope in ["editor", "batch", "models"] {
            let target = control_scope(&json!({"operation":"model_download","scope":scope})).unwrap();
            control.queued.lock().unwrap().push((target, path(scope)));
        }
        assert!(control_scope(&json!({"operation":"batch_create"})).is_none());
        assert!(control_scope(&json!({"operation":"recipe_save","scope":"editor"})).is_none());
        let external = control_scope(&json!({"operation":"external_batch_run"})).unwrap();
        processing.queued.lock().unwrap().push((external, path("external")));
        let batch = control_scope(&json!({"operation":"batch_run"})).unwrap();
        control.cancel(batch).unwrap();
        assert!(path("batch").exists());
        assert!(!path("external").exists() && !path("editor").exists() && !path("models").exists());
        processing.cancel(Scope::External).unwrap();
        assert!(path("external").exists());
        control.cancel(Scope::EditorDownload).unwrap();
        assert!(path("editor").exists() && !path("models").exists());
    }

    #[test]
    fn newer_previews_cancel_old_renders_but_not_exports() {
        use super::{CancellationState, Engine};
        let engine = Engine::default();
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("cancel");
        *engine.cancellation.lock().unwrap() = CancellationState {
            operation: Some("detail".into()), path: Some(path.clone()), preview_generation: Some(5),
        };
        engine.supersede_preview(4).unwrap();
        engine.supersede_preview(5).unwrap();
        assert!(!path.exists());
        engine.supersede_preview(6).unwrap();
        assert!(path.exists());
        std::fs::remove_file(&path).unwrap();
        *engine.cancellation.lock().unwrap() = CancellationState {
            operation: Some("export".into()), path: Some(path.clone()), preview_generation: None,
        };
        engine.supersede_preview(7).unwrap();
        assert!(!path.exists());
    }
}

struct Worker {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
}
#[derive(Default)]
struct CancellationState {
    operation: Option<String>,
    path: Option<PathBuf>,
    preview_generation: Option<u64>,
}
impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
#[derive(Default, Clone)]
pub struct Engine {
    worker: Arc<Mutex<Option<Worker>>>,
    cancellation: Arc<Mutex<CancellationState>>,
    pending_processing_cancel: Arc<AtomicBool>,
    queued_processing: Arc<AtomicU64>,
    queued: Arc<Mutex<Vec<(Scope, PathBuf)>>>,
}

#[derive(Clone, Copy, PartialEq)]
enum Scope { Models, EditorDownload, Batch, External }

fn control_scope(request: &serde_json::Value) -> Option<Scope> {
    match request["operation"].as_str()? {
        "batch_run" => Some(Scope::Batch),
        "external_batch_run" => Some(Scope::External),
        "model_download" => Some(match request["scope"].as_str() {
            Some("batch") => Scope::Batch,
            Some("editor") => Scope::EditorDownload,
            _ => Scope::Models,
        }),
        "catalog" => Some(Scope::Models),
        _ => None,
    }
}
#[derive(Default, Clone)]
pub struct PreviewEngine(pub Engine);
#[derive(Default, Clone)]
pub struct ProcessingEngine(pub Engine, pub Arc<AtomicU64>);
#[derive(Default, Clone)]
pub struct ActivePreviewEngine {
    pub engine: Engine,
    pub generation: Arc<AtomicU64>,
}
impl Engine {
    fn cancel(&self, scope: Scope) -> Result<(), String> {
        let queued = self.queued.lock().map_err(|e| e.to_string())?;
        if let Some((_, path)) = queued.iter().find(|(target, _)| *target == scope) {
            std::fs::write(path, b"cancel").map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    // Register before waiting for the worker so cancellation belongs to this request.
    pub async fn submit(&self, app: tauri::AppHandle, request: serde_json::Value)
        -> Result<serde_json::Value, String> {
        let scope = control_scope(&request);
        let directory = tempfile::tempdir().map_err(|e| e.to_string())?;
        let path = directory.path().join("cancel");
        if let Some(scope) = scope {
            self.queued.lock().map_err(|e| e.to_string())?.push((scope, path.clone()));
        }
        let engine = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let result = engine.request_in(&app, request, None, &directory);
            if scope.is_some() {
                engine.queued.lock().map_err(|e| e.to_string())?.retain(|(_, p)| p != &path);
            }
            result
        }).await.map_err(|e| e.to_string())?
    }

    fn supersede_preview(&self, generation: u64) -> Result<(), String> {
        let active = self.cancellation.lock().map_err(|e| e.to_string())?;
        if active.preview_generation.is_some_and(|previous| previous < generation) {
            if let Some(path) = &active.path {
                std::fs::write(path, b"superseded").map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }
    pub fn request(
        &self,
        app: &tauri::AppHandle,
        request: serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        self.request_guarded(app, request, None)
    }
    pub fn request_guarded(
        &self,
        app: &tauri::AppHandle,
        request: serde_json::Value,
        generation: Option<(&AtomicU64, u64)>,
    ) -> Result<serde_json::Value, String> {
        let directory = tempfile::tempdir().map_err(|e| e.to_string())?;
        self.request_in(app, request, generation, &directory)
    }
    fn request_in(
        &self,
        app: &tauri::AppHandle,
        mut request: serde_json::Value,
        generation: Option<(&AtomicU64, u64)>,
        directory: &tempfile::TempDir,
    ) -> Result<serde_json::Value, String> {
        if let Some((_, expected)) = generation {
            self.supersede_preview(expected)?;
        }
        let mut guard = self.worker.lock().map_err(|e| e.to_string())?;
        if generation.is_some_and(|(current, expected)| current.load(Ordering::Acquire) != expected) {
            return Err("Preview superseded".into());
        }
        if guard.is_none() {
            let mut command = Command::new(crate::preview::engine_path()?);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                command.creation_flags(0x08000000); // CREATE_NO_WINDOW
            }
            #[cfg(target_os = "macos")]
            if let Some(directory) = crate::preview::engine_path()?.parent() {
                command.env("QT_PLUGIN_PATH", directory.join("../Resources/qt-plugins"));
            }
            if let Some(appdir) = std::env::var_os("APPDIR") {
                let mut plugin_paths = vec![PathBuf::from(appdir).join("usr/plugins")];
                if let Some(existing) = std::env::var_os("QT_PLUGIN_PATH") {
                    plugin_paths.extend(std::env::split_paths(&existing));
                }
                if let Ok(value) = std::env::join_paths(plugin_paths) {
                    command.env("QT_PLUGIN_PATH", value);
                }
            }
            let mut child = command.arg("--serve")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::inherit())
                .spawn()
                .map_err(|e| e.to_string())?;
            let input = child.stdin.take().unwrap();
            let output = BufReader::new(child.stdout.take().unwrap());
            *guard = Some(Worker {
                child,
                input,
                output,
            });
        }
        let cancel_path = directory.path().join("cancel");
        request["cancelPath"] = serde_json::json!(cancel_path);
        let operation = request["operation"].as_str().unwrap_or_default().to_string();
        let scope = control_scope(&request);
    let cancellable = ["process", "recompose", "export", "export_linear", "segment", "depth"].contains(&operation.as_str());
        *self.cancellation.lock().map_err(|e| e.to_string())? = CancellationState {
            operation: Some(operation), path: Some(cancel_path.clone()),
            preview_generation: generation.map(|(_, expected)| expected),
        };
        if cancellable && self.pending_processing_cancel.swap(false, Ordering::AcqRel) {
            std::fs::write(&cancel_path, b"cancel").map_err(|e| e.to_string())?;
        }
        let result = (|| {
            if generation.is_some_and(|(current, expected)| current.load(Ordering::Acquire) != expected) {
                return Err("Preview superseded".into());
            }
            let request = prepare_worker_request(request, directory.path())?;
            let worker = guard.as_mut().unwrap();
            writeln!(worker.input, "{}", request)
                .and_then(|_| worker.input.flush())
                .map_err(|e| e.to_string())?;
            loop {
                let mut line = String::new();
                if worker
                    .output
                    .read_line(&mut line)
                    .map_err(|e| e.to_string())?
                    == 0
                {
                    return Err("RAW engine stopped unexpectedly; retry to restart it".into());
                }
                let response: serde_json::Value =
                    serde_json::from_str(&line).map_err(|e| e.to_string())?;
                if response.get("progress").is_some() {
                    let event = if scope == Some(Scope::Models) { "rawlab-model-progress" } else { "rawlab-progress" };
                    let _ = app.emit(event, &response);
                    continue;
                }
                return worker_response(response);
            }
        })();
        *self.cancellation.lock().map_err(|e| e.to_string())? = CancellationState::default();
        // Application errors leave the line-oriented worker usable. Restart only
        // when the child actually exited so one stale cache ID cannot flush every
        // other decoded or processed result.
        if result.is_err() && guard.as_mut()
            .and_then(|worker| worker.child.try_wait().ok().flatten()).is_some() {
                *guard = None;
        }
        result
    }
}

pub(crate) fn source_version(path: &std::path::Path) -> Result<String, String> {
    let info = path.metadata().map_err(|e| e.to_string())?;
    let base = format!("{}:{}", info.len(), info.modified().ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_nanos()).unwrap_or(0));
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        return Ok(format!("{base}:{}:{}:{}:{}", info.dev(), info.ino(), info.ctime(), info.ctime_nsec()));
    }
    #[cfg(not(unix))]
    Ok(base)
}

#[tauri::command]
pub fn raw_source_version(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let input = PathBuf::from(&path);
    let canonical = input.canonicalize().map_err(|e| e.to_string())?;
    if !app.fs_scope().is_allowed(&input) || !app.fs_scope().is_allowed(&canonical) {
        return Err("Select the source using Import first".into());
    }
    source_version(&canonical)
}

#[tauri::command]
pub fn cancel_processing(engine: tauri::State<'_, ProcessingEngine>, control: tauri::State<'_, Engine>, scope: Option<String>) -> Result<(), String> {
    match scope.as_deref() {
        Some("models") => return control.cancel(Scope::Models),
        Some("editor") => return control.cancel(Scope::EditorDownload),
        Some("external") => return engine.0.cancel(Scope::External),
        None => (),
        _ => return Err("Unknown cancellation scope".into()),
    }
    let cancellation = engine.0.cancellation.lock().map_err(|e| e.to_string())?;
    let cancellable = cancellation.operation.as_deref()
        .is_some_and(|operation| ["process", "recompose", "export", "export_linear", "segment", "depth"].contains(&operation));
    if cancellable {
        if let Some(path) = cancellation.path.as_ref() {
            std::fs::write(path, b"cancel").map_err(|e| e.to_string())?;
        }
    } else if engine.0.queued_processing.load(Ordering::Acquire) > 0 {
        engine.0.pending_processing_cancel.store(true, Ordering::Release);
    }
    Ok(())
}

#[tauri::command]
pub fn supersede_previews(engine: tauri::State<'_, ProcessingEngine>) -> Result<(), String> {
    let generation = engine.1.fetch_add(1, Ordering::AcqRel) + 1;
    engine.0.supersede_preview(generation)
}

#[tauri::command]
pub fn cancel_batch_processing(engine: tauri::State<'_, Engine>) -> Result<(), String> {
    engine.cancel(Scope::Batch)
}

#[tauri::command]
pub async fn processing_models(
    app: tauri::AppHandle,
    engine: tauri::State<'_, ProcessingEngine>,
) -> Result<serde_json::Value, String> {
    let engine = engine.inner().0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        engine.request(&app, serde_json::json!({"operation":"models"}))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn desktop_control(app: tauri::AppHandle, engine: tauri::State<'_,Engine>, request: serde_json::Value) -> Result<serde_json::Value,String> {
    let operation=request["operation"].as_str().ok_or("Missing operation")?;
    if !["settings","settings_save","settings_probe","settings_test_gpu","model_add","model_remove","model_open_folder","catalog","model_download","library_list","library_add","library_remove","library_metadata","library_metadata_save","preset_list","preset_load","preset_save","preset_delete","recipe_load","recipe_save","batch_create","batch_status","batch_retry","batch_cancel","batch_discard","batch_run"].contains(&operation) {return Err("Unsupported desktop operation".into());}
    if ["settings_save", "settings_probe", "settings_test_gpu"].contains(&operation) {
        validate_runtime_override(request.get("runtimeLibrary"), |file| app.fs_scope().is_allowed(file))?;
    }
    if operation == "settings_test_gpu" {
        // A provider may fail during initialization. Keep the test out of the persistent workers.
        return Engine::default().submit(app, request).await;
    }
    if ["model_add","recipe_load","recipe_save"].contains(&operation) {
        let path=request["path"].as_str().ok_or("Missing path")?;
        if !app.fs_scope().is_allowed(path) {return Err("Select the file/folder first".into());}
    }
    if operation == "batch_create" {
        for path in request["sources"].as_array().ok_or("Missing sources")? {
            if !app.fs_scope().is_allowed(path.as_str().ok_or("Invalid source path")?) {return Err("Select the batch sources first".into());}
        }
        let directory = request["outputDirectory"].as_str().ok_or("Missing output directory")?;
        if !app.fs_scope().is_allowed(directory) {return Err("Select the batch output directory first".into());}
    }
    if operation == "library_metadata" || operation == "library_metadata_save" {
        let path = request["path"].as_str().ok_or("Missing metadata path")?;
        if !app.fs_scope().is_allowed(path) {return Err("Select the photograph first".into());}
    }
    if operation=="library_add"||operation=="library_remove" {
        for path in request["paths"].as_array().ok_or("Missing paths")? {
            if !app.fs_scope().is_allowed(path.as_str().ok_or("Invalid path")?) {return Err("Select the photographs first".into());}
        }
    }
    let restore=operation=="library_list";
    let response = engine.submit(app.clone(), request).await?;
    if restore {if let Some(paths)=response["paths"].as_array(){for path in paths {if let Some(p)=path.as_str(){app.fs_scope().allow_file(p).map_err(|e|e.to_string())?;}}}}
    Ok(response)
}

#[tauri::command]
pub async fn process_raw(
    app: tauri::AppHandle,
    session: tauri::State<'_, Option<crate::integration::ExternalSession>>,
    engine: tauri::State<'_, ProcessingEngine>,
    path: String,
    recipe: serde_json::Value,
    high_quality: bool,
    output: Option<String>,
    output_kind: Option<String>,
    points: Option<serde_json::Value>,
    operation: Option<String>,
    preview_size: Option<i32>,
    result_id: Option<String>,
    residual: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let input = PathBuf::from(&path);
    let canonical = input.canonicalize().map_err(|e| e.to_string())?;
    if !app.fs_scope().is_allowed(&input) || !app.fs_scope().is_allowed(&canonical) {
        return Err("Select the source using Import first".into());
    }
    if let Some(ref destination) = output {
        if let Some(session) = session.inner() {
            session.validate_export(&path, destination)?;
        }
        if !PathBuf::from(destination).is_absolute() || !app.fs_scope().is_allowed(destination) {
            return Err("Choose the DNG destination using the Save dialog".into());
        }
    }
    let operation = if points.is_some() {
        "segment"
    } else if output.is_some() {
        if output_kind.as_deref() == Some("linear-rgb") { "export_linear" } else { "export" }
    } else if operation.as_deref() == Some("recompose") {
        "recompose"
    } else if operation.as_deref() == Some("depth") {
        "depth"
    } else {
        "process"
    };
    let version = source_version(&canonical)?;
    let size = preview_size.unwrap_or(4096).clamp(256, 4096);
    let mut request = serde_json::json!({"operation":operation, "path":canonical.clone(), "recipe":recipe, "size":size, "quality":if high_quality{"high"}else{"fast"}, "output":output, "points":points, "resultId":result_id, "residual":residual});
    if operation == "export_linear" && session.inner().is_some() {
        request["darktableHandoff"] = serde_json::json!(true);
    }
    let state = engine.inner();
    let generation = state.1.fetch_add(1, Ordering::AcqRel) + 1;
    let current_generation = state.1.clone();
    let engine = state.0.clone();
    engine.supersede_preview(generation)?;
    engine.queued_processing.fetch_add(1, Ordering::AcqRel);
    tauri::async_runtime::spawn_blocking(move || {
        let guard = (operation == "recompose").then_some((&*current_generation, generation));
        let result = engine.request_guarded(&app, request, guard).and_then(|mut response| {
            let current = source_version(&canonical)?;
            if current != version { return Err("Source changed while processing; retry".into()); }
            response["sourceVersion"] = serde_json::json!(current);
            Ok(response)
        });
        if engine.queued_processing.fetch_sub(1, Ordering::AcqRel) == 1 {
            engine.pending_processing_cancel.store(false, Ordering::Release);
        }
        result
    })
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn render_processed(
    app: tauri::AppHandle,
    engine: tauri::State<'_, ProcessingEngine>,
    path: String,
    high_quality: bool,
    result_id: String,
    recipe: serde_json::Value,
    size: u32,
    residual: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let input = PathBuf::from(&path);
    let canonical = input.canonicalize().map_err(|e| e.to_string())?;
    if !app.fs_scope().is_allowed(&input) || !app.fs_scope().is_allowed(&canonical) {
        return Err("Select the source using Import first".into());
    }
    let version = source_version(&canonical)?;
    let state = engine.inner();
    let generation = state.1.fetch_add(1, Ordering::AcqRel) + 1;
    let current_generation = state.1.clone();
    let engine = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
      let mut response = engine.request_guarded(&app, serde_json::json!({
          "operation": "processed_preview", "path": canonical.clone(), "size": size.clamp(128, 4096),
          "quality": if high_quality { "high" } else { "fast" }, "resultId": result_id,
          "recipe": recipe, "residual": residual
      }), Some((&current_generation, generation)))?;
       let current = source_version(&canonical)?;
       if current != version { return Err("Source changed while rendering; retry".into()); }
       response["sourceVersion"] = serde_json::json!(current);
      Ok(response)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn render_raw_detail(
    app: tauri::AppHandle,
    engine: tauri::State<'_, ProcessingEngine>,
    path: String,
    target: String,
    result_id: Option<String>,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
    recipe: serde_json::Value,
    high_quality: Option<bool>,
    residual: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > 16 * 1024 * 1024 {
        return Err("Invalid source preview region".into());
    }
    if x > i32::MAX as u32 || y > i32::MAX as u32 || width > i32::MAX as u32 || height > i32::MAX as u32 {
        return Err("Source preview region is out of range".into());
    }
    if !matches!(target.as_str(), "original" | "processed" | "residual") {
        return Err("Invalid source preview target".into());
    }
    let input = PathBuf::from(&path);
    let canonical = input.canonicalize().map_err(|e| e.to_string())?;
    if !app.fs_scope().is_allowed(&input) || !app.fs_scope().is_allowed(&canonical) {
        return Err("Select the source using Import first".into());
    }
    let version = source_version(&canonical)?;
    let current_generation = engine.inner().1.clone();
    let generation = current_generation.fetch_add(1, Ordering::AcqRel) + 1;
    let engine = engine.inner().0.clone();
    tauri::async_runtime::spawn_blocking(move || {
      let mut response = engine.request_guarded(&app, serde_json::json!({
        "operation":"detail", "path":canonical.clone(), "target":target, "resultId":result_id,
        "x":x, "y":y, "width":width, "height":height, "recipe":recipe, "residual":residual,
        "quality": if high_quality.unwrap_or(true) { "high" } else { "fast" }
      }), Some((&current_generation, generation)))?;
      let current = source_version(&canonical)?;
      if current != version { return Err("Source changed while rendering detail; retry".into()); }
      response["sourceVersion"] = serde_json::json!(current);
      Ok(response)
    }).await.map_err(|e| e.to_string())?
}
