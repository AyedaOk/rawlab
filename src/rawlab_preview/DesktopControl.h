#pragma once
#include "ProcessingSession.h"
#include "PictureLibraryStore.h"
#include "PictureRecipe.h"
#include "ModelDownloader.h"
#include "ModelInventory.h"
#include "BatchQueueStore.h"
#include "BatchModelSnapshot.h"
#include "BatchRecipeSnapshot.h"
#include <QFileInfo>
#include <QDir>
#include <QJsonValue>
#include <QEventLoop>
#include <QLockFile>
#include <QProcess>
#include <QTimer>
#include <QUuid>
#include <QCryptographicHash>
#include <algorithm>
#include <functional>
#include <stdexcept>
#include <utility>

inline QJsonObject batchJson(const BatchQueue &queue)
{
  QJsonArray jobs;
  for(const auto &job : queue.jobs)
    jobs.push_back(QJsonObject{{"source", job.source}, {"output", job.output},
      {"state", static_cast<int>(job.state)}, {"message", job.message},
      {"completed", job.state == BatchQueue::State::Completed}});
  return {{"snapshot", queue.snapshotId}, {"jobs", jobs},
          {"completed", queue.completed()}, {"remaining", queue.remaining()}};
}

inline QJsonObject batchStatusJson()
{
  try
  {
    if(const auto queue = loadVerifiedBatchQueue()) return batchJson(*queue);
    return {{"snapshot", QJsonValue::Null}, {"jobs", QJsonArray{}}, {"completed", 0}, {"remaining", 0}};
  }
  catch(const std::exception &error)
  {
    // Even a malformed checkpoint needs an identity for conditional discard.
    const auto hash = BatchQueueStore::hashFile(BatchQueueStore::directory() + "/current.json");
    return {{"snapshot", "damaged:" + hash}, {"recoveryError", QString::fromUtf8(error.what())},
            {"jobs", QJsonArray{}}, {"completed", 0}, {"remaining", 0}};
  }
}

inline void requireBatchSnapshot(const QJsonObject &request, const QString &snapshot)
{
  if(snapshot.isEmpty() || request["snapshot"].toString() != snapshot)
    throw std::runtime_error{"Saved batch changed. Reload the batch before continuing."};
}

