cmake_minimum_required(VERSION 3.24)
project(signalsmith-stretch-wasm LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_library(signalsmith-stretch INTERFACE)
set_target_properties(signalsmith-stretch PROPERTIES INTERFACE_INCLUDE_DIRECTORIES ${CMAKE_CURRENT_SOURCE_DIR}/include)

if(NOT TARGET signalsmith-linear)
	include(FetchContent)
	FetchContent_Declare(
		signalsmith-linear
		GIT_REPOSITORY https://github.com/Signalsmith-Audio/linear.git
		GIT_TAG 0.6.6
		GIT_SHALLOW ON
	)
	FetchContent_MakeAvailable(signalsmith-linear)
endif()

target_link_libraries(signalsmith-stretch INTERFACE signalsmith-linear)

if(EMSCRIPTEN)
	set(_default_build_wasm ON)
else()
	set(_default_build_wasm OFF)
endif()
option(SIGNALSMITH_BUILD_WASM "Build headless Signalsmith Stretch WebAssembly module" ${_default_build_wasm})

if(SIGNALSMITH_BUILD_WASM)
	set(SIGNALSMITH_WASM_SOURCE_COMMIT "unknown" CACHE STRING "Source commit hash embedded in wasm_stretch_source_info()")
	set(SIGNALSMITH_WASM_SOURCE_URL "https://github.com/signalsandsorcery/signalsmith-stretch-wasm" CACHE STRING "Source repository URL")

	add_executable(signalsmith_stretch
		src/signalsmith_stretch_wasm.cpp
	)

	target_link_libraries(signalsmith_stretch PRIVATE signalsmith-stretch)

	target_compile_definitions(signalsmith_stretch PRIVATE
		SIGNALSMITH_WASM_SOURCE_COMMIT="${SIGNALSMITH_WASM_SOURCE_COMMIT}"
		SIGNALSMITH_WASM_SOURCE_URL="${SIGNALSMITH_WASM_SOURCE_URL}"
	)

	target_compile_options(signalsmith_stretch PRIVATE
		-O3
	)

	if(EMSCRIPTEN)
		target_compile_options(signalsmith_stretch PRIVATE -msimd128)
		set_target_properties(signalsmith_stretch PROPERTIES
			OUTPUT_NAME "signalsmith_stretch"
			SUFFIX ".mjs"
		)

		target_link_options(signalsmith_stretch PRIVATE
			-O3
			-msimd128
			-sINITIAL_MEMORY=33554432
			-sALLOW_MEMORY_GROWTH=0
			-sSTACK_SIZE=1048576
			-sMODULARIZE=1
			-sEXPORT_ES6=1
			-sEXPORT_NAME=createSignalsmithStretch
			-sENVIRONMENT=web,webview,worker,worklet,node
			-sNO_EXIT_RUNTIME=1
			-sFILESYSTEM=0
			-sEXPORTED_FUNCTIONS=['_malloc','_free','_wasm_stretch_create','_wasm_stretch_destroy','_wasm_stretch_reset','_wasm_stretch_set_transpose_semitones','_wasm_stretch_input_latency','_wasm_stretch_output_latency','_wasm_stretch_process','_wasm_stretch_source_info']
			-sEXPORTED_RUNTIME_METHODS=['HEAPF32','HEAPU8','UTF8ToString']
		)

		configure_file(
			${CMAKE_CURRENT_SOURCE_DIR}/src/signalsmith_stretch.worklet.mjs
			${CMAKE_CURRENT_BINARY_DIR}/signalsmith_stretch.worklet.mjs
			COPYONLY
		)
	endif()
endif()

