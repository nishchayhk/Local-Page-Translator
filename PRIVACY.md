# Privacy Policy

Local Page Translator processes webpage text on the user's device through Chrome's built-in Translator and Language Detector APIs.

## Data collection

The extension does not collect, sell, transmit, or share personal information, browsing history, webpage text, translated text, or analytics.

## Network communication

The extension does not make translation requests to a developer-operated server or third-party translation service. Chrome itself may download language model files managed by the browser.

## Local storage

The extension stores only these preferences through `chrome.storage.local`:

- Last selected target language
- Source-language override preference
- Dynamic-content translation preference
- Performance mode preference (smooth viewport-first or whole page)

A temporary in-memory translation cache is cleared when the extension side panel is closed or its process ends.

## Permissions

- `activeTab`: Temporary access to the webpage on which the user invokes the extension.
- `scripting`: Injects the packaged content script into the active webpage.
- `storage`: Saves the user's extension preferences locally.
- `sidePanel`: Displays the extension interface beside the webpage.

The extension requests access to normal `http://` and `https://` pages so the packaged content script can read and replace visible webpage text. Chrome still blocks protected browser pages.
