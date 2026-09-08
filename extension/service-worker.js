async function configureSidePanel() {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
}

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanel().catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanel().catch(console.error);
});

configureSidePanel().catch(console.error);

function isSupportedWebUrl(url = '') {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id) {
    throw new Error('No active browser tab was found.');
  }
  if (!isSupportedWebUrl(tab.url || '')) {
    throw new Error(
      'This is a protected Chrome page. Open a normal website beginning with http:// or https://, then return to this panel.'
    );
  }
  return tab;
}

async function ensureContentScript(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: 'LOCAL_TRANSLATOR_PING' });
    if (response?.ok) return;
  } catch {
    // Static content script may not have loaded yet; inject it as a fallback.
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content/content-script.js']
    });
  } catch (error) {
    throw new Error(`Chrome could not access this webpage: ${error?.message || error}`);
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'LOCAL_TRANSLATOR_ENSURE_TAB') return false;

  (async () => {
    const tab = await getActiveTab();
    await ensureContentScript(tab.id);
    sendResponse({
      ok: true,
      tabId: tab.id,
      title: tab.title || '',
      url: tab.url || ''
    });
  })().catch((error) => {
    sendResponse({ ok: false, error: error.message || String(error) });
  });

  return true;
});
