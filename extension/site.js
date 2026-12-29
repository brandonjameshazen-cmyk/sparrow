// Tells the Sparrow page that the helper is installed.
document.documentElement.dataset.sync = chrome.runtime.getManifest().version;
document.dispatchEvent(new Event('sparrow-sync'));
