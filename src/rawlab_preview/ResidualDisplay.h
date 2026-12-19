#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>

struct ResidualDisplay
{
  enum class Mode { Luminance, Chroma, Rgb };
  Mode mode = Mode::Rgb;
  int gain = 8;

  void render(const float *rgb, std::uint8_t *pixel) const
  {
    const float luma = 0.2126f * rgb[0] + 0.7152f * rgb[1] + 0.0722f * rgb[2];
    for(int channel = 0; channel < 3; ++channel)
    {
      const float value = mode == Mode::Luminance ? luma
        : mode == Mode::Chroma ? rgb[channel] - luma : rgb[channel];
      pixel[channel] = static_cast<std::uint8_t>(std::lround(
        255.0f * std::clamp(0.5f + gain * value, 0.0f, 1.0f)));
    }
  }
};
