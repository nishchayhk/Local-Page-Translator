# Local Page Translator v1.2 — Smooth Mode

A fully local Chrome extension that reads the current webpage and translates its text using Chrome's built-in Translator API.

- No backend
- No Docker
- No cloud translation API
- No API key
- No webpage text sent to a server
- Manifest V3
- Searchable local-language list
- Automatic language detection
- Manual source-language override
- Restore original webpage
- Smooth viewport-first translation while scrolling
- Dynamic React/infinite-scroll content support
- Translation cache for repeated text
- Open Shadow DOM support


## Performance update in v1.2

Large pages can contain thousands of small DOM text nodes. Chrome processes Translator API requests sequentially, so translating each node separately can take a long time and heavily use the CPU. This version uses a viewport-first pipeline:

- **Smooth mode is enabled by default.** Only visible text and content roughly 600 px above/below the viewport is queued.
- More text is translated automatically when it approaches the viewport while you scroll.
- Up to eight short DOM text items are combined into one local translation request, with a safe one-by-one fallback if separators are changed by the model.
- DOM updates are applied in small groups with short rendering pauses so the webpage can keep painting and responding.
- Full-page mode is still available under **Translation settings → Performance mode**, but it can be CPU-heavy on very large pages.

Keep the side panel open while scrolling so newly visible content can continue translating.

## Requirements

- Desktop Google Chrome 138 or newer
- Internet may be required only when Chrome downloads a language pack for the first time
- After Chrome has downloaded the required language pack, translation is performed on the device

The Translator and Language Detector APIs are desktop-only. This extension does not provide a cloud fallback, so unsupported languages cannot be translated.

## Install the extension

1. Extract this ZIP file.
2. Open Chrome.
3. Enter `chrome://extensions` in the address bar.
4. Enable **Developer mode**.
5. Click **Load unpacked**.
6. Select the `extension` folder inside this project.
7. Pin **Local Page Translator** to the toolbar.
8. Open a normal `http://` or `https://` webpage.
9. Click the extension icon.
10. Select a target language and click **Start smooth local translation**.

## First translation

Chrome may download a local language pack the first time a language pair is used. The extension displays download progress. Chrome manages and stores the model; the extension does not download model files itself.

## Supported local languages

This build lists the languages documented by Chrome for its Translator API:

Arabic, Bulgarian, Bengali, Czech, Danish, German, Greek, English, Spanish, Finnish, French, Hebrew, Hindi, Croatian, Hungarian, Indonesian, Italian, Japanese, Kannada, Korean, Lithuanian, Marathi, Dutch, Norwegian, Polish, Portuguese, Romanian, Russian, Slovak, Slovenian, Swedish, Tamil, Telugu, Thai, Turkish, Ukrainian, Vietnamese, Chinese (Simplified), and Chinese (Traditional).

Chrome's supported language list can change in future browser versions. Pair availability is checked at runtime with `Translator.availability()`.

## What is translated

- Visible DOM text
- Page title
- Headings and paragraphs
- Buttons and labels
- Navigation text
- Table cells and list items
- `placeholder`
- `title`
- `alt`
- `aria-label`
- Submit/button input values
- Newly inserted DOM content while the side panel remains open
- Content inside open Shadow DOM roots

## What is intentionally skipped

- Script and style content
- Code and preformatted blocks
- Textareas and content-editable fields
- User-entered input values
- SVG, canvas, and image-embedded text
- PDF image text
- Cross-origin iframe content
- Closed Shadow DOM
- `chrome://`, Chrome Web Store, browser settings, and other protected pages

## Project structure

```text
local-page-translator/
├── README.md
├── PRIVACY.md
├── CHROME_WEB_STORE.md
├── extension/
│   ├── manifest.json
│   ├── service-worker.js
│   ├── content/
│   │   └── content-script.js
│   ├── shared/
│   │   └── languages.js
│   ├── sidepanel/
│   │   ├── sidepanel.html
│   │   ├── sidepanel.css
│   │   └── sidepanel.js
│   └── icons/
└── test-page/
    └── index.html
```

## Test page

Open `test-page/index.html` in Chrome. To let the extension access local files:

1. Open `chrome://extensions`.
2. Open the extension's **Details** page.
3. Enable **Allow access to file URLs**.
4. Open the test page and click the extension icon.

You can also serve the test page with any local web server.

## Troubleshooting

### "Translator API is unavailable"

Update desktop Chrome to version 138 or newer and restart Chrome.

### The model does not download

Keep sufficient free disk space, check that Chrome can access the internet, restart Chrome, and try again. Chrome controls model downloads.

### The extension cannot access the tab

Click the extension icon while the target webpage is the active tab. Chrome does not allow extensions to change protected browser pages.

### Detection is incorrect

Open **Translation settings** and choose the source language manually.

### A section is not translated

The text may be inside a canvas, image, cross-origin iframe, closed Shadow DOM, editable field, or a component that continually rewrites its own DOM.

## Development notes

The extension uses only packaged JavaScript and CSS. It has no `host_permissions`, no remote code, and no fetch request to an external service.

To validate JavaScript syntax:

```bash
node --check extension/service-worker.js
node --check extension/content/content-script.js
node --check extension/sidepanel/sidepanel.js
```

## v1.1 access fix

This build requests access to normal `http://` and `https://` websites and automatically refreshes the side panel when you change tabs. Chrome still blocks all extensions from changing protected browser pages such as `chrome://extensions`, `chrome://newtab`, Chrome Web Store pages, and most built-in PDF/browser pages. Test on a normal website such as `https://example.com`.


## v1.2 smooth translation

The default **Smooth** performance mode avoids translating thousands of off-screen text nodes at once. Use **Whole page** only when you specifically need everything translated immediately and your computer can handle the additional local model workload.
