var brapi = (typeof chrome != 'undefined') ? chrome : (typeof browser != 'undefined' ? browser : {});

// The Search browser runs the Chromium build (which has an offscreen document) on WebKit, whose errors carry no "Error" line on
// their stack. Three things differ there: a page that was never visible loads no sound, sound needs the page unlocked as in
// Safari, and answers to messages can be lost.
var inSearchBrowser = !!brapi.offscreen && !/^Error/.test(new Error("x").stack || "Error")

polyfills();

var config = {
  entityMap: {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
    '/': '&#x2F;',
    '`': '&#x60;',
    '=': '&#x3D;'
  },
  langMap: {
    iw: 'he'
  },
  unsupportedSites: [
    'https://chromewebstore.google.com',
    'https://addons.mozilla.org',
    'chrome:',
    'about:',
  ],
}

var defaults = {
  rate: 1.0,
  pitch: 1.0,
  volume: 1.0,
  showHighlighting: 3,
  highlightFontSize: 3,
  highlightWindowSize: 2,
};

var getSingletonAudio = lazy(() => {
  const audio = new Audio()
  audio.crossOrigin = "anonymous"
  return audio
})
var getSilenceTrack = lazy(() => makeSilenceTrack())

setupDarkMode()




async function setupDarkMode() {
  //if extension page but not service worker
  if (typeof brapi.commands != "undefined" && typeof window != "undefined") {
    const [{darkMode}] = await Promise.all([
      getSettings(["darkMode"]),
      domReady()
    ])
    if (typeof darkMode == "boolean") {
      document.body.classList.toggle("dark-mode", darkMode)
    }
    else {
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        document.body.classList.add("dark-mode")
      }
    }
  }
}


/**
 * HELPERS
 */
function lazy(get) {
  var value
  return () => value || (value = get())
}

function immediate(get) {
  return get()
}

function getQueryString() {
  return location.search ? parseQueryString(location.search) : {};
}

function parseQueryString(search) {
  if (search.charAt(0) != '?') throw new Error("Invalid argument");
  var queryString = {};
  search.substr(1).replace(/\+/g, '%20').split('&').forEach(function(tuple) {
    var tokens = tuple.split('=');
    queryString[decodeURIComponent(tokens[0])] = tokens[1] && decodeURIComponent(tokens[1]);
  })
  return queryString;
}


/**
 * SETTINGS
 */
// Safari has no storage.local.onChanged; storage.onChanged with the area name works everywhere.
const settingsChange$ = rxjs.fromEventPattern(
  h => brapi.storage.onChanged.addListener(h),
  h => brapi.storage.onChanged.removeListener(h),
  (changes, areaName) => areaName == "local" ? changes : null
).pipe(
  rxjs.filter(changes => changes != null),
  // Safari reports one remove() as every stored key removed: a key without a newValue counts only when storage no longer holds it.
  rxjs.concatMap(async changes => {
    const removed = Object.keys(changes).filter(name => changes[name].newValue === undefined)
    if (!removed.length) return changes
    const kept = await brapi.storage.local.get(removed).catch(() => ({}))
    return Object.fromEntries(Object.entries(changes).filter(([name]) => !(name in kept)))
  }),
  rxjs.filter(changes => Object.keys(changes).length > 0),
  rxjs.share()
)

function getSettings(names) {
  return new Promise(function(fulfill) {
    brapi.storage.local.get(names || ["voiceName", "rate", "pitch", "volume", "showHighlighting", "languages", "highlightFontSize", "highlightWindowSize", "preferredVoices", "fixBtSilenceGap", "wordReplacements", "darkMode"], fulfill);
  });
}

function updateSettings(items) {
  return new Promise(function(fulfill) {
    brapi.storage.local.set(items, fulfill);
  });
}

function clearSettings(names) {
  return new Promise(function(fulfill) {
    brapi.storage.local.remove(names || ["voiceName", "rate", "pitch", "volume", "showHighlighting", "languages", "highlightFontSize", "highlightWindowSize", "preferredVoices", "fixBtSilenceGap", "wordReplacements", "darkMode"], fulfill);
  });
}

// Only the background reads keys, voice lists and storage: the player frame runs in the article page's process.
function isBackground() {
  // === true: a page element with this id would otherwise make the name truthy in the content scripts.
  return typeof earbashBackground != "undefined" && earbashBackground === true
}

// Opt-in debug log for verification evidence: utterance text, never headers or keys.
// Only the background writes it; every other context sends its entries there, and the background records which
// context sent each one from the sender's address. Each Safari background wake appends to its own storage key,
// chained through its own queue; its first entry drops keys whose newest entry is a day old.
const requestLogKey = "requestLog:" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
const REQUEST_LOG_KEY_MAX_AGE_MS = 24 * 3600 * 1000
var requestLogQueue = Promise.resolve()
var requestLogPruned = false
function logRequest(entry) {
  const t = Date.now()
  if (!isBackground()) return bgPageInvoke("logRequest", [{t, ...entry}]).catch(console.error)
  return writeRequestLog({t, ...entry, context: "background"})
}

function writeRequestLog(entry) {
  const t = entry.t
  requestLogQueue = requestLogQueue.then(async () => {
    const {debugRequestLog, requestLogCap, [requestLogKey]: kept = []} =
      await brapi.storage.local.get(["debugRequestLog", "requestLogCap", requestLogKey])
    if (!debugRequestLog) return
    if (!requestLogPruned) {
      requestLogPruned = true
      const items = await brapi.storage.local.get(null)
      const stale = Object.keys(items).filter(name => isRequestLogKey(name)
        && !(Array.isArray(items[name]) && items[name].some(e => e && t - e.t < REQUEST_LOG_KEY_MAX_AGE_MS)))
      if (stale.length) await brapi.storage.local.remove(stale)
    }
    kept.push(entry)
    const cap = requestLogCap > 0 ? requestLogCap : 500
    const rest = kept.slice(-Math.max(cap - 1, 1))
    // A reader of the log must be able to tell that the cap dropped entries.
    const stored = kept.length > cap ? [{t: rest.length ? rest[0].t : t, engine: "log", text: "earlier entries dropped at the cap"}, ...rest] : kept
    await brapi.storage.local.set({[requestLogKey]: stored})
  }).catch(console.error)
  return requestLogQueue
}

function isRequestLogKey(name) {
  return name == "requestLog" || name.startsWith("requestLog:")
}

