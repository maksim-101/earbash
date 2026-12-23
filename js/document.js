
function SimpleSource(texts, opts) {
  opts = opts || {}
  this.ready = Promise.resolve({
    lang: opts.lang,
  })
  this.isWaiting = function() {
    return false;
  }
  this.getCurrentIndex = function() {
    return Promise.resolve(0);
  }
  this.getTexts = function(index) {
    return Promise.resolve(index == 0 ? texts : null);
  }
  this.close = function() {
    return Promise.resolve();
  }
  this.getUri = function() {
    var textLen = texts.reduce(function(sum, text) {return sum+text.length}, 0);
    return "text-selection:(" + textLen + ")" + encodeURIComponent((texts[0] || "").substr(0, 100));
  }
}


function TabSource() {
  var waiting = true;
  var sendToSource;

  this.ready = brapi.storage.local.get(["sourceUri"])
    .then(({sourceUri: uri}) => {
      if (uri.startsWith("contentscript:")) {
        const [tabId, frameId = 0] = uri.substr(14).split(":").map(Number)
        sendToSource = sendToContentScript.bind(null, tabId, frameId)
        return sendToSource({method: "getDocumentInfo"})
      }
      else if (uri.startsWith("localpage:")) {
        sendToSource = sendToLocalPage.bind(null, Number(uri.substr(10)))
        return sendToSource({method: "getDocumentInfo"})
      }
      else if (uri.startsWith("epubreader:")) {
        const extensionId = uri.substr(11)
        sendToSource = sendToEpubReader.bind({}, extensionId)
        return sendToSource({method: "getDocumentInfo"})
          .then(res => {
            if (!res.success) throw new Error("Failed to get EPUB document info")
            if (res.lang && !/^[a-z][a-z](-[A-Z][A-Z])?$/.test(res.lang)) res.lang = null
            if (res.lang) res.detectedLang = res.lang   //prevent lang detection
            return res
          })
      }
      else throw new Error("Invalid source")
    })
    .finally(function() {
      waiting = false;
    })

  this.isWaiting = function() {
    return waiting;
  }
  this.getCurrentIndex = function() {
    waiting = true;
    return sendToSource({method: "getCurrentIndex"})
      .finally(function() {waiting = false})
  }
  this.getTexts = function(index, quietly) {
    waiting = true;
    return sendToSource({method: "getTexts", args: [index, quietly]})
      .finally(function() {waiting = false})
  }
  this.close = function() {
    return Promise.resolve();
  }
  this.getUri = function() {
    return this.ready
      .then(function(info) {return info.url})
  }

  async function sendToContentScript(tabId, frameId, message) {
    message.dest = "contentScript"
    // Safari ends the page's process when an extension frame inside it calls tabs.sendMessage.
    const result = await (self != top
        ? bgPageInvoke("relayToContentScript", [tabId, message, frameId, playerToken]).then(res => {
            if (!res) throw new Error("Could not establish connection: no answer from the background relay")
            return res.result
          })
        : brapi.tabs.sendMessage(tabId, message, {frameId}))
      .catch(err => {
        brapi.storage.local.remove("contentScriptTabId")
        if (/^(A listener indicated|Could not establish)/.test(err.message)) throw new Error(err.message + " " + message.method)
        throw err
      })
    if (result && result.error) throw result.error
    else return result
  }

  // Earbash's page holding a local file's copy is an extension page: runtime messages reach it, tab messages do not.
  // The player frame inside that page calls it directly (same origin); Safari passes no runtime messages between frames of one page.
  async function sendToLocalPage(tabId, message) {
    const page = self != top && parent.readAloudLocalTab == tabId && parent.readAloudLocalHandlers
    if (page) return page[message.method].apply(null, message.args || [])
    const result = await brapi.runtime.sendMessage({...message, dest: "contentScript", localTab: tabId})
    if (result && result.error) throw result.error
    return result
  }

  async function sendToEpubReader(extId, message) {
    if (this.currentPage == null) this.currentPage = 0
    switch (message.method) {
      case "getDocumentInfo": return brapi.runtime.sendMessage(extId, {name: "getDocumentInfo"})
      case "getCurrentIndex": return this.currentPage
      case "getTexts": return getTexts.apply(this, message.args)
      default: throw new Error("Bad method")
    }
    async function getTexts(index) {
      var res = {success: true, paged: true}
      for (; this.currentPage<index; this.currentPage++) res = await brapi.runtime.sendMessage(extId, {name: "pageForward"})
      for (; this.currentPage>index; this.currentPage--) res = await brapi.runtime.sendMessage(extId, {name: "pageBackward"})
      if (!res.success) throw new Error("Failed to flip EPUB page");
      res = res.paged ? await brapi.runtime.sendMessage(extId, {name: "getPageText"}) : {success: true, text: null}
      if (!res.success) throw new Error("Failed to get EPUB text");
      return res.text && parseXhtml(res.text)
    }
    function parseXhtml(xml) {
      const dom = new DOMParser().parseFromString(xml, "text/xml");
      const nodes = dom.body.querySelectorAll("h1, h2, h3, h4, h5, h6, p");
      return Array.prototype.slice.call(nodes)
        .map(node => node.innerText && node.innerText.trim().replace(/\r?\n/g, " "))
        .filter(text => text)
    }
  }
}


