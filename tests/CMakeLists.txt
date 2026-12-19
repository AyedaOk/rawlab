add_executable(rawlab_smoke_test
  smoke_test.cpp
)

target_link_libraries(rawlab_smoke_test
  PRIVATE
    rawlab::core
)

rawlab_enable_warnings(rawlab_smoke_test)

add_test(NAME rawlab_smoke_test COMMAND rawlab_smoke_test)
find_program(RAWLAB_LUA_EXECUTABLE NAMES lua lua5.4 lua5.3)
if(RAWLAB_LUA_EXECUTABLE)
  add_test(NAME rawlab_darktable_receipt_test COMMAND ${RAWLAB_LUA_EXECUTABLE}
    ${CMAKE_CURRENT_SOURCE_DIR}/darktable_receipt_test.lua
    ${CMAKE_SOURCE_DIR}/packaging/darktable/RawLab.lua
    ${CMAKE_CURRENT_BINARY_DIR}/receipt-test)
endif()

add_executable(rawlab_rawnind_gain_test rawnind_gain_test.cpp)
target_include_directories(rawlab_rawnind_gain_test PRIVATE ${CMAKE_SOURCE_DIR}/src/rawlab_core/src)
target_link_libraries(rawlab_rawnind_gain_test PRIVATE rawlab::core)
rawlab_enable_warnings(rawlab_rawnind_gain_test)
add_test(NAME rawlab_rawnind_gain_test COMMAND rawlab_rawnind_gain_test)

add_executable(rawlab_picture_recipe_test
  picture_recipe_test.cpp
)
target_link_libraries(rawlab_picture_recipe_test PRIVATE rawlab::desktop_support)
rawlab_enable_warnings(rawlab_picture_recipe_test)
add_test(NAME rawlab_picture_recipe_test COMMAND rawlab_picture_recipe_test)

add_executable(rawlab_picture_library_test
  picture_library_test.cpp
)
target_link_libraries(rawlab_picture_library_test PRIVATE rawlab::desktop_support)
rawlab_enable_warnings(rawlab_picture_library_test)
add_test(NAME rawlab_picture_library_test COMMAND rawlab_picture_library_test)

if(RAWLAB_BUILD_PREVIEW_BRIDGE)
  add_executable(rawlab_depth_mask_test depth_mask_test.cpp)
  target_include_directories(rawlab_depth_mask_test PRIVATE ${CMAKE_SOURCE_DIR}/src/rawlab_preview)
  target_link_libraries(rawlab_depth_mask_test PRIVATE rawlab::core rawlab::desktop_support Qt6::Gui)
  rawlab_enable_warnings(rawlab_depth_mask_test)
  add_test(NAME rawlab_depth_mask_test COMMAND rawlab_depth_mask_test)
  add_executable(rawlab_processing_session_test processing_session_test.cpp)
  target_include_directories(rawlab_processing_session_test PRIVATE ${CMAKE_SOURCE_DIR}/src/rawlab_preview)
  target_link_libraries(rawlab_processing_session_test PRIVATE rawlab::core rawlab::desktop_support Qt6::Gui)
  rawlab_enable_warnings(rawlab_processing_session_test)
  add_test(NAME rawlab_processing_session_test COMMAND rawlab_processing_session_test)
  add_executable(rawlab_processing_cache_test processing_cache_test.cpp)
  target_include_directories(rawlab_processing_cache_test PRIVATE ${CMAKE_SOURCE_DIR}/src/rawlab_preview)
  target_link_libraries(rawlab_processing_cache_test PRIVATE rawlab::core rawlab::desktop_support Qt6::Gui)
  rawlab_enable_warnings(rawlab_processing_cache_test)
  add_test(NAME rawlab_processing_cache_test COMMAND rawlab_processing_cache_test)
  add_executable(rawlab_preview_regions_test preview_regions_test.cpp)
  target_include_directories(rawlab_preview_regions_test PRIVATE ${CMAKE_SOURCE_DIR}/src/rawlab_preview)
  target_link_libraries(rawlab_preview_regions_test PRIVATE rawlab::core rawlab::desktop_support Qt6::Gui)
  rawlab_enable_warnings(rawlab_preview_regions_test)
  add_test(NAME rawlab_preview_regions_test COMMAND rawlab_preview_regions_test)
  add_executable(rawlab_preview_bridge_test preview_bridge_test.cpp)
  target_link_libraries(rawlab_preview_bridge_test PRIVATE rawlab::core Qt6::Gui ${RAWLAB_LIBJXL_TARGET})
  rawlab_enable_warnings(rawlab_preview_bridge_test)
  add_test(NAME rawlab_preview_bridge_test COMMAND rawlab_preview_bridge_test $<TARGET_FILE:rawlab_preview>)
endif()

add_executable(rawlab_model_downloader_test model_downloader_test.cpp)
target_link_libraries(rawlab_model_downloader_test PRIVATE rawlab::desktop_support)
rawlab_enable_warnings(rawlab_model_downloader_test)
add_test(NAME rawlab_model_downloader_test COMMAND rawlab_model_downloader_test)

add_executable(rawlab_exposure_metadata_test exposure_metadata_test.cpp)
target_link_libraries(rawlab_exposure_metadata_test PRIVATE rawlab::core)
rawlab_enable_warnings(rawlab_exposure_metadata_test)
add_test(NAME rawlab_exposure_metadata_test COMMAND rawlab_exposure_metadata_test)

add_executable(rawlab_raw_decode_test raw_decode_test.cpp)
target_link_libraries(rawlab_raw_decode_test PRIVATE rawlab::core)
rawlab_enable_warnings(rawlab_raw_decode_test)
add_test(NAME rawlab_raw_decode_test COMMAND rawlab_raw_decode_test)

add_executable(rawlab_raw_denoise_test raw_denoise_test.cpp)
target_link_libraries(rawlab_raw_denoise_test PRIVATE rawlab::core)
rawlab_enable_warnings(rawlab_raw_denoise_test)
add_test(NAME rawlab_raw_denoise_test COMMAND rawlab_raw_denoise_test)

if(RAWLAB_BUILD_CLI)
add_executable(rawlab_export_safety_test export_safety_test.cpp)
target_include_directories(rawlab_export_safety_test PRIVATE ${CMAKE_SOURCE_DIR}/src/rawlab_preview)
target_link_libraries(rawlab_export_safety_test PRIVATE rawlab::desktop_support Qt6::Gui)
rawlab_enable_warnings(rawlab_export_safety_test)
add_test(NAME rawlab_export_safety_test COMMAND rawlab_export_safety_test $<TARGET_FILE:rawlab_cli>)
add_test(NAME rawlab_mask_safety_test COMMAND ${CMAKE_COMMAND}
  -DCLI=$<TARGET_FILE:rawlab_cli> -P ${CMAKE_CURRENT_SOURCE_DIR}/mask_safety.cmake)
add_test(
  NAME rawlab_process_requires_denoise
  COMMAND $<TARGET_FILE:rawlab_cli> process unused.raw unused.dng --blend 1.0
)
set_tests_properties(rawlab_process_requires_denoise PROPERTIES
  WILL_FAIL TRUE
)

add_test(
  NAME rawlab_process_mask_requires_denoise
  COMMAND $<TARGET_FILE:rawlab_cli> process unused.raw unused.dng --mask unused.png
)
set_tests_properties(rawlab_process_mask_requires_denoise PROPERTIES
  WILL_FAIL TRUE
)
endif()
