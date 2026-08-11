const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Neither directory is part of the app bundle, and letting Metro crawl them
// pulls in their own node_modules as duplicate modules:
//   spike-background-location/ — throwaway Phase 0 instrument
//   web-watch/                 — separate Vite project for the read-only viewer
config.resolver.blockList = [
  new RegExp(`^${escape(path.resolve(__dirname, 'spike-background-location'))}/.*$`),
  new RegExp(`^${escape(path.resolve(__dirname, 'web-watch'))}/.*$`),
];

module.exports = config;