async function readRequestLog() {
  const items = await brapi.storage.local.get(null)
  return Object.keys(items).filter(isRequestLogKey).flatMap(name => items[name]).sort((a, b) => a.t - b.t)
}

async function clearRequestLog() {
  const items = await brapi.storage.local.get(null)
  await brapi.storage.local.remove(Object.keys(items).filter(isRequestLogKey))
}

async function getSetting(name) {
  const items = await brapi.storage.local.get([name])
  return items[name]
}

async function updateSetting(name, value) {
  const items = {}
  items[name] = value
  await brapi.storage.local.set(items)
}

function observeSetting(name) {
  return rxjs.concat(
    rxjs.defer(() => getSetting(name)),
    settingsChange$.pipe(
      rxjs.filter(settings => name in settings),
      rxjs.map(settings => settings[name].newValue)
    )
  )
}


/**
 * VOICES
 */
const voices$ = rxjs.combineLatest({
  assemblyaiCreds: observeSetting("assemblyaiCreds"),
  qwenCreds: observeSetting("qwenCreds"),
  mistralCreds: observeSetting("mistralCreds"),
  openrouterCreds: observeSetting("openrouterCreds"),
  ttsVoicesChanged: brapi.tts?.onVoicesChanged
    ? rxjs.fromEventPattern(h => brapi.tts.onVoicesChanged.addListener(h), h => brapi.tts.onVoicesChanged.removeListener(h))
      .pipe(rxjs.debounceTime(500), rxjs.startWith(null))
    : rxjs.of(null),
}).pipe(
  rxjs.exhaustMap(settings => Promise.all([
    browserTtsEngine.getVoices(),
    settings.assemblyaiCreds ? assemblyaiTtsEngine.getVoices() : [],
    settings.qwenCreds ? qwenTtsEngine.getVoices() : [],
    settings.mistralCreds ? mistralTtsEngine.getVoices() : [],
    settings.openrouterCreds ? openrouterTtsEngine.getVoices() : [],
  ])),
  rxjs.map(arr => arr.flat()),
  rxjs.shareReplay(1)
)

function groupVoicesByLang(voices) {
  return voices.groupBy(function(voice) {
    const voiceLanguages = getVoiceLanguages(voice)
    if (voiceLanguages) {
      var alias = {
        yue: "zh",
        cmn: "zh",
      }
      return voiceLanguages.map(parseLang).map(({ lang }) => alias[lang] || lang)
    }
    else {
      //voice declares no language, assume can handle any lang
      return "<any>"
    }
  })
}

function getVoiceLanguages(voice) {
  if (voice.langs) return voice.langs
  else if (voice.lang) return [voice.lang]
  else return undefined
}

function getFirstLanguage(voice) {
  if (voice.langs) return voice.langs[0]
  else return voice.lang
}

function isOfflineVoice(voice) {
  return voice.remote == false
}

//legacy "Google US English" etc. voices from Chrome's built-in Google Network Speech extension
function isGoogleNetworkVoice(voice) {
  return /^Google\s/.test(voice.voiceName) && !isGoogleNaturalVoice(voice);
}

function isGoogleNaturalVoice(voice) {
  //the Natural voices extension also provides lower-quality "Chrome OS ..." voices, so match by name
  return /^Google\s.*\(Natural\)$/.test(voice.voiceName)
}

function isChromeOSNative(voice) {
  return /^Chrome\sOS\s/.test(voice.voiceName);
}

function isAssemblyai(voice) {
  return /^AssemblyAI /.test(voice.voiceName);
}

function isQwen(voice) {
  return /^Qwen /.test(voice.voiceName);
}

function isOpenrouter(voice) {
  return /^OpenRouter /.test(voice.voiceName);
}

function isParagraphVoice(voice) {
  return voice.voiceName == "Qwen Xu Nanchuan" || isOpenrouter(voice);
}

function isMistral(voice) {
  return /^Mistral /.test(voice.voiceName);
}

//only natural cloud voices play, never a system voice; each language lists its defaults in order of preference
const defaultCloudVoices = {de: ["OpenRouter Algenib", "Qwen Lenn", "AssemblyAI aai-michael"], en: ["OpenRouter Algenib", "AssemblyAI aai-charles"]}

function isCloudVoice(voice) {
  return isQwen(voice) || isAssemblyai(voice) || isMistral(voice) || isOpenrouter(voice)
}

function speaksLang(voice, lang) {
  return (getVoiceLanguages(voice) || []).some(voiceLang => parseLang(voiceLang).lang == parseLang(lang).lang)
}

function pickCloudVoice(voices, lang, preferredName) {
  const cloudVoices = voices.filter(voice => isCloudVoice(voice) && speaksLang(voice, lang))
  return findVoiceByName(cloudVoices, preferredName)
    || (defaultCloudVoices[parseLang(lang).lang] || []).map(name => findVoiceByName(cloudVoices, name)).find(Boolean)
    || findVoiceByLang(cloudVoices, lang)
}

async function getSpeechVoice(voiceName, lang) {
  if (!isBackground()) {
    // No answer at all means Safari ended the background meanwhile: ask once more.
    for (let attempt = 1; attempt <= 2; attempt++) {
      const answer = await bgPageInvoke("getSpeechVoice", [voiceName, lang])
      if (answer) return answer.voice
    }
    throw new Error("Earbash's background did not answer")
  }
  let voices = await rxjs.firstValueFrom(voices$)
  // A Mistral voice list that failed once stays empty in voices$, so a wanted Mistral voice missing from it is looked up again.
  const withMistral = async name => name && isMistral({voiceName: name}) && !findVoiceByName(voices, name)
    ? voices.concat(await mistralTtsEngine.getVoices()) : voices
  voices = await withMistral(voiceName)
  const named = voiceName && findVoiceByName(voices.filter(isCloudVoice), voiceName)
  if (named || !lang) return named
  const preferredName = ((await getSetting("preferredVoices")) || {})[parseLang(lang).lang]
  voices = await withMistral(preferredName)
  return pickCloudVoice(voices, lang, preferredName)
}

function findVoiceByName(voices, name) {
  for (var i=0; i<voices.length; i++) if (voices[i].voiceName == name) return voices[i];
  return null;
}

