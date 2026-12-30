# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2025-2026 Christian Gleissner
#
# Adds the target furnace-regdump to a pinned Furnace source tree without patching it. CMake reads this file at the
# project() call of Furnace; the target is defined after Furnace's own, whose source list and build settings it reuses
# with harness.cpp in place of src/main.cpp. Only the engine is built. Needs CMake 3.19.
#
#   cmake -S <furnace source> -B <build> -DCMAKE_PROJECT_furnace_INCLUDE=<this file> [options]
#   cmake --build <build> --target furnace-regdump

set(FURNACE_REGDUMP_DIR ${CMAKE_CURRENT_LIST_DIR})

function(add_furnace_regdump)
  get_target_property(sources furnace SOURCES)
  list(FILTER sources EXCLUDE REGEX "(^|/)src/main\\.cpp$")
  add_executable(furnace-regdump EXCLUDE_FROM_ALL ${FURNACE_REGDUMP_DIR}/harness.cpp ${sources})
  foreach(property INCLUDE_DIRECTORIES COMPILE_DEFINITIONS COMPILE_OPTIONS LINK_LIBRARIES LINK_OPTIONS CXX_STANDARD)
    get_target_property(value furnace ${property})
    if (value)
      # FFTW is used by the GUI only.
      list(REMOVE_ITEM value fftw3)
      set_target_properties(furnace-regdump PROPERTIES ${property} "${value}")
    endif()
  endforeach()
  target_include_directories(furnace-regdump PRIVATE ${CMAKE_SOURCE_DIR}/src)
  # An upstream header uses the fixed-width integers without including them, which GCC 15 rejects.
  target_compile_options(furnace-regdump PRIVATE $<$<COMPILE_LANGUAGE:CXX>:-includecstdint>)
  set_source_files_properties(${FURNACE_REGDUMP_DIR}/harness.cpp PROPERTIES COMPILE_OPTIONS -fno-access-control)
endfunction()

cmake_language(DEFER CALL add_furnace_regdump)
