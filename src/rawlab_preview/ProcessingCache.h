#pragma once

#include "ApplicationSettings.h"
#include "rawlab/ai/OnnxSession.h"
#include <QCache>
#include <QFile>
#include <algorithm>
#ifdef Q_OS_WIN
#include <qt_windows.h>
#elif defined(Q_OS_MACOS)
#include <mach/mach.h>
#endif

inline quint64 availableProcessingMemory()
{
#ifdef Q_OS_WIN
  MEMORYSTATUSEX status{};
  status.dwLength = sizeof(status);
  if(GlobalMemoryStatusEx(&status)) return status.ullAvailPhys;
#elif defined(Q_OS_MACOS)
  vm_statistics64_data_t stats{};
  mach_msg_type_number_t count = HOST_VM_INFO64_COUNT;
  const auto host = mach_host_self();
  const auto result = host_statistics64(host, HOST_VM_INFO64, reinterpret_cast<host_info64_t>(&stats), &count);
  mach_port_deallocate(mach_task_self(), host);
  if(result == KERN_SUCCESS)
    return (quint64(stats.free_count) + stats.inactive_count) * vm_page_size;
#elif defined(Q_OS_LINUX)
  QFile info{QStringLiteral("/proc/meminfo")};
  if(info.open(QIODevice::ReadOnly))
    for(const auto &line : info.readAll().split('\n'))
      if(line.startsWith("MemAvailable:")) return line.simplified().split(' ').value(1).toULongLong() * 1024;
#endif
  return 0;
}

struct ProcessingCacheBudget
{
  std::size_t cfa, preview, source, processed;

  static ProcessingCacheBudget forMemory(quint64 available)
  {
    // Reserve at most a quarter for retained images, leaving room for inference and rendering.
    constexpr quint64 mib = 1024 * 1024;
    const auto share = static_cast<std::size_t>(available
      ? std::clamp(available / 32, 16 * mib, 512 * mib) : 128 * mib);
    return {4 * share, 2 * share, share, share};
  }
};

template<class Session = rawlab::ai::OnnxSession>
class ProcessingModelCache
{
  QCache<QString, Session> sessions_{3};
public:
  Session &get(const QString &key, const QString &path, const ApplicationSettingsData &settings)
  {
    if(auto *hit = sessions_.object(key)) return *hit;
    auto *session = new Session(path.toStdString(), rawlab::ai::OnnxSessionOptions{
      settings.onnxProvider.toStdString(), settings.onnxDeviceId, settings.onnxRuntimeLibrary.toStdString()});
    sessions_.insert(key, session);
    return *session;
  }
};
