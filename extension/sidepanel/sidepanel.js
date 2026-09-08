import {
  LANGUAGES,
  LANGUAGE_CODES,
  languageName,
  normalizeLanguageCode
} from '../shared/languages.js';

const DEFAULT_SETTINGS = {
  lastTargetLanguage: 'kn',
  sourceOverride: 'auto',
  translateDynamic: true,
  translationMode: 'lazy'
};

const elements = {
  connectionBadge: document.querySelector('#connectionBadge'),
  pageTitle: document.querySelector('#pageTitle'),
  sourceLanguage: document.querySelector('#sourceLanguage'),
  targetLanguageLabel: document.querySelector('#targetLanguageLabel'),
  refreshPage: document.querySelector('#refreshPage'),
  apiWarning: document.querySelector('#apiWarning'),
  languageSearch: document.querySelector('#languageSearch'),
  languageList: document.querySelector('#languageList'),
  languageCount: document.querySelector('#languageCount'),
  popularLanguages: document.querySelector('#popularLanguages'),
  progressSection: document.querySelector('#progressSection'),
  progressLabel: document.querySelector('#progressLabel'),
  progressPercent: document.querySelector('#progressPercent'),
  progressBar: document.querySelector('#progressBar'),
  progressDetail: document.querySelector('#progressDetail'),
  notice: document.querySelector('#notice'),
  translateButton: document.querySelector('#translateButton'),
  restoreButton: document.querySelector('#restoreButton'),
  cancelButton: document.querySelector('#cancelButton'),
  sourceOverride: document.querySelector('#sourceOverride'),
  translationMode: document.querySelector('#translationMode'),
  translateDynamic: document.querySelector('#translateDynamic')
};

let settings = { ...DEFAULT_SETTINGS };
let activeTabId = null;
let pageSnapshot = null;
let selectedLanguage = DEFAULT_SETTINGS.lastTargetLanguage;
let detectedSourceLanguage = '';
let operationRunning = false;
let queueProcessing = false;
let cancelled = false;
let currentTranslator = null;
let currentTranslatorPair = '';
let currentDetector = null;
let refreshTimer = null;
let hideProgressTimer = null;

const translationCache = new Map();
const pendingRecords = new Map();
const inFlightRecordIds = new Set();

function setBadge(text, type = 'muted') {
  elements.connectionBadge.textContent = text;
  elements.connectionBadge.className = `status-badge status-badge--${type}`;
}

function showNotice(message, type = '') {
  elements.notice.hidden = !message;
  elements.notice.textContent = message || '';
  elements.notice.className = `notice${type ? ` notice--${type}` : ''}`;
}

function setProgress(percent, label, detail = '') {
  clearTimeout(hideProgressTimer);
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  elements.progressSection.hidden = false;
  elements.progressPercent.textContent = `${value}%`;
  elements.progressBar.style.width = `${value}%`;
  elements.progressLabel.textContent = label;
  elements.progressDetail.textContent = detail;
}

function hideProgress(delay = 0) {
  clearTimeout(hideProgressTimer);
  hideProgressTimer = window.setTimeout(() => {
    if (!operationRunning && !queueProcessing) elements.progressSection.hidden = true;
  }, delay);
}

function hasLocalApiSupport() {
  return 'Translator' in self && 'LanguageDetector' in self;
}

function isBusy() {
  return operationRunning || queueProcessing;
}

function updateUiState() {
  const busy = isBusy();
  const ready = Boolean(activeTabId && selectedLanguage && hasLocalApiSupport());
  elements.translateButton.textContent = settings.translationMode === 'full'
    ? 'Translate entire page locally'
    : 'Start smooth local translation';
  elements.translateButton.disabled = busy || !ready;
  elements.restoreButton.disabled = busy || !pageSnapshot?.translated;
  elements.cancelButton.hidden = !busy;
  elements.cancelButton.disabled = false;
  elements.languageList.disabled = busy;
  elements.languageSearch.disabled = busy;
  elements.sourceOverride.disabled = busy;
  elements.translationMode.disabled = busy;
  elements.refreshPage.disabled = busy;
}

