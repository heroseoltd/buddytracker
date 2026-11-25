const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// web-watch/ is a separate Vite project — don't let Metro crawl its node_modules.
config.resolver.blockList = [
  new RegExp(`^${escape(path.resolve(__dirname, 'web-watch'))}/.*$`),
];

module.exports = config;
