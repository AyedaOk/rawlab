#include "ApplicationSettings.h"
#include "ModelInventory.h"

#include <QDir>
#include <QFileInfo>
#include <QStandardPaths>
#include <QSettings>

#include <algorithm>
#include <stdexcept>

namespace {

QString darktableModelPath(const QString &relative)
{
  return QDir::homePath() + QStringLiteral("/.local/share/darktable/models/") + relative;
}

QString managedModelPath(const QString &id, const QString &version)
{
  return QStandardPaths::writableLocation(QStandardPaths::AppDataLocation)
         + QStringLiteral("/models/") + id + QLatin1Char('/') + version
         + QStringLiteral("/model.onnx");
}

ApplicationSettingsData defaults()
{
  ApplicationSettingsData data;
  data.depthModels.push_back({"hf:mask-depth-anything-v2-small", "Depth Anything V2 Small",
    managedModelPath("mask-depth-anything-v2-small", "1.0"), "depth-anything-v2-v1",
    "mask-depth-anything-v2-small", "1.0", "default"});
  data.activeDepthModelId = data.depthModels.front().id;
  data.samModels.push_back({
    QStringLiteral("hf:mask-object-sam21-large"),
    QStringLiteral("SAM 2.1 Large"),
    darktableModelPath(QStringLiteral("mask-object-sam21-large")),
    QStringLiteral("sam21-split-v1"),
    QStringLiteral("mask-object-sam21-large"),
    QStringLiteral("1.0"),
    QStringLiteral("default"),
  });
  data.activeSamModelId = data.samModels.front().id;
  data.denoiseModels.push_back({
    QStringLiteral("hf:rawdenoise-okeinla"),
    QStringLiteral("Okeinla"),
    QStandardPaths::writableLocation(QStandardPaths::AppDataLocation)
      + QStringLiteral("/models/rawdenoise-okeinla/1.0/model_bayer.onnx"),
    QStringLiteral("rawnind-bayer-v1"),
    QStringLiteral("rawdenoise-okeinla"),
    QStringLiteral("1.0"),
    QStringLiteral("default"),
  });
  data.denoiseModels.push_back({
    QStringLiteral("hf:rawdenoise-nind"),
    QStringLiteral("RawNIND Bayer"),
    darktableModelPath(QStringLiteral("rawdenoise-nind/model_bayer.onnx")),
    QStringLiteral("rawnind-bayer-v1"),
    QStringLiteral("rawdenoise-nind"),
    QStringLiteral("1.0"),
    QStringLiteral("default"),
  });
  data.denoiseModels.push_back({
    QStringLiteral("hf:rawdenoise-rawforge-shadowweightedl1"),
    QStringLiteral("TreeNet Denoise"),
    managedModelPath(QStringLiteral("rawdenoise-rawforge-shadowweightedl1"), QStringLiteral("1.0")),
    QStringLiteral("rawforge-rgb-v1"),
    QStringLiteral("rawdenoise-rawforge-shadowweightedl1"),
    QStringLiteral("1.0"),
    QStringLiteral("default"),
  });
  data.sharpenModels.push_back({
    QStringLiteral("hf:rawdenoise-rawforge-deblur-deep-24"),
    QStringLiteral("DeepSharpen"),
    managedModelPath(QStringLiteral("rawdenoise-rawforge-deblur-deep-24"), QStringLiteral("1.0")),
    QStringLiteral("rawforge-rgb-v1"),
    QStringLiteral("rawdenoise-rawforge-deblur-deep-24"),
    QStringLiteral("1.0"),
    QStringLiteral("default"),
  });
  return data;
}

} // namespace

