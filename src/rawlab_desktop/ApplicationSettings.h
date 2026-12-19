#pragma once

#include <QList>
#include <QSet>
#include <QString>

struct DenoiseModelDefinition
{
  QString id;
  QString name;
  QString path;
  QString adapter{};
  QString sourceId{};
  QString version{};
  QString origin{};
};

struct SamModelDefinition
{
  QString id;
  QString name;
  QString folder;
  QString adapter{};
  QString sourceId{};
  QString version{};
  QString origin{};
};

using DepthModelDefinition = DenoiseModelDefinition;

struct SharpenModelDefinition
{
  QString id;
  QString name;
  QString path;
  QString adapter{};
  QString sourceId{};
  QString version{};
  QString origin{};
};

struct ApplicationSettingsData
{
  QString onnxRuntimeLibrary;
  bool linearDngJpegXl = false;
  QString onnxProvider = QStringLiteral("auto");
  int onnxDeviceId = 0;
  QList<SamModelDefinition> samModels;
  QString activeSamModelId;
  QString defaultDenoiseModelId;
  QString defaultSharpenModelId;
  QList<DenoiseModelDefinition> denoiseModels;
  QList<SharpenModelDefinition> sharpenModels;
  QList<DepthModelDefinition> depthModels;
  QString activeDepthModelId;
  QSet<QString> removedCatalogModelIds;
};

class ApplicationSettingsStore
{
public:
  ApplicationSettingsData load() const;
  void save(const ApplicationSettingsData &data) const;

  static DenoiseModelDefinition modelById(const ApplicationSettingsData &data,
                                           const QString &id);
  static SamModelDefinition samModelById(const ApplicationSettingsData &data,
                                         const QString &id);
  static void registerInstalledModel(ApplicationSettingsData &data, const QString &sourceId,
                                     const QString &name, const QString &task,
                                     const QString &adapter, const QString &location,
                                     const QString &version = QString{},
                                     const QString &origin = QStringLiteral("verified"));
};