function Doc(source, onEnd, resume) {
  var info;
  var currentIndex;
  var activeSpeech;
  var activeTexts;
  var ready = source.ready
    .then(function(result) {info = result})
  var foundText;
  const playbackState = new rxjs.BehaviorSubject("resumed")

  this.close = close;
  this.play = play;
  this.stop = stop;
  this.pause = pause;
  this.getState = getState;
  this.getActiveSpeech = getActiveSpeech;
  this.forward = forward;
  this.rewind = rewind;
  this.seek = seek;
  // Where a read that failed to start goes on in another player: the page and the chunk it was about to play.
  this.getResumePoint = () => ({page: currentIndex, chunk: activeSpeech && activeSpeech.getInfo().position.index || 0})

  //method close
  function close() {
    playbackState.error({name: "CancellationException", message: "Playback cancelled"})
    return ready
      .catch(function() {})
      .then(function() {
        if (activeSpeech) {
          activeSpeech.stop()
          activeSpeech = null
        }
        source.close();
      })
  }

  //method play
  async function play() {
    if (activeSpeech) {
      const options = await getSpeechOptions()
      const {voice, rate, expressiveness, model} = activeSpeech.options
      if (options.voice.voiceName == voice.voiceName && options.rate == rate && options.expressiveness == expressiveness && options.model == model) return activeSpeech.play()
      //voice, speed, Mistral expressiveness or Gemini model changed while paused: go on from the same chunk with the new choice
      const {index} = activeSpeech.getInfo().position
      activeSpeech.stop()
      activeSpeech = null
      return read(activeTexts, false, index, true)
    }
    await ready
    await wait(playbackState, "resumed")
    currentIndex = resume ? resume.page : await source.getCurrentIndex()
    await wait(playbackState, "resumed")
    const chunk = resume && resume.chunk
    resume = null
    return readCurrent(false, true, chunk)
  }

  async function readCurrent(rewinded, capFirst, startIndex) {
    const texts = await source.getTexts(currentIndex).catch(err => {
      logRequest({engine: "player", text: "getTexts failed: " + (err && (err.message || JSON.stringify(err)))})
      return null
    })
    await wait(playbackState, "resumed")
    if (texts) {
      if (texts.length) {
        foundText = true;
        return read(texts, rewinded, startIndex, capFirst);
      }
      else {
        currentIndex++;
        return readCurrent(false, capFirst);
      }
    }
    else {
      if (!foundText) throw new Error(JSON.stringify({code: "error_no_text"}))
      if (onEnd) onEnd()
    }
  }

  async function read(texts, rewinded, startIndex, capFirst) {
    activeTexts = texts
    texts = texts.map(preprocess)
    if (info.detectedLang == null) {
      const lang = await detectLanguage(texts)
      await wait(playbackState, "resumed")
      info.detectedLang = lang || "";
    }
    if (activeSpeech) return;
    activeSpeech = await getSpeech(texts, startIndex, capFirst);
    await wait(playbackState, "resumed")
    activeSpeech.onEnd = function(err) {
      if (err) {
        if (onEnd) onEnd(err);
      }
      else {
        activeSpeech = null;
        currentIndex++;
        readCurrent()
          .catch(function(err) {
            if (onEnd) onEnd(err)
          })
      }
    };
    if (rewinded) await activeSpeech.gotoEnd();
    return activeSpeech.play();
  }

  function preprocess(text) {
    text = truncateRepeatedChars(text, 3)
    return text.replace(/https?:\/\/\S+/g, "HTTP URL.")
  }

  function detectLanguage(texts) {
    var minChars = 240;
    var maxPages = 10;
    var output = combineTexts("", texts);
    if (output.length < minChars) {
      return accumulateMore(output, currentIndex+1)
        .then(detectLanguageOf)
        .then(extraAction(function() {
          //for sources that couldn't flip page silently, flip back to the current page
          return source.getTexts(currentIndex, true);
        }))
    }
    else {
      return detectLanguageOf(output);
    }

    function combineTexts(output, texts) {
      for (var i=0; i<texts.length && output.length<minChars; i++) output += (texts[i] + " ");
      return output;
    }
    function accumulateMore(output, index) {
      return source.getTexts(index, true)
        .then(function(texts) {
          if (!texts) return output;
          output = combineTexts(output, texts);
          return output.length<minChars && index-currentIndex<maxPages ? accumulateMore(output, index+1) : output;
        })
    }
  }

  function detectLanguageOf(text) {
    return browserDetectLanguage(text)
      .then(function(lang) {
        //exclude commonly misdetected languages in short text
        return text.length < 100 && ["cy", "eo"].includes(lang) ? null : lang
      })
  }

  function browserDetectLanguage(text) {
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
          return list[0] && (!inSearchBrowser || list[0].percentage >= 80 || !info.lang) ? list[0].language : null;
      }
      else {
        return null;
      }
    })
  }

  async function getSpeech(texts, startIndex, capFirst) {
    const options = await getSpeechOptions()
    options.startIndex = startIndex
    options.capFirstChunk = capFirst
    return new Speech(texts, options);
  }

  async function getSpeechOptions() {
    const settings = await getSettings()
    settings.rate = await getSetting("rate" + (settings.voiceName || ""))
    var lang = (!info.detectedLang || info.lang && info.lang.startsWith(info.detectedLang)) ? info.lang : info.detectedLang;
    console.log("Declared", info.lang, "- Detected", info.detectedLang, "- Chosen", lang)
    var options = {
      rate: settings.rate || defaults.rate,
      pitch: settings.pitch || defaults.pitch,
      volume: settings.volume || defaults.volume,
      wordReplacements: settings.wordReplacements,
      lang: config.langMap[lang] || lang || 'en-US',
    }
    const voice = await getSpeechVoice(settings.voiceName, options.lang)
    if (!voice) throw new Error(JSON.stringify({code: "error_no_voice", lang: options.lang}));
    options.voice = voice;
    if (isMistral(voice)) options.expressiveness = await getSetting("mistralExpressiveness");
    if (isOpenrouter(voice)) options.model = await getGeminiModel(options.lang);
    return options;
  }

  //method stop
  function stop() {
    return ready
      .then(function() {
        if (activeSpeech) {
          activeSpeech.stop()
          activeSpeech = null
        }
      })
  }

  //method pause
  function pause() {
    return ready
      .then(function() {
        if (activeSpeech) return activeSpeech.pause();
      })
  }

  //method getState
  function getState() {
    if (activeSpeech) return activeSpeech.getState();
    else return "LOADING"
  }

  //method getActiveSpeech
  function getActiveSpeech() {
    return Promise.resolve(activeSpeech);
  }

  //method forward
  function forward() {
    if (activeSpeech) {
      if (activeSpeech.canForward()) activeSpeech.forward()
      else forwardPage()
    }
    else return Promise.reject(new Error("Can't forward, not active"));
  }

  function forwardPage() {
    return stop().then(function() {currentIndex++; readCurrent()});
  }

  //method rewind
  function rewind() {
    if (activeSpeech) {
      if (activeSpeech.canRewind()) activeSpeech.rewind()
      else rewindPage()
    }
    else return Promise.reject(new Error("Can't rewind, not active"));
  }

  function rewindPage() {
    return stop().then(function() {currentIndex--; readCurrent(true)});
  }

  function seek(n) {
    logRequest({engine: "seek", text: "player " + n})
    if (activeSpeech) return activeSpeech.seek(n);
    else return Promise.reject(new Error("Can't seek, not active"));
  }
}
