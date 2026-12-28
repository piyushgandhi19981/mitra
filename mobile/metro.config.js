const { getDefaultConfig } = require("expo/metro-config");
const path = require("node:path");

const config = getDefaultConfig(__dirname);

// The types and the live-progress logic are shared with the web app instead of copied.
config.watchFolders = [path.resolve(__dirname, "../src/shared")];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, "node_modules")];

module.exports = config;
