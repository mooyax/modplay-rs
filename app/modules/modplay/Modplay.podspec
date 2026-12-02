# The modplay player for the modplay app (iOS). The player is the Rust static library in
# ios/ModplayCore.xcframework (built by app/build-native.sh); Swift calls its C API
# (ios/modplay_core.h) and feeds AVAudioEngine.
Pod::Spec.new do |s|
  s.name           = 'Modplay'
  s.version        = '0.1.0'
  s.summary        = 'Tracker music player (MOD / IT / S3M / XM)'
  s.license        = { :type => 'BSD-3-Clause' }
  s.author         = 'mooyax'
  s.homepage       = 'https://github.com/mooyax/modplay-rs'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = 'ios/**/*.{h,swift}'
  s.public_header_files = 'ios/modplay_core.h'
  s.preserve_paths = 'ios/ModplayCore.xcframework'
  s.vendored_frameworks = 'ios/ModplayCore.xcframework'
  s.frameworks = 'AVFoundation', 'MediaPlayer'
  # the picture on the lock screen / in Control Center (the app icon's feather)
  s.resource_bundles = { 'ModplayArtwork' => ['ios/Artwork/*.png'] }

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule',
  }
end
