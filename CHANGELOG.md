# Changelog

## 4.8.1

The popup now shows what a read costs. When you open it on a web article, the Play button carries the estimated price for the voice that will read it, for example "Play · about $0.68", and the price changes with the voice or the model you pick. With text selected, it is the price of the selection. The line below the button shows what Earbash has spent in this browser this month, starting from the day you install this version.

Both figures cover all four providers. For the Google Gemini voices Earbash reads the current prices from OpenRouter's public price list, so the figures follow when a price changes. The prices of AssemblyAI, Qwen and Mistral are written into each version. The button shows whole cents, so for short articles the figure is rough. The README's section "What a read costs" says what is counted and where the button stays without a price.

To know the length, Earbash measures an article when you open the popup. Nothing from the page is sent to anyone before you start a read.

For a local HTML file, Safari shows the reader in a tab of its own beside the file. Closing the reader now closes that tab too, where before a copy of the file stayed open in it.

For Safari, download `Earbash-4.8.1.dmg`, quit Safari and drag Earbash onto Applications, replacing the old one, then open it once. For Vivaldi, Brave and Search, replace the Earbash folder with the one from `Earbash-chromium-4.8.1.zip` and press Reload on the browser's extensions page; in Search, then quit the browser and open it again. Keys, voices and site access stay.

## 4.7.0

Earbash now reads in Search, a browser for the Mac built on WebKit. Until now a read there opened the article, asked the voice provider for the first pieces and then played nothing. The README's section "Search" explains how to install and update it there. Search lets no extension read local files, and Earbash now says so when you try.

Some pages remove the part of Earbash that plays the sound, and the read then goes on from a tab of its own. In Safari such a read could not be resumed after a pause of more than about 20 seconds, and a second read from that tab failed with "NotAllowedError". Both work now: the tab comes to the front for a moment and gives the article back.

For Safari, download `Earbash-4.7.0.dmg`, quit Safari and drag Earbash onto Applications, replacing the old one, then open it once. For Vivaldi, Brave and Search, replace the Earbash folder with the one from `Earbash-chromium-4.7.0.zip` and press Reload on the browser's extensions page; in Search, then quit the browser and open it again. Keys, voices and site access stay.

## 4.6.0

German articles read with a Google Gemini voice now start in German. A title made of names or foreign words, such as "Epiktet", was sometimes read in English, because it was sent to the voice on its own. The title, the date and the first sentences now go out together, and a short heading goes with its paragraph. The first sound therefore comes a few seconds later than before, after about five to six seconds. A paragraph that starts with English names can still get an English accent now and then.

For English, the popup offers each Gemini voice in two models: Lite, which costs about a third less, and Standard, which stays preselected. German is always read on Standard. If you use the voice of another provider, nothing changes.

Articles on 20 Minuten read better. Earbash leaves out the picture counters of a photo gallery ("1 / 6"), polls, boxes with related articles and calls to install the site's app.

For Safari, download `Earbash-4.6.0.dmg`, quit Safari and drag Earbash onto Applications, replacing the old one, then open it once. For Vivaldi and Brave, replace the Earbash folder with the one from `Earbash-chromium-4.6.0.zip` and press Reload on the browser's extensions page. Keys, voices and site access stay.

## 4.5.5

The popup's setup view no longer shows a Debug link. The debug page behind it was a tool for finding out why a read stalls, and it is now left out of the app and the Vivaldi and Brave folder. Reading, voices and keys work as before.

This release also brings the change from 4.5.4, which was not published on its own: your API keys no longer reach the web page you are reading. Earbash sends every request to a voice provider from its own background part and hands only the finished audio to the page, so the keys stay out of the browser process that runs the article's own scripts.

For Safari, download `Earbash-4.5.5.dmg`, quit Safari and drag Earbash onto Applications, replacing the old one, then open it once. For Vivaldi and Brave, replace the Earbash folder with the one from `Earbash-chromium-4.5.5.zip` and press Reload on the browser's extensions page. Keys, voices and site access stay.

## 4.5.4

Your API keys no longer reach the web page you are reading. Earbash now sends every request to a voice provider from its own background part and hands only the finished audio to the page, so the keys stay out of the browser process that runs the article's own scripts. Reading, voices and the popup's key test work as before, and a read starts as fast as before.

For Safari, download `Earbash-4.5.4.dmg`, quit Safari and drag Earbash onto Applications, replacing the old one, then open it once. For Vivaldi and Brave, replace the Earbash folder with the one from `Earbash-chromium-4.5.4.zip` and press Reload on the browser's extensions page. Keys, voices and site access stay.

## 4.5.3

An article that repeats its date under the title is now read with its date once, also in narrow windows, where some sites show an extra date line.

Blogger posts read better. Earbash starts with the post's own title, not the blog's name, and reads the post's date once. It reads the author's section headings, also when they are bold lines in plain text, and the opening greeting. It leaves out image captions, shop and affiliate links, bracketed advertising notes, the labels line, comments, "linking up to …" notes and the related-post lists at the end of a post. A list that closes a post under a line ending in a colon is left out too.

The Guardian's sign-in box ("This is not a paywall …") is no longer read as part of the article.

A one-line bold summary under a headline is now read after the title.

For Safari, download `Earbash-4.5.3.dmg`, quit Safari and drag Earbash onto Applications, replacing the old one, then open it once. For Vivaldi and Brave, replace the Earbash folder with the one from `Earbash-chromium-4.5.3.zip` and press Reload on the browser's extensions page. Keys, voices and site access stay.

## 4.5.2

Earbash now also comes for Vivaldi and Brave on a Mac. Next to the Safari app, this release has `Earbash-chromium-4.5.2.zip`: unzip it, keep the Earbash folder in one place, and load it on the browser's extensions page with Developer mode on and Load unpacked. The README's section "Vivaldi and Brave" walks through it, including how to update by replacing the folder and pressing Reload. In these browsers a read starts at Play without an extra click and without a player tab.

Since 4.4.0, English articles also read with the Google voice Algenib through OpenRouter by default, so one OpenRouter key covers English and German. With only an AssemblyAI key, English stays with aai-charles, and a voice chosen in the popup still wins. With Algenib, the highlight moves a paragraph at a time.

For Safari, download `Earbash-4.5.2.dmg`, quit Safari and drag Earbash onto Applications, replacing the old one, then open it once. Keys, voices and site access stay.

## 4.5.1

English articles now read with the Google voice Algenib through OpenRouter by default, the same voice as German, so one OpenRouter key covers both languages. AssemblyAI's aai-charles remains the English default when only an AssemblyAI key is entered. A voice chosen in the popup still wins over the default. With Algenib, English is highlighted a paragraph at a time, as German is.

## 4.5.0

Earbash also runs in Vivaldi and Brave on a Mac, from the same code as the Safari app. In these browsers the player runs inside the page and plays its sound through the browser's own audio document, so a read starts at Play without an extra click and without a player tab.

When a Chromium browser keeps Earbash out of a page, the message names that browser's own settings: site access for a website, and "Allow access to file URLs" for a local HTML file. PDFs get the same "can't read PDF files yet" message as in Safari.

The "Hide this tab" switch of the original project's player tab is gone, since the player no longer needs a tab of its own.

## 4.4.0

The first public release of Earbash, a Safari extension that reads web articles aloud in natural cloud voices with your own API key.

To install, download `Earbash-4.4.0.dmg` below, open it, drag Earbash onto Applications, open it once, and turn it on in Safari › Settings › Extensions. Then click the Earbash button in Safari's toolbar and enter a provider's key in Setup. The README has the details.

Needs a Mac with Apple silicon and macOS 26 or later.
