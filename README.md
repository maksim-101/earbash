<div align="center">
	<img src="img/icon.png" width="128" height="128">
</div>

# Earbash

A Safari extension for macOS that reads web articles aloud in natural cloud voices. It opens the article as a clean reading view over the page, reads its title, its date when the page states one, and then its prose, and highlights the passage being read. Menus, banners, captions, tables, code and comment sections are skipped. The same extension also runs in Vivaldi, Brave and Search on a Mac; the releases page has a package for those browsers next to the Safari app.

The extension uses your own API keys and sends page text only to the voice provider you choose. It never falls back to the computer's built-in system voices.

## Requirements

- For Safari: a Mac with Apple silicon (M1 or later) and macOS 26 or later. Earbash is tested on macOS 27.
- For Vivaldi or Brave: a Mac with a current version of the browser (one built on Chromium 116 or later). Earbash is tested with Vivaldi 8.3 and Brave 1.100.
- For [Search](https://github.com/driceroland/Search): Earbash is tested with Search 1.0.30 on macOS 27.
- An API key from at least one of the voice providers below.

## Install

1. Download `Earbash-<version>.dmg` from the [releases page](https://github.com/maksim-101/earbash/releases/latest) and open it.
2. Drag Earbash onto the Applications folder next to it.
3. Open Earbash from Applications. macOS asks once whether to open an app downloaded from the internet. The small window that appears only leads to Safari's settings; you can close it.
4. In Safari, open Settings › Extensions, turn on Earbash, and give it access to the websites you want read when Safari asks.
5. Click the Earbash button in Safari's toolbar, open Setup (the gear icon), and enter the key of at least one provider.

## Update

Earbash does not update itself. Download the new disk image from the releases page, quit Safari, and drag the new Earbash onto Applications, replacing the old one. Then open Earbash once from Applications: until then the extension is missing in Safari, and macOS asks again whether to open an app downloaded from the internet. Keys, voices and site access stay. Reload any page that was open before.

## Vivaldi and Brave

These browsers do not install Earbash from a store. You load it as an unpacked extension, which means the browser runs it straight from a folder on your Mac, and that folder must stay where it is for as long as you use Earbash. Keys and voices are kept per browser, so a browser that is new to Earbash needs its keys entered once, even if Safari already has them.

### Install

1. Download `Earbash-chromium-<version>.zip` from the [releases page](https://github.com/maksim-101/earbash/releases/latest). Brave may ask where to save it.
2. Open the zip in Finder. It unzips to a folder named Earbash. If Finder names it "Earbash 2", an older Earbash folder is still in the same place; delete that one first and unzip again.
3. Move the Earbash folder to a place where it can stay, for example the Applications folder in your home folder. Do not leave it in Downloads, and do not rename it.
4. Open `vivaldi://extensions` or `brave://extensions` in the address bar and turn on Developer mode at the top right.
5. Click Load unpacked and choose the Earbash folder. Earbash then appears in the list.
6. Pin Earbash to the toolbar if it is not there yet: open the extensions menu (the puzzle-piece button) and click the pin next to Earbash. Brave pins new extensions by itself.
7. Earbash works on a page only when you use it there, with its button, its shortcut or its entry in the right-click menu, so there is nothing to set for websites. Opening the popup measures the length of the text on your Mac; reading aloud starts only when you ask for it. Site access in its Details on the extensions page lists only the four voice providers it sends text to.
8. "Allow access to file URLs" in the same Details lets Earbash read local HTML files. Both browsers turn it on by themselves; if you do not read local files, you can turn it off.
9. Click the Earbash button in the toolbar, open Setup (the gear icon), and enter the key of at least one provider.

If the browser asks for the microphone at the first sound, decline. Earbash does not use the microphone, and the reading starts once the question is answered.

### Update

Earbash does not update itself in these browsers either. Download the new zip and unzip it, then replace the old Earbash folder with the new one, at the same place and with the same name. On the extensions page, press Reload on Earbash's card. The version number on the card changes, and keys and voices stay, because the browser recognises Earbash by the folder's place. Press Reload even after restarting the browser: Vivaldi has been seen running the old code after a restart until Reload was pressed.

### Removing and moving

Remove on the extensions page deletes Earbash together with its keys and voices. Moving the Earbash folder to another place has the same effect: Earbash loaded from the new place starts without keys.

## Search

Search is a browser for the Mac built on WebKit, the engine of Safari. It uses the same package as Vivaldi and Brave.

### Install

1. Download `Earbash-chromium-<version>.zip`, unzip it, and put the Earbash folder in a place where it can stay, as in steps 1 to 3 for Vivaldi and Brave.
2. In Search, open Settings › Extensions. Next to "Load an unpacked extension", click Choose, select the Earbash folder and click Load Extension.
3. Search asks whether to add Earbash. Click Add Extension.
4. To keep the button in view, click the puzzle-piece button, right-click Earbash and choose Pin to Toolbar.
5. Click the Earbash button, open Setup (the gear icon), and enter the key of at least one provider.

Search holds back sound on a page until one click, as Safari does, so the bar can show Start sound after Play.

### Update

Replace the old Earbash folder with the new one, at the same place and with the same name. In Settings › Extensions, open the menu with the three dots next to Earbash and choose Reload. Then quit Search and open it again: until then it can go on running the old version, or Earbash may not answer at all. Keys and voices stay. Reload any page that was open before.

### Local files

Search keeps local files closed to every extension, so Earbash cannot read an HTML file from your Mac there. Open the file in Safari, Vivaldi or Brave to have it read.

## Voices and keys

Earbash works with an API key from any of these providers:

- AssemblyAI
- OpenRouter
- Alibaba Cloud Model Studio (international)
- Mistral

Enter each key once in the popup's Setup view, then pick one voice per language. Keys stay in the browser's extension storage on your Mac and go only to their own provider. The provider bills the reading to your account. Speed is one setting for all voices.

The Google Gemini voices, which come through OpenRouter, are offered in two models for English: Lite, which costs about a third less, and Standard, which is preselected. The choice sits under the English voice in the popup. German is always read on Standard, because Lite reads some German with an English accent. A German read with a Gemini voice starts after about five to six seconds: the title, the date and the first sentences are made as one piece, so that the title is read in German.

## What a read costs

When you open the popup on a web article, the Play button shows about what reading it will cost with the voice chosen for its language, for example "Play · about $0.68". If you have selected text, the price is for the selection. To know the length, Earbash loads its reader into the page at that moment. Opening the popup sends no page text to anyone and costs nothing; it may ask OpenRouter for its public price list. The button says only "Play" where Earbash cannot tell the price beforehand: for local files, very long pages (more than 5,000 paragraphs and list items), sites that need a reader of their own (Google Docs, for example), articles in a language other than German or English, and the Qwen voice Xu Nanchuan.

The line below the button shows what Earbash has spent in this browser this month, in US dollars. It counts reads, passages fetched ahead, voice previews and key tests. In the first month of counting the line shows the date on which the count began. It starts again at zero on the first of each month. It is Earbash's own count: other programs, browsers and computers that use the same key are not in it, and neither is a request whose answer never arrived, even if the provider charged for it. The provider's own statement is what you pay.

For the Google Gemini voices, which are billed by the length of the audio, Earbash takes the current prices from OpenRouter's public price list. It asks for that list without your key, and only when an OpenRouter key is saved. The prices of AssemblyAI, Mistral and Qwen are written into each version of Earbash.

## Use

Open an article, click the toolbar button, and press Play. The reading view appears over the page with a control bar at the bottom: pause, stop, skip forward or back by a passage, change the text size, or close the view. When Safari or Search holds back sound on a page, the bar shows a Start sound button instead of Play; one click starts the reading, and the rest of the article plays without another click.

PDF files cannot be read yet.

## Reading local HTML files

Earbash also reads a local HTML file opened in Safari (`.html`, `.htm` or `.xhtml`). Press Play in the popup while the file is the front tab: Earbash opens its reader in its own tab, shows a cleaned copy of the file there (no scripts, nothing loaded from outside) and reads it with the same rules as a web page. Safari holds back sound in that tab until one click, so the bar shows Start sound about two seconds after Play. Closing the reader with X closes that tab too; Stop leaves it open, so you can play the file again.

The first time, the popup explains why it asks, and macOS asks once whether Earbash may control Safari; Earbash uses this only to ask Safari for the front tab's address and source. To withdraw or allow it again, open System Settings › Privacy & Security › Automation › Earbash and switch Safari off or on. Without it, a local file is not read. PDFs and other files that are not HTML are not read.

## Building from source

The extension's code is plain JavaScript in `js`, with the pages `popup.html`, `player.html`, `offscreen.html` and `local.html` and the background script `background.js`. The Xcode project in `safari` wraps it into the macOS app. With Xcode installed, this builds it without a developer account:

```
xcodebuild -project safari/Earbash/Earbash.xcodeproj -scheme Earbash -configuration Release \
  -derivedDataPath build CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM= \
  OTHER_CODE_SIGN_FLAGS="--options runtime" build
```

The app is then `build/Build/Products/Release/Earbash.app`. Open it once. Safari lists an extension signed this way only after Develop › Developer Settings › Allow unsigned extensions is turned on, which Safari resets when it quits. While it is on, Safari accepts any unsigned extension; the released disk image does not need it.

For Vivaldi, Brave and Search, no build step is needed, only a copy of the extension's files with a changed manifest. Copy the folders _locales, css, img, js and sound and the files background.js, popup.html, player.html, offscreen.html, local.html, manifest.json, LICENSE and THIRD-PARTY-LICENSES.txt into a folder named Earbash. In that copy's manifest, make three changes: add offscreen to the permissions, remove nativeMessaging from them (it connects to the Safari app, which these browsers do not have), and raise minimum_chrome_version from 99 to 116, the first version with the browser function Earbash uses to find its sound document (the offscreen document that plays the audio). Then load the folder as described under Vivaldi and Brave or under Search.

## Credit and licences

Earbash began as a fork of [Read Aloud](https://github.com/ken107/read-aloud) by Hai Phan and its contributors, published under the MIT licence. It has since become its own app and does not depend on the original project or its services. Both the original code and the changes are under the MIT licence; see `LICENSE`.

Earbash includes [Readability](https://github.com/mozilla/readability) by Mozilla and [RxJS](https://github.com/ReactiveX/rxjs) (both Apache 2.0), [jQuery](https://jquery.com) and googleDocsUtil by Dictus (both MIT), button icons from Google's [Material Icons](https://github.com/google/material-design-icons) (Apache 2.0), and layout values adapted from Postlight Reader (MIT). The reader's typefaces, [Newsreader](https://github.com/productiontype/Newsreader) and [Nunito Sans](https://github.com/Fonthausen/NunitoSans), are under the SIL Open Font Licence 1.1; their licence texts are in `css/fonts`. All other licence texts are in `THIRD-PARTY-LICENSES.txt`.
