// Freedom Browser - Chromium command line switches. They work only before the app is ready.
const { app } = require('electron');
const { initialStorageConfig } = require('./storage-config.cjs');

// Hardware Acceleration control: If disabled by user in Settings, disable Chromium GPU process entirely
// This saves ~150-200 MB RAM on low-spec PCs by running rendering purely in CPU mode
const isHardwareAccelerationEnabled = initialStorageConfig.hardwareAcceleration !== false;
if (!isHardwareAccelerationEnabled) {
  app.disableHardwareAcceleration();
}

// 1. Performance & Memory Optimization Command-Line Switches
// Applied before app ready to strip telemetry, background daemons, and reduce process bloat
app.commandLine.appendSwitch('disable-breakpad'); // Disables crash reporter threads & telemetry
app.commandLine.appendSwitch('disable-component-update'); // Prevents background component updater polling
app.commandLine.appendSwitch('disable-domain-reliability'); // Disables diagnostic network tracking
app.commandLine.appendSwitch('disable-sync'); // Disables cloud synchronization services
app.commandLine.appendSwitch('disable-speech-api'); // Disables speech recognition daemon
app.commandLine.appendSwitch('disable-background-networking'); // Eliminates background idle pinging
app.commandLine.appendSwitch('disable-client-side-phishing-detection'); // Disables remote heuristic scraping
app.commandLine.appendSwitch('disable-default-apps');
const disableFeaturesList = process.platform === 'linux'
  ? 'Vulkan,MediaRouter,OptimizationHints,InterestFeedContentSuggestions,Translate,CalculateNativeWinOcclusion'
  : 'MediaRouter,OptimizationHints,InterestFeedContentSuggestions,Translate,CalculateNativeWinOcclusion';
app.commandLine.appendSwitch('disable-features', disableFeaturesList);
app.commandLine.appendSwitch('enable-features', 'V8FlushBaselineCode,V8FlushBytecode,V8MemoryReducer');
// Renderer process limit: Chromium decides by default (every site in its own process, as in Chrome).
// A number can be set in Settings → Performance; read at startup only, so it applies after a restart.
const RENDERER_LIMIT_MIN = 1;
const RENDERER_LIMIT_MAX = 64;
const validRendererLimit = (v) => (Number.isInteger(v) && v >= RENDERER_LIMIT_MIN && v <= RENDERER_LIMIT_MAX ? v : null);
const startupRendererLimit = validRendererLimit(initialStorageConfig.rendererProcessLimit);
if (startupRendererLimit) app.commandLine.appendSwitch('renderer-process-limit', String(startupRendererLimit));
app.commandLine.appendSwitch('disk-cache-size', '67108864'); // 64MB disk cache (keeps working set lean)
// Never add --expose-gc here: it would give every web page a deterministic gc(), a classic exploit primitive
// Blocks third-party cookies inside the network stack, including document.cookie in cross-site iframes.
// Read at startup only, so a change in Settings applies after a restart.
if (initialStorageConfig.blockThirdPartyCookies !== false) {
  app.commandLine.appendSwitch('test-third-party-cookie-phaseout');
}
// Settings → Performance → Smooth scrolling. Read at startup only, applies after a restart.
if (initialStorageConfig.smoothScrolling === false) {
  app.commandLine.appendSwitch('disable-smooth-scrolling');
}

// GPU optimizations & Linux Wayland/Vulkan conflict fix (saves 60-90 MB GPU process memory)
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('disable-vulkan'); // Fixes ozone-platform=wayland Vulkan conflict
  app.commandLine.appendSwitch('disable-vulkan-surface');
}
app.commandLine.appendSwitch('disable-gpu-memory-buffer-video-frames');
app.commandLine.appendSwitch('force-color-profile', 'srgb');

module.exports = { validRendererLimit };