function findVoiceByLang(voices, lang) {
  var speechLang = parseLang(lang);
  var match = {};
  voices.forEach(function(voice) {
    const voiceLanguages = getVoiceLanguages(voice)
    if (voiceLanguages) {
      for (const voiceLang of voiceLanguages.map(parseLang)) {
        if (voiceLang.lang == speechLang.lang) {
          //language matches
          if (voiceLang.rest == speechLang.rest) {
            //dialect matches, prefer female
            if (voice.gender == "female") match.first = match.first || voice;
            else match.second = match.second || voice;
          }
          else if (!voiceLang.rest) {
            //voice specifies no dialect
            match.third = match.third || voice;
          }
          else {
            //dialect mismatch, prefer en-US (if english)
            if (voiceLang.lang == 'en' && voiceLang.rest == 'us') match.fourth = match.fourth || voice;
            else match.sixth = match.sixth || voice;
          }
        }
      }
    }
    else {
      //voice specifies no language, assume can handle any lang
      match.fifth = match.fifth || voice;
    }
  });
  return match.first || match.second || match.third || match.fourth || match.fifth || match.sixth;
}


/**
 * HELPERS
 */
function getActiveTab() {
  return new Promise(function(fulfill) {
    brapi.tabs.query({active: true, lastFocusedWindow: true}, function(tabs) {
      fulfill(tabs[0]);
    })
  })
}

function getCurrentTab() {
  return new Promise(function(fulfill, reject) {
    brapi.tabs.getCurrent(function(tab) {
      if (tab) fulfill(tab)
      else reject(brapi.runtime.lastError || new Error("Could not get current tab"))
    })
  })
}

function getTab(tabId) {
  return new Promise(function(fulfill) {
    brapi.tabs.get(tabId, fulfill)
  })
}

function createTab(url, waitForLoad) {
  return new Promise(function(fulfill) {
    brapi.tabs.create({url: url}, function(tab) {
      if (!waitForLoad) fulfill(tab);
      else brapi.tabs.onUpdated.addListener(onUpdated);

      function onUpdated(tabId, changeInfo) {
        if (changeInfo.status == "complete" && tabId == tab.id) {
          brapi.tabs.onUpdated.removeListener(onUpdated);
          fulfill(tab);
        }
      }
    })
  })
}

function updateTab(tabId, details) {
  return new Promise(function(fulfill, reject) {
    brapi.tabs.update(tabId, details, function(tab) {
      if (tab) fulfill(tab)
      else reject(brapi.runtime.lastError || new Error("Could not update tab " + tabId))
    })
  })
}

function createWindow(details) {
  return new Promise(function(fulfill, reject) {
    brapi.windows.create(details, function(window) {
      if (window) fulfill(window)
      else reject(brapi.runtime.lastError || new Error("Could not create window"))
    })
  })
}

function updateWindow(windowId, details) {
  return new Promise(function(fulfill, reject) {
    brapi.windows.update(windowId, details, function(window) {
      if (window) fulfill(window)
      else reject(brapi.runtime.lastError || new Error("Could not update window " + windowId))
    })
  })
}

function extraAction(action) {
  return function(data) {
    return Promise.resolve(action(data))
      .then(function() {return data})
  }
}

function waitMillis(millis) {
  return new Promise(function(fulfill) {
    setTimeout(fulfill, millis);
  });
}

function wait(observable, value) {
  return rxjs.firstValueFrom(observable.pipe(rxjs.filter(x => x == value)))
}

// The cheaper Gemini Flash-Lite is offered for English only: it reads some German with an English accent.
async function getGeminiModel(lang) {
  if (parseLang(lang).lang != "en") return "standard"
  const stored = (await getSetting("geminiModels")) || {}
  return stored.en === "lite" ? "lite" : "standard"
}

function parseLang(lang) {
  var tokens = lang.toLowerCase().replace(/_/g, '-').split(/-/, 2);
  return {
    lang: tokens[0],
    rest: tokens[1]
  };
}

function assert(truthy, message) {
  if (!truthy) throw new Error(message || "Assertion failed");
}

function formatError(err) {
  var message = brapi.i18n && brapi.i18n.getMessage(err.code) || err.code;
  if (message) {
    message = message
      .replace(/{(\w+)}/g, function(m, p1) {return err[p1]})
      .replace(/\[(.*?)\]\((.*?)\)/g, "<a href='#$2'>$1</a>")
  }
  return message;
}

function urlEncode(oData) {
  if (oData == null) return null;
  var parts = [];
  for (var key in oData) parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(oData[key]));
  return parts.join("&");
}

function ajaxGet(sUrl) {
  var opts = typeof sUrl == "string" ? {url: sUrl} : sUrl;
  return fetch(opts.url, {headers: opts.headers})
    .then(res => {
      if (!res.ok) throw new Error("Server returns " + res.status)
      switch (opts.responseType) {
        case "json": return res.json()
        case "blob": return res.blob()
        default: return res.text()
      }
    })
}

function ajaxPost(sUrl, oData, sType) {
  return fetch(sUrl, {
      method: "POST",
      headers: {
        "Content-Type": sType == "json" ? "application/json" : "application/x-www-form-urlencoded"
      },
      body: sType == "json" ? JSON.stringify(oData) : urlEncode(oData)
    })
    .then(res => {
      if (!res.ok) throw new Error("Server returns " + res.status)
      return res.text()
    })
}


/**
 * POLYFILLS
 */
function polyfills() {
  Object.defineProperty(Array.prototype, 'groupBy', {
    value: function(keySelector, valueReducer) {
      if (!valueReducer) {
        valueReducer = function(a,b) {
          if (!a) a = [];
          a.push(b);
          return a;
        }
      }
      var result = {};
      for (var i=0; i<this.length; i++) {
        const keys = keySelector(this[i])
        if (keys != null) {
          for (const key of Array.isArray(keys) ? keys : [keys]) {
            var value = valueReducer(result[key], this[i]);
            if (value !== undefined) result[key] = value;
            else delete result[key];
          }
        }
      }
      return result;
    },
    configurable: true,
    writable: true
  })
}


/**
 * HELPERS
 */
function domReady() {
  return new Promise(function(fulfill) {
    if (document.readyState != "loading") fulfill();
    else document.addEventListener("DOMContentLoaded", fulfill, {once: true});
  })
}

function setI18nText() {
  $("[data-i18n]").each(function() {
    var key = $(this).data("i18n");
    var text = brapi.i18n.getMessage(key);
    if ($(this).is("input")) $(this).val(text);
    else $(this).text(text);
  })
}