function updateLanguageRoute() {
  const source = settings.sourceOverride !== 'auto'
    ? normalizeLanguageCode(settings.sourceOverride)
    : detectedSourceLanguage;
  elements.sourceLanguage.textContent = source ? languageName(source) : 'Auto detect';
  elements.targetLanguageLabel.textContent = selectedLanguage ? languageName(selectedLanguage) : 'Choose a language';

  document.querySelectorAll('.quick-language').forEach((button) => {
    button.classList.toggle('is-selected', button.dataset.language === selectedLanguage);
  });
}

function renderLanguages(query = '') {
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = LANGUAGES.filter((language) => {
    if (!normalizedQuery) return true;
    return [language.code, language.name, language.nativeName]
      .some((value) => value.toLowerCase().includes(normalizedQuery));
  });

  elements.languageList.replaceChildren();
  for (const language of filtered) {
    const option = document.createElement('option');
    option.value = language.code;
    option.textContent = `${language.name} — ${language.nativeName}`;
    option.selected = language.code === selectedLanguage;
    elements.languageList.append(option);
  }
  elements.languageCount.textContent = `${filtered.length} local languages`;
}

function renderSourceOptions() {
  for (const language of LANGUAGES) {
    const option = document.createElement('option');
    option.value = language.code;
    option.textContent = `${language.name} — ${language.nativeName}`;
    elements.sourceOverride.append(option);
  }
  elements.sourceOverride.value = settings.sourceOverride;
}

function renderPopularLanguages() {
  const popularCodes = ['kn', 'hi', 'ta', 'te', 'mr', 'bn', 'en', 'es', 'fr', 'de'];
  elements.popularLanguages.replaceChildren();
  for (const code of popularCodes) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quick-language';
    button.dataset.language = code;
    button.textContent = languageName(code);
    elements.popularLanguages.append(button);
  }
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  settings = { ...DEFAULT_SETTINGS, ...stored };
  selectedLanguage = normalizeLanguageCode(settings.lastTargetLanguage) || 'kn';
  if (settings.sourceOverride !== 'auto') {
    const normalized = normalizeLanguageCode(settings.sourceOverride);
    settings.sourceOverride = LANGUAGE_CODES.has(normalized) ? normalized : 'auto';
  }
  settings.translationMode = settings.translationMode === 'full' ? 'full' : 'lazy';
  elements.translationMode.value = settings.translationMode;
  elements.translateDynamic.checked = settings.translateDynamic;
}

async function saveSettings() {
  settings = {
    ...settings,
    lastTargetLanguage: selectedLanguage,
    sourceOverride: elements.sourceOverride.value,
    translationMode: elements.translationMode.value === 'full' ? 'full' : 'lazy',
    translateDynamic: elements.translateDynamic.checked
  };
  await chrome.storage.local.set(settings);
}

async function ensureActiveTab() {
  const response = await chrome.runtime.sendMessage({ type: 'LOCAL_TRANSLATOR_ENSURE_TAB' });
  if (!response?.ok) throw new Error(response?.error || 'Could not access the current tab.');
  activeTabId = response.tabId;
  return response;
}

async function sendToPage(message) {
  if (!activeTabId) await ensureActiveTab();
  try {
    return await chrome.tabs.sendMessage(activeTabId, message);
  } catch {
    await ensureActiveTab();
    return chrome.tabs.sendMessage(activeTabId, message);
  }
}

function updatePageBadge(snapshot) {
  const total = Number(snapshot.totalRecords || 0);
  const translated = Number(snapshot.translatedRecords || 0);
  if (snapshot.translated && translated > 0) {
    setBadge(`${translated}/${total} translated`, 'success');
  } else {
    setBadge(`${total} text items`, 'success');
  }
}