ApplicationSettingsData ApplicationSettingsStore::load() const
{
  QSettings settings;
  ApplicationSettingsData data = defaults();
  data.onnxProvider = settings.value(QStringLiteral("ai/provider"), QStringLiteral("auto")).toString();
  const auto removedModels = settings.value(QStringLiteral("ai/removedCatalogModels")).toStringList();
  data.removedCatalogModelIds = QSet<QString>{removedModels.begin(), removedModels.end()};
  data.defaultDenoiseModelId = settings.value("ai/defaultDenoiseModel").toString();
  data.defaultSharpenModelId = settings.value("ai/defaultSharpenModel").toString();
  data.onnxDeviceId = std::max(0, settings.value(QStringLiteral("ai/deviceId"), 0).toInt());
  data.onnxRuntimeLibrary = settings.value(QStringLiteral("ai/runtimeLibrary")).toString();
  data.linearDngJpegXl = settings.value(QStringLiteral("export/linearDngJpegXl"), false).toBool();
  const bool hasSavedSamModels = settings.contains(QStringLiteral("samModels/size"));
  if(hasSavedSamModels)
  {
    data.samModels.clear();
    const int samCount = settings.beginReadArray(QStringLiteral("samModels"));
    for(int i = 0; i < samCount; ++i)
    {
      settings.setArrayIndex(i);
      const SamModelDefinition model{
        settings.value(QStringLiteral("id")).toString(),
        settings.value(QStringLiteral("name")).toString(),
        settings.value(QStringLiteral("folder")).toString(),
        settings.value(QStringLiteral("adapter")).toString(),
        settings.value(QStringLiteral("sourceId")).toString(),
        settings.value(QStringLiteral("version")).toString(),
        settings.value(QStringLiteral("origin"), settings.value(QStringLiteral("sourceId")).toString().isEmpty()
          ? QStringLiteral("default") : QStringLiteral("verified")).toString(),
      };
      if(!model.id.isEmpty() && !model.name.isEmpty()) data.samModels.push_back(model);
    }
    settings.endArray();
    data.activeSamModelId = settings.value(QStringLiteral("samModels/activeId")).toString();
  }
  else if(settings.contains(QStringLiteral("sam21/encoder"))
          || settings.contains(QStringLiteral("sam21/decoder")))
  {
    const QString encoder = settings.value(QStringLiteral("sam21/encoder")).toString();
    const QString decoder = settings.value(QStringLiteral("sam21/decoder")).toString();
    const QString encoderFolder = QFileInfo{encoder}.absolutePath();
    const QString decoderFolder = QFileInfo{decoder}.absolutePath();
    if(!encoder.isEmpty() && !decoder.isEmpty() && encoderFolder == decoderFolder)
    {
      data.samModels = {{QStringLiteral("sam21-migrated"), QStringLiteral("SAM 2.1"), encoderFolder}};
      data.activeSamModelId = data.samModels.front().id;
    }
  }
  if(!data.samModels.isEmpty() && samModelById(data, data.activeSamModelId).id.isEmpty()
     && (!data.activeSamModelId.isEmpty() || !settings.contains(QStringLiteral("samModels/activeId"))))
  {
    data.activeSamModelId = data.samModels.front().id;
  }
  if(data.samModels.isEmpty()) data.activeSamModelId.clear();

  const bool hasSavedModels = settings.contains(QStringLiteral("denoiseModels/size"));
  const int count = settings.beginReadArray(QStringLiteral("denoiseModels"));
  if(hasSavedModels) data.denoiseModels.clear();
  for(int i = 0; i < count; ++i)
  {
    settings.setArrayIndex(i);
    const DenoiseModelDefinition model{
      settings.value(QStringLiteral("id")).toString(),
      settings.value(QStringLiteral("name")).toString(),
      settings.value(QStringLiteral("path")).toString(),
      settings.value(QStringLiteral("adapter")).toString(),
      settings.value(QStringLiteral("sourceId")).toString(),
      settings.value(QStringLiteral("version")).toString(),
      settings.value(QStringLiteral("origin"), settings.value(QStringLiteral("sourceId")).toString().isEmpty()
        ? QStringLiteral("default") : QStringLiteral("verified")).toString(),
    };
    if(!model.id.isEmpty() && !model.name.isEmpty()) data.denoiseModels.push_back(model);
  }
  settings.endArray();

  const bool hasSavedSharpenModels = settings.contains(QStringLiteral("sharpenModels/size"));
  const int sharpenCount = settings.beginReadArray(QStringLiteral("sharpenModels"));
  if(hasSavedSharpenModels) data.sharpenModels.clear();
  for(int i = 0; i < sharpenCount; ++i)
  {
    settings.setArrayIndex(i);
    const SharpenModelDefinition model{
      settings.value(QStringLiteral("id")).toString(),
      settings.value(QStringLiteral("name")).toString(),
      settings.value(QStringLiteral("path")).toString(),
      settings.value(QStringLiteral("adapter")).toString(),
      settings.value(QStringLiteral("sourceId")).toString(),
      settings.value(QStringLiteral("version")).toString(),
      settings.value(QStringLiteral("origin"), settings.value(QStringLiteral("sourceId")).toString().isEmpty()
        ? QStringLiteral("default") : QStringLiteral("verified")).toString(),
    };
    if(!model.id.isEmpty() && !model.name.isEmpty()) data.sharpenModels.push_back(model);
  }
  settings.endArray();

  if(settings.contains("depthModels/size"))
  {
    data.depthModels.clear();
    const int depthCount = settings.beginReadArray("depthModels");
    for(int i = 0; i < depthCount; ++i)
    {
      settings.setArrayIndex(i);
      const DepthModelDefinition model{settings.value("id").toString(), settings.value("name").toString(),
        settings.value("path").toString(), settings.value("adapter").toString(), settings.value("sourceId").toString(),
        settings.value("version").toString(), settings.value("origin", "manual").toString()};
      if(!model.id.isEmpty() && !model.name.isEmpty()) data.depthModels.push_back(model);
    }
    settings.endArray();
    data.activeDepthModelId = settings.value("depthModels/activeId").toString();
  }
  if(!data.activeDepthModelId.isEmpty()
     && std::none_of(data.depthModels.begin(), data.depthModels.end(), [&](const auto &m) { return m.id == data.activeDepthModelId; }))
    data.activeDepthModelId = data.depthModels.isEmpty() ? QString{} : data.depthModels.front().id;
  return data;
}