/**
 * Parse word replacements entered one per line as "word = replacement".
 * An empty replacement means the word is skipped.
 * Invalid and duplicate lines are skipped and reported in errors.
 */
function normalizeWordReplacements(value) {
  if (Array.isArray(value)) return value.map(rule => ({...rule}))
  if (typeof value != "string") return []
  return value.split(/\r?\n/).filter(line => line.trim()).map(line => {
    const regexPrefix = /^\s*\/((?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\])*)\/\s*=/.exec(line)
    const separator = regexPrefix ? regexPrefix[0].length - 1 : line.indexOf("=")
    const from = (separator < 0 ? line : line.slice(0, separator)).trim()
    const regex = from.startsWith("/") && from.endsWith("/") && from.length >= 2
    return {type: regex ? "regex" : "text", from: regex ? from.slice(1, -1) : from,
      to: separator < 0 ? "" : line.slice(separator + 1).trim(),
      ...(separator < 0 ? {invalid: "missing_separator"} : {})}
  })
}

function parseWordReplacements(text) {
  const rules = []
  const errors = []
  const seen = Object.create(null)
  normalizeWordReplacements(text).forEach((rule, index) => {
    const lineNumber = index + 1
    const {from, to} = rule
    if (rule.invalid || !from) {
      errors.push({line: lineNumber, code: rule.invalid || "missing_word"})
      return
    }
    const isRegex = rule.type == "regex"
    let pattern
    if (isRegex) {
      try {
        pattern = new RegExp(from, "g")
      }
      catch (err) {
        errors.push({line: lineNumber, code: "invalid_regex"})
        return
      }
    }
    const key = isRegex ? "regex:" + from : "literal:" + from.toLowerCase()
    if (key in seen) {
      errors.push({line: lineNumber, code: "duplicate", from, firstLine: seen[key]})
      return
    }
    seen[key] = lineNumber
    rules.push(pattern ? {from, to, pattern} : {from, to})
  })
  return {rules, errors}
}

function escapeHtml(text) {
  return text.replace(/[&<>"'`=\/]/g, function(s) {
    return config.entityMap[s];
  })
}

function isOpera() {
  return /Opera|OPR\//.test(navigator.userAgent);
}

function isFirefox() {
  return /firefox/i.test(navigator.userAgent);
}

//Google Chrome itself, not other Chromium-based browsers like Edge or Brave
function isGoogleChrome() {
  return navigator.userAgentData?.brands.some(brand => brand.brand == "Google Chrome") ?? false;
}

function isChromeOS() {
  return /\bCrOS\b/.test(navigator.userAgent);
}

function isMobileOS() {
  var check = false;
  (function(a){if(/(android|bb\d+|meego).+mobile|avantgo|bada\/|blackberry|blazer|compal|elaine|fennec|hiptop|iemobile|ip(hone|od)|iris|lge |maemo|midp|mmp|mobile.+firefox|netfront|opera m(ob|in)i|palm( os)?|phone|p(ixi|re)\/|plucker|pocket|psp|series(4|6)0|symbian|treo|up\.(browser|link)|vodafone|wap|windows ce|xda|xiino/i.test(a)||/1207|6310|6590|3gso|4thp|50[1-6]i|770s|802s|a wa|abac|ac(er|oo|s\-)|ai(ko|rn)|al(av|ca|co)|amoi|an(ex|ny|yw)|aptu|ar(ch|go)|as(te|us)|attw|au(di|\-m|r |s )|avan|be(ck|ll|nq)|bi(lb|rd)|bl(ac|az)|br(e|v)w|bumb|bw\-(n|u)|c55\/|capi|ccwa|cdm\-|cell|chtm|cldc|cmd\-|co(mp|nd)|craw|da(it|ll|ng)|dbte|dc\-s|devi|dica|dmob|do(c|p)o|ds(12|\-d)|el(49|ai)|em(l2|ul)|er(ic|k0)|esl8|ez([4-7]0|os|wa|ze)|fetc|fly(\-|_)|g1 u|g560|gene|gf\-5|g\-mo|go(\.w|od)|gr(ad|un)|haie|hcit|hd\-(m|p|t)|hei\-|hi(pt|ta)|hp( i|ip)|hs\-c|ht(c(\-| |_|a|g|p|s|t)|tp)|hu(aw|tc)|i\-(20|go|ma)|i230|iac( |\-|\/)|ibro|idea|ig01|ikom|im1k|inno|ipaq|iris|ja(t|v)a|jbro|jemu|jigs|kddi|keji|kgt( |\/)|klon|kpt |kwc\-|kyo(c|k)|le(no|xi)|lg( g|\/(k|l|u)|50|54|\-[a-w])|libw|lynx|m1\-w|m3ga|m50\/|ma(te|ui|xo)|mc(01|21|ca)|m\-cr|me(rc|ri)|mi(o8|oa|ts)|mmef|mo(01|02|bi|de|do|t(\-| |o|v)|zz)|mt(50|p1|v )|mwbp|mywa|n10[0-2]|n20[2-3]|n30(0|2)|n50(0|2|5)|n7(0(0|1)|10)|ne((c|m)\-|on|tf|wf|wg|wt)|nok(6|i)|nzph|o2im|op(ti|wv)|oran|owg1|p800|pan(a|d|t)|pdxg|pg(13|\-([1-8]|c))|phil|pire|pl(ay|uc)|pn\-2|po(ck|rt|se)|prox|psio|pt\-g|qa\-a|qc(07|12|21|32|60|\-[2-7]|i\-)|qtek|r380|r600|raks|rim9|ro(ve|zo)|s55\/|sa(ge|ma|mm|ms|ny|va)|sc(01|h\-|oo|p\-)|sdk\/|se(c(\-|0|1)|47|mc|nd|ri)|sgh\-|shar|sie(\-|m)|sk\-0|sl(45|id)|sm(al|ar|b3|it|t5)|so(ft|ny)|sp(01|h\-|v\-|v )|sy(01|mb)|t2(18|50)|t6(00|10|18)|ta(gt|lk)|tcl\-|tdg\-|tel(i|m)|tim\-|t\-mo|to(pl|sh)|ts(70|m\-|m3|m5)|tx\-9|up(\.b|g1|si)|utst|v400|v750|veri|vi(rg|te)|vk(40|5[0-3]|\-v)|vm40|voda|vulc|vx(52|53|60|61|70|80|81|83|85|98)|w3c(\-| )|webc|whit|wi(g |nc|nw)|wmlb|wonu|x700|yas\-|your|zeto|zte\-/i.test(a.substr(0,4))) check = true;})(navigator.userAgent||navigator.vendor||window.opera);
  return check;
}

