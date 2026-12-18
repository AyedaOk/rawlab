#pragma once

#include "BatchQueueStore.h"
#include "RecipeAdapter.h"
#include <QJsonDocument>
#include <QJsonObject>
#include <QSaveFile>

inline QString batchRecipeSnapshotPath(const BatchQueue &queue)
{
  return BatchQueueStore::directory() + '/' + queue.snapshotId + "/recipes.json";
}

inline void saveBatchRecipeSnapshots(const BatchQueue &queue, const QJsonArray &recipes)
{
  QJsonObject snapshots;
  for(int index = 0; index < static_cast<int>(queue.jobs.size()) && index < recipes.size(); ++index)
    snapshots[queue.jobs[static_cast<std::size_t>(index)].source] = recipes[index];
  QSaveFile file{batchRecipeSnapshotPath(queue)};
  const QByteArray bytes = QJsonDocument{snapshots}.toJson(QJsonDocument::Compact);
  if(!file.open(QIODevice::WriteOnly) || file.write(bytes) != bytes.size() || !file.commit())
    throw std::runtime_error{"Cannot save per-photo batch recipes"};
}

inline QJsonObject loadBatchRecipeSnapshots(const BatchQueue &queue)
{
  QFile file{batchRecipeSnapshotPath(queue)};
  if(!file.exists())
  {
    if(queue.requiresRecipes) throw std::runtime_error{"Required batch recipes are missing"};
    const auto legacyRecipe = fromQtRecipe(queue.recipe);
    QJsonObject snapshots;
    for(const auto &job : queue.jobs) snapshots.insert(job.source, legacyRecipe);
    return snapshots;
  }
  if(!file.open(QIODevice::ReadOnly)) throw std::runtime_error{"Cannot read per-photo batch recipes"};
  const auto document = QJsonDocument::fromJson(file.readAll());
  if(!document.isObject()) throw std::runtime_error{"Invalid per-photo batch recipes"};
  const auto snapshots = document.object();
  for(const auto &job : queue.jobs)
    if(!snapshots.value(job.source).isObject())
      throw std::runtime_error{"Missing recipe snapshot for batch photograph"};
  return snapshots;
}