async function refreshSnapshot({ quiet = false } = {}) {
  if (!quiet) {
    showNotice('');
    setBadge('Reading page', 'muted');
  }

  const tab = await ensureActiveTab();
  const response = await sendToPage({ type: 'LOCAL_TRANSLATOR_GET_SNAPSHOT' });
  if (!response?.ok) throw new Error(response?.error || 'Unable to read the webpage.');

  pageSnapshot = response;
  detectedSourceLanguage = normalizeLanguageCode(
    response.sourceLanguage || response.htmlLanguage || ''
  );
  elements.pageTitle.textContent = response.pageTitle || tab.title || 'Untitled webpage';
  updatePageBadge(response);
  updateLanguageRoute();
  updateUiState();
  return response;
}

async function detectSourceLanguage(snapshot) {
  if (settings.sourceOverride !== 'auto') {
    return normalizeLanguageCode(settings.sourceOverride);
  }

  const htmlLanguage = normalizeLanguageCode(snapshot.htmlLanguage || '');
  const sample = String(snapshot.sample || '').trim();
  if (!sample) {
    if (LANGUAGE_CODES.has(htmlLanguage)) return htmlLanguage;
    throw new Error('No readable text was found on this page.');
  }

  if (!('LanguageDetector' in self)) {
    if (LANGUAGE_CODES.has(htmlLanguage)) return htmlLanguage;
    throw new Error('Chrome Language Detector API is unavailable. Choose the source language manually.');
  }

  const availability = await LanguageDetector.availability();
  if (availability === 'unavailable') {
    if (LANGUAGE_CODES.has(htmlLanguage)) return htmlLanguage;
    throw new Error('Chrome cannot start local language detection. Choose the source language manually.');
  }

  currentDetector?.destroy?.();
  currentDetector = await LanguageDetector.create({
    monitor(monitor) {
      monitor.addEventListener('downloadprogress', (event) => {
        setProgress(
          event.loaded * 10,
          'Preparing language detection',
          `${Math.round(event.loaded * 100)}% of the local detection model downloaded`
        );
      });
    }
  });

  const results = await currentDetector.detect(sample.slice(0, 12000));
  currentDetector.destroy?.();
  currentDetector = null;

  const top = results?.[0];
  const detected = normalizeLanguageCode(top?.detectedLanguage || '');
  if (LANGUAGE_CODES.has(detected) && Number(top?.confidence || 0) >= 0.25) {
    return detected;
  }
  if (LANGUAGE_CODES.has(htmlLanguage)) return htmlLanguage;

  throw new Error(
    'The source language could not be detected as one of Chrome’s supported local languages. ' +
    'Choose it manually under Translation settings.'
  );
}

async function getTranslator(sourceLanguage, targetLanguage) {
  if (!('Translator' in self)) {
    throw new Error('Chrome Translator API is unavailable. Use desktop Chrome 138 or newer.');
  }

  const pair = `${sourceLanguage}->${targetLanguage}`;
  if (currentTranslator && currentTranslatorPair === pair) return currentTranslator;

  currentTranslator?.destroy?.();
  currentTranslator = null;
  currentTranslatorPair = '';

  const availability = await Translator.availability({
    sourceLanguage,
    targetLanguage
  });
  if (availability === 'unavailable') {
    throw new Error(
      `${languageName(sourceLanguage)} to ${languageName(targetLanguage)} is not available in Chrome's local Translator API.`
    );
  }

  setProgress(10, 'Preparing local translation', 'Checking the Chrome language pack');
  currentTranslator = await Translator.create({
    sourceLanguage,
    targetLanguage,
    monitor(monitor) {
      monitor.addEventListener('downloadprogress', (event) => {
        setProgress(
          10 + event.loaded * 15,
          'Downloading Chrome language pack',
          `${Math.round(event.loaded * 100)}% downloaded. This is normally required only once for this language.`
        );
      });
    }
  });
  currentTranslatorPair = pair;
  return currentTranslator;
}

function cacheKey(source, target, text) {
  return `${source}\u0000${target}\u0000${text}`;
}