// Keep a visible mobile page awake only while its playback is speaking.
function maintainPlaybackWakeLock(isSpeaking) {
  if (!isMobileOS() || !navigator.wakeLock) return
  let sentinel, checking = false, revision = 0, suspended = false

  function release() {
    const lock = sentinel
    sentinel = null
    if (lock) lock.release().catch(() => {})
  }

  async function update() {
    if (document.hidden || suspended) {
      revision++
      release()
      return
    }
    if (checking) return
    checking = true
    const request = revision
    try {
      const speaking = await isSpeaking()
      if (request != revision || document.hidden || suspended) return
      if (!speaking) release()
      else if (!sentinel) {
        const lock = await navigator.wakeLock.request("screen")
        // Visibility or playback can change while the browser grants the lock.
        sentinel = lock
        lock.addEventListener("release", () => {
          if (sentinel == lock) sentinel = null
        })
        if (request != revision || document.hidden || suspended || !await isSpeaking()) release()
      }
    }
    catch (err) {
      // Unsupported contexts, power saving, and permission policies may deny it.
      release()
    }
    finally {
      checking = false
    }
  }

  document.addEventListener("visibilitychange", update)
  window.addEventListener("pagehide", () => { suspended = true; update() })
  window.addEventListener("pageshow", () => { suspended = false; update() })
  setInterval(update, 500)
  update()
}

function StateMachine(states) {
  if (!states.IDLE) throw new Error("Missing IDLE state");
  var currentStateName = "IDLE";
  var lock = 0;
  this.trigger = function(eventName) {
    var args = Array.prototype.slice.call(arguments, 1);
    if (lock) throw new Error("Cannot trigger an event while inside an event handler");
    lock++;
    try {
      var currentState = states[currentStateName];
      if (currentState[eventName]) {
        var nextStateName = (typeof currentState[eventName] == "string") ? currentState[eventName] : currentState[eventName].apply(currentState, args);
        if (nextStateName) {
          if (typeof nextStateName == "string") {
            if (states[nextStateName]) {
              currentStateName = nextStateName;
              if (states[currentStateName].onTransitionIn) states[currentStateName].onTransitionIn();
            }
            else throw new Error("Unknown next-state " + nextStateName);
          }
          else throw new Error("Event handler must return next-state's name or null to stay in same state");
        }
      }
      else throw new Error("No handler '" + eventName + "' in state " + currentStateName);
    }
    finally {
      lock--;
    }
  }
  this.getState = function() {
    return currentStateName;
  }
}

function getAllFrames(tabId) {
  return new Promise(function(fulfill) {
    brapi.webNavigation.getAllFrames({tabId: tabId}, fulfill);
  })
}

function promiseTimeout(millis, errorMsg, promise) {
  return new Promise(function(fulfill, reject) {
    var timedOut = false;
    var timer = setTimeout(onTimeout, millis);
    promise.then(onFulfill, onReject);

    function onFulfill(value) {
      if (timedOut) return;
      clearTimeout(timer);
      fulfill(value);
    }
    function onReject(err) {
      if (timedOut) return;
      clearTimeout(timer);
      reject(err);
    }
    function onTimeout() {
      timedOut = true;
      reject(new Error(errorMsg));
    }
  })
}

// Where the popup leaves a local file's address and source for Earbash's page that reads it.
function localSourceStore() {
  return brapi.storage.session || brapi.storage.local
}

function bgPageInvoke(method, args) {
  return new Promise(function(fulfill, reject) {
    brapi.runtime.sendMessage({dest: "serviceWorker", method: method, args: args}, function(res) {
      if (res && res.error) reject(res.error);
      else fulfill(res);
    })
  })
}

function detectTabLanguage(tabId) {
  return new Promise(function(fulfill) {
    brapi.tabs.detectLanguage(tabId, fulfill)
  })
  .then(function(lang) {
    if (lang == "und") return undefined
    return lang
  })
  .catch(function(err) {
    console.error(err)
    return undefined
  })
}

// The language rule of a read, here so the background can tell a page's language the same way before a read.
const LANGUAGE_SAMPLE_CHARS = 240

function preprocess(text) {
  text = truncateRepeatedChars(text, 3)
  return text.replace(/https?:\/\/\S+/g, "HTTP URL.")
}

function combineTexts(output, texts) {
  for (var i=0; i<texts.length && output.length<LANGUAGE_SAMPLE_CHARS; i++) output += (texts[i] + " ");
  return output;
}

function detectLanguageOf(text, declared) {
  return browserDetectLanguage(text, declared)
    .then(function(lang) {
      //exclude commonly misdetected languages in short text
      return text.length < 100 && ["cy", "eo"].includes(lang) ? null : lang
    })
}

function browserDetectLanguage(text, declared) {
  if (!brapi.i18n.detectLanguage) return Promise.resolve(null);
  return new Promise(function(fulfill) {
    brapi.i18n.detectLanguage(text, fulfill);
  })
  .then(function(result) {
    //a short text with an unreliable guess keeps the language the page declares
    if (result && !(text.length < 100 && result.isReliable === false)) {
        var list = result.languages.filter(function(item) {return item.language != "und"});
        list.sort(function(a,b) {return b.percentage-a.percentage});
        //the Search browser's percentage is how sure Apple's recognizer is, not a share of the text as in Chromium: an unsure
        //guess (foreign names in the opening) does not overrule the language the page declares
        return list[0] && (!inSearchBrowser || list[0].percentage >= 80 || !declared) ? list[0].language : null;
    }
    else {
      return null;
    }
  })
}

function chooseLanguage(declared, detected) {
  var lang = (!detected || declared && declared.startsWith(detected)) ? declared : detected
  console.log("Declared", declared, "- Detected", detected, "- Chosen", lang)
  return config.langMap[lang] || lang || 'en-US'
}

function truncateRepeatedChars(text, max) {
  var result = ""
  var startIndex = 0
  var count = 1
  for (var i=1; i<text.length; i++) {
    if (text.charCodeAt(i) == text.charCodeAt(i-1) && !/^\d$/.test(text.charAt(i))) {
      count++
      if (count == max) result += text.slice(startIndex, i+1)
    }
    else {
      if (count >= max) startIndex = i
      count = 1
    }
  }
  if (count < max) result += text.slice(startIndex)
  return result
}

