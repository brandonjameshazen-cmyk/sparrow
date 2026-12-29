// The link between the Sparrow page and the helper: a click on Sync goes out, "this one is filled in" comes back.
(() => {
  document.documentElement.dataset.helper = chrome.runtime.getManifest().version;
  document.dispatchEvent(new Event('sparrow-helper'));
  if (globalThis.sparrowSite) return; globalThis.sparrowSite = true;
  document.addEventListener('sparrow-open', e => { try { chrome.runtime.sendMessage({ do: 'open', ...JSON.parse(e.detail) }); } catch { document.dispatchEvent(new CustomEvent('sparrow-synced', { detail: '{"error":"Reload this page, then press Sync again."}' })); } });
  chrome.runtime.onMessage.addListener(m => { document.dispatchEvent(new CustomEvent('sparrow-synced', { detail: JSON.stringify(m) })); });
})();