inline QJsonObject desktopControl(const QJsonObject &request, const std::function<void(QJsonObject)> &progress)
{
  const auto operation=request["operation"].toString();
  auto settings=ApplicationSettingsStore{}.load();
  if(operation=="settings_test_gpu")
  {
    const auto runtime = request["runtimeLibrary"].toString(settings.onnxRuntimeLibrary);
    const auto provider = request["provider"].toString(settings.onnxProvider);
    const auto deviceId = request.contains("deviceId") ? request["deviceId"].toInt(-1) : settings.onnxDeviceId;
    const auto tested = rawlab::ai::OnnxSession::testGpu({provider.toStdString(), deviceId, runtime.toStdString()});
    return {{"provider",QString::fromStdString(tested.name)},{"deviceId",deviceId}};
  }
  if(operation=="settings" || operation=="settings_probe")
  {
    QJsonArray providers;
    QString runtimeError, runtimeVersion;
    const auto runtime = operation == "settings_probe"
      ? request["runtimeLibrary"].toString(settings.onnxRuntimeLibrary) : settings.onnxRuntimeLibrary;
    try {
      const auto info = rawlab::ai::OnnxSession::probeRuntime(runtime.toStdString());
      runtimeVersion = QString::fromStdString(info.version);
      for(const auto &p : info.providers)
        providers.push_back(QJsonObject{{"id",QString::fromStdString(p.id)},{"name",QString::fromStdString(p.name)}});
    }
    catch(const std::exception &e){runtimeError=QString::fromUtf8(e.what());}
    if(operation == "settings_probe")
      return {{"providers",providers},{"runtimeVersion",runtimeVersion},{"runtimeError",runtimeError}};
    auto result=ProcessingSession::models(settings);QJsonArray sam;
    for(const auto &m : settings.samModels)
    {
      sam.push_back(QJsonObject{{"id",m.id},{"name",m.name},{"folder",m.folder},{"sourceId",m.sourceId},
        {"version",m.version},{"origin",m.origin},
        {"available",modelFilesAvailable(m,m.folder,"mask")}});
    }
    result["sam"]=sam;result["activeSamModelId"]=settings.activeSamModelId;result["providers"]=providers;
    result["runtimeLibrary"]=settings.onnxRuntimeLibrary;result["deviceId"]=settings.onnxDeviceId;result["runtimeError"]=runtimeError;
    result["runtimeVersion"]=runtimeVersion;
    result["linearDngJpegXl"]=settings.linearDngJpegXl;
    addModelInventory(result, settings);
    return result;
  }
  if(operation=="settings_save")
  {
    if(request.contains("linearDngJpegXl"))
    {
      if(!request["linearDngJpegXl"].isBool()) throw std::runtime_error{"Invalid Linear RGB DNG compression"};
      settings.linearDngJpegXl = request["linearDngJpegXl"].toBool();
    }
    const auto provider=request["provider"].toString("auto");
    if(provider!="auto" && provider!="cpu" && provider!="cuda" && provider!="rocm" && provider!="tensorrt") throw std::runtime_error{"Unsupported ONNX provider"};
    const auto deviceId=request["deviceId"].toInt(-1);if(deviceId<0) throw std::runtime_error{"Device ID must be non-negative"};
    if(request.contains("runtimeLibrary"))
    {
      const auto runtime = request["runtimeLibrary"].toString();
      if(!request["runtimeLibrary"].isString() || (!runtime.isEmpty() && !QFileInfo{runtime}.isFile()))
        throw std::runtime_error{"Invalid ONNX Runtime library path"};
      settings.onnxRuntimeLibrary = runtime;
    }
    const auto active=request["activeSamModelId"].toString();
    if(!active.isEmpty() && ApplicationSettingsStore::samModelById(settings,active).id.isEmpty()) throw std::runtime_error{"Selected SAM model is not installed"};
    settings.onnxProvider=provider;settings.onnxDeviceId=deviceId;settings.activeSamModelId=active;
    if(request.contains("activeDepthModelId"))
    {
      const auto depthId = request["activeDepthModelId"].toString();
      if(!depthId.isEmpty() && std::none_of(settings.depthModels.begin(), settings.depthModels.end(),
        [&](const auto &model) { return model.id == depthId; })) throw std::runtime_error{"Selected depth model is not configured"};
      settings.activeDepthModelId = depthId;
    }
    const auto saveDefault = [&](const QString &key, auto &value, const auto &models) {
      if(!request.contains(key)) return;
      const auto id = request[key].toString();
      if(!id.isEmpty() && std::none_of(models.begin(), models.end(),
        [&](const auto &model) { return model.id == id; })) throw std::runtime_error{"Selected default model is not configured"};
      value = id;
    };
    saveDefault("defaultDenoiseModelId", settings.defaultDenoiseModelId, settings.denoiseModels);
    saveDefault("defaultSharpenModelId", settings.defaultSharpenModelId, settings.sharpenModels);
    ApplicationSettingsStore{}.save(settings);return {{"saved",true}};
  }
  if(operation == "model_open_folder")
  {
    const auto folder = configuredModelFolder(settings, request["task"].toString(), request["id"].toString());
    if(folder.isEmpty()) throw std::runtime_error{"Model folder is missing"};
    const auto launch = [](const QString &program, const QStringList &arguments) {
      QProcess opener;
      opener.setProgram(program);
      opener.setArguments(arguments);
      opener.setStandardOutputFile(QProcess::nullDevice());
      opener.setStandardErrorFile(QProcess::nullDevice());
      return opener.startDetached();
    };
#if defined(Q_OS_WIN)
    const bool opened = launch(QDir{qEnvironmentVariable("SystemRoot")}.filePath("explorer.exe"),
      {QDir::toNativeSeparators(folder)});
#elif defined(Q_OS_MACOS)
    const bool opened = launch("/usr/bin/open", {folder});
#else
    const bool opened = launch("xdg-open", {folder}) || launch("gio", {"open", folder});
#endif
    if(!opened) throw std::runtime_error{"Could not open the model folder"};
    return {{"opened", true}};
  }
  if(operation=="model_add" || operation=="model_remove")
  {
    const auto task=request["task"].toString(),id=request["id"].toString(),path=request["path"].toString(),name=request["name"].toString();
    if(operation=="model_remove")
    {
      const auto removeFiles = [&](const auto &model) {
        if(model.id != id) return;
        if((model.origin == "verified" || request.contains("modelVersion"))
           && (!request["modelVersion"].isString() || request["modelVersion"].toString() != model.version
               || model.origin != "verified"))
          throw std::runtime_error{"The installed model changed. Refresh the model list and confirm removal again."};
        if(model.origin != "verified") return;
        const auto safeComponent = [](const QString &value) {
          return !value.isEmpty() && value != "." && value != ".."
            && !value.contains('/') && !value.contains('\\');
        };
        if(!safeComponent(model.sourceId) || !safeComponent(model.version))
          throw std::runtime_error{"Invalid managed model directory"};
        const QString root = ModelDownloader{}.modelRoot();
        const QString source = QDir{root}.filePath(model.sourceId);
        const QString directory = QDir{source}.filePath(model.version);
        if(QFileInfo{root}.isSymLink() || QFileInfo{source}.isSymLink() || QFileInfo{directory}.isSymLink())
          throw std::runtime_error{"Refusing to delete a linked model directory"};
        if(QFileInfo::exists(directory) && !QDir{directory}.removeRecursively())
          throw std::runtime_error{"Could not remove model files; registration was kept. Retry removal."};
        settings.removedCatalogModelIds.insert(model.sourceId);
      };
      if(task=="denoise") for(const auto &model:settings.denoiseModels) removeFiles(model);
      if(task=="sharpen") for(const auto &model:settings.sharpenModels) removeFiles(model);
      if(task=="mask") for(const auto &model:settings.samModels) removeFiles(model);
      if(task=="depth") for(const auto &model:settings.depthModels) removeFiles(model);
      settings.denoiseModels.removeIf([&](const auto &m){return task=="denoise"&&m.id==id;});
      settings.sharpenModels.removeIf([&](const auto &m){return task=="sharpen"&&m.id==id;});
      settings.samModels.removeIf([&](const auto &m){return task=="mask"&&m.id==id;});
      settings.depthModels.removeIf([&](const auto &m){return task=="depth"&&m.id==id;});
      if(task=="denoise"&&settings.defaultDenoiseModelId==id)settings.defaultDenoiseModelId.clear();
      if(task=="sharpen"&&settings.defaultSharpenModelId==id)settings.defaultSharpenModelId.clear();
      if(task=="depth"&&settings.activeDepthModelId==id)
        settings.activeDepthModelId=firstAvailableModelId(settings.depthModels, &DepthModelDefinition::path, task);
      if(task=="mask"&&settings.activeSamModelId==id)
        settings.activeSamModelId=firstAvailableModelId(settings.samModels, &SamModelDefinition::folder, task);
    }
    else
    {
      if(name.trimmed().isEmpty() || (task!="denoise"&&task!="sharpen"&&task!="mask"&&task!="depth"))throw std::runtime_error{"Invalid local model definition"};
      if(task=="depth" && request["adapter"].toString()!="depth-anything-v2-v1")throw std::runtime_error{"Unsupported depth model adapter"};
      if(task=="mask" ? !QFileInfo{QDir{path}.filePath("encoder.onnx")}.isFile()||!QFileInfo{QDir{path}.filePath("decoder.onnx")}.isFile() : !QFileInfo{path}.isFile())throw std::runtime_error{"Model files are missing"};
      const auto normalized=QFileInfo{path}.absoluteFilePath();
      const auto digest=QCryptographicHash::hash(normalized.toUtf8(),QCryptographicHash::Sha256).toHex().left(24);
      ApplicationSettingsStore::registerInstalledModel(settings,QStringLiteral("local:%1").arg(QString::fromLatin1(digest)),name,task,request["adapter"].toString(),normalized,"local","manual");
    }
    ApplicationSettingsStore{}.save(settings);return {{"saved",true}};
  }
  if(operation=="catalog" || operation=="model_download")
  {
    const QString selectedId = request["id"].toString(), selectedVersion = request["modelVersion"].toString();
    if(operation == "model_download" && selectedId.isEmpty()) throw std::runtime_error{"Missing model ID"};
    if(QFileInfo::exists(request["cancelPath"].toString())) throw std::runtime_error{"Download cancelled"};
    ModelDownloader downloader;QEventLoop loop;QString error;
    QList<std::pair<ModelCatalogEntry, bool>> releases;
    QObject::connect(&downloader, &ModelDownloader::catalogModelFound, &loop, [&](const ModelCatalogEntry &entry, bool onDisk) {
      for(auto &release : releases)
        if(release.first.id == entry.id && release.first.version == entry.version)
        {
          release = {entry, onDisk};
          return;
        }
      releases.append(std::pair{entry, onDisk});
    });
    bool installed = false;
    QObject::connect(&downloader, &ModelDownloader::modelInstalled, &loop, [&](QString id, QString name, QString version, QString task, QString adapter, QString location) {
      if(operation == "model_download" && (id != selectedId || (!selectedVersion.isEmpty() && version != selectedVersion)))
        return;
      ModelCatalogEntry entry;
      entry.id = id;
      entry.task = task;
      entry.version = version;
      const QString current = registeredCatalogVersion(settings, entry);
      if(operation == "catalog")
      {
        if(!shouldDiscoverCatalogRelease(settings, entry)) return;
      }
      else if(!current.isEmpty() && current != version && !ModelCatalog::isNewerVersion(version, current))
      {
        error = "The catalog release is not newer than the registered model.";
        return;
      }
      ApplicationSettingsStore::registerInstalledModel(settings, id, name, task, adapter, location, version);
      if(operation == "model_download") settings.removedCatalogModelIds.remove(id);
      installed = true;
    });
    QObject::connect(&downloader,&ModelDownloader::progressChanged,&loop,[&](int percent){progress({{"progress",percent},{"total",100},{"stage","Downloading model"}});});
    QObject::connect(&downloader,&ModelDownloader::failed,&loop,[&](QString message){error=message;loop.quit();});
    QObject::connect(&downloader,&ModelDownloader::finished,&loop,&QEventLoop::quit);
    QTimer cancel;cancel.setInterval(100);QObject::connect(&cancel,&QTimer::timeout,&loop,[&]{if(QFileInfo::exists(request["cancelPath"].toString())){error="Download cancelled";downloader.cancel();loop.quit();}});cancel.start();
    QTimer::singleShot(0,&downloader,[&]{if(operation=="catalog")downloader.refreshCatalog();else downloader.start({selectedId}, selectedVersion);});
    loop.exec();
    if(installed) ApplicationSettingsStore{}.save(settings);
    if(!error.isEmpty())throw std::runtime_error{error.toStdString()};
    QJsonArray entries;
    for(const auto &[entry, onDisk] : releases) entries.append(catalogModelJson(settings, entry, onDisk));
    return {{"catalog", entries}, {"cached", downloader.usingCachedCatalog()}};
  }
  if(operation=="library_list" || operation=="library_add" || operation=="library_remove")
  {
    PictureLibraryStore store;QStringList paths;for(const auto &p:request["paths"].toArray())paths.push_back(p.toString());
    if(operation=="library_add")store.addFiles(paths);
    if(operation=="library_remove")store.removeFiles(paths);
    return {{"paths",QJsonArray::fromStringList(store.files())}};
  }
  if(operation == "library_metadata" || operation == "library_metadata_save")
  {
    const QString path = request["path"].toString();
    if(path.isEmpty()) throw std::runtime_error{"Missing library metadata path"};
    PictureLibraryStore store;
    if(operation == "library_metadata_save")
    {
      QStringList labels;
      for(const auto &label : request["labels"].toArray()) labels.push_back(label.toString());
      store.saveMetadata(path, request["rating"].toInt(0), labels);
    }
    const auto metadata = store.metadata(path);
    return {{"rating", metadata.rating}, {"labels", QJsonArray::fromStringList(metadata.labels)}};
  }
  std::unique_ptr<QLockFile> batchLock;
  if(operation.startsWith("batch_"))
  {
    batchLock = std::make_unique<QLockFile>(BatchQueueStore::directory() + "/queue.lock");
    batchLock->setStaleLockTime(0);
    if(!batchLock->tryLock(0)) throw std::runtime_error{"Batch queue is open in another RawLab process"};
  }
  if(operation == "batch_discard")
  {
    requireBatchSnapshot(request, batchStatusJson()["snapshot"].toString());
    if(!QFile::remove(BatchQueueStore::directory() + "/current.json")
       && QFileInfo::exists(BatchQueueStore::directory() + "/current.json"))
      throw std::runtime_error{"Cannot discard damaged batch recovery file"};
    QFile::remove(batchModelPendingPath());
    BatchQueueStore::pruneSnapshots();
    return batchStatusJson();
  }
  if(operation == "batch_create")
  {
    const auto existing = loadVerifiedBatchQueue();
    if(existing && existing->remaining())
      throw std::runtime_error{"An unfinished batch already exists; resume, retry, or cancel it first"};
    const auto sourceValues = request["sources"].toArray();
    QStringList sources;
    for(const auto &value : sourceValues) sources.push_back(value.toString());
    const QString directory = request["outputDirectory"].toString();
    if(sources.isEmpty() || directory.isEmpty() || !QFileInfo{directory}.isDir())
      throw std::runtime_error{"Batch requires source files and an output directory"};
    auto recipes = request["recipes"].toArray();
    if(request.contains("recipesPath"))
    {
      QFile file{request["recipesPath"].toString()};
      if(!file.open(QIODevice::ReadOnly)) throw std::runtime_error{"Cannot read staged batch recipes"};
      QJsonParseError error;
      const auto document = QJsonDocument::fromJson(file.readAll(), &error);
      if(error.error != QJsonParseError::NoError || !document.isArray())
        throw std::runtime_error{"Invalid staged batch recipes"};
      recipes = document.array();
    }
    if(!recipes.isEmpty() && (recipes.size() != sources.size()
       || std::any_of(recipes.begin(), recipes.end(), [](const auto &recipe) { return !recipe.isObject(); })))
      throw std::runtime_error{"Batch requires one recipe per photograph"};
    auto recipe = toQtRecipe(request["recipe"].toObject(), request["width"].toInt(1024),
                             request["height"].toInt(1024));
    BatchQueue queue = BatchQueue::create(sources, directory, std::move(recipe), settings);
    if(!recipes.isEmpty() && queue.jobs.size() != static_cast<std::size_t>(recipes.size()))
      throw std::runtime_error{"Duplicate batch sources have ambiguous per-photo recipes"};
    queue.temporary = request["temporary"].toBool(false);
    queue.requiresRecipes = !recipes.isEmpty();
    queue.requiresModels = true;
    try
    {
      if(!queue.temporary)
      {
        BatchQueueStore::createSnapshot(queue);
        if(!recipes.isEmpty()) saveBatchRecipeSnapshots(queue, recipes);
        saveBatchModelSnapshot(queue);
      }
      BatchQueueStore::save(queue);
    }
    catch(...)
    {
      if(!queue.temporary) BatchQueueStore::pruneSnapshots(existing ? existing->snapshotId : QString{});
      throw;
    }
    if(!queue.temporary) BatchQueueStore::pruneSnapshots(queue.snapshotId);
    return batchJson(queue);
  }
  if(operation == "batch_status") return batchStatusJson();
  if(operation == "batch_retry")
  {
    auto queue = loadVerifiedBatchQueue();
    if(!queue) throw std::runtime_error{"No recoverable batch exists"};
    requireBatchSnapshot(request, queue->snapshotId);
    for(auto &job : queue->jobs)
      if(job.state == BatchQueue::State::Failed || job.state == BatchQueue::State::Cancelled)
        job.state = BatchQueue::State::Pending;
    BatchQueueStore::save(*queue);
    return batchJson(*queue);
  }
  if(operation == "batch_cancel")
  {
    auto queue = loadVerifiedBatchQueue();
    if(!queue) throw std::runtime_error{"No recoverable batch exists"};
    requireBatchSnapshot(request, queue->snapshotId);
    for(auto &job : queue->jobs)
      if(job.state == BatchQueue::State::Pending || job.state == BatchQueue::State::Running)
        job.state = BatchQueue::State::Cancelled;
    BatchQueueStore::save(*queue);
    return batchJson(*queue);
  }
  if(operation=="preset_list")return {{"names",QJsonArray::fromStringList(PictureRecipeStore{}.presetNames())}};
  if(operation=="preset_delete"){PictureRecipeStore{}.removePreset(request["name"].toString());return {{"saved",true}};}
  if(operation=="preset_save" || operation=="recipe_save")
  {
    auto recipe=toQtRecipe(request["recipe"].toObject(),request["width"].toInt(1024),request["height"].toInt(1024));
    if(operation=="preset_save")PictureRecipeStore{}.savePreset(request["name"].toString(),recipe);
    else PictureRecipeStore{}.save(request["path"].toString(),recipe);
    return {{"saved",true}};
  }
  if(operation=="preset_load" || operation=="recipe_load")
  {
    const auto result=operation=="preset_load"
      ? PictureRecipeStore{}.loadPresetResult(request["name"].toString(),request["width"].toInt(1024),request["height"].toInt(1024))
      : PictureRecipeStore{}.loadResult(request["path"].toString(),request["width"].toInt(1024),request["height"].toInt(1024));
    return {{"outcome",pictureRecipeLoadOutcomeName(result.outcome)},
            {"error",result.message},
            {"recipe",result.recipe?QJsonValue{fromQtRecipe(*result.recipe)}:QJsonValue{QJsonValue::Null}}};
  }
  throw std::runtime_error{"Unknown control request"};
}