var pitchLogged = false
var AUDIO_LOAD_TIMEOUT_MS = 4000
var audioPlayedHere = false
function playAudioHere(urlPromise, options, playbackState$) {
  const audio = getSingletonAudio()
  const silenceTrack = getSilenceTrack()
  let playing = false
  return rxjs.from(urlPromise).pipe(
    rxjs.exhaustMap(url =>
      new rxjs.Observable(observer => {
        logRequest({engine: "audio-step", text: "url ready"})
        audio.defaultPlaybackRate = (options.rate || 1) * (options.rateAdjust || 1)
        audio.volume = options.volume || 1
        // The URL is a blob already fetched in full, so audio that has not loaded within the wait is held back by Safari
        // ("Never Auto-Play"); it counts as a refusal, which the player frame answers with its Start sound button.
        // Only the frame asks for the wait, and only until its element has played: later a slow load is not a refusal.
        const timer = options.loadTimeout && !audioPlayedHere && setTimeout(() => {
          logRequest({engine: "audio-step", text: "audio not loaded within " + AUDIO_LOAD_TIMEOUT_MS + " ms"})
          observer.error(new Error("NotAllowedError"))
        }, AUDIO_LOAD_TIMEOUT_MS)
        audio.oncanplay = () => {
          clearTimeout(timer)
          observer.next()
        }
        audio.onerror = () => observer.error(new Error(audio.error.message || audio.error.code))
        audio.src = url
        return () => clearTimeout(timer)
      })
    ),
    rxjs.exhaustMap(() =>
      options.startTime > Date.now() ? rxjs.timer(options.startTime - Date.now()) : rxjs.of(0)
    ),
    rxjs.exhaustMap(() =>
      rxjs.merge(
        rxjs.concat(
          rxjs.of({type: "start"}),
          new rxjs.Observable(observer => {
            audio.onended = () => observer.next({type: "end"})
            audio.onerror = () => observer.error(new Error(audio.error.message || audio.error.code))
          })
        ),
        playbackState$.pipe(
          rxjs.distinctUntilChanged(),
          rxjs.switchMap(state =>
            rxjs.iif(
              () => state == "resumed",
              rxjs.defer(async () => {
                playing = true
                try {
                  logRequest({engine: "audio-step", text: "play called"})
                  await audio.play().catch(err => {
                    if (err.name != "NotAllowedError" || !options.playInFront) throw err
                    return options.playInFront(() => playing && audio.play())
                  })
                  if (!playing) return
                  logRequest({engine: "audio-step", text: "play resolved"})
                  audioPlayedHere = true
                  if (!pitchLogged) {
                    pitchLogged = true
                    logRequest({engine: "audio-step", text: "preservesPitch=" + audio.preservesPitch + " rate=" + audio.playbackRate})
                  }
                  silenceTrack.start()
                } catch (err) {
                  logRequest({engine: "audio-step", text: "play rejected: " + (err.name || err.message)})
                  if (err instanceof DOMException) throw new Error(err.name || err.message)
                  else throw err
                }
              }).pipe(
                rxjs.exhaustMap(() => rxjs.NEVER),
                rxjs.finalize(() => {
                  playing = false
                  audio.pause()
                  silenceTrack.stop()
                })
              ),
              rxjs.EMPTY
            )
          )
        )
      )
    ),
    rxjs.tap({
      next: event => logRequest({engine: "audio-event", text: event.type}),
      error: err => logRequest({engine: "audio-event", text: "error: " + err.message}),
    }),
    rxjs.takeWhile(event => event.type != "end", true)
  )
}

function makeSilenceTrack() {
  const audio = new Audio(brapi.runtime.getURL("sound/silence.mp3"))
  audio.loop = true
  const stateMachine = new StateMachine({
    IDLE: {
      start() {
        audio.play().catch(console.error)
        return "PLAYING"
      },
      stop() {}
    },
    PLAYING: {
      start() {},
      stop() {
        return "STOPPING"
      }
    },
    STOPPING: {
      onTransitionIn() {
        this.timer = setTimeout(() => stateMachine.trigger("onStop"), 15*1000)
      },
      onStop() {
        audio.pause()
        return "IDLE"
      },
      start() {
        clearTimeout(this.timer)
        return "PLAYING"
      },
      stop() {}
    }
  })
  return {
    start() {
      stateMachine.trigger("start")
    },
    stop() {
      stateMachine.trigger("stop")
    }
  }
}

/**
 * Repeat an action
 * @param {Object} opt - options
 * @param {Function} opt.action - action to repeat
 * @param {Function} opt.until - termination condition
 * @param {Number} opt.delay - delay between actions
 * @param {Number} opt.max - maximum number of repetitions
 * @returns {Promise}
 */
function repeat(opt) {
  if (!opt || !opt.action) throw new Error("Missing action")
  return iter(1)
  function iter(n) {
    return Promise.resolve()
      .then(opt.action)
      .then(function(result) {
        if (opt.until && opt.until(result)) return result
        if (opt.max && n >= opt.max) return result
        if (!opt.delay) return iter(n+1)
        return new Promise(function(f) {setTimeout(f, opt.delay)}).then(iter.bind(null, n+1))
      })
  }
}

function when(pred, val) {
  if (typeof pred == "function" ? pred() : pred) {
    return {
      when() {
        return this
      },
      else() {
        return typeof val == "function" ? val() : val
      }
    }
  }
  else {
    return {
      when,
      else(val) {
        return typeof val == "function" ? val() : val
      }
    }
  }
}

function removeAllAttrs(el, recursive) {
  while (el.attributes.length > 0) el.removeAttribute(el.attributes[0].name)
  if (recursive) for (const child of el.children) removeAllAttrs(child, true)
}

function escapeXml(unsafe) {
  return unsafe.replace(/[<>&'"]/g, function (c) {
    switch (c) {
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '&': return '&amp;';
        case '\'': return '&apos;';
        case '"': return '&quot;';
    }
  })
}

