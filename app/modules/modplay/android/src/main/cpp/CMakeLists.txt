# The modplay player (Android): the JNI bridge (modplay_jni.c) linked with the Rust static
# library android/libs/<ABI>/libmodplay_core.a (built by app/build-native.sh).
cmake_minimum_required(VERSION 3.13)
project(modplay_jni C)

set(MP_LIB ${CMAKE_CURRENT_SOURCE_DIR}/../../../libs/${ANDROID_ABI}/libmodplay_core.a)
if(NOT EXISTS ${MP_LIB})
  message(FATAL_ERROR "libmodplay_core.a for ${ANDROID_ABI} not found: run app/build-native.sh")
endif()

add_library(modplay_core STATIC IMPORTED)
set_target_properties(modplay_core PROPERTIES IMPORTED_LOCATION ${MP_LIB})

add_library(modplay_jni SHARED modplay_jni.c)
target_include_directories(modplay_jni PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})
target_link_libraries(modplay_jni modplay_core log dl m)
# 16 KB pages (Google Play, Android 15+)
target_link_options(modplay_jni PRIVATE "-Wl,-z,max-page-size=16384" "-Wl,-z,common-page-size=16384" "-Wl,--gc-sections")