void ApplicationSettingsStore::save(const ApplicationSettingsData &data) const
{
  QSettings settings;
  settings.setValue(QStringLiteral("ai/provider"), data.onnxProvider);
  settings.setValue(QStringLiteral("ai/removedCatalogModels"), data.removedCatalogModelIds.values());
  settings.setValue("ai/defaultDenoiseModel", data.defaultDenoiseModelId);
  settings.setValue("ai/defaultSharpenModel", data.defaultSharpenModelId);
  settings.setValue(QStringLiteral("ai/deviceId"), std::max(0, data.onnxDeviceId));
  settings.setValue(QStringLiteral("ai/runtimeLibrary"), data.onnxRuntimeLibrary);
  settings.setValue(QStringLiteral("export/linearDngJpegXl"), data.linearDngJpegXl);
  settings.beginWriteArray("depthModels", data.depthModels.size());
  for(int i = 0; i < data.depthModels.size(); ++i)
  {
    settings.setArrayIndex(i);
    const auto &model = data.depthModels[i];
    settings.setValue("id", model.id); settings.setValue("name", model.name);
    settings.setValue("path", model.path); settings.setValue("adapter", model.adapter);
    settings.setValue("sourceId", model.sourceId); settings.setValue("version", model.version);
    settings.setValue("origin", model.origin);
  }
  settings.endArray();
  settings.setValue("depthModels/activeId", data.activeDepthModelId);
  settings.remove(QStringLiteral("sam21"));
  settings.beginWriteArray(QStringLiteral("samModels"), data.samModels.size());
  for(int i = 0; i < data.samModels.size(); ++i)
  {
    settings.setArrayIndex(i);
    const SamModelDefinition &model = data.samModels[i];
    settings.setValue(QStringLiteral("id"), model.id);
    settings.setValue(QStringLiteral("name"), model.name);
    settings.setValue(QStringLiteral("folder"), model.folder);
    settings.setValue(QStringLiteral("adapter"), model.adapter);
    settings.setValue(QStringLiteral("sourceId"), model.sourceId);
    settings.setValue(QStringLiteral("version"), model.version);
    settings.setValue(QStringLiteral("origin"), model.origin);
  }
  settings.endArray();
  settings.setValue(QStringLiteral("samModels/activeId"), data.activeSamModelId);
  settings.beginWriteArray(QStringLiteral("denoiseModels"), data.denoiseModels.size());
  for(int i = 0; i < data.denoiseModels.size(); ++i)
  {
    settings.setArrayIndex(i);
    const DenoiseModelDefinition &model = data.denoiseModels[i];
    settings.setValue(QStringLiteral("id"), model.id);
    settings.setValue(QStringLiteral("name"), model.name);
    settings.setValue(QStringLiteral("path"), model.path);
    settings.setValue(QStringLiteral("adapter"), model.adapter);
    settings.setValue(QStringLiteral("sourceId"), model.sourceId);
    settings.setValue(QStringLiteral("version"), model.version);
    settings.setValue(QStringLiteral("origin"), model.origin);
  }
  settings.endArray();
  settings.beginWriteArray(QStringLiteral("sharpenModels"), data.sharpenModels.size());
  for(int i = 0; i < data.sharpenModels.size(); ++i)
  {
    settings.setArrayIndex(i);
    const SharpenModelDefinition &model = data.sharpenModels[i];
    settings.setValue(QStringLiteral("id"), model.id);
    settings.setValue(QStringLiteral("name"), model.name);
    settings.setValue(QStringLiteral("path"), model.path);
    settings.setValue(QStringLiteral("adapter"), model.adapter);
    settings.setValue(QStringLiteral("sourceId"), model.sourceId);
    settings.setValue(QStringLiteral("version"), model.version);
    settings.setValue(QStringLiteral("origin"), model.origin);
  }
  settings.endArray();
  settings.sync();
  if(settings.status() != QSettings::NoError) throw std::runtime_error{"Cannot save application settings"};
}