var languageTable = (function() {
  const nameFromCode = new Map([
    ['af', 'Afrikaans'],
    ['af-ZA', 'Afrikaans (South Africa)'],
    ['ar', 'Arabic'],
    ['ar-AE', 'Arabic (U.A.E.)'],
    ['ar-BH', 'Arabic (Bahrain)'],
    ['ar-DZ', 'Arabic (Algeria)'],
    ['ar-EG', 'Arabic (Egypt)'],
    ['ar-IQ', 'Arabic (Iraq)'],
    ['ar-JO', 'Arabic (Jordan)'],
    ['ar-KW', 'Arabic (Kuwait)'],
    ['ar-LB', 'Arabic (Lebanon)'],
    ['ar-LY', 'Arabic (Libya)'],
    ['ar-MA', 'Arabic (Morocco)'],
    ['ar-OM', 'Arabic (Oman)'],
    ['ar-QA', 'Arabic (Qatar)'],
    ['ar-SA', 'Arabic (Saudi Arabia)'],
    ['ar-SY', 'Arabic (Syria)'],
    ['ar-TN', 'Arabic (Tunisia)'],
    ['ar-YE', 'Arabic (Yemen)'],
    ['az', 'Azeri (Latin)'],
    ['az-AZ', 'Azeri (Latin) (Azerbaijan)'],
    ['az-AZ', 'Azeri (Cyrillic) (Azerbaijan)'],
    ['be', 'Belarusian'],
    ['be-BY', 'Belarusian (Belarus)'],
    ['bg', 'Bulgarian'],
    ['bg-BG', 'Bulgarian (Bulgaria)'],
    ['bs-BA', 'Bosnian (Bosnia and Herzegovina)'],
    ['ca', 'Catalan'],
    ['ca-ES', 'Catalan (Spain)'],
    ['cs', 'Czech'],
    ['cs-CZ', 'Czech (Czech Republic)'],
    ['cy', 'Welsh'],
    ['cy-GB', 'Welsh (United Kingdom)'],
    ['da', 'Danish'],
    ['da-DK', 'Danish (Denmark)'],
    ['de', 'German'],
    ['de-AT', 'German (Austria)'],
    ['de-CH', 'German (Switzerland)'],
    ['de-DE', 'German (Germany)'],
    ['de-LI', 'German (Liechtenstein)'],
    ['de-LU', 'German (Luxembourg)'],
    ['dv', 'Divehi'],
    ['dv-MV', 'Divehi (Maldives)'],
    ['el', 'Greek'],
    ['el-GR', 'Greek (Greece)'],
    ['en', 'English'],
    ['en-AU', 'English (Australia)'],
    ['en-BZ', 'English (Belize)'],
    ['en-CA', 'English (Canada)'],
    ['en-CB', 'English (Caribbean)'],
    ['en-GB', 'English (United Kingdom)'],
    ['en-IE', 'English (Ireland)'],
    ['en-IN', 'English (Indian)'],
    ['en-JM', 'English (Jamaica)'],
    ['en-NZ', 'English (New Zealand)'],
    ['en-PH', 'English (Republic of the Philippines)'],
    ['en-TT', 'English (Trinidad and Tobago)'],
    ['en-US', 'English (United States)'],
    ['en-ZA', 'English (South Africa)'],
    ['en-ZW', 'English (Zimbabwe)'],
    ['eo', 'Esperanto'],
    ['es', 'Spanish'],
    ['es-AR', 'Spanish (Argentina)'],
    ['es-BO', 'Spanish (Bolivia)'],
    ['es-CL', 'Spanish (Chile)'],
    ['es-CO', 'Spanish (Colombia)'],
    ['es-CR', 'Spanish (Costa Rica)'],
    ['es-DO', 'Spanish (Dominican Republic)'],
    ['es-EC', 'Spanish (Ecuador)'],
    ['es-ES', 'Spanish (Castilian)'],
    ['es-ES', 'Spanish (Spain)'],
    ['es-GT', 'Spanish (Guatemala)'],
    ['es-HN', 'Spanish (Honduras)'],
    ['es-MX', 'Spanish (Mexico)'],
    ['es-NI', 'Spanish (Nicaragua)'],
    ['es-PA', 'Spanish (Panama)'],
    ['es-PE', 'Spanish (Peru)'],
    ['es-PR', 'Spanish (Puerto Rico)'],
    ['es-PY', 'Spanish (Paraguay)'],
    ['es-SV', 'Spanish (El Salvador)'],
    ['es-UY', 'Spanish (Uruguay)'],
    ['es-VE', 'Spanish (Venezuela)'],
    ['et', 'Estonian'],
    ['et-EE', 'Estonian (Estonia)'],
    ['eu', 'Basque'],
    ['eu-ES', 'Basque (Spain)'],
    ['fa', 'Farsi'],
    ['fa-IR', 'Farsi (Iran)'],
    ['fi', 'Finnish'],
    ['fi-FI', 'Finnish (Finland)'],
    ['fo', 'Faroese'],
    ['fo-FO', 'Faroese (Faroe Islands)'],
    ['fr', 'French'],
    ['fr-BE', 'French (Belgium)'],
    ['fr-CA', 'French (Canada)'],
    ['fr-CH', 'French (Switzerland)'],
    ['fr-FR', 'French (France)'],
    ['fr-LU', 'French (Luxembourg)'],
    ['fr-MC', 'French (Principality of Monaco)'],
    ['gl', 'Galician'],
    ['gl-ES', 'Galician (Spain)'],
    ['gu', 'Gujarati'],
    ['gu-IN', 'Gujarati (India)'],
    ['he', 'Hebrew'],
    ['he-IL', 'Hebrew (Israel)'],
    ['hi', 'Hindi'],
    ['hi-IN', 'Hindi (India)'],
    ['hr', 'Croatian'],
    ['hr-BA', 'Croatian (Bosnia and Herzegovina)'],
    ['hr-HR', 'Croatian (Croatia)'],
    ['hu', 'Hungarian'],
    ['hu-HU', 'Hungarian (Hungary)'],
    ['hy', 'Armenian'],
    ['hy-AM', 'Armenian (Armenia)'],
    ['id', 'Indonesian'],
    ['id-ID', 'Indonesian (Indonesia)'],
    ['is', 'Icelandic'],
    ['is-IS', 'Icelandic (Iceland)'],
    ['it', 'Italian'],
    ['it-CH', 'Italian (Switzerland)'],
    ['it-IT', 'Italian (Italy)'],
    ['ja', 'Japanese'],
    ['ja-JP', 'Japanese (Japan)'],
    ['ka', 'Georgian'],
    ['ka-GE', 'Georgian (Georgia)'],
    ['kk', 'Kazakh'],
    ['kk-KZ', 'Kazakh (Kazakhstan)'],
    ['kn', 'Kannada'],
    ['kn-IN', 'Kannada (India)'],
    ['ko', 'Korean'],
    ['ko-KR', 'Korean (Korea)'],
    ['kok', 'Konkani'],
    ['kok-IN', 'Konkani (India)'],
    ['ky', 'Kyrgyz'],
    ['ky-KG', 'Kyrgyz (Kyrgyzstan)'],
    ['lt', 'Lithuanian'],
    ['lt-LT', 'Lithuanian (Lithuania)'],
    ['lv', 'Latvian'],
    ['lv-LV', 'Latvian (Latvia)'],
    ['mi', 'Maori'],
    ['mi-NZ', 'Maori (New Zealand)'],
    ['mk', 'FYRO Macedonian'],
    ['mk-MK', 'FYRO Macedonian (Former Yugoslav Republic of Macedonia)'],
    ['mn', 'Mongolian'],
    ['mn-MN', 'Mongolian (Mongolia)'],
    ['mr', 'Marathi'],
    ['mr-IN', 'Marathi (India)'],
    ['ms', 'Malay'],
    ['ms-BN', 'Malay (Brunei Darussalam)'],
    ['ms-MY', 'Malay (Malaysia)'],
    ['mt', 'Maltese'],
    ['mt-MT', 'Maltese (Malta)'],
    ['nb', 'Norwegian (Bokm?l)'],
    ['nb-NO', 'Norwegian (Bokm?l) (Norway)'],
    ['nl', 'Dutch'],
    ['nl-BE', 'Dutch (Belgium)'],
    ['nl-NL', 'Dutch (Netherlands)'],
    ['nn-NO', 'Norwegian (Nynorsk) (Norway)'],
    ['ns', 'Northern Sotho'],
    ['ns-ZA', 'Northern Sotho (South Africa)'],
    ['pa', 'Punjabi'],
    ['pa-IN', 'Punjabi (India)'],
    ['pl', 'Polish'],
    ['pl-PL', 'Polish (Poland)'],
    ['ps', 'Pashto'],
    ['ps-AR', 'Pashto (Afghanistan)'],
    ['pt', 'Portuguese'],
    ['pt-BR', 'Portuguese (Brazil)'],
    ['pt-PT', 'Portuguese (Portugal)'],
    ['qu', 'Quechua'],
    ['qu-BO', 'Quechua (Bolivia)'],
    ['qu-EC', 'Quechua (Ecuador)'],
    ['qu-PE', 'Quechua (Peru)'],
    ['ro', 'Romanian'],
    ['ro-RO', 'Romanian (Romania)'],
    ['ru', 'Russian'],
    ['ru-RU', 'Russian (Russia)'],
    ['sa', 'Sanskrit'],
    ['sa-IN', 'Sanskrit (India)'],
    ['se', 'Sami (Northern)'],
    ['se-FI', 'Sami (Northern) (Finland)'],
    ['se-FI', 'Sami (Skolt) (Finland)'],
    ['se-FI', 'Sami (Inari) (Finland)'],
    ['se-NO', 'Sami (Northern) (Norway)'],
    ['se-NO', 'Sami (Lule) (Norway)'],
    ['se-NO', 'Sami (Southern) (Norway)'],
    ['se-SE', 'Sami (Northern) (Sweden)'],
    ['se-SE', 'Sami (Lule) (Sweden)'],
    ['se-SE', 'Sami (Southern) (Sweden)'],
    ['sk', 'Slovak'],
    ['sk-SK', 'Slovak (Slovakia)'],
    ['sl', 'Slovenian'],
    ['sl-SI', 'Slovenian (Slovenia)'],
    ['sq', 'Albanian'],
    ['sq-AL', 'Albanian (Albania)'],
    ['sr-BA', 'Serbian (Latin) (Bosnia and Herzegovina)'],
    ['sr-BA', 'Serbian (Cyrillic) (Bosnia and Herzegovina)'],
    ['sr-SP', 'Serbian (Latin) (Serbia and Montenegro)'],
    ['sr-SP', 'Serbian (Cyrillic) (Serbia and Montenegro)'],
    ['sv', 'Swedish'],
    ['sv-FI', 'Swedish (Finland)'],
    ['sv-SE', 'Swedish (Sweden)'],
    ['sw', 'Swahili'],
    ['sw-KE', 'Swahili (Kenya)'],
    ['syr', 'Syriac'],
    ['syr-SY', 'Syriac (Syria)'],
    ['ta', 'Tamil'],
    ['ta-IN', 'Tamil (India)'],
    ['te', 'Telugu'],
    ['te-IN', 'Telugu (India)'],
    ['th', 'Thai'],
    ['th-TH', 'Thai (Thailand)'],
    ['tl', 'Tagalog'],
    ['tl-PH', 'Tagalog (Philippines)'],
    ['tn', 'Tswana'],
    ['tn-ZA', 'Tswana (South Africa)'],
    ['tr', 'Turkish'],
    ['tr-TR', 'Turkish (Turkey)'],
    ['tt', 'Tatar'],
    ['tt-RU', 'Tatar (Russia)'],
    ['ts', 'Tsonga'],
    ['uk', 'Ukrainian'],
    ['uk-UA', 'Ukrainian (Ukraine)'],
    ['ur', 'Urdu'],
    ['ur-PK', 'Urdu (Islamic Republic of Pakistan)'],
    ['uz', 'Uzbek (Latin)'],
    ['uz-UZ', 'Uzbek (Latin) (Uzbekistan)'],
    ['uz-UZ', 'Uzbek (Cyrillic) (Uzbekistan)'],
    ['vi', 'Vietnamese'],
    ['vi-VN', 'Vietnamese (Viet Nam)'],
    ['xh', 'Xhosa'],
    ['xh-ZA', 'Xhosa (South Africa)'],
    ['zh', 'Chinese'],
    ['zh-CN', 'Chinese (S)'],
    ['zh-HK', 'Chinese (Hong Kong)'],
    ['zh-MO', 'Chinese (Macau)'],
    ['zh-SG', 'Chinese (Singapore)'],
    ['zh-TW', 'Chinese (T)'],
    ['zu', 'Zulu'],
    ['zu-ZA', 'Zulu (South Africa)'],
  ])
  return {
    getNameFromCode(lang) {
      return nameFromCode.get(lang)
    }
  }
})();