function splitLongText(text, maximumLength = 1800) {
  if (text.length <= maximumLength) return [text];

  const segments = text.match(/[^.!?。！？\n]+[.!?。！？\n]*|\n+/g) || [text];
  const chunks = [];
  let current = '';

  for (const segment of segments) {
    if (segment.length > maximumLength) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      for (let index = 0; index < segment.length; index += maximumLength) {
        chunks.push(segment.slice(index, index + maximumLength));
      }
      continue;
    }

    if (current && current.length + segment.length > maximumLength) {
      chunks.push(current);
      current = segment;
    } else {
      current += segment;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function translateText(text, source, target, translator) {
  const key = cacheKey(source, target, text);
  const cached = translationCache.get(key);
  if (cached !== undefined) return cached;

  const chunks = splitLongText(text);
  const translatedChunks = [];
  for (const chunk of chunks) {
    if (cancelled) throw new Error('Translation cancelled.');
    const output = await translator.translate(chunk);
    translatedChunks.push(String(output));
  }
  const translated = translatedChunks.join('');
  translationCache.set(key, translated);
  return translated;
}

function makeTranslationGroups(records, maximumItems = 8, maximumCharacters = 1300) {
  const groups = [];
  let current = [];
  let characters = 0;

  const flush = () => {
    if (current.length) groups.push(current);
    current = [];
    characters = 0;
  };

  for (const record of records) {
    const length = record.text.length;
    if (length > 650) {
      flush();
      groups.push([record]);
      continue;
    }
    if (current.length >= maximumItems || (current.length && characters + length > maximumCharacters)) {
      flush();
    }
    current.push(record);
    characters += length;
  }
  flush();
  return groups;
}

function buildMarkedPayload(records) {
  const nonce = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const open = (index) => `\uE000LPT${nonce}S${index}\uE001`;
  const close = (index) => `\uE000LPT${nonce}E${index}\uE001`;
  return {
    payload: records.map((record, index) => `${open(index)}${record.text}${close(index)}`).join('\n'),
    open,
    close
  };
}

function parseMarkedTranslation(output, records, markers) {
  const results = [];
  let cursor = 0;
  for (let index = 0; index < records.length; index += 1) {
    const startMarker = markers.open(index);
    const endMarker = markers.close(index);
    const start = output.indexOf(startMarker, cursor);
    if (start < 0) return null;
    const contentStart = start + startMarker.length;
    const end = output.indexOf(endMarker, contentStart);
    if (end < 0) return null;
    results.push(output.slice(contentStart, end).trim());
    cursor = end + endMarker.length;
  }
  return results;
}

async function translateGroup(group, source, target, translator) {
  const translatedById = new Map();
  const uncached = [];

  for (const record of group) {
    const cached = translationCache.get(cacheKey(source, target, record.text));
    if (cached !== undefined) {
      translatedById.set(record.id, cached);
    } else {
      uncached.push(record);
    }
  }

  if (uncached.length === 1) {
    translatedById.set(
      uncached[0].id,
      await translateText(uncached[0].text, source, target, translator)
    );
  } else if (uncached.length > 1) {
    const markers = buildMarkedPayload(uncached);
    let parsed = null;
    try {
      const output = String(await translator.translate(markers.payload));
      parsed = parseMarkedTranslation(output, uncached, markers);
    } catch {
      parsed = null;
    }

    if (parsed) {
      uncached.forEach((record, index) => {
        const translated = parsed[index];
        translationCache.set(cacheKey(source, target, record.text), translated);
        translatedById.set(record.id, translated);
      });
    } else {
      // Some language models may alter separators. Fall back safely for this small group.
      for (const record of uncached) {
        if (cancelled) throw new Error('Translation cancelled.');
        translatedById.set(
          record.id,
          await translateText(record.text, source, target, translator)
        );
      }
    }
  }

  return group.map((record) => ({ id: record.id, text: translatedById.get(record.id) ?? record.text }));
}

function yieldToBrowser() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => window.setTimeout(resolve, 12));
  });
}

async function releaseRecordIds(ids) {
  if (!ids.length || !activeTabId) return;
  await sendToPage({ type: 'LOCAL_TRANSLATOR_RELEASE', ids }).catch(() => {});
}

