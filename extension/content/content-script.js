(() => {
  if (globalThis.__LOCAL_PAGE_TRANSLATOR__) return;
  globalThis.__LOCAL_PAGE_TRANSLATOR__ = true;

  const SKIPPED_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA', 'KBD', 'SAMP',
    'VAR', 'TITLE', 'SVG', 'CANVAS', 'MATH', 'IFRAME', 'OBJECT', 'EMBED'
  ]);
  const STANDARD_ATTRIBUTES = ['placeholder', 'title', 'alt', 'aria-label'];
  const MAX_RECORDS = 8000;
  const MAX_SAMPLE_CHARACTERS = 14000;
  const DEFAULT_PENDING_LIMIT = 60;
  const FULL_PENDING_LIMIT = 180;
  const VIEWPORT_MARGIN_PX = 600;
  const QUEUE_STALE_MS = 30000;

  let nextId = 1;
  let isApplying = false;
  let suppressMutationsUntil = 0;
  let translationEnabled = false;
  let translateDynamicContent = true;
  let translationMode = 'lazy';
  let currentSourceLanguage = '';
  let currentTargetLanguage = '';
  let mutationTimer = null;
  let titleRecordId = null;

  const records = new Map();
  const textNodeIds = new WeakMap();
  const elementAttributeIds = new WeakMap();
  const observedRoots = new WeakSet();
  const observedAnchors = new WeakSet();
  const elementRecordIds = new WeakMap();

  function hasLetters(text) {
    try {
      return /\p{L}/u.test(text);
    } catch {
      return /[A-Za-zÀ-ž\u0370-\u03FF\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0900-\u0DFF\u0E00-\u0E7F\u3040-\u30FF\u3400-\u9FFF]/.test(text);
    }
  }

  function looksLikeOnlyUrlOrEmail(text) {
    const value = text.trim();
    if (!value) return true;
    if (/^(https?:\/\/|www\.)\S+$/i.test(value)) return true;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return true;
    return false;
  }

  function splitWhitespace(value) {
    const match = String(value).match(/^(\s*)([\s\S]*?)(\s*)$/);
    return {
      prefix: match?.[1] || '',
      core: match?.[2] || '',
      suffix: match?.[3] || ''
    };
  }

  function structuralEligibility(element) {
    if (!(element instanceof Element)) return false;
    if (SKIPPED_TAGS.has(element.tagName)) return false;
    if (element.closest('script, style, noscript, code, pre, textarea, kbd, samp, var, svg, canvas, math, iframe, object, embed')) {
      return false;
    }
    if (element.closest('[contenteditable="true"], [contenteditable=""], [data-local-translator-ignore]')) {
      return false;
    }
    if (element.getAttribute('aria-hidden') === 'true') return false;
    return true;
  }

  function createElementEligibilityChecker() {
    const cache = new WeakMap();
    return (element) => {
      if (!(element instanceof Element)) return false;
      if (cache.has(element)) return cache.get(element);
      let eligible = structuralEligibility(element);
      if (eligible) {
        const style = getComputedStyle(element);
        eligible = style.display !== 'none' && style.visibility !== 'hidden';
      }
      cache.set(element, eligible);
      return eligible;
    };
  }

  function textIsEligible(node, elementIsEligible) {
    if (!(node instanceof Text)) return false;
    const parent = node.parentElement;
    if (!parent || !elementIsEligible(parent)) return false;
    const { core } = splitWhitespace(node.nodeValue || '');
    return core.length > 0 && core.length <= 12000 && hasLetters(core) && !looksLikeOnlyUrlOrEmail(core);
  }

  function attributesFor(element) {
    const attributes = [...STANDARD_ATTRIBUTES];
    if (element instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(element.type)) {
      attributes.push('value');
    }
    return attributes;
  }

  function attributeIsEligible(element, attribute, elementIsEligible) {
    if (!elementIsEligible(element)) return false;
    const value = element.getAttribute(attribute) || '';
    return value.length > 0 && value.length <= 5000 && hasLetters(value) && !looksLikeOnlyUrlOrEmail(value);
  }

  function publicRecord(record) {
    return {
      id: record.id,
      kind: record.kind,
      attribute: record.attribute || null,
      text: record.original
    };
  }

  function anchorFor(record) {
    if (record.kind === 'text') return record.node?.parentElement || null;
    if (record.kind === 'attribute') return record.element || null;
    if (record.kind === 'document-title') return document.documentElement;
    return null;
  }

  function isNearViewport(record) {
    if (record.kind === 'document-title') return true;
    const element = anchorFor(record);
    if (!element?.isConnected) return false;

    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;

    return (
      rect.bottom >= -VIEWPORT_MARGIN_PX &&
      rect.top <= window.innerHeight + VIEWPORT_MARGIN_PX &&
      rect.right >= -200 &&
      rect.left <= window.innerWidth + 200
    );
  }

  function registerAnchor(record) {
    const anchor = anchorFor(record);
    if (!anchor) return;

    let ids = elementRecordIds.get(anchor);
    if (!ids) {
      ids = new Set();
      elementRecordIds.set(anchor, ids);
    }
    ids.add(record.id);

    if (!observedAnchors.has(anchor)) {
      observedAnchors.add(anchor);
      viewportObserver.observe(anchor);
    }
  }

  function resetRecordForSourceChange(record) {
    record.translated = null;
    record.queuedAt = 0;
  }

  function makeTitleRecord() {
    const current = document.title || '';
    if (!current || !hasLetters(current)) return null;

    if (!titleRecordId) {
      titleRecordId = `d${nextId++}`;
      const record = {
        id: titleRecordId,
        kind: 'document-title',
        original: current,
        translated: null,
        queuedAt: 0
      };
      records.set(titleRecordId, record);
      registerAnchor(record);
    } else {
      const record = records.get(titleRecordId);
      const rendered = record.translated ?? record.original;
      if (!isApplying && current !== rendered) {
        record.original = current;
        resetRecordForSourceChange(record);
      }
    }
    return publicRecord(records.get(titleRecordId));
  }

  function makeTextRecord(node) {
    let id = textNodeIds.get(node);
    const parts = splitWhitespace(node.nodeValue || '');

    if (!id) {
      id = `t${nextId++}`;
      textNodeIds.set(node, id);
      const record = {
        id,
        kind: 'text',
        node,
        original: parts.core,
        prefix: parts.prefix,
        suffix: parts.suffix,
        translated: null,
        queuedAt: 0
      };
      records.set(id, record);
      registerAnchor(record);
    } else {
      const record = records.get(id);
      const rendered = `${record.prefix}${record.translated ?? record.original}${record.suffix}`;
      if (!isApplying && node.nodeValue !== rendered) {
        record.original = parts.core;
        record.prefix = parts.prefix;
        record.suffix = parts.suffix;
        resetRecordForSourceChange(record);
      }
    }
    return publicRecord(records.get(id));
  }

  function makeAttributeRecord(element, attribute) {
    let attributeMap = elementAttributeIds.get(element);
    if (!attributeMap) {
      attributeMap = new Map();
      elementAttributeIds.set(element, attributeMap);
    }

    let id = attributeMap.get(attribute);
    const value = element.getAttribute(attribute) || '';
    if (!id) {
      id = `a${nextId++}`;
      attributeMap.set(attribute, id);
      const record = {
        id,
        kind: 'attribute',
        element,
        attribute,
        original: value,
        translated: null,
        queuedAt: 0
      };
      records.set(id, record);
      registerAnchor(record);
    } else {
      const record = records.get(id);
      const rendered = record.translated ?? record.original;
      if (!isApplying && value !== rendered) {
        record.original = value;
        resetRecordForSourceChange(record);
      }
    }
    return publicRecord(records.get(id));
  }

  function observeRoot(root) {
    if (!root || observedRoots.has(root)) return;
    observedRoots.add(root);
    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...STANDARD_ATTRIBUTES, 'value']
    });
  }

  function collectFromRoot(root, onlyUntranslated = false) {
    const output = [];
    const seen = new Set();
    const elementIsEligible = createElementEligibilityChecker();

    const push = (record) => {
      if (!record || output.length >= MAX_RECORDS || seen.has(record.id)) return;
      const internal = records.get(record.id);
      if (onlyUntranslated && internal?.translated !== null) return;
      seen.add(record.id);
      output.push(record);
    };

    const scan = (scanRoot) => {
      if (!scanRoot || output.length >= MAX_RECORDS) return;

      if (scanRoot instanceof Text) {
        if (textIsEligible(scanRoot, elementIsEligible)) push(makeTextRecord(scanRoot));
        return;
      }

      const rootElement = scanRoot instanceof Element ? scanRoot : null;
      if (rootElement && elementIsEligible(rootElement)) {
        for (const attribute of attributesFor(rootElement)) {
          if (attributeIsEligible(rootElement, attribute, elementIsEligible)) {
            push(makeAttributeRecord(rootElement, attribute));
          }
        }
        if (rootElement.shadowRoot) {
          observeRoot(rootElement.shadowRoot);
          scan(rootElement.shadowRoot);
        }
      }

      const walkerRoot = scanRoot instanceof Document || scanRoot instanceof ShadowRoot || scanRoot instanceof Element
        ? scanRoot
        : document.body;
      if (!walkerRoot) return;

      const walker = document.createTreeWalker(
        walkerRoot,
        NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
        {
          acceptNode(node) {
            if (node instanceof Element) {
              return elementIsEligible(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
            }
            return textIsEligible(node, elementIsEligible)
              ? NodeFilter.FILTER_ACCEPT
              : NodeFilter.FILTER_REJECT;
          }
        }
      );

      let node = walker.nextNode();
      while (node && output.length < MAX_RECORDS) {
        if (node instanceof Text) {
          push(makeTextRecord(node));
        } else if (node instanceof Element) {
          for (const attribute of attributesFor(node)) {
            if (attributeIsEligible(node, attribute, elementIsEligible)) {
              push(makeAttributeRecord(node, attribute));
            }
          }
          if (node.shadowRoot) {
            observeRoot(node.shadowRoot);
            scan(node.shadowRoot);
          }
        }
        node = walker.nextNode();
      }
    };

    scan(root || document.body);
    return output;
  }

  function connectedRecordCount() {
    let count = 0;
    for (const record of records.values()) {
      if (record.kind === 'document-title') {
        count += 1;
      } else if (anchorFor(record)?.isConnected) {
        count += 1;
      }
    }
    return count;
  }

  function translatedRecordCount() {
    let count = 0;
    for (const record of records.values()) {
      if (record.translated !== null && (record.kind === 'document-title' || anchorFor(record)?.isConnected)) {
        count += 1;
      }
    }
    return count;
  }

  function getSnapshot() {
    const pageRecords = collectFromRoot(document.body, false);
    const title = makeTitleRecord();
    if (title && !pageRecords.some((record) => record.id === title.id)) {
      pageRecords.unshift(title);
    }

    const sampleParts = [];
    let sampleLength = 0;
    for (const record of pageRecords) {
      if (sampleLength >= MAX_SAMPLE_CHARACTERS) break;
      if (translationMode === 'lazy') {
        const internal = records.get(record.id);
        if (internal && !isNearViewport(internal) && sampleLength > 3000) continue;
      }
      sampleParts.push(record.text);
      sampleLength += record.text.length + 1;
    }

    return {
      sample: sampleParts.join('\n').slice(0, MAX_SAMPLE_CHARACTERS),
      htmlLanguage: document.documentElement.lang || '',
      pageTitle: document.title || '',
      translated: translationEnabled,
      sourceLanguage: currentSourceLanguage,
      targetLanguage: currentTargetLanguage,
      totalRecords: connectedRecordCount(),
      translatedRecords: translatedRecordCount(),
      translationMode
    };
  }

  function staleQueue(record, now) {
    return record.queuedAt > 0 && now - record.queuedAt >= QUEUE_STALE_MS;
  }

  function pendingRecords({ mode = translationMode, limit } = {}) {
    const now = Date.now();
    const effectiveLimit = Number.isFinite(limit)
      ? Math.max(1, Math.min(500, Math.floor(limit)))
      : mode === 'full' ? FULL_PENDING_LIMIT : DEFAULT_PENDING_LIMIT;
    const output = [];

    const add = (record) => {
      if (!record || output.length >= effectiveLimit) return;
      if (record.translated !== null) return;
      if (staleQueue(record, now)) record.queuedAt = 0;
      if (record.queuedAt > 0) return;
      if (record.kind !== 'document-title' && !anchorFor(record)?.isConnected) return;
      if (mode === 'lazy' && !isNearViewport(record)) return;
      record.queuedAt = now;
      output.push(publicRecord(record));
    };

    if (titleRecordId) add(records.get(titleRecordId));
    for (const record of records.values()) {
      if (output.length >= effectiveLimit) break;
      if (record.id === titleRecordId) continue;
      add(record);
    }

    return output;
  }

  function releaseRecords(ids = []) {
    let released = 0;
    for (const id of ids) {
      const record = records.get(id);
      if (!record || record.translated !== null) continue;
      record.queuedAt = 0;
      released += 1;
    }
    return released;
  }

  function applyTranslations(items = []) {
    isApplying = true;
    suppressMutationsUntil = performance.now() + 150;
    let applied = 0;
    try {
      for (const item of items) {
        const record = records.get(item.id);
        if (!record || typeof item.text !== 'string') continue;
        record.translated = item.text;
        record.queuedAt = 0;

        if (record.kind === 'text' && record.node?.isConnected) {
          record.node.nodeValue = `${record.prefix}${item.text}${record.suffix}`;
          applied += 1;
        } else if (record.kind === 'attribute' && record.element?.isConnected) {
          record.element.setAttribute(record.attribute, item.text);
          applied += 1;
        } else if (record.kind === 'document-title') {
          document.title = item.text;
          applied += 1;
        }
      }
    } finally {
      window.setTimeout(() => { isApplying = false; }, 0);
    }
    return applied;
  }

  function restorePage() {
    isApplying = true;
    suppressMutationsUntil = performance.now() + 200;
    let restored = 0;
    try {
      for (const record of records.values()) {
        if (record.kind === 'text' && record.node?.isConnected) {
          record.node.nodeValue = `${record.prefix}${record.original}${record.suffix}`;
          restored += 1;
        } else if (record.kind === 'attribute' && record.element?.isConnected) {
          record.element.setAttribute(record.attribute, record.original);
          restored += 1;
        } else if (record.kind === 'document-title') {
          document.title = record.original;
          restored += 1;
        }
        record.translated = null;
        record.queuedAt = 0;
      }
      translationEnabled = false;
      currentSourceLanguage = '';
      currentTargetLanguage = '';
    } finally {
      window.setTimeout(() => { isApplying = false; }, 0);
    }
    return restored;
  }

  function notifyRecords(recordList) {
    if (!translationEnabled || recordList.length === 0) return;
    const ids = recordList.map((record) => record.id);

    chrome.runtime.sendMessage({
      type: 'LOCAL_TRANSLATOR_PENDING_RECORDS',
      records: recordList,
      sourceLanguage: currentSourceLanguage,
      targetLanguage: currentTargetLanguage,
      translationMode
    }).then((response) => {
      if (!response?.accepted) releaseRecords(ids);
    }).catch(() => {
      releaseRecords(ids);
    });
  }

  function notifyPending({ limit } = {}) {
    if (!translationEnabled) return;
    const found = pendingRecords({ mode: translationMode, limit });
    notifyRecords(found);
  }

  const viewportObserver = new IntersectionObserver((entries) => {
    if (!translationEnabled || translationMode !== 'lazy') return;

    const found = [];
    const now = Date.now();
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const ids = elementRecordIds.get(entry.target);
      if (!ids) continue;

      for (const id of ids) {
        if (found.length >= DEFAULT_PENDING_LIMIT) break;
        const record = records.get(id);
        if (!record || record.translated !== null) continue;
        if (staleQueue(record, now)) record.queuedAt = 0;
        if (record.queuedAt > 0) continue;
        record.queuedAt = now;
        found.push(publicRecord(record));
      }
    }
    notifyRecords(found);
  }, {
    root: null,
    rootMargin: `${VIEWPORT_MARGIN_PX}px 200px ${VIEWPORT_MARGIN_PX}px 200px`,
    threshold: 0
  });

  function scheduleMutationCollection(mutations) {
    if (isApplying || performance.now() < suppressMutationsUntil) return;
    clearTimeout(mutationTimer);
    mutationTimer = setTimeout(() => {
      const roots = new Set();
      for (const mutation of mutations) {
        if (mutation.type === 'childList') {
          mutation.addedNodes.forEach((node) => roots.add(node));
        } else {
          roots.add(mutation.target);
        }
      }

      for (const root of roots) {
        collectFromRoot(root, true);
      }

      if (translationEnabled && translateDynamicContent) {
        notifyPending({ limit: translationMode === 'full' ? FULL_PENDING_LIMIT : DEFAULT_PENDING_LIMIT });
      }
    }, 450);
  }

  const observer = new MutationObserver(scheduleMutationCollection);
  observeRoot(document.documentElement);

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    try {
      switch (message?.type) {
        case 'LOCAL_TRANSLATOR_PING':
          sendResponse({ ok: true });
          break;
        case 'LOCAL_TRANSLATOR_GET_SNAPSHOT':
          sendResponse({ ok: true, ...getSnapshot() });
          break;
        case 'LOCAL_TRANSLATOR_GET_PENDING': {
          if (records.size === 0) collectFromRoot(document.body, false);
          makeTitleRecord();
          const mode = message.mode === 'full' ? 'full' : 'lazy';
          const found = pendingRecords({ mode, limit: message.limit });
          sendResponse({
            ok: true,
            records: found,
            totalRecords: connectedRecordCount(),
            translatedRecords: translatedRecordCount()
          });
          break;
        }
        case 'LOCAL_TRANSLATOR_RELEASE':
          sendResponse({ ok: true, released: releaseRecords(message.ids || []) });
          break;
        case 'LOCAL_TRANSLATOR_APPLY':
          sendResponse({
            ok: true,
            applied: applyTranslations(message.items || []),
            totalRecords: connectedRecordCount(),
            translatedRecords: translatedRecordCount()
          });
          break;
        case 'LOCAL_TRANSLATOR_RESTORE':
          sendResponse({ ok: true, restored: restorePage() });
          break;
        case 'LOCAL_TRANSLATOR_SET_MODE':
          translationEnabled = Boolean(message.enabled);
          translateDynamicContent = message.translateDynamic !== false;
          translationMode = message.translationMode === 'full' ? 'full' : 'lazy';
          currentSourceLanguage = message.sourceLanguage || '';
          currentTargetLanguage = message.targetLanguage || '';
          for (const record of records.values()) record.queuedAt = 0;
          sendResponse({ ok: true });
          if (translationEnabled) {
            window.setTimeout(() => notifyPending(), 80);
          }
          break;
        default:
          return false;
      }
    } catch (error) {
      sendResponse({ ok: false, error: error.message || String(error) });
    }
    return false;
  });
})();
