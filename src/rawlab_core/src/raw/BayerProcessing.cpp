#include "rawlab/raw/BayerProcessing.h"

#include <algorithm>
#include <cstddef>
#include <cmath>
#include <stdexcept>

namespace rawlab::raw {
namespace {

int channelIndex(const CfaColor color)
{
  switch(color)
  {
    case CfaColor::Red: return 0;
    case CfaColor::Green: return 1;
    case CfaColor::Blue: return 2;
    case CfaColor::Unknown: break;
  }
  throw std::invalid_argument{"Unsupported CFA color"};
}

float siteBlack(const RawMetadata &metadata, const int x, const int y)
{
  return metadata.blackLevel[static_cast<std::size_t>(siteIndex(x, y))];
}

} // namespace

RawImage smartBlendBase(const RawImage &original, const RawImage &denoised)
{
  if(original.width() != denoised.width() || original.height() != denoised.height())
    throw std::invalid_argument{"Smart blend requires matching dimensions"};
  const auto &metadata = original.metadata();
  int rx = 0, ry = 0;
  if(!redOrigin(metadata.cfa, rx, ry)) throw std::invalid_argument{"Smart blend requires Bayer CFA"};
  const int width = original.width();
  auto area = metadata.activeArea;
  if(area.width <= 0 || area.height <= 0) area = {0, 0, width, original.height()};
  if(area.left < 0 || area.top < 0 || area.width > width || area.height > original.height()
     || area.left > width-area.width || area.top > original.height()-area.height)
    throw std::invalid_argument{"Invalid raw denoise active area"};

  // Compare the removed signal in white-balanced units across Bayer sites.
  std::array<float, 4> scale;
  for(int y = 0; y < 2; ++y) for(int x = 0; x < 2; ++x)
  {
    const int channel = channelIndex(colorAt(metadata.cfa, x, y));
    const float neutral = metadata.asShotNeutralValid ? metadata.asShotNeutral[channel] : 1.0f;
    const float range = metadata.whiteLevel - siteBlack(metadata, x, y);
    if(!std::isfinite(range) || range <= 0 || !std::isfinite(neutral) || neutral <= 0)
      throw std::invalid_argument{"Invalid raw levels or white balance"};
    scale[siteIndex(x,y)] = 1.0f / (range * neutral);
  }
  const auto &raw = original.samples();
  const auto &clean = denoised.samples();
  auto output = raw;
  const int right = area.left + area.width, bottom = area.top + area.height;
  for(int y = area.top; y < bottom; ++y) for(int x = area.left; x < right; ++x)
  {
    const auto i = std::size_t(y)*width + x;
    if(!std::isfinite(raw[i]) || !std::isfinite(clean[i])) throw std::invalid_argument{"Nonfinite raw sample"};
    const float black = siteBlack(metadata, x, y);
    if(raw[i] <= black || raw[i] >= metadata.whiteLevel - 0.5f) continue;

    // A sliding 1:2:1 kernel gives R:G:B weights of 1:2:1 without 2x2 block seams.
    float sum = 0, energy = 0, weights = 0;
    for(int dy = -1; dy <= 1; ++dy) for(int dx = -1; dx <= 1; ++dx)
    {
      const int sx = x+dx, sy = y+dy;
      if(sx < area.left || sx >= right || sy < area.top || sy >= bottom) continue;
      const auto j = std::size_t(sy)*width + sx;
      if(raw[j] <= siteBlack(metadata, sx, sy) || raw[j] >= metadata.whiteLevel - 0.5f) continue;
      const float residual = (raw[j] - clean[j]) * scale[siteIndex(sx,sy)];
      const float weight = (dx ? 1 : 2) * (dy ? 1 : 2);
      sum += weight * residual;
      energy += weight * residual * residual;
      weights += weight;
    }
    const float gain = scale[siteIndex(x,y)];
    const float luma = sum / weights;
    const float chroma = (raw[i] - clean[i]) * gain - luma;
    // Require structure at both distances on the same Bayer plane, relative to local noise.
    float structure = 0;
    for(const auto &[dx, dy] : {std::pair{1,0}, {-1,0}, {0,1}, {0,-1}})
    {
      if(x+4*dx < area.left || x+4*dx >= right || y+4*dy < area.top || y+4*dy >= bottom) continue;
      const auto step = std::ptrdiff_t(dy)*width + dx;
      const float nearDiff = clean[i+2*step] - clean[i];
      const float farDiff = clean[i+4*step] - clean[i];
      structure = std::max(structure, nearDiff * farDiff * gain * gain);
    }
    const float detail = structure / (structure + 4.0f * energy / weights + 1e-12f);
    const float retained = (0.25f + 0.75f*detail)*luma + 0.35f*detail*chroma;
    output[i] = std::clamp(clean[i] + retained/gain, black, metadata.whiteLevel);
  }
  return {width, original.height(), std::move(output), metadata};
}

float normalizeRawSample(const float rawValue, const float black, const float white)
{
  const float range = white - black;
  if(range <= 0.0f) throw std::invalid_argument{"Raw normalization range must be positive"};
  return (rawValue - black) / range;
}

float denormalizeRawSample(const float normalizedValue, const float black, const float white)
{
  const float range = white - black;
  if(range <= 0.0f) throw std::invalid_argument{"Raw normalization range must be positive"};
  return normalizedValue * range + black;
}

PackedBayerImage packBayerForceRggb(const RawImage &image, const std::array<float, 3> wbNorm)
{
  int redX = 0;
  int redY = 0;
  if(!redOrigin(image.metadata().cfa, redX, redY))
  {
    throw std::invalid_argument{"Cannot pack non-Bayer CFA image"};
  }

  const int packedWidth = (image.width() - redX) / 2;
  const int packedHeight = (image.height() - redY) / 2;
  if(packedWidth <= 0 || packedHeight <= 0)
  {
    throw std::invalid_argument{"Image is too small for Bayer packing"};
  }

  PackedBayerImage packed;
  packed.width = packedWidth;
  packed.height = packedHeight;
  const std::size_t planeSize = static_cast<std::size_t>(packedWidth) * static_cast<std::size_t>(packedHeight);
  packed.planes.assign(4 * planeSize, 0.0f);

  for(int py = 0; py < packedHeight; ++py)
  {
    const int y0 = redY + 2 * py;
    for(int px = 0; px < packedWidth; ++px)
    {
      const int x0 = redX + 2 * px;
      for(int k = 0; k < 4; ++k)
      {
        const int dx = k & 1;
        const int dy = (k >> 1) & 1;
        const int x = x0 + dx;
        const int y = y0 + dy;
        const CfaColor color = colorAt(image.metadata().cfa, x, y);
        const int channel = channelIndex(color);
        const float black = siteBlack(image.metadata(), x, y);
        const float normalized = normalizeRawSample(image.sample(x, y), black, image.metadata().whiteLevel);
        packed.planes[static_cast<std::size_t>(k) * planeSize
                      + static_cast<std::size_t>(py) * static_cast<std::size_t>(packedWidth)
                      + static_cast<std::size_t>(px)] = normalized * wbNorm[static_cast<std::size_t>(channel)];
      }
    }
  }

  return packed;
}

std::vector<float> remosaicCamRgbToCfa(const RawImage &source,
                                       const std::vector<float> &camRgbPlanes,
                                       const float blendWithModel,
                                       const std::array<float, 3> wbNorm)
{
  const std::size_t planeSize = static_cast<std::size_t>(source.width()) * static_cast<std::size_t>(source.height());
  if(camRgbPlanes.size() != 3 * planeSize)
  {
    throw std::invalid_argument{"camRGB plane count does not match source dimensions"};
  }

  const float alpha = std::clamp(blendWithModel, 0.0f, 1.0f);
  const float invAlpha = 1.0f - alpha;
  std::vector<float> cfa(planeSize, 0.0f);

  for(int y = 0; y < source.height(); ++y)
  {
    for(int x = 0; x < source.width(); ++x)
    {
      const CfaColor color = colorAt(source.metadata().cfa, x, y);
      const int channel = channelIndex(color);
      const std::size_t pixel = static_cast<std::size_t>(y) * static_cast<std::size_t>(source.width())
                                + static_cast<std::size_t>(x);
      const float modelValue = camRgbPlanes[static_cast<std::size_t>(channel) * planeSize + pixel];
      const float black = siteBlack(source.metadata(), x, y);
      const float normalized = modelValue / wbNorm[static_cast<std::size_t>(channel)];
      const float rawValue = denormalizeRawSample(normalized, black, source.metadata().whiteLevel);
      cfa[pixel] = alpha * rawValue + invAlpha * source.samples()[pixel];
    }
  }

  return cfa;
}

RawImage blendWithOriginal(const RawImage &original,
                           const RawImage &processed,
                           const float processedAmount,
                           const RawImage *smartBase)
{
  if(original.width() != processed.width() || original.height() != processed.height()
     || (smartBase && (original.width() != smartBase->width() || original.height() != smartBase->height())))
  {
    throw std::invalid_argument{"Cannot blend RawImage values with different dimensions"};
  }

  const float alpha = std::clamp(processedAmount, 0.0f, 1.0f);
  const float invAlpha = 1.0f - alpha;
  const float cleanup = smartCleanupAmount(alpha);
  const auto &source = original.samples();
  const auto &target = processed.samples();
  const float *smart = smartBase ? smartBase->samples().data() : nullptr;
  std::vector<float> samples(source.size(), 0.0f);
  for(std::size_t i = 0; i < samples.size(); ++i)
  {
    const float base = smart ? (1.0f - cleanup) * source[i] + cleanup * smart[i] : source[i];
    samples[i] = invAlpha * base + alpha * target[i];
  }

  return RawImage{original.width(), original.height(), std::move(samples), original.metadata()};
}

RawImage preserveClippedHighlights(const RawImage &original,
                                   const RawImage &processed)
{
  if(original.width() != processed.width() || original.height() != processed.height())
  {
    throw std::invalid_argument{"Cannot preserve clipped highlights for RawImage values with different dimensions"};
  }

  std::vector<float> samples = processed.samples();
  const float clippedThreshold = original.metadata().whiteLevel - 0.5f;
  for(std::size_t i = 0; i < samples.size(); ++i)
  {
    if(original.samples()[i] >= clippedThreshold) samples[i] = original.samples()[i];
  }

  return RawImage{processed.width(), processed.height(), std::move(samples), processed.metadata()};
}

}
