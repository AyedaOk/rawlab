#pragma once

#include "ApplicationSettings.h"
#include "ModelCatalog.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonObject>
#include <QSet>

#include <algorithm>

inline QString modelFolder(const QString &location, bool split)
{
  if(location.isEmpty()) return {};
  const QFileInfo info{split ? location : QFileInfo{location}.absolutePath()};
  return info.isDir() ? info.canonicalFilePath() : QString{};
}

inline QString configuredModelFolder(const ApplicationSettingsData &settings, const QString &task, const QString &id)
{
  if(id.isEmpty()) return {};
  const auto find = [&](const auto &models, auto location, bool split = false) -> QString {
    for(const auto &model : models)
      if(model.id == id) return modelFolder(model.*location, split);
    return {};
  };
  if(task == "denoise") return find(settings.denoiseModels, &DenoiseModelDefinition::path);
  if(task == "sharpen") return find(settings.sharpenModels, &SharpenModelDefinition::path);
  if(task == "depth") return find(settings.depthModels, &DepthModelDefinition::path);
  if(task == "mask") return find(settings.samModels, &SamModelDefinition::folder, true);
  return {};
}

inline ModelManifest managedModelManifest(const auto &model, const QString &path, const QString &task)
{
  if(path.isEmpty() || (model.origin != "verified" && model.origin != "default")) return {};
  const QDir directory{task == "mask" ? path : QFileInfo{path}.absolutePath()};
  QFile file{directory.filePath("model.json")};
  if(!file.open(QIODevice::ReadOnly)) return {};
  const auto manifest = ModelCatalog::parseManifest(file.readAll());
  if(manifest.id == model.sourceId && manifest.version == model.version
     && manifest.task == task && manifest.adapter == model.adapter)
    return manifest;
  return {};
}

inline bool modelFilesAvailable(const auto &model, const QString &path, const QString &task)
{
  if(path.isEmpty()) return false;
  const bool split = task == "mask";
  const QDir directory{split ? path : QFileInfo{path}.absolutePath()};
  if(split ? (!QFileInfo{directory.filePath("encoder.onnx")}.isFile()
              || !QFileInfo{directory.filePath("decoder.onnx")}.isFile())
           : !QFileInfo{path}.isFile()) return false;
  const auto manifest = managedModelManifest(model, path, task);
  if(manifest.files.isEmpty()) return model.origin != "verified";
  return std::all_of(manifest.files.begin(), manifest.files.end(), [&](const auto &entry) {
    const QFileInfo file{directory.filePath(entry.name)};
    return file.isFile() && file.size() == entry.size;
  });
}

inline QString firstAvailableModelId(const auto &models, auto location, const QString &task)
{
  for(const auto &model : models)
    if(modelFilesAvailable(model, model.*location, task)) return model.id;
  return {};
}

inline QString registeredCatalogVersion(const ApplicationSettingsData &settings, const ModelCatalogEntry &entry, bool requireFiles = false)
{
  const auto find = [&](const auto &models, auto location) -> QString {
    for(const auto &model : models)
      if(model.sourceId == entry.id && model.origin == "verified"
         && (!requireFiles || modelFilesAvailable(model, model.*location, entry.task)))
        return model.version;
    return {};
  };
  if(entry.task == "denoise") return find(settings.denoiseModels, &DenoiseModelDefinition::path);
  if(entry.task == "sharpen") return find(settings.sharpenModels, &SharpenModelDefinition::path);
  if(entry.task == "depth") return find(settings.depthModels, &DepthModelDefinition::path);
  if(entry.task == "mask") return find(settings.samModels, &SamModelDefinition::folder);
  return {};
}

inline bool shouldDiscoverCatalogRelease(const ApplicationSettingsData &settings, const ModelCatalogEntry &entry)
{
  if(settings.removedCatalogModelIds.contains(entry.id)) return false;
  const auto current = registeredCatalogVersion(settings, entry);
  if(current.isEmpty()) return true;
  return current == entry.version && registeredCatalogVersion(settings, entry, true).isEmpty();
}

