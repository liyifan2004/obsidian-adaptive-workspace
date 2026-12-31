// Test-only shim: plugin code uses window.setTimeout (popout-window safe);
// in the Node test environment there is no window, so alias it to globalThis.
globalThis.window ??= globalThis;

// Obsidian exposes activeDocument globally; DOM fallbacks read
// activeDocument.fullscreenElement and listen for fullscreenchange on it.
globalThis.activeDocument ??= {
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  fullscreenElement: null,
};