async function translateRecords(records, source, target, translator, { mode = settings.translationMode } = {}) {
  const total = records.length;
  if (!total) return;

  const groups = makeTranslationGroups(records);
  let processed = 0;

  for (const group of groups) {
    if (cancelled) throw new Error('Translation cancelled.');
    group.forEach((record) => inFlightRecordIds.add(record.id));

    const items = await translateGroup(group, source, target, translator);
    const response = await sendToPage({
      type: 'LOCAL_TRANSLATOR_APPLY',
      items
    });
    if (!response?.ok) throw new Error(response?.error || 'The webpage rejected translated text.');

    group.forEach((record) => inFlightRecordIds.delete(record.id));
    processed += group.length;

    if (pageSnapshot) {
      pageSnapshot.translated = true;
      pageSnapshot.totalRecords = response.totalRecords ?? pageSnapshot.totalRecords;
      pageSnapshot.translatedRecords = response.translatedRecords ?? pageSnapshot.translatedRecords;
      updatePageBadge(pageSnapshot);
    }

    const done = Number(response.translatedRecords || 0);
    const pageTotal = Number(response.totalRecords || pageSnapshot?.totalRecords || 0);
    const label = mode === 'lazy' ? 'Translating visible content' : 'Translating full page';
    setProgress(
      (processed / Math.max(total, 1)) * 100,
      label,
      `${processed} of ${total} in this batch · ${done} of ${pageTotal} page items completed`
    );

    await yieldToBrowser();
  }
}

async function requestPendingRecords() {
  const mode = settings.translationMode === 'full' ? 'full' : 'lazy';
  const response = await sendToPage({
    type: 'LOCAL_TRANSLATOR_GET_PENDING',
    mode,
    limit: mode === 'full' ? 180 : 60
  });
  if (!response?.ok) throw new Error(response?.error || 'Unable to collect pending webpage text.');

  if (pageSnapshot) {
    pageSnapshot.totalRecords = response.totalRecords ?? pageSnapshot.totalRecords;
    pageSnapshot.translatedRecords = response.translatedRecords ?? pageSnapshot.translatedRecords;
  }
  for (const record of response.records || []) pendingRecords.set(record.id, record);
  return response.records || [];
}

async function processPendingQueue({ initial = false } = {}) {
  if (operationRunning || queueProcessing || cancelled) return;
  if (!pageSnapshot?.translated || !currentTranslator || !currentTranslatorPair) return;

  queueProcessing = true;
  updateUiState();
  const [source, target] = currentTranslatorPair.split('->');
  let rounds = 0;

  try {
    while (!cancelled && rounds < 50) {
      rounds += 1;
      if (pendingRecords.size === 0) {
        if (settings.translationMode !== 'full') break;
        const newlyQueued = await requestPendingRecords();
        if (newlyQueued.length === 0) break;
      }

      const batchLimit = settings.translationMode === 'full' ? 180 : 60;
      const batch = [...pendingRecords.values()].slice(0, batchLimit);
      batch.forEach((record) => pendingRecords.delete(record.id));

      try {
        await translateRecords(batch, source, target, currentTranslator, {
          mode: settings.translationMode
        });
      } catch (error) {
        await releaseRecordIds(batch.map((record) => record.id));
        throw error;
      }

    }

    if (!cancelled) {
      const total = Number(pageSnapshot?.totalRecords || 0);
      const done = Number(pageSnapshot?.translatedRecords || 0);
      setProgress(100, 'Visible content is ready', `${done} of ${total} page items translated so far`);
      if (settings.translationMode === 'lazy') {
        showNotice(
          initial
            ? 'Smooth mode is active. Visible and nearby content is translated first; keep this panel open and scroll to translate the rest.'
            : 'Newly visible content translated. Continue scrolling to translate more.',
          'success'
        );
      } else {
        showNotice(`Full-page translation completed for ${done} page items.`, 'success');
      }
    }
  } catch (error) {
    const message = error?.message || String(error);
    if (!cancelled && !message.toLowerCase().includes('cancel')) {
      showNotice(message, 'error');
    }
  } finally {
    queueProcessing = false;
    inFlightRecordIds.clear();
    updateUiState();
    hideProgress(1400);
  }
}