SamModelDefinition ApplicationSettingsStore::samModelById(const ApplicationSettingsData &data,
                                                            const QString &id)
{
  for(const SamModelDefinition &model : data.samModels)
  {
    if(model.id == id) return model;
  }
  return {};
}

DenoiseModelDefinition ApplicationSettingsStore::modelById(const ApplicationSettingsData &data,
                                                             const QString &id)
{
  for(const DenoiseModelDefinition &model : data.denoiseModels)
  {
    if(model.id == id) return model;
  }
  return {};
}

void ApplicationSettingsStore::registerInstalledModel(ApplicationSettingsData &data,
                                                       const QString &sourceId,
                                                       const QString &name,
                                                       const QString &task,
                                                       const QString &adapter,
                                                       const QString &location,
                                                       const QString &version,
                                                       const QString &origin)
{
  const QString managedId = QStringLiteral("hf:%1").arg(sourceId);
  if(task == "depth")
  {
    for(auto &model : data.depthModels)
      if(model.sourceId == sourceId)
      {
        model = {model.id, name, location, adapter, sourceId, version, origin};
        return;
      }
    const bool activeInstalled = std::any_of(data.depthModels.begin(), data.depthModels.end(),
      [&](const auto &model) { return model.id == data.activeDepthModelId && modelFilesAvailable(model, model.path, task); });
    data.depthModels.push_back({managedId, name, location, adapter, sourceId, version, origin});
    if(!activeInstalled) data.activeDepthModelId = firstAvailableModelId(data.depthModels, &DepthModelDefinition::path, task);
    return;
  }
  if(task == QStringLiteral("mask"))
  {
    for(SamModelDefinition &model : data.samModels)
    {
      if(model.sourceId == sourceId)
      {
        model.name = name;
        model.folder = location;
        model.adapter = adapter;
        model.version = version;
        model.origin = origin;
        return;
      }
    }
    const auto active = samModelById(data, data.activeSamModelId);
    data.samModels.push_back({managedId, name, location, adapter, sourceId, version, origin});
    if(!modelFilesAvailable(active, active.folder, task))
      data.activeSamModelId = firstAvailableModelId(data.samModels, &SamModelDefinition::folder, task);
    return;
  }
  if(task == QStringLiteral("denoise"))
  {
    for(DenoiseModelDefinition &model : data.denoiseModels)
    {
      if(model.sourceId == sourceId)
      {
        model.name = name;
        model.path = location;
        model.adapter = adapter;
        model.version = version;
        model.origin = origin;
        return;
      }
    }
    data.denoiseModels.push_back({managedId, name, location, adapter, sourceId, version, origin});
    return;
  }
  if(task == QStringLiteral("sharpen"))
  {
    for(SharpenModelDefinition &model : data.sharpenModels)
    {
      if(model.sourceId == sourceId)
      {
        model.name = name;
        model.path = location;
        model.adapter = adapter;
        model.version = version;
        model.origin = origin;
        return;
      }
    }
    data.sharpenModels.push_back({managedId, name, location, adapter, sourceId, version, origin});
  }
}
