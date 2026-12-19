set(mask "${CMAKE_CURRENT_BINARY_DIR}/existing-mask.png")
file(WRITE "${mask}" "keep")
execute_process(COMMAND "${CLI}" mask "${mask}" "${mask}" --encoder encoder.onnx
  --decoder decoder.onnx --point 1 1 RESULT_VARIABLE result ERROR_VARIABLE error)
file(READ "${mask}" contents)
file(REMOVE "${mask}")
if(result EQUAL 0 OR NOT error MATCHES "existing files are not overwritten" OR NOT contents STREQUAL "keep")
  message(FATAL_ERROR "Mask CLI did not reject an existing output before decoding: ${error}")
endif()