inline QJsonObject catalogModelJson(const ApplicationSettingsData &settings, const ModelCatalogEntry &entry, bool onDisk)
{
  const auto installedVersion = registeredCatalogVersion(settings, entry, true);
  const auto registeredVersion = installedVersion.isEmpty() ? registeredCatalogVersion(settings, entry) : installedVersion;
  const bool installed = onDisk && entry.version == installedVersion;
  const bool newer = ModelCatalog::isNewerVersion(entry.version, registeredVersion);
  const bool older = ModelCatalog::isNewerVersion(registeredVersion, entry.version);
  return {{"id", entry.id}, {"name", entry.name}, {"version", entry.version}, {"task", entry.task},
    {"adapter", entry.adapter}, {"available", entry.available}, {"installed", installed},
    {"description", entry.description}, {"license", entry.license}, {"installedVersion", installedVersion},
    {"updateAvailable", entry.available && !installedVersion.isEmpty() && newer},
    {"olderVersion", older},
    {"versionOrderUnknown", !registeredVersion.isEmpty() && entry.version != registeredVersion && !newer && !older}};
}

inline void addModelInventory(QJsonObject &result, const ApplicationSettingsData &settings)
{
  QSet<QString> countedFiles;
  qint64 total = 0;
  const auto addDetails = [&](const QString &key, const QString &task, const auto &models, auto location) {
    auto items = result[key].toArray();
    for(qsizetype i = 0; i < items.size(); ++i)
    {
      auto item = items[i].toObject();
      const auto modelIt = std::find_if(models.begin(), models.end(), [&](const auto &model) {
        return model.id == item["id"].toString();
      });
      if(modelIt == models.end()) continue;
      const auto &model = *modelIt;
      const bool split = task == "mask";
      const QString path = model.*location;
      const QString folder = modelFolder(path, split);
      item["adapter"] = model.adapter;
      item["sourceId"] = model.sourceId;
      if(!folder.isEmpty()) item["modelFolder"] = folder;

      QStringList paths;
      if(!path.isEmpty())
      {
        if(split) paths = {QDir{path}.filePath("encoder.onnx"), QDir{path}.filePath("decoder.onnx")};
        else paths = {path};
      }
      // shortcut: local models use known sidecar names until we can read ONNX external-data references.
      for(const QString &primary : QStringList{paths})
        for(const auto &suffix : {QStringLiteral("_data"), QStringLiteral(".data")})
          if(QFileInfo{primary + suffix}.isFile()) paths.append(primary + suffix);

      const auto manifest = managedModelManifest(model, path, task);
      if(!manifest.description.isEmpty()) item["description"] = manifest.description;
      const QDir base{split ? path : QFileInfo{path}.absolutePath()};
      for(const auto &entry : manifest.files) paths.append(base.filePath(entry.name));
      for(auto &file : paths) file = QFileInfo{file}.absoluteFilePath();
      paths.removeDuplicates();
      QJsonArray files;
      qint64 size = 0;
      for(const auto &file : paths)
      {
        const QFileInfo info{file};
        const bool exists = info.isFile();
        files.append(QJsonObject{{"path", info.absoluteFilePath()},
          {"sizeBytes", exists ? QJsonValue{info.size()} : QJsonValue::Null}});
        if(!exists) continue;
        size += info.size();
        const QString canonical = info.canonicalFilePath();
        if(!canonical.isEmpty() && !countedFiles.contains(canonical))
        {
          countedFiles.insert(canonical);
          total += info.size();
        }
      }
      item["files"] = files;
      item["sizeBytes"] = size;
      items[i] = item;
    }
    result[key] = items;
  };
  addDetails("denoise", "denoise", settings.denoiseModels, &DenoiseModelDefinition::path);
  addDetails("sharpen", "sharpen", settings.sharpenModels, &SharpenModelDefinition::path);
  addDetails("depth", "depth", settings.depthModels, &DepthModelDefinition::path);
  addDetails("sam", "mask", settings.samModels, &SamModelDefinition::folder);
  result["modelDiskUsageBytes"] = total;
}
