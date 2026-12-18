#include "ProcessingSession.h"
#include <QTemporaryDir>
#include <iostream>

struct CountingSession
{
  static inline int created = 0;
  int id = ++created;
  CountingSession(const std::string &, const rawlab::ai::OnnxSessionOptions &) {}
};

struct ProcessingSessionTest
{
  static void sessions()
  {
    QTemporaryDir dir;
    if(!dir.isValid()) throw std::runtime_error{"Temporary directory"};
    const auto append = [](const QString &path) {
      QFile file{path};
      if(!file.open(QIODevice::Append) || file.write("x") != 1) throw std::runtime_error{"Write fixture"};
    };
    ProcessingModelCache<CountingSession> cache;
    ApplicationSettingsData settings;
    DenoiseModelDefinition denoise{"d", "Denoise", dir.filePath("d.onnx"), "rawnind-bayer-v1"};
    SharpenModelDefinition sharpen{"s", "Sharpen", dir.filePath("s.onnx"), "rawforge-rgb-v1"};
    append(denoise.path);
    append(sharpen.path);
    const auto get = [&](const auto &model) {
      const auto key = ProcessingSession::modelKey(model, ProcessingSession::executionKey(settings));
      return cache.get(key, model.path, settings).id;
    };
    const int d = get(denoise), s = get(sharpen);
    if(d == s || get(denoise) != d || get(sharpen) != s) throw std::runtime_error{"Expected session reuse"};
    int last = d;
    const auto checkMiss = [&] {
      const auto next = get(denoise);
      if(next == last) throw std::runtime_error{"Stale model session"};
      last = next;
    };
    denoise.adapter = "rawforge-rgb-v1";
    checkMiss();
    append(denoise.path);
    checkMiss();
    append(denoise.path + "_data");
    checkMiss();
    if(get(sharpen) == s) throw std::runtime_error{"Session cache did not evict"};
    settings.onnxProvider = "cpu";
    checkMiss();
    ++settings.onnxDeviceId;
    checkMiss();
    settings.onnxRuntimeLibrary = dir.filePath("runtime");
    checkMiss();
    append(settings.onnxRuntimeLibrary);
    checkMiss();
  }

  static void budgets()
  {
    constexpr quint64 mib = 1024 * 1024;
    const auto low = ProcessingCacheBudget::forMemory(mib);
    const auto fallback = ProcessingCacheBudget::forMemory(0);
    const auto high = ProcessingCacheBudget::forMemory(128 * 1024 * mib);
    if(!low.cfa || !low.preview || low.cfa >= fallback.cfa || fallback.cfa >= high.cfa
       || low.preview >= fallback.preview || fallback.preview >= high.preview
       || quint64(high.cfa) + high.preview + high.source + high.processed > 4096 * mib)
      throw std::runtime_error{"Unexpected cache limits"};

    ProcessingSession session;
    session.budget_ = {32, 16, 16, 16};
    const auto image = [] {
      return std::make_shared<rawlab::raw::RawImage>(2, 2, std::vector<float>(4), rawlab::raw::RawMetadata{});
    };
    session.cacheImage("denoise", image());
    session.cacheImage("normal", image(), true);
    session.cacheImage("ai", image());
    if(session.cache_.contains("normal") || session.cacheBytes_ != 32) throw std::runtime_error{"CFA eviction"};
    session.cacheImage("smart", image(), true);
    if(!session.cache_.contains("denoise") || !session.cache_.contains("ai"))
      throw std::runtime_error{"Draft evicted model output"};
    session.trimImages({});
    if(session.cache_.contains("smart") || session.cacheBytes_ != 32)
      throw std::runtime_error{"Draft retained after photo switch"};
    auto preview = std::make_shared<rawlab::image::LinearRawPreview>();
    preview->pixels.resize(4);
    session.cachePreview("a", preview);
    session.cachePreview("b", preview);
    if(session.previewCache_.contains("a") || session.previewCacheBytes_ != 16) throw std::runtime_error{"Preview eviction"};
    session.rememberProcessed("photo", image());
    const auto result = session.rememberProcessed("photo", image());
    if(session.processed_.size() != 1 || !session.processed("photo", result)) throw std::runtime_error{"Result eviction"};
  }
};

int main()
{
  try
  {
    ProcessingSessionTest::sessions();
    ProcessingSessionTest::budgets();
  }
  catch(const std::exception &error)
  {
    std::cerr << error.what() << '\n';
    return 1;
  }
}
