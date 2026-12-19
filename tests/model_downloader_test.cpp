#include "ApplicationSettings.h"
#include "ModelCatalog.h"
#include "ModelDownloader.h"
#include "ModelInventory.h"

#include <QCoreApplication>
#include <QCryptographicHash>
#include <QDir>
#include <QEventLoop>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTcpServer>
#include <QTemporaryDir>
#include <QTimer>

#include <algorithm>

namespace {

QByteArray sha256(const QByteArray &data)
{
  return QCryptographicHash::hash(data, QCryptographicHash::Sha256).toHex();
}

bool writeFile(const QString &path, const QByteArray &data)
{
  QDir{}.mkpath(QFileInfo{path}.absolutePath());
  QFile file{path};
  return file.open(QIODevice::WriteOnly) && file.write(data) == data.size();
}

} // namespace

int main(int argc, char **argv)
{
  QCoreApplication application{argc, argv};
  const QByteArray modelBytes{"verified model bytes"};
  const QByteArray sidecarBytes{"external model weights"};
  const QJsonObject manifestObject{
    {QStringLiteral("schema"), 1},
    {QStringLiteral("id"), QStringLiteral("test-model")},
    {QStringLiteral("name"), QStringLiteral("Test Model")},
    {QStringLiteral("description"), QStringLiteral("Verified model description")},
    {QStringLiteral("version"), QStringLiteral("1.0")},
    {QStringLiteral("task"), QStringLiteral("denoise")},
    {QStringLiteral("adapter"), QStringLiteral("rawnind-bayer-v1")},
    {QStringLiteral("files"), QJsonArray{QJsonObject{
      {QStringLiteral("name"), QStringLiteral("model.onnx")},
      {QStringLiteral("size"), modelBytes.size()},
      {QStringLiteral("sha256"), QString::fromLatin1(sha256(modelBytes))},
    }, QJsonObject{
      {QStringLiteral("name"), QStringLiteral("model.onnx_data")},
      {QStringLiteral("size"), sidecarBytes.size()},
      {QStringLiteral("sha256"), QString::fromLatin1(sha256(sidecarBytes))},
    }}},
  };
  const QByteArray manifestBytes = QJsonDocument{manifestObject}.toJson(QJsonDocument::Compact);
  QJsonObject catalogObject{
    {QStringLiteral("schema"), 1},
    {QStringLiteral("repository"), QStringLiteral("test/models")},
    {QStringLiteral("models"), QJsonArray{QJsonObject{
      {QStringLiteral("id"), QStringLiteral("test-model")},
      {QStringLiteral("name"), QStringLiteral("Test Model")},
      {QStringLiteral("description"), QStringLiteral("Catalog description")},
      {QStringLiteral("license"), QStringLiteral("MIT")},
      {QStringLiteral("version"), QStringLiteral("1.0")},
      {QStringLiteral("task"), QStringLiteral("denoise")},
      {QStringLiteral("adapter"), QStringLiteral("rawnind-bayer-v1")},
      {QStringLiteral("available"), true},
      {QStringLiteral("manifest"), QStringLiteral("models/test-model/1.0/model.json")},
      {QStringLiteral("manifestSize"), manifestBytes.size()},
      {QStringLiteral("manifestSha256"), QString::fromLatin1(sha256(manifestBytes))},
    }}},
  };
  auto catalogModels = catalogObject["models"].toArray();
  auto unrelated = catalogModels.first().toObject();
  unrelated["id"] = "unrelated-model";
  catalogModels.prepend(unrelated);
  catalogObject["models"] = catalogModels;
  const QByteArray catalogBytes = QJsonDocument{catalogObject}.toJson(QJsonDocument::Compact);

  QString error;
  const QList<ModelCatalogEntry> parsed = ModelCatalog::parseCatalog(catalogBytes, &error);
  if(!error.isEmpty() || parsed.size() != 2 || parsed.back().id != QStringLiteral("test-model")
     || parsed.back().description != "Catalog description" || parsed.back().license != "MIT") return 1;
  const auto &entry = parsed.back();
  QJsonObject duplicateCatalog = catalogObject;
  duplicateCatalog["models"] = QJsonArray{catalogModels.last(), catalogModels.last()};
  if(!ModelCatalog::parseCatalog(QJsonDocument{duplicateCatalog}.toJson(), &error).isEmpty()
     || !error.contains("more than one release")) return 1;
  if(ModelCatalog::isSafeRelativePath(QStringLiteral("../escape"))) return 1;
  if(!ModelCatalog::verify(modelBytes, modelBytes.size(), sha256(modelBytes))) return 1;
  if(ModelCatalog::verify(modelBytes + 'x', modelBytes.size(), sha256(modelBytes))) return 1;

  QTemporaryDir temporary;
  if(!temporary.isValid()) return 1;
  const QString repository = temporary.filePath(QStringLiteral("repository"));
  const QString manifestPath = QDir{repository}.filePath(QStringLiteral("models/test-model/1.0/model.json"));
  if(!writeFile(QDir{repository}.filePath(QStringLiteral("catalog.json")), catalogBytes)
     || !writeFile(manifestPath, manifestBytes)
     || !writeFile(QFileInfo{manifestPath}.dir().filePath(QStringLiteral("model.onnx")), modelBytes)
     || !writeFile(QFileInfo{manifestPath}.dir().filePath(QStringLiteral("model.onnx_data")), sidecarBytes)) return 1;

  const QString installRoot = temporary.filePath(QStringLiteral("installed"));
  QUrl repositoryUrl = QUrl::fromLocalFile(repository + QLatin1Char('/'));
  ModelDownloader downloader{installRoot, repositoryUrl};
  QEventLoop loop;
  QString failure;
  int installed = 0;
  QList<int> progress;
  QString description;
  QObject::connect(&downloader, &ModelDownloader::progressChanged, &loop, [&](int percent) { progress.append(percent); });
  QObject::connect(&downloader, &ModelDownloader::catalogModelFound, &loop, [&](const ModelCatalogEntry &model, bool onDisk) {
    if(model.id == entry.id && onDisk) description = model.description;
  });
  QObject::connect(&downloader, &ModelDownloader::modelInstalled, &loop,
                   [&installed](const QString &, const QString &, const QString &,
                                const QString &, const QString &) { ++installed; });
  QObject::connect(&downloader, &ModelDownloader::failed, &loop, [&failure, &loop](const QString &message) {
    failure = message;
    loop.quit();
  });
  QObject::connect(&downloader, &ModelDownloader::finished, &loop, &QEventLoop::quit);
  QTimer::singleShot(5000, &loop, &QEventLoop::quit);
  downloader.start({entry.id}, entry.version);
  loop.exec();
  if(!failure.isEmpty() || installed != 1 || !ModelDownloader::isInstalled(installRoot, entry)
     || description != "Verified model description") return 1;
  if(!std::is_sorted(progress.begin(), progress.end()) || !progress.contains(99) || progress.back() != 100
     || !std::any_of(progress.begin(), progress.end(), [](int value) { return value > 0 && value < 50; })) return 1;

  const QString localModel = QDir{installRoot}.filePath(QStringLiteral("test-model/1.0/model.onnx"));
  const QString remoteModel = QFileInfo{manifestPath}.dir().filePath(QStringLiteral("model.onnx"));
  const QByteArray corrupt(modelBytes.size(), 'x');
  QString status;
  QObject::connect(&downloader, &ModelDownloader::statusChanged, &loop,
                   [&](const QString &message) { status = message; });
  // A change after catalog verification must be detected on the next operation.
  const auto change = QObject::connect(&downloader, &ModelDownloader::catalogModelFound, &loop,
                                      [&] { writeFile(localModel, corrupt); });
  downloader.start({entry.id});
  loop.exec();
  QObject::disconnect(change);
  if(!failure.isEmpty() || installed != 2 || ModelDownloader::isInstalled(installRoot, entry)
     || !status.endsWith(QStringLiteral("1 installed, 1 not installed"))) return 1;

  if(!writeFile(remoteModel, corrupt)) return 1;
  downloader.start({entry.id});
  loop.exec();
  if(!failure.contains(QStringLiteral("File verification failed")) || installed != 2) return 1;

  failure.clear();
  if(!writeFile(remoteModel, modelBytes)) return 1;
  downloader.start({entry.id});
  loop.exec();
  if(!failure.isEmpty() || installed != 3 || !ModelDownloader::isInstalled(installRoot, entry)
     || !status.endsWith(QStringLiteral("1 installed, 1 not installed"))) return 1;

  downloader.start({entry.id}, "9.0");
  loop.exec();
  if(!failure.contains(QStringLiteral("release is no longer available"))) return 1;

  QTcpServer stalled;
  if(!stalled.listen(QHostAddress::LocalHost)) return 1;
  const QUrl stalledUrl{QStringLiteral("http://127.0.0.1:%1/").arg(stalled.serverPort())};
  ModelDownloader timed{installRoot, stalledUrl, nullptr, 200};
  QEventLoop timeoutLoop;
  bool failed = false;
  QObject::connect(&timed, &ModelDownloader::failed, &timeoutLoop, [&] {
    failed = true;
    timeoutLoop.quit();
  });
  QTimer::singleShot(5000, &timeoutLoop, &QEventLoop::quit);
  timed.start();
  timeoutLoop.exec();
  if(!failed || timed.isRunning() || !stalled.hasPendingConnections()) return 1;

  ApplicationSettingsData settings;
  settings.denoiseModels.push_back({QStringLiteral("manual"), QStringLiteral("Manual"),
                                    QStringLiteral("/manual.onnx")});
  ApplicationSettingsStore::registerInstalledModel(settings, QStringLiteral("test-model"),
    QStringLiteral("Test Model"), QStringLiteral("denoise"), QStringLiteral("rawnind-bayer-v1"),
    localModel, entry.version);
  if(settings.denoiseModels.size() != 2 || settings.denoiseModels.front().id != QStringLiteral("manual")
     || settings.denoiseModels.back().sourceId != QStringLiteral("test-model")) return 1;
  const auto folder = QFileInfo{localModel}.canonicalPath();
  if(configuredModelFolder(settings, "denoise", "hf:test-model") != folder
     || !configuredModelFolder(settings, "denoise", folder).isEmpty()
     || !configuredModelFolder(settings, "sharpen", "hf:test-model").isEmpty()) return 1;

  settings.sharpenModels.push_back({"duplicate", "Duplicate reference", localModel});
  const QString samFolder = temporary.filePath("sam");
  if(!writeFile(QDir{samFolder}.filePath("encoder.onnx"), modelBytes)) return 1;
  settings.samModels.push_back({"sam", "SAM", samFolder});
  QJsonObject inventory{
    {"denoise", QJsonArray{QJsonObject{{"id", "hf:test-model"}}}},
    {"sharpen", QJsonArray{QJsonObject{{"id", "duplicate"}}}},
    {"sam", QJsonArray{QJsonObject{{"id", "sam"}}}}
  };
  addModelInventory(inventory, settings);
  const auto installedModel = inventory["denoise"].toArray().first().toObject();
  const auto samModel = inventory["sam"].toArray().first().toObject();
  if(installedModel["sizeBytes"].toInteger() != modelBytes.size() + sidecarBytes.size()
     || installedModel["description"].toString() != "Verified model description"
     || samModel["sizeBytes"].toInteger() != modelBytes.size()
     || !samModel["files"].toArray().last().toObject()["sizeBytes"].isNull()
     || inventory["modelDiskUsageBytes"].toInteger() != 2 * modelBytes.size() + sidecarBytes.size()) return 1;
  const auto &downloaded = settings.denoiseModels.back();
  if(!modelFilesAvailable(downloaded, localModel, "denoise") || !QFile::remove(localModel + "_data")
     || modelFilesAvailable(downloaded, localModel, "denoise")
     || !writeFile(localModel + "_data", sidecarBytes)
     || !modelFilesAvailable(downloaded, localModel, "denoise")) return 1;

  auto newer = entry;
  newer.version = "1.10";
  ApplicationSettingsData unregistered;
  if(!shouldDiscoverCatalogRelease(unregistered, entry) || shouldDiscoverCatalogRelease(settings, newer)) return 1;
  unregistered.removedCatalogModelIds.insert(entry.id);
  if(shouldDiscoverCatalogRelease(unregistered, entry) || shouldDiscoverCatalogRelease(unregistered, newer)) return 1;
  if(!catalogModelJson(settings, newer, false)["updateAvailable"].toBool()
     || !catalogModelJson(settings, newer, true)["updateAvailable"].toBool()
     || !catalogModelJson(settings, entry, true)["installed"].toBool()
     || catalogModelJson(unregistered, entry, true)["installed"].toBool()
     || catalogModelJson(settings, entry, false)["updateAvailable"].toBool()
     || !ModelCatalog::isNewerVersion("1.10", "1.9")
     || ModelCatalog::isNewerVersion("1.0.0", "1.0")
     || ModelCatalog::isNewerVersion("2.0-rc", "1.0")) return 1;
  newer.available = false;
  if(catalogModelJson(settings, newer, false)["updateAvailable"].toBool()) return 1;
  newer.available = true;
  newer.id = "new-model-id";
  if(catalogModelJson(settings, newer, false)["updateAvailable"].toBool()) return 1;
  newer.id = entry.id;
  newer.version = "2.0-rc";
  if(!catalogModelJson(settings, newer, false)["versionOrderUnknown"].toBool()) return 1;
  ApplicationSettingsStore::registerInstalledModel(settings, QStringLiteral("test-model"),
    QStringLiteral("Updated"), QStringLiteral("denoise"), QStringLiteral("rawnind-bayer-v1"),
    QStringLiteral("/updated.onnx"));
  if(settings.denoiseModels.size() != 2 || settings.denoiseModels.back().path != QStringLiteral("/updated.onnx")) return 1;
  return 0;
}
