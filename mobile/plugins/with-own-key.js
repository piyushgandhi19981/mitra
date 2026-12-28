const { withAppBuildGradle } = require("expo/config-plugins");

/**
 * Signs the release app with your own key when MITRA_KEYSTORE and MITRA_KEYSTORE_PASSWORD are set.
 * Otherwise the build uses the debug key that every Android project contains.
 */
const KEY = `
        own {
            storeFile file(System.getenv("MITRA_KEYSTORE") ?: "debug.keystore")
            storePassword System.getenv("MITRA_KEYSTORE_PASSWORD")
            keyAlias "mitra"
            keyPassword System.getenv("MITRA_KEYSTORE_PASSWORD")
        }`;

module.exports = function withOwnKey(config) {
  return withAppBuildGradle(config, (mod) => {
    let gradle = mod.modResults.contents;
    if (!gradle.includes("MITRA_KEYSTORE")) {
      const release = /(buildTypes \{[\s\S]*?release \{[\s\S]*?)signingConfig signingConfigs\.debug/;
      if (!gradle.includes("signingConfigs {") || !release.test(gradle)) throw new Error("The Android template has changed. Please update plugins/with-own-key.js.");
      gradle = gradle.replace("signingConfigs {", `signingConfigs {${KEY}`).replace(release, '$1signingConfig System.getenv("MITRA_KEYSTORE") ? signingConfigs.own : signingConfigs.debug');
    }
    mod.modResults.contents = gradle;
    return mod;
  });
};