async function startTranslation() {
  if (isBusy()) return;

  cancelled = false;
  operationRunning = true;
  updateUiState();
  showNotice('');
  setProgress(0, 'Reading webpage', 'Preparing visible text without sending it anywhere');

  try {
    let snapshot = await refreshSnapshot({ quiet: true });
    if (!snapshot.totalRecords) throw new Error('No translatable text was found on this page.');

    const source = await detectSourceLanguage(snapshot);
    const target = normalizeLanguageCode(selectedLanguage);
    detectedSourceLanguage = source;
    updateLanguageRoute();

    if (source === target) {
      throw new Error(`This page is already in ${languageName(target)}. Choose a different target language.`);
    }

    const sameSession = Boolean(
      snapshot.translated &&
      snapshot.sourceLanguage === source &&
      snapshot.targetLanguage === target
    );

    if (snapshot.translated && !sameSession) {
      const restored = await sendToPage({ type: 'LOCAL_TRANSLATOR_RESTORE' });
      if (!restored?.ok) throw new Error(restored?.error || 'Could not prepare the page for another language.');
      snapshot = await refreshSnapshot({ quiet: true });
    }

    const translator = await getTranslator(source, target);
    await sendToPage({
      type: 'LOCAL_TRANSLATOR_SET_MODE',
      enabled: true,
      translateDynamic: settings.translateDynamic,
      translationMode: settings.translationMode,
      sourceLanguage: source,
      targetLanguage: target
    });

    pageSnapshot = {
      ...snapshot,
      translated: true,
      sourceLanguage: source,
      targetLanguage: target,
      translationMode: settings.translationMode
    };
    pendingRecords.clear();
    await requestPendingRecords();
  } catch (error) {
    const message = error?.message || String(error);
    if (cancelled || message.toLowerCase().includes('cancel')) {
      showNotice('Translation stopped. Use Restore original to remove any partial translation.');
    } else {
      showNotice(message, 'error');
    }
    operationRunning = false;
    updateUiState();
    hideProgress(1200);
    return;
  }

  operationRunning = false;
  updateUiState();
  await processPendingQueue({ initial: true });
}

async function restoreOriginal() {
  if (isBusy()) return;
  operationRunning = true;
  updateUiState();
  showNotice('');
  try {
    const response = await sendToPage({ type: 'LOCAL_TRANSLATOR_RESTORE' });
    if (!response?.ok) throw new Error(response?.error || 'Unable to restore the original webpage.');
    pendingRecords.clear();
    inFlightRecordIds.clear();
    showNotice(`Restored ${response.restored || 0} page items.`, 'success');
    await refreshSnapshot({ quiet: true });
  } catch (error) {
    showNotice(error?.message || String(error), 'error');
  } finally {
    operationRunning = false;
    updateUiState();
  }
}

function cancelTranslation() {
  cancelled = true;
  currentDetector?.destroy?.();
  currentDetector = null;
  currentTranslator?.destroy?.();
  currentTranslator = null;
  currentTranslatorPair = '';

  const ids = [
    ...pendingRecords.keys(),
    ...inFlightRecordIds
  ];
  pendingRecords.clear();
  inFlightRecordIds.clear();
  releaseRecordIds([...new Set(ids)]).catch(() => {});
  sendToPage({
    type: 'LOCAL_TRANSLATOR_SET_MODE',
    enabled: false,
    translateDynamic: settings.translateDynamic,
    translationMode: settings.translationMode,
    sourceLanguage: '',
    targetLanguage: ''
  }).catch(() => {});

  elements.cancelButton.disabled = true;
  elements.progressDetail.textContent = 'Stopping after Chrome finishes the current local translation call';
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    activeTabId = null;
    pageSnapshot = null;
    detectedSourceLanguage = '';
    currentTranslator?.destroy?.();
    currentTranslator = null;
    currentTranslatorPair = '';
    pendingRecords.clear();
    inFlightRecordIds.clear();
    cancelled = false;
    try {
      await refreshSnapshot();
    } catch (error) {
      setBadge('Click extension icon', 'error');
      showNotice(error?.message || String(error), 'error');
      updateUiState();
    }
  }, 250);
}

