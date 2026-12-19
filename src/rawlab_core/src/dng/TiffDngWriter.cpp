#include "rawlab/dng/DngWriter.h"

#include "rawlab/raw/RawInspectInfo.h"
#include "rawlab/image/LensCorrection.h"
#include "LosslessJpeg.h"

#include <jxl/encode.h>
#include <tiffio.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <ctime>
#include <fstream>
#include <limits>
#include <memory>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <vector>

#ifndef TIFFTAG_PREVIEWCOLORSPACE
#define TIFFTAG_PREVIEWCOLORSPACE 50970
#endif

namespace rawlab::dng {
namespace {

void normalizeExifPointer(const std::filesystem::path &path)
{
  // libtiff writes TIFF_IFD on some versions; Windows requires LONG for ExifIFD.
  std::fstream file{path, std::ios::in | std::ios::out | std::ios::binary};
  file.exceptions(std::ios::failbit | std::ios::badbit);
  const auto read = [&file](auto &bytes) {
    file.read(reinterpret_cast<char *>(bytes.data()), bytes.size());
  };
  const auto little32 = [](const unsigned char *bytes) {
    return std::uint32_t{bytes[0]} | (std::uint32_t{bytes[1]} << 8)
      | (std::uint32_t{bytes[2]} << 16) | (std::uint32_t{bytes[3]} << 24);
  };
  std::array<unsigned char, 8> header{};
  read(header);
  if(header[0] != 'I' || header[1] != 'I' || header[2] != 42 || header[3] != 0)
    throw std::runtime_error{"Expected little-endian classic DNG"};
  file.seekg(little32(header.data() + 4));
  std::array<unsigned char, 2> countBytes{};
  read(countBytes);
  const unsigned count = countBytes[0] | (unsigned{countBytes[1]} << 8);
  for(unsigned i = 0; i < count; ++i)
  {
    const auto position = file.tellg();
    std::array<unsigned char, 12> entry{};
    read(entry);
    if((entry[0] | (unsigned{entry[1]} << 8)) != TIFFTAG_EXIFIFD) continue;
    if(entry[3] != 0 || (entry[2] != TIFF_IFD && entry[2] != TIFF_LONG)
       || little32(entry.data() + 4) != 1)
      throw std::runtime_error{"Unexpected DNG EXIF pointer encoding"};
    file.seekp(position + std::streamoff{2});
    const char type[2] = {TIFF_LONG, 0};
    file.write(type, sizeof(type));
    file.flush();
    return;
  }
}

std::uint8_t dngColor(raw::CfaColor color)
{
  switch(color)
  {
    case raw::CfaColor::Red: return 0;
    case raw::CfaColor::Green: return 1;
    case raw::CfaColor::Blue: return 2;
    case raw::CfaColor::Unknown: break;
  }
  throw std::invalid_argument{"Unsupported CFA color for DNG export"};
}

std::uint16_t toUint16Cfa(float sample)
{
  if(!std::isfinite(sample)) throw std::invalid_argument{"DNG CFA contains a non-finite sample"};
  // WhiteLevel describes saturation, not the storage limit; retain sensor overshoot.
  return static_cast<std::uint16_t>(std::lround(std::clamp(sample, 0.0f, 65535.0f)));
}

bool validColorMetadata(const raw::RawMetadata &metadata)
{
  if(!metadata.colorMatrix1Valid || !metadata.asShotNeutralValid) return false;
  if(!std::all_of(metadata.colorMatrix1.begin(), metadata.colorMatrix1.end(),
                  [](const float value) { return std::isfinite(value); })) return false;
  if(!std::all_of(metadata.asShotNeutral.begin(), metadata.asShotNeutral.end(),
                  [](const float value) { return std::isfinite(value) && value > 0.0f; })) return false;
  const auto &m = metadata.colorMatrix1;
  const float determinant = m[0] * (m[4] * m[8] - m[5] * m[7])
                            - m[1] * (m[3] * m[8] - m[5] * m[6])
                            + m[2] * (m[3] * m[7] - m[4] * m[6]);
  return std::isfinite(determinant) && std::abs(determinant) >= 1.0e-8f;
}

void registerDngFields(TIFF *tif)
{
  static const TIFFFieldInfo fields[] = {
    {50964, TIFF_VARIABLE, TIFF_VARIABLE, TIFF_SRATIONAL, FIELD_CUSTOM, true, true,
     const_cast<char *>("ForwardMatrix1")},
    {50965, TIFF_VARIABLE, TIFF_VARIABLE, TIFF_SRATIONAL, FIELD_CUSTOM, true, true,
     const_cast<char *>("ForwardMatrix2")},
    {TIFFTAG_PREVIEWCOLORSPACE, 1, 1, TIFF_LONG, FIELD_CUSTOM, true, false,
     const_cast<char *>("PreviewColorSpace")},
    {TIFFTAG_CFAREPEATPATTERNDIM, 2, 2, TIFF_SHORT, FIELD_CUSTOM, true, false,
     const_cast<char *>("CFARepeatPatternDim")},
    {TIFFTAG_CFAPATTERN, TIFF_VARIABLE, TIFF_VARIABLE, TIFF_BYTE, FIELD_CUSTOM, true, true,
     const_cast<char *>("CFAPattern")},
  };
  TIFFMergeFieldInfo(tif, fields, static_cast<std::uint32_t>(std::size(fields)));
}

void setJpegXlDngVersion(TIFF *tif)
{
  constexpr std::uint8_t version[4] = {1, 7, 0, 0};
  TIFFSetField(tif, TIFFTAG_DNGVERSION, version);
  TIFFSetField(tif, TIFFTAG_DNGBACKWARDVERSION, version);
}

void writeLinearRgbMetadata(TIFF *tif, const raw::RawMetadata &metadata, bool jpegXl)
{
  const std::uint8_t dngVersion[4] = {1, 4, 0, 0};
  const std::uint8_t backwardVersion[4] = {1, 2, 0, 0};
  TIFFSetField(tif, TIFFTAG_DNGVERSION, dngVersion);
  TIFFSetField(tif, TIFFTAG_DNGBACKWARDVERSION, backwardVersion);
  if(jpegXl) setJpegXlDngVersion(tif);
  TIFFSetField(tif, TIFFTAG_MAKE, "RawLab");
  TIFFSetField(tif, TIFFTAG_MODEL, "Linear sRGB");
  TIFFSetField(tif, TIFFTAG_UNIQUECAMERAMODEL, "RawLab Linear sRGB");
  std::uint16_t orientation = ORIENTATION_TOPLEFT;
  if(metadata.flip == 3) orientation = ORIENTATION_BOTRIGHT;
  else if(metadata.flip == 5) orientation = ORIENTATION_LEFTBOT;
  else if(metadata.flip == 6) orientation = ORIENTATION_RIGHTTOP;
  TIFFSetField(tif, TIFFTAG_ORIENTATION, orientation);
  const float whitePoint[2] = {0.3127f, 0.3290f};
  TIFFSetField(tif, TIFFTAG_WHITEPOINT, whitePoint);
  // Linear export pixels have already been white-balanced and transformed from
  // camera RGB to linear sRGB. Describe that space directly instead of asking a
  // reader to find a profile for the source camera model.
  const std::array<float, 9> xyzD65ToSrgb{
    3.2404542f, -1.5371385f, -0.4985314f,
    -0.9692660f, 1.8760108f, 0.0415560f,
    0.0556434f, -0.2040259f, 1.0572252f};
  const std::array<float, 3> unity{1.0f, 1.0f, 1.0f};
  TIFFSetField(tif, TIFFTAG_COLORMATRIX1,
               static_cast<std::uint32_t>(xyzD65ToSrgb.size()), xyzD65ToSrgb.data());
  TIFFSetField(tif, TIFFTAG_CALIBRATIONILLUMINANT1, static_cast<std::uint16_t>(21));
  TIFFSetField(tif, TIFFTAG_ASSHOTNEUTRAL,
               static_cast<std::uint32_t>(unity.size()), unity.data());
  TIFFSetField(tif, TIFFTAG_ANALOGBALANCE,
               static_cast<std::uint32_t>(unity.size()), unity.data());
  if(!metadata.description.empty()) TIFFSetField(tif, TIFFTAG_IMAGEDESCRIPTION,
                                                   metadata.description.c_str());
}

std::uint16_t quantizeLinearRgb(float value)
{
  if(!std::isfinite(value)) throw std::invalid_argument{"Linear RGB contains a non-finite sample"};
  return static_cast<std::uint16_t>(std::lround(std::clamp(value, 0.0f, 1.0f) * 65535.0f));
}

std::vector<std::uint8_t> compressJpegXl(std::span<const std::uint16_t> samples, int width, int height)
{
  const std::unique_ptr<JxlEncoder, decltype(&JxlEncoderDestroy)> encoder{
    JxlEncoderCreate(nullptr), JxlEncoderDestroy};
  if(!encoder) throw std::runtime_error{"Could not create JPEG XL encoder"};
  const auto requireOk = [](JxlEncoderStatus status) {
    if(status != JXL_ENC_SUCCESS) throw std::runtime_error{"Could not encode lossless JPEG XL DNG samples"};
  };
  JxlBasicInfo info;
  JxlEncoderInitBasicInfo(&info);
  info.xsize = width;
  info.ysize = height;
  info.bits_per_sample = 16;
  info.uses_original_profile = JXL_TRUE;
  requireOk(JxlEncoderSetBasicInfo(encoder.get(), &info));
  JxlColorEncoding color;
  JxlColorEncodingSetToLinearSRGB(&color, JXL_FALSE);
  requireOk(JxlEncoderSetColorEncoding(encoder.get(), &color));
  auto *frame = JxlEncoderFrameSettingsCreate(encoder.get(), nullptr);
  if(!frame) throw std::runtime_error{"Could not create JPEG XL frame settings"};
  requireOk(JxlEncoderSetFrameLossless(frame, JXL_TRUE));
  requireOk(JxlEncoderFrameSettingsSetOption(frame, JXL_ENC_FRAME_SETTING_EFFORT, 4));
  const JxlPixelFormat format{3, JXL_TYPE_UINT16, JXL_NATIVE_ENDIAN, 0};
  requireOk(JxlEncoderAddImageFrame(frame, &format, samples.data(), samples.size_bytes()));
  JxlEncoderCloseInput(encoder.get());

  std::vector<std::uint8_t> compressed(65536);
  auto *next = compressed.data();
  auto available = compressed.size();
  auto status = JxlEncoderProcessOutput(encoder.get(), &next, &available);
  while(status == JXL_ENC_NEED_MORE_OUTPUT)
  {
    const auto written = compressed.size() - available;
    compressed.resize(compressed.size() * 2);
    next = compressed.data() + written;
    available = compressed.size() - written;
    status = JxlEncoderProcessOutput(encoder.get(), &next, &available);
  }
  requireOk(status);
  compressed.resize(compressed.size() - available);
  return compressed;
}

bool validPositive(const std::optional<double> value)
{
  return value && std::isfinite(*value) && *value > 0.0;
}

bool validLensSpecification(const std::optional<std::array<double, 4>> &specification)
{
  return specification && std::all_of(specification->begin(), specification->end(),
    [](const double value) { return std::isfinite(value) && value > 0.0; });
}

std::optional<std::array<char, 20>> exifDateTime(const std::optional<std::int64_t> timestamp)
{
  if(!timestamp) return std::nullopt;
  const std::time_t value = static_cast<std::time_t>(*timestamp);
  if(static_cast<std::int64_t>(value) != *timestamp) return std::nullopt;
  std::tm local{};
#ifdef _WIN32
  if(localtime_s(&local, &value) != 0) return std::nullopt;
#else
  if(!localtime_r(&value, &local)) return std::nullopt;
#endif
  std::array<char, 20> result{};
  if(std::strftime(result.data(), result.size(), "%Y:%m:%d %H:%M:%S", &local) != 19)
  {
    return std::nullopt;
  }
  return result;
}

bool hasExifMetadata(const raw::RawMetadata &metadata)
{
  return validPositive(metadata.iso) || validPositive(metadata.aperture)
          || validPositive(metadata.exposureTimeSeconds) || validPositive(metadata.focalLengthMm)
          || (metadata.exposureBiasEv && std::isfinite(*metadata.exposureBiasEv))
          || validPositive(metadata.focalLength35mm) || exifDateTime(metadata.captureTimestamp)
         || !metadata.bodySerial.empty() || !metadata.lensMake.empty()
         || !metadata.lensModel.empty() || !metadata.lensSerial.empty()
         || validLensSpecification(metadata.lensSpecification);
}

toff_t writeExifDirectory(TIFF *tif, const raw::RawMetadata &metadata)
{
  if(!hasExifMetadata(metadata)) return 0;
  if(TIFFCreateEXIFDirectory(tif) != 0)
  {
    throw std::runtime_error{"Could not create DNG EXIF directory"};
  }

  const std::uint8_t exifVersion[4] = {'0', '2', '3', '2'};
  if(TIFFSetField(tif, EXIFTAG_EXIFVERSION, exifVersion) != 1)
  {
    throw std::runtime_error{"Could not write DNG EXIF version"};
  }
  if(validPositive(metadata.exposureTimeSeconds)
     && TIFFSetField(tif, EXIFTAG_EXPOSURETIME, *metadata.exposureTimeSeconds) != 1)
  {
    throw std::runtime_error{"Could not write DNG exposure time"};
  }
  if(metadata.exposureBiasEv && std::isfinite(*metadata.exposureBiasEv)
     && TIFFSetField(tif, EXIFTAG_EXPOSUREBIASVALUE,
                     static_cast<float>(*metadata.exposureBiasEv)) != 1)
  {
    throw std::runtime_error{"Could not write DNG exposure bias"};
  }
  if(validPositive(metadata.aperture)
     && TIFFSetField(tif, EXIFTAG_FNUMBER, *metadata.aperture) != 1)
  {
    throw std::runtime_error{"Could not write DNG aperture"};
  }
  if(validPositive(metadata.iso))
  {
    const double rounded = std::round(*metadata.iso);
    if(rounded >= 1.0 && rounded <= std::numeric_limits<std::uint16_t>::max())
    {
      const std::uint16_t iso = static_cast<std::uint16_t>(rounded);
      if(TIFFSetField(tif, EXIFTAG_ISOSPEEDRATINGS, 1, &iso) != 1)
      {
        throw std::runtime_error{"Could not write DNG ISO speed"};
      }
    }
    else if(rounded > std::numeric_limits<std::uint16_t>::max()
            && rounded <= std::numeric_limits<std::uint32_t>::max())
    {
      const std::uint16_t sensitivityType = 3;
      const std::uint32_t iso = static_cast<std::uint32_t>(rounded);
      if(TIFFSetField(tif, EXIFTAG_SENSITIVITYTYPE, sensitivityType) != 1
         || TIFFSetField(tif, EXIFTAG_ISOSPEED, iso) != 1)
      {
        throw std::runtime_error{"Could not write DNG extended ISO speed"};
      }
    }
  }
  if(const auto dateTime = exifDateTime(metadata.captureTimestamp);
     dateTime && TIFFSetField(tif, EXIFTAG_DATETIMEORIGINAL, dateTime->data()) != 1)
  {
    throw std::runtime_error{"Could not write DNG capture time"};
  }
  if(validPositive(metadata.focalLengthMm)
     && TIFFSetField(tif, EXIFTAG_FOCALLENGTH, *metadata.focalLengthMm) != 1)
  {
    throw std::runtime_error{"Could not write DNG focal length"};
  }
  if(validPositive(metadata.focalLength35mm)
     && *metadata.focalLength35mm >= 0.5
     && *metadata.focalLength35mm <= std::numeric_limits<std::uint16_t>::max())
  {
    const auto focalLength = static_cast<std::uint16_t>(std::lround(*metadata.focalLength35mm));
    if(TIFFSetField(tif, EXIFTAG_FOCALLENGTHIN35MMFILM, focalLength) != 1)
    {
      throw std::runtime_error{"Could not write DNG 35 mm focal length"};
    }
  }
  const auto setString = [tif](const std::uint32_t tag, const std::string &value,
                              const char *error) {
    if(!value.empty() && TIFFSetField(tif, tag, value.c_str()) != 1)
    {
      throw std::runtime_error{error};
    }
  };
  setString(EXIFTAG_BODYSERIALNUMBER, metadata.bodySerial, "Could not write DNG body serial");
  setString(EXIFTAG_LENSMAKE, metadata.lensMake, "Could not write DNG lens make");
  setString(EXIFTAG_LENSMODEL, metadata.lensModel, "Could not write DNG lens model");
  setString(EXIFTAG_LENSSERIALNUMBER, metadata.lensSerial, "Could not write DNG lens serial");
  if(validLensSpecification(metadata.lensSpecification))
  {
    std::array<float, 4> specification{};
    std::transform(metadata.lensSpecification->begin(), metadata.lensSpecification->end(),
                   specification.begin(), [](const double value) { return static_cast<float>(value); });
    if(TIFFSetField(tif, EXIFTAG_LENSSPECIFICATION, specification.data()) != 1)
    {
      throw std::runtime_error{"Could not write DNG lens specification"};
    }
  }

  toff_t offset = 0;
  if(TIFFWriteCustomDirectory(tif, &offset) != 1 || offset == 0)
  {
    throw std::runtime_error{"Could not write DNG EXIF directory"};
  }
  return offset;
}

void setSharedMetadata(TIFF *tif, const raw::RawMetadata &metadata, const toff_t exifOffset)
{
  const std::uint8_t dngVersion[4] = {1, 4, 0, 0};
  const std::uint8_t dngBackwardVersion[4] = {1, 2, 0, 0};
  TIFFSetField(tif, TIFFTAG_DNGVERSION, dngVersion);
  TIFFSetField(tif, TIFFTAG_DNGBACKWARDVERSION, dngBackwardVersion);
  TIFFSetField(tif, TIFFTAG_MAKE, metadata.make.empty() ? "RawLab" : metadata.make.c_str());
  TIFFSetField(tif, TIFFTAG_MODEL,
               metadata.model.empty() ? "Synthetic Bayer CFA" : metadata.model.c_str());
  TIFFSetField(tif, TIFFTAG_UNIQUECAMERAMODEL,
               metadata.model.empty() ? "RawLab Synthetic Bayer CFA" : metadata.model.c_str());
  if(!metadata.artist.empty()) TIFFSetField(tif, TIFFTAG_ARTIST, metadata.artist.c_str());
  if(!metadata.description.empty())
  {
    TIFFSetField(tif, TIFFTAG_IMAGEDESCRIPTION, metadata.description.c_str());
  }
  if(exifOffset != 0) TIFFSetField(tif, TIFFTAG_EXIFIFD, exifOffset);
  TIFFSetField(tif, TIFFTAG_ASSHOTNEUTRAL,
               static_cast<std::uint32_t>(metadata.asShotNeutral.size()),
               metadata.asShotNeutral.data());
  TIFFSetField(tif, TIFFTAG_COLORMATRIX1,
               static_cast<std::uint32_t>(metadata.colorMatrix1.size()),
               metadata.colorMatrix1.data());
  TIFFSetField(tif, TIFFTAG_CALIBRATIONILLUMINANT1, metadata.calibrationIlluminant1);
  if(metadata.colorMatrix2 && metadata.calibrationIlluminant2)
  {
    TIFFSetField(tif, TIFFTAG_COLORMATRIX2, 9u, metadata.colorMatrix2->data());
    TIFFSetField(tif, TIFFTAG_CALIBRATIONILLUMINANT2, *metadata.calibrationIlluminant2);
  }
  if(metadata.forwardMatrix1) TIFFSetField(tif, 50964, 9u, metadata.forwardMatrix1->data());
  if(metadata.forwardMatrix2) TIFFSetField(tif, 50965, 9u, metadata.forwardMatrix2->data());
  const float baselineExposure = metadata.baselineExposureEv && std::isfinite(*metadata.baselineExposureEv)
    ? static_cast<float>(*metadata.baselineExposureEv) : 0.0f;
  TIFFSetField(tif, TIFFTAG_BASELINEEXPOSURE, baselineExposure);
}

void setResolution(TIFF *tif, const raw::RawMetadata &metadata)
{
  if(!validPositive(metadata.xResolution) || !validPositive(metadata.yResolution)
     || !metadata.resolutionUnit || *metadata.resolutionUnit < 1
     || *metadata.resolutionUnit > 3) return;
  TIFFSetField(tif, TIFFTAG_XRESOLUTION, *metadata.xResolution);
  TIFFSetField(tif, TIFFTAG_YRESOLUTION, *metadata.yResolution);
  TIFFSetField(tif, TIFFTAG_RESOLUTIONUNIT, *metadata.resolutionUnit);
}

void setJpegPreviewFields(TIFF *tif, const JpegPreview &preview,
                          const raw::RawMetadata *metadata,
                          const toff_t exifOffset,
                          const std::uint16_t subIfdCount)
{
  TIFFSetField(tif, TIFFTAG_SUBFILETYPE, FILETYPE_REDUCEDIMAGE);
  TIFFSetField(tif, TIFFTAG_IMAGEWIDTH, static_cast<std::uint32_t>(preview.width));
  TIFFSetField(tif, TIFFTAG_IMAGELENGTH, static_cast<std::uint32_t>(preview.height));
  TIFFSetField(tif, TIFFTAG_BITSPERSAMPLE, static_cast<std::uint16_t>(8));
  TIFFSetField(tif, TIFFTAG_SAMPLESPERPIXEL, static_cast<std::uint16_t>(3));
  TIFFSetField(tif, TIFFTAG_PLANARCONFIG, PLANARCONFIG_CONTIG);
  TIFFSetField(tif, TIFFTAG_PHOTOMETRIC, PHOTOMETRIC_YCBCR);
  TIFFSetField(tif, TIFFTAG_COMPRESSION, COMPRESSION_JPEG);
  TIFFSetField(tif, TIFFTAG_ORIENTATION, ORIENTATION_TOPLEFT);
  TIFFSetField(tif, TIFFTAG_ROWSPERSTRIP, static_cast<std::uint32_t>(preview.height));
  TIFFSetField(tif, TIFFTAG_PREVIEWCOLORSPACE, static_cast<std::uint32_t>(2));
  if(metadata) setSharedMetadata(tif, *metadata, exifOffset);
  std::array<toff_t, 2> offsets{};
  if(subIfdCount > 0) TIFFSetField(tif, TIFFTAG_SUBIFD, subIfdCount, offsets.data());
}

void writeJpegStrip(TIFF *tif, const JpegPreview &preview)
{
  if(TIFFWriteRawStrip(tif, 0, const_cast<std::uint8_t *>(preview.data.data()),
                       static_cast<tmsize_t>(preview.data.size())) < 0)
  {
    throw std::runtime_error{"TIFFWriteRawStrip failed for DNG preview"};
  }
}

bool validPreview(const JpegPreview &preview)
{
  if(preview.width <= 0 || preview.height <= 0 || preview.data.size() < 10
     || preview.data[0] != 0xff || preview.data[1] != 0xd8) return false;
  std::size_t offset = 2;
  while(offset + 3 < preview.data.size())
  {
    if(preview.data[offset] != 0xff) { ++offset; continue; }
    while(offset < preview.data.size() && preview.data[offset] == 0xff) ++offset;
    if(offset >= preview.data.size()) break;
    const std::uint8_t marker = preview.data[offset++];
    if(marker == 0xd9 || marker == 0xda) break;
    if(marker == 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if(offset + 1 >= preview.data.size()) break;
    const std::size_t length = (static_cast<std::size_t>(preview.data[offset]) << 8)
                               | preview.data[offset + 1];
    if(length < 2 || offset + length > preview.data.size()) break;
    const bool startOfFrame = marker >= 0xc0 && marker <= 0xcf
                              && marker != 0xc4 && marker != 0xc8 && marker != 0xcc;
    if(startOfFrame)
    {
      if(length < 8) return false;
      const int height = (static_cast<int>(preview.data[offset + 3]) << 8)
                         | preview.data[offset + 4];
      const int width = (static_cast<int>(preview.data[offset + 5]) << 8)
                        | preview.data[offset + 6];
      const int components = preview.data[offset + 7];
      return width == preview.width && height == preview.height && components == 3;
    }
    offset += length;
  }
  return false;
}

void requireTiffOk(const int ok, const char *operation)
{
  if(ok == 1) return;
  throw std::runtime_error{std::string{operation} + " failed"};
}

} // namespace

std::array<std::uint8_t, 4> cfaPatternBytes(const raw::CfaPattern &pattern)
{
  if(!pattern.isBayer) throw std::invalid_argument{"DNG CFA writer requires a Bayer pattern"};
  const std::array<std::uint8_t, 4> result{
    dngColor(pattern.cells[0][0]),
    dngColor(pattern.cells[0][1]),
    dngColor(pattern.cells[1][0]),
    dngColor(pattern.cells[1][1]),
  };
  const int red = static_cast<int>(std::count(result.begin(), result.end(), 0));
  const int green = static_cast<int>(std::count(result.begin(), result.end(), 1));
  const int blue = static_cast<int>(std::count(result.begin(), result.end(), 2));
  if(red != 1 || green != 2 || blue != 1)
  {
    throw std::invalid_argument{"DNG CFA writer requires one red, two green, and one blue site"};
  }
  return result;
}

void TiffDngWriter::writeCfaDng(const std::filesystem::path &path, const raw::RawImage &image,
                                const DngPreviews *previews) const
{
  // Adapted from darktable's GPL-3.0-or-later dt_imageio_dng_write_cfa_bayer()
  // in src/imageio/imageio_dng.c. This first RawLab slice keeps only the
  // isolated single-IFD uint16 Bayer CFA payload path; previews and EXIF are delayed.
  if(image.width() <= 0 || image.height() <= 0) throw std::invalid_argument{"Invalid DNG image size"};
  if(!image.metadata().cfa.isBayer) throw std::invalid_argument{"DNG writer requires Bayer CFA metadata"};
  if(!validColorMetadata(image.metadata())) throw std::invalid_argument{"Invalid DNG color metadata"};
  if(!std::isfinite(image.metadata().whiteLevel) || image.metadata().whiteLevel < 1.0f)
  {
    throw std::invalid_argument{"Invalid DNG white level"};
  }
  for(const float black : image.metadata().blackLevel)
  {
    if(!std::isfinite(black) || black < 0.0f || black >= image.metadata().whiteLevel)
    {
      throw std::invalid_argument{"Invalid DNG black level"};
    }
  }
  const bool canonical = previews && validPreview(previews->thumbnail)
                         && validPreview(previews->display);
  if(previews && !canonical) throw std::invalid_argument{"Incomplete DNG JPEG previews"};

  TIFF *tif = TIFFOpen(path.string().c_str(), "wl");
  if(!tif) throw std::runtime_error{"Could not open DNG output for writing"};

  try
  {
    const raw::RawMetadata &metadata = image.metadata();
    const toff_t exifOffset = writeExifDirectory(tif, metadata);
    if(TIFFCreateDirectory(tif) != 0)
    {
      throw std::runtime_error{"Could not create DNG image directory"};
    }
    registerDngFields(tif);
    const float white = std::clamp(metadata.whiteLevel, 1.0f, 65535.0f);
    raw::ActiveArea active = metadata.activeArea;
    if(active.width <= 0 || active.height <= 0) active = {0, 0, image.width(), image.height()};
    if(active.left < 0 || active.top < 0 || active.width <= 0 || active.height <= 0
       || active.left + active.width > image.width()
       || active.top + active.height > image.height())
    {
      throw std::invalid_argument{"DNG active area lies outside the CFA image"};
    }

    if(canonical)
    {
      setJpegPreviewFields(tif, previews->thumbnail, &metadata, exifOffset, 2);
      setResolution(tif, metadata);
      writeJpegStrip(tif, previews->thumbnail);
      requireTiffOk(TIFFWriteDirectory(tif), "DNG thumbnail directory");
      TIFFCreateDirectory(tif);
      registerDngFields(tif);
    }
    else setSharedMetadata(tif, metadata, exifOffset);
    setResolution(tif, metadata);

    TIFFSetField(tif, TIFFTAG_SUBFILETYPE, static_cast<std::uint32_t>(0));
    TIFFSetField(tif, TIFFTAG_IMAGEWIDTH, static_cast<std::uint32_t>(image.width()));
    TIFFSetField(tif, TIFFTAG_IMAGELENGTH, static_cast<std::uint32_t>(image.height()));
    TIFFSetField(tif, TIFFTAG_BITSPERSAMPLE, static_cast<std::uint16_t>(16));
    TIFFSetField(tif, TIFFTAG_SAMPLESPERPIXEL, static_cast<std::uint16_t>(1));
    TIFFSetField(tif, TIFFTAG_PLANARCONFIG, PLANARCONFIG_CONTIG);
    TIFFSetField(tif, TIFFTAG_PHOTOMETRIC, PHOTOMETRIC_CFA);
    TIFFSetField(tif, TIFFTAG_SAMPLEFORMAT, SAMPLEFORMAT_UINT);
    TIFFSetField(tif, TIFFTAG_COMPRESSION, COMPRESSION_JPEG);
    std::uint16_t orientation = ORIENTATION_TOPLEFT;
    if(metadata.flip == 3) orientation = ORIENTATION_BOTRIGHT;
    else if(metadata.flip == 5) orientation = ORIENTATION_LEFTBOT;
    else if(metadata.flip == 6) orientation = ORIENTATION_RIGHTTOP;
    TIFFSetField(tif, TIFFTAG_ORIENTATION, orientation);
    TIFFSetField(tif, TIFFTAG_ROWSPERSTRIP, static_cast<std::uint32_t>(image.height()));

    const std::uint16_t cfaRepeatDim[2] = { 2, 2 };
    if(TIFFSetField(tif, TIFFTAG_CFAREPEATPATTERNDIM, cfaRepeatDim) != 1)
    {
      throw std::runtime_error{"Could not write DNG CFA repeat dimensions"};
    }
    const std::array<std::uint8_t, 4> nativePattern = cfaPatternBytes(metadata.cfa);
    std::array<std::uint8_t, 4> cfaPattern{};
    const int phaseX = active.left & 1;
    const int phaseY = active.top & 1;
    for(int y = 0; y < 2; ++y)
    {
      for(int x = 0; x < 2; ++x)
      {
        cfaPattern[static_cast<std::size_t>(y * 2 + x)]
          = nativePattern[static_cast<std::size_t>(((y + phaseY) & 1) * 2
                                                   + ((x + phaseX) & 1))];
      }
    }
    if(TIFFSetField(tif, TIFFTAG_CFAPATTERN, static_cast<std::uint32_t>(cfaPattern.size()),
                    cfaPattern.data()) != 1)
    {
      throw std::runtime_error{"Could not write DNG CFA pattern"};
    }
    const std::uint8_t cfaPlaneColor[3] = { 0, 1, 2 };
    TIFFSetField(tif, TIFFTAG_CFAPLANECOLOR, static_cast<std::uint32_t>(3), cfaPlaneColor);
    TIFFSetField(tif, TIFFTAG_CFALAYOUT, static_cast<std::uint16_t>(1));

    const std::uint16_t blackRepeatDim[2] = { 2, 2 };
    TIFFSetField(tif, TIFFTAG_BLACKLEVELREPEATDIM, blackRepeatDim);
    std::array<float, 4> blackLevel{};
    for(int y = 0; y < 2; ++y)
    {
      for(int x = 0; x < 2; ++x)
      {
        blackLevel[static_cast<std::size_t>(y * 2 + x)]
          = metadata.blackLevel[static_cast<std::size_t>(((y + phaseY) & 1) * 2
                                                         + ((x + phaseX) & 1))];
      }
    }
    TIFFSetField(tif, TIFFTAG_BLACKLEVEL, static_cast<std::uint32_t>(blackLevel.size()), blackLevel.data());
    const std::uint32_t whiteLevel = static_cast<std::uint32_t>(std::lround(white));
    TIFFSetField(tif, TIFFTAG_WHITELEVEL, static_cast<std::uint32_t>(1), &whiteLevel);

    const int activeLeft = active.left;
    const int activeTop = active.top;
    const int activeWidth = active.width;
    const int activeHeight = active.height;
    const std::uint32_t activeArea[4] = {
      static_cast<std::uint32_t>(activeTop),
      static_cast<std::uint32_t>(activeLeft),
      static_cast<std::uint32_t>(activeTop + activeHeight),
      static_cast<std::uint32_t>(activeLeft + activeWidth),
    };
    TIFFSetField(tif, TIFFTAG_ACTIVEAREA, activeArea);
    const float defaultScale[2] = { 1.0f, 1.0f };
    const auto defaultCropOrigin = metadata.defaultCropOrigin.value_or(std::array<float, 2>{0, 0});
    const auto defaultCropSize = metadata.defaultCropSize.value_or(
      std::array<float, 2>{static_cast<float>(activeWidth), static_cast<float>(activeHeight)});
    for(int i = 0; i < 2; ++i)
      if(!std::isfinite(defaultCropOrigin[i]) || !std::isfinite(defaultCropSize[i])
         || defaultCropOrigin[i] < 0 || defaultCropSize[i] <= 0
         || defaultCropOrigin[i] + defaultCropSize[i] > (i == 0 ? activeWidth : activeHeight))
        throw std::invalid_argument{"DNG default crop lies outside active area"};
    TIFFSetField(tif, TIFFTAG_DEFAULTSCALE, defaultScale);
    TIFFSetField(tif, TIFFTAG_DEFAULTCROPORIGIN, defaultCropOrigin.data());
    TIFFSetField(tif, TIFFTAG_DEFAULTCROPSIZE, defaultCropSize.data());

    // Two JPEG components predict each Bayer column parity independently.
    const int components = image.width() % 2 == 0 ? 2 : 1;
    auto compressed = losslessJpeg(image.samples(), image.width() / components, image.height(), components, toUint16Cfa);
    if(TIFFWriteRawStrip(tif, 0, compressed.data(), compressed.size())
       != static_cast<tmsize_t>(compressed.size()))
      throw std::runtime_error{"Could not write lossless DNG samples"};

    requireTiffOk(TIFFWriteDirectory(tif), "TIFFWriteDirectory");
    if(canonical)
    {
      TIFFCreateDirectory(tif);
      registerDngFields(tif);
      setJpegPreviewFields(tif, previews->display, nullptr, 0, 0);
      setResolution(tif, metadata);
      writeJpegStrip(tif, previews->display);
      requireTiffOk(TIFFWriteDirectory(tif), "DNG display preview directory");
    }
  }
  catch(...)
  {
    TIFFClose(tif);
    throw;
  }

  TIFFClose(tif);
  normalizeExifPointer(path);
}

void TiffDngWriter::writeLinearRgbDng(const std::filesystem::path &path,
                                       const raw::RawImage &image,
                                       const image::OpticsOptions &optics,
                                       const DngPreviews *previews, bool jpegXl,
                                       const std::function<void()> &checkCancelled) const
{
  if(image.width() <= 0 || image.height() <= 0)
    throw std::invalid_argument{"Invalid linear RGB image size"};

  const auto linear = image::renderLinearRgb(image, optics);
  const int width = linear.width, height = linear.height;
  if(width <= 0 || height <= 0 || linear.pixels.size() != static_cast<std::size_t>(width) * height * 3)
    throw std::invalid_argument{"Invalid linear RGB sample dimensions"};
  // Bound JPEG XL's working memory independently of the image height.
  const int rowsPerStrip = jpegXl ? std::min(height, 256) : height;
  constexpr std::uint16_t jpegXlCompression = 52546;
  auto jpeg = jpegXl ? std::vector<std::uint8_t>{} : losslessJpeg(linear.pixels, width, height, 3, quantizeLinearRgb);
  const bool canonical = previews && validPreview(previews->thumbnail)
                         && validPreview(previews->display);
  if(previews && !canonical) throw std::invalid_argument{"Incomplete DNG JPEG previews"};
  TIFF *tif = TIFFOpen(path.string().c_str(), "wl");
  if(!tif) throw std::runtime_error{"Could not open linear RGB DNG output for writing"};
  try
  {
    const toff_t exifOffset = writeExifDirectory(tif, image.metadata());
    if(TIFFCreateDirectory(tif) != 0)
      throw std::runtime_error{"Could not create linear RGB DNG image directory"};
    registerDngFields(tif);
    if(canonical)
    {
      setJpegPreviewFields(tif, previews->thumbnail, &image.metadata(), exifOffset, 2);
      if(jpegXl) setJpegXlDngVersion(tif);
      setResolution(tif, image.metadata());
      writeJpegStrip(tif, previews->thumbnail);
      requireTiffOk(TIFFWriteDirectory(tif), "linear RGB DNG thumbnail directory");
      TIFFCreateDirectory(tif);
      registerDngFields(tif);
    }
    writeLinearRgbMetadata(tif, image.metadata(), jpegXl);
    setResolution(tif, image.metadata());
    TIFFSetField(tif, TIFFTAG_SUBFILETYPE, static_cast<std::uint32_t>(0));
    TIFFSetField(tif, TIFFTAG_IMAGEWIDTH, static_cast<std::uint32_t>(width));
    TIFFSetField(tif, TIFFTAG_IMAGELENGTH, static_cast<std::uint32_t>(height));
    TIFFSetField(tif, TIFFTAG_BITSPERSAMPLE, static_cast<std::uint16_t>(16));
    TIFFSetField(tif, TIFFTAG_SAMPLESPERPIXEL, static_cast<std::uint16_t>(3));
    TIFFSetField(tif, TIFFTAG_PLANARCONFIG, PLANARCONFIG_CONTIG);
    constexpr std::uint16_t photometricLinearRaw = 34892;
    TIFFSetField(tif, TIFFTAG_PHOTOMETRIC, photometricLinearRaw);
    TIFFSetField(tif, TIFFTAG_SAMPLEFORMAT, SAMPLEFORMAT_UINT);
    requireTiffOk(TIFFSetField(tif, TIFFTAG_COMPRESSION, jpegXl ? jpegXlCompression : COMPRESSION_JPEG),
                  "linear RGB DNG compression");
    TIFFSetField(tif, TIFFTAG_ROWSPERSTRIP, static_cast<std::uint32_t>(rowsPerStrip));
    const std::array<float, 3> blackLevel{0.0f, 0.0f, 0.0f};
    const std::array<std::uint32_t, 3> whiteLevel{65535, 65535, 65535};
    TIFFSetField(tif, TIFFTAG_BLACKLEVEL,
                 static_cast<std::uint32_t>(blackLevel.size()), blackLevel.data());
    TIFFSetField(tif, TIFFTAG_WHITELEVEL,
                 static_cast<std::uint32_t>(whiteLevel.size()), whiteLevel.data());
    const auto writeStrip = [&](std::uint32_t strip, std::vector<std::uint8_t> compressed) {
      if(TIFFWriteRawStrip(tif, strip, compressed.data(), compressed.size())
         != static_cast<tmsize_t>(compressed.size()))
        throw std::runtime_error{"Could not write lossless linear RGB DNG samples"};
    };
    if(jpegXl)
    {
      const auto rowSamples = static_cast<std::size_t>(width) * 3;
      std::vector<std::uint16_t> samples(rowSamples * rowsPerStrip);
      for(int y = 0; y < height; y += rowsPerStrip)
      {
        if(checkCancelled) checkCancelled();
        const auto rows = std::min(rowsPerStrip, height - y);
        const auto count = rowSamples * rows;
        std::transform(linear.pixels.data() + y * rowSamples,
                       linear.pixels.data() + y * rowSamples + count, samples.begin(), quantizeLinearRgb);
        writeStrip(y / rowsPerStrip, compressJpegXl({samples.data(), count}, width, rows));
      }
    }
    else writeStrip(0, std::move(jpeg));
    requireTiffOk(TIFFWriteDirectory(tif), "linear RGB DNG directory");
    if(canonical)
    {
      TIFFCreateDirectory(tif);
      registerDngFields(tif);
      setJpegPreviewFields(tif, previews->display, nullptr, 0, 0);
      setResolution(tif, image.metadata());
      writeJpegStrip(tif, previews->display);
      requireTiffOk(TIFFWriteDirectory(tif), "linear RGB DNG display preview directory");
    }
  }
  catch(...)
  {
    TIFFClose(tif);
    throw;
  }
  TIFFClose(tif);
  normalizeExifPointer(path);
}

}
