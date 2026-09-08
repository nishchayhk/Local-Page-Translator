# Chrome Web Store submission notes

## Single purpose

Translate visible webpage text into a user-selected language using Chrome's on-device Translator API, continuing smoothly as the user scrolls.

## Permission justifications

### activeTab

Provides temporary access to the webpage only after the user clicks the extension. It avoids permanent access to every website.

### scripting

Injects the extension's packaged content script into the active tab so it can identify and replace translatable DOM text.

### storage

Stores the last selected target language, source-language preference, and dynamic-content setting locally.

### sidePanel

Provides a persistent language picker, download progress, translation progress, cancel control, and restore-original control beside the webpage.

## Remote code

None. All extension JavaScript and CSS is packaged inside the extension.

## Data use

Webpage text is processed locally by Chrome's built-in APIs. It is not sent to the extension developer or an external translation provider.


### Host permissions

`http://*/*` and `https://*/*` allow the packaged content script to identify visible text and replace it with translated text on normal webpages. No webpage text is sent to the developer or an external service.

## Performance behavior

Smooth mode translates the current viewport and nearby content first. An IntersectionObserver queues more untranslated records as elements approach the viewport. Small records are grouped into bounded local requests, and the extension yields between DOM update groups to reduce page jank.