elements.languageSearch.addEventListener('input', (event) => {
  renderLanguages(event.target.value);
});

elements.languageList.addEventListener('change', async (event) => {
  selectedLanguage = normalizeLanguageCode(event.target.value);
  await saveSettings();
  updateLanguageRoute();
});

elements.popularLanguages.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-language]');
  if (!button || isBusy()) return;
  selectedLanguage = normalizeLanguageCode(button.dataset.language);
  elements.languageSearch.value = '';
  renderLanguages();
  await saveSettings();
  updateLanguageRoute();
});

elements.sourceOverride.addEventListener('change', async () => {
  await saveSettings();
  updateLanguageRoute();
});

elements.translationMode.addEventListener('change', async () => {
  await saveSettings();
  updateUiState();
  if (pageSnapshot?.translated && currentTranslatorPair) {
    const [source, target] = currentTranslatorPair.split('->');
    await sendToPage({
      type: 'LOCAL_TRANSLATOR_SET_MODE',
      enabled: true,
      translateDynamic: settings.translateDynamic,
      translationMode: settings.translationMode,
      sourceLanguage: source,
      targetLanguage: target
    }).catch(() => {});
    await requestPendingRecords().catch(() => {});
    processPendingQueue().catch(console.error);
  }
});

elements.translateDynamic.addEventListener('change', async () => {
  await saveSettings();
  if (pageSnapshot?.translated && currentTranslatorPair) {
    const [source, target] = currentTranslatorPair.split('->');
    await sendToPage({
      type: 'LOCAL_TRANSLATOR_SET_MODE',
      enabled: true,
      translateDynamic: settings.translateDynamic,
      translationMode: settings.translationMode,
      sourceLanguage: source,
      targetLanguage: target
    }).catch(() => {});
  }
});

elements.translateButton.addEventListener('click', startTranslation);
elements.restoreButton.addEventListener('click', restoreOriginal);
elements.cancelButton.addEventListener('click', cancelTranslation);
elements.refreshPage.addEventListener('click', async () => {
  try {
    await refreshSnapshot();
    showNotice('Page text refreshed.', 'success');
  } catch (error) {
    showNotice(error?.message || String(error), 'error');
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'LOCAL_TRANSLATOR_PENDING_RECORDS') return false;

  const accepted = Boolean(
    pageSnapshot?.translated &&
    sender.tab?.id === activeTabId &&
    message.sourceLanguage === detectedSourceLanguage &&
    message.targetLanguage === selectedLanguage &&
    message.translationMode === settings.translationMode &&
    currentTranslator &&
    currentTranslatorPair
  );

  if (accepted) {
    for (const record of message.records || []) pendingRecords.set(record.id, record);
    sendResponse({ accepted: true });
    processPendingQueue().catch(console.error);
  } else {
    sendResponse({ accepted: false });
  }
  return false;
});

chrome.tabs.onActivated.addListener(scheduleRefresh);
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === activeTabId && changeInfo.status === 'complete') scheduleRefresh();
});

(async function initialize() {
  renderPopularLanguages();
  try {
    await loadSettings();
    renderSourceOptions();
    renderLanguages();
    updateLanguageRoute();

    const supported = hasLocalApiSupport();
    elements.apiWarning.hidden = supported;
    if (!supported) {
      setBadge('API unavailable', 'error');
      updateUiState();
      return;
    }

    await refreshSnapshot();
    setBadge('Ready', 'success');
    updateUiState();
  } catch (error) {
    setBadge('Unavailable', 'error');
    showNotice(error?.message || String(error), 'error');
    updateUiState();
  }
})();
