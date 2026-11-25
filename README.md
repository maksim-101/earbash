<div align="center">
	<img src="img/icon.png" width="128" height="128">
</div>

# Earbash

A Safari extension for macOS that reads web articles aloud in natural cloud voices. It opens the article as a clean reading view over the page, reads its title, its date when the page states one, and then its prose, and highlights the passage being read. Menus, banners, captions, tables, code and comment sections are skipped.

The extension uses your own API keys and sends page text only to the voice provider you choose. It never falls back to the computer's built-in system voices.

## Requirements

- A Mac with Apple silicon (M1 or later).
- macOS 26 or later. Earbash is tested on macOS 27.
- An API key from at least one of the voice providers below.

## Install

1. Download `Earbash-<version>.dmg` from the [releases page](https://github.com/maksim-101/earbash/releases/latest) and open it.
2. Drag Earbash onto the Applications folder next to it.
3. Open Earbash from Applications. macOS asks once whether to open an app downloaded from the internet. The small window that appears only leads to Safari's settings; you can close it.
4. In Safari, open Settings › Extensions, turn on Earbash, and give it access to the websites you want read when Safari asks.
5. Click the Earbash button in Safari's toolbar, open Setup (the gear icon), and enter the key of at least one provider.

## Update

Earbash does not update itself. Download the new disk image from the releases page, quit Safari, and drag the new Earbash onto Applications, replacing the old one. Then open Earbash once from Applications: until then the extension is missing in Safari, and macOS asks again whether to open an app downloaded from the internet. Keys, voices and site access stay. Reload any page that was open before.

## Voices and keys

Earbash works with an API key from any of these providers:

- AssemblyAI
- OpenRouter
- Alibaba Cloud Model Studio (international)
- Mistral

Enter each key once in the popup's Setup view, then pick one voice per language. Keys stay in Safari's extension storage on your Mac and go only to their own provider. The provider bills the reading to your account. Speed is one setting for all voices.

## Use

Open an article, click the toolbar button, and press Play. The reading view appears over the page with a control bar at the bottom: pause, stop, skip forward or back by a passage, change the text size, or close the view. When Safari holds back sound on a page, the bar shows a Start sound button instead of Play; one click starts the reading, and the rest of the article plays without another click.

PDF files cannot be read yet.

## Reading local HTML files

Earbash also reads a local HTML file opened in Safari (`.html`, `.htm` or `.xhtml`). Press Play in the popup while the file is the front tab: Earbash opens its reader in its own tab, shows a cleaned copy of the file there (no scripts, nothing loaded from outside) and reads it with the same rules as a web page. Safari holds back sound in that tab until one click, so the bar shows Start sound about two seconds after Play.

The first time, the popup explains why it asks, and macOS asks once whether Earbash may control Safari; Earbash uses this only to ask Safari for the front tab's address and source. To withdraw or allow it again, open System Settings › Privacy & Security › Automation › Earbash and switch Safari off or on. Without it, a local file is not read. PDFs and other files that are not HTML are not read.

## Building from source

The extension's code is plain JavaScript in `js`, with the pages `popup.html`, `player.html`, `offscreen.html` and `local.html` and the background script `background.js`. The Xcode project in `safari` wraps it into the macOS app. With Xcode installed, this builds it without a developer account:

```
xcodebuild -project safari/Earbash/Earbash.xcodeproj -scheme Earbash -configuration Release \
  -derivedDataPath build CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM= \
  OTHER_CODE_SIGN_FLAGS="--options runtime" build
```

The app is then `build/Build/Products/Release/Earbash.app`. Open it once. Safari lists an extension signed this way only after Develop › Developer Settings › Allow unsigned extensions is turned on, which Safari resets when it quits. While it is on, Safari accepts any unsigned extension; the released disk image does not need it.

## Credit and licences

Earbash began as a fork of [Read Aloud](https://github.com/ken107/read-aloud) by Hai Phan and its contributors, published under the MIT licence. It has since become its own app and does not depend on the original project or its services. Both the original code and the changes are under the MIT licence; see `LICENSE`.

Earbash includes [Readability](https://github.com/mozilla/readability) by Mozilla and [RxJS](https://github.com/ReactiveX/rxjs) (both Apache 2.0), [jQuery](https://jquery.com) and googleDocsUtil by Dictus (both MIT), button icons from Google's [Material Icons](https://github.com/google/material-design-icons) (Apache 2.0), and layout values adapted from Postlight Reader (MIT). The reader's typefaces, [Newsreader](https://github.com/productiontype/Newsreader) and [Nunito Sans](https://github.com/Fonthausen/NunitoSans), are under the SIL Open Font Licence 1.1; their licence texts are in `css/fonts`. All other licence texts are in `THIRD-PARTY-LICENSES.txt`.
