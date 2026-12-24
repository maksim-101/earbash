
var browserTtsEngine = brapi.tts ? new BrowserTtsEngine() : (typeof speechSynthesis != 'undefined' ? new WebSpeechEngine() : new DummyTtsEngine());
var assemblyaiTtsEngine = new AssemblyaiTtsEngine();
var qwenTtsEngine = new QwenTtsEngine();
var mistralTtsEngine = new MistralTtsEngine();
var openrouterTtsEngine = new OpenRouterTtsEngine();


//synthesized audio cache
const cache = {
  entries: new Map(),
  // the playing piece, up to 5 fetched ahead (speech.js prefetchByPlayingTime) and two behind for a rewind
  maxEntries: 8,
  fetchCached(key, fetchFn, destroyFn) {
    const entry = this.entries.get(key)
    if (entry) {
      this.entries.delete(key)
      this.entries.set(key, entry)
      return entry.promise
    }
    const promise = Promise.resolve().then(fetchFn).catch(err => {
      if (!err?.keepCached &&this.entries.get(key)?.promise === promise) this.entries.delete(key)
      throw err
    })
    this.entries.set(key, {promise, destroyFn})
    while (this.entries.size > this.maxEntries) {
      const [oldestKey, oldest] = this.entries.entries().next().value
      oldest.promise.then(value => oldest.destroyFn?.(value)).catch(() => {})
      this.entries.delete(oldestKey)
    }
    return promise
  }
}


/*
interface Options {
  voice: {
    voiceName: string
    autoSelect?: boolean
  }
  lang: string
  rate?: number
  pitch?: number
  volume?: number
}

interface Event {
  type: string
}

interface Voice {
  voiceName: string
  lang: string
}

interface TtsEngine {
  speak: function(text: string, opts: Options, playbackState$: Observable<"paused"|"resumed">): Observable<TtsEvent>
  getVoices: function(): Voice[]
}
*/

function BrowserTtsEngine() {
  let initialized = false
  this.speak = function(text, options, onEvent) {
    // Keep the cold-start workaround out of construction: Options also creates
    // this engine just to list voices, while another page may be speaking.
    if (!initialized) {
      brapi.tts.stop()
      initialized = true
    }
    brapi.tts.speak(text, {
      voiceName: options.voice.voiceName,
      lang: options.lang,
      rate: options.rate,
      pitch: options.pitch,
      volume: options.volume,
      requiredEventTypes: ["start", "end"],
      desiredEventTypes: ["start", "end", "error"],
      onEvent: onEvent
    })
  }
  this.stop = brapi.tts.stop;
  this.pause = brapi.tts.pause;
  this.resume = brapi.tts.resume;
  this.isSpeaking = brapi.tts.isSpeaking;
  this.getVoices = async function() {
    return await new Promise(f => brapi.tts.getVoices(f)) || []
  }
}


function WebSpeechEngine() {
  var utter;
  this.speak = function(text, options, onEvent) {
    utter = new SpeechSynthesisUtterance();
    utter.text = text;
    utter.voice = options.voice;
    if (options.lang) utter.lang = options.lang;
    if (options.pitch) utter.pitch = options.pitch;
    if (options.rate) utter.rate = options.rate;
    if (options.volume) utter.volume = options.volume;
    utter.onstart = onEvent.bind(null, {type: 'start', charIndex: 0});
    utter.onend = onEvent.bind(null, {type: 'end', charIndex: text.length});
    utter.onerror = function(event) {
      if (event.error == "canceled" || event.error == "interrupted") return;
      onEvent({type: 'error', error: new Error(event.error)});
    };
    speechSynthesis.cancel()
    speechSynthesis.speak(utter);
  }
  this.stop = function() {
    if (utter) utter.onend = null;
    speechSynthesis.cancel();
  }
  this.pause = function() {
    speechSynthesis.pause();
  }
  this.resume = function() {
    speechSynthesis.resume();
  }
  this.isSpeaking = function(callback) {
    callback(speechSynthesis.speaking);
  }
  this.getVoices = function() {
    return promiseTimeout(1500, "Timeout WebSpeech getVoices", new Promise(function(fulfill) {
      var voices = speechSynthesis.getVoices() || [];
      if (voices.length) fulfill(voices);
      else speechSynthesis.onvoiceschanged = function() {
        fulfill(speechSynthesis.getVoices() || []);
      }
    }))
    .then(function(voices) {
      for (const voice of voices) {
        voice.voiceName = voice.name
        voice.remote = !voice.localService
      }
      return voices;
    })
    .catch(function(err) {
      console.error(err);
      return [];
    })
  }
}


function DummyTtsEngine() {
  this.getVoices = function() {
    return Promise.resolve([]);
  }
}


function TimeoutTtsEngine(baseEngine, startTimeout, endTimeout) {
  let speakSub
  this.speak = function(text, options, onEvent) {
    speakSub = new rxjs.Observable(observer => {
      baseEngine.speak(text, options, event => observer.next(event))
    }).pipe(
      rxjs.timeout({
        first: startTimeout,
        with() {
          console.debug(`No 'start' event after ${startTimeout}, will call stop() and retry once`)
          baseEngine.stop()
          return rxjs.throwError(() => new Error("Timeout, TTS never started, try picking another voice?"))
        }
      }),
      rxjs.retry(1),
      rxjs.mergeMap(event =>
        rxjs.iif(
          () => event.type == "start",
          rxjs.timer(endTimeout).pipe(
            rxjs.map(() => {
              console.debug(`No 'end' event after ${endTimeout}, will call stop() and generate 'end'`)
              baseEngine.stop()
              return {type: "end", charIndex: text.length}
            }),
            rxjs.startWith(event)
          ),
          rxjs.of(event)
        )
      ),
      rxjs.catchError(error => rxjs.of({type: "error", error})),
      rxjs.takeWhile(event => event.type != "end" && event.type != "error", true)
    ).subscribe(onEvent)
  }
  this.stop = function() {
    if (speakSub) speakSub.unsubscribe()
    baseEngine.stop();
  }
  this.isSpeaking = baseEngine.isSpeaking;
}




async function providerErrorFrom(res) {
  const body = await res.json().catch(() => null)
  const error = body && (body.error || body)
  const detail = error && error.detail
  if (Array.isArray(detail) && detail.some(x => x && x.msg)) return new Error(detail.map(x => x && x.msg).filter(Boolean).join("; "))
  if (typeof detail == "string") return new Error(detail)
  return Object.assign(new Error(error && (error.message || (typeof error == "string" && error)) || "Server returned " + res.status), {status: res.status})
}

// One retry on a network error or 5xx; the log entry never carries headers or the query string.
async function fetchWithRetry(url, options, log) {
  for (let attempt = 1; ; attempt++) {
    const started = Date.now()
    let res
    try {
      res = await fetch(url, options)
    }
    catch (err) {
      logRequest({url: url.split("?")[0], status: "failed: " + err.message, msToFirstByte: Date.now() - started, attempt, ...log})
      if (attempt == 1) continue
      throw err
    }
    logRequest({url: url.split("?")[0], status: res.status, msToFirstByte: Date.now() - started, ...log})
    if (res.status >= 500 && attempt == 1) continue
    if (!res.ok) throw await providerErrorFrom(res)
    return res
  }
}


// The request with the key runs in the background, in Safari's extension process. The player is a frame in the
// article page's process, so it gets only the audio, as base64 in the answer to its message.
function audioEngineNamed(name) {
  return {openrouter: () => openrouterTtsEngine, assemblyai: () => assemblyaiTtsEngine, qwen: () => qwenTtsEngine, mistral: () => mistralTtsEngine}[name]()
}

async function fetchAudio(engine, args) {
  if (typeof earbashBackground != "undefined" && earbashBackground === true) return audioEngineNamed(engine).fetchAudio(args)
  // No answer at all means Safari ended the background during the request: ask once more.
  for (let attempt = 1; ; attempt++) {
    const answer = await bgPageInvoke("fetchAudio", [engine, args])
    if (!answer) {
      logRequest({engine: "audio-step", text: "fetchAudio: no answer from the background (attempt " + attempt + ")"})
      if (attempt == 1) continue
      throw new Error("Earbash's background did not answer")
    }
    if (answer.failure) throw Object.assign(new Error(answer.failure.message), {status: answer.failure.status, keepCached: answer.failure.keepCached})
    const bytes = base64ToBytes(answer.data)
    logRequest({engine: "audio-step", text: "fetchAudio hop " + (Date.now() - answer.sentAt) + " ms, " + answer.data.length + " chars"})
    return {type: answer.type, bytes}
  }
}

// The background's answer to fetchAudio: errors travel as values, since a thrown error loses its status on the way,
// under `failure`, since bgPageInvoke rejects an answer with `error` as a plain object.
async function answerFetchAudio(engine, args) {
  try {
    const {type, bytes} = await audioEngineNamed(engine).fetchAudio(args)
    return {type, data: audioToBase64(bytes), sentAt: Date.now()}
  }
  catch (err) {
    return {failure: {message: err.message, status: err.status, keepCached: err.keepCached}}
  }
}

function audioToBase64(bytes) {
  let text = ""
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

function base64ToBytes(data) {
  const text = atob(data)
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  return bytes
}


function AssemblyaiTtsEngine() {
  const endpoint = "https://tts.eu.assemblyai.com/v1/openai"
  const voices = ["alba", "anna", "charles", "eve", "george", "jane", "jean", "mary", "michael", "paul", "vera"].map(x => "aai-" + x)
  const langs = ["en-US", "en-GB", "de-DE", "de-CH", "de-AT"]
  const modelLangs = ["en", "de", "es", "fr", "it", "pt"]
  // GET /models answers 200 without a valid key, so the test synthesizes a 3-character clip.
  this.test = async function(apiKey) {
    const res = await fetch(endpoint + "/audio/speech", {
      method: "POST",
      headers: {"Content-Type": "application/json", "Authorization": "Bearer " + apiKey},
      body: JSON.stringify({model: "assemblyai-tts-en", voice: "aai-charles", input: "Hi.", response_format: "mp3"})
    })
    if (!res.ok) throw await providerErrorFrom(res)
    return {characters: billedCharacters(res, "Hi.")}
  }
  function billedCharacters(res, text) {
    const billed = Number(res.headers.get("X-TTS-Billed-Characters"))
    return Number.isFinite(billed) && billed > 0 ? billed : text.length
  }
  this.speak = function(utterance, options, playbackState$) {
    const urlPromise = getAudioUrl(utterance, options)
    return playAudio(urlPromise, options, playbackState$)
  }
  this.prefetch = function(utterance, options) {
    getAudioUrl(utterance, options)
      .catch(console.error)
  }
  this.getVoices = async function() {
    const assemblyaiCreds = await getSetting("assemblyaiCreds")
    if (!assemblyaiCreds) return []
    return voices.map(voice => ({voiceName: "AssemblyAI " + voice, langs}))
  }
  this.getAudioUrl = getAudioUrl
  function getAudioUrl(text, {voice, lang}) {
    assert(text && voice)
    if ((lang || "").toLowerCase().startsWith("de")) text = spokenGermanDates(text)
    const voiceId = voice.voiceName.slice(11)
    const language = (lang || "en").toLowerCase().split("-")[0]
    const model = "assemblyai-tts-" + (modelLangs.includes(language) ? language : "en")
    return cache.fetchCached(
      JSON.stringify(["assemblyai", text, voiceId, model]),
      async () => {
        const {type, bytes} = await fetchAudio("assemblyai", {text, voiceId, model})
        return URL.createObjectURL(new Blob([bytes], {type}))
      },
      blobUrl => URL.revokeObjectURL(blobUrl)
    )
  }
  this.fetchAudio = async function({text, voiceId, model}) {
    const {assemblyaiCreds} = await getSettings(["assemblyaiCreds"])
    if (!assemblyaiCreds) throw new Error("No AssemblyAI key is saved.")
    const res = await fetchWithRetry(endpoint + "/audio/speech", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + assemblyaiCreds.apiKey
      },
      body: JSON.stringify({model, voice: voiceId, input: text, response_format: "mp3"})
    }, {engine: "assemblyai", method: "POST", voice: voiceId, text})
    // Counted before the body is read: an answer that breaks off is billed too.
    await countCost(listCost("assemblyai-tts", {characters: billedCharacters(res, text)}))
    const blob = await res.blob()
    return {type: blob.type || "audio/mpeg", bytes: new Uint8Array(await blob.arrayBuffer())}
  }
}


function QwenTtsEngine() {
  const endpoint = "https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"
  const voices = ["Lenn", "Andre", "Cherry", "Serena", "Ethan", "Chelsie", "Ryan", "Aiden", "Jennifer", "Neil"]
  const langs = ["en-US", "en-GB", "de-DE", "de-CH", "de-AT"]
  // Qwen-Audio-3.1 voices on the speech endpoint, read a paragraph per request (steadier between sentences).
  const audioEndpoint = "https://dashscope-intl.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer"
  const audioVoices = {"Xu Nanchuan": "xunanchuan_v3.1"}
  const languageTypes = {de: "German", en: "English"}
  this.test = async function(apiKey) {
    const res = await fetch(endpoint, request(apiKey, "Hallo.", "Lenn", "German"))
    if (!res.ok) throw await providerErrorFrom(res)
    // The key has passed by now, so an answer that hangs is not waited for.
    const answer = await promiseTimeout(5000, "The answer did not end", res.json()).catch(() => null)
    return {characters: billedCharacters("Hallo.", answer?.usage)}
  }
  // Without a usage count: the characters sent, a Chinese character counting double.
  function billedCharacters(text, usage) {
    if (Number.isFinite(usage?.characters) && usage.characters > 0) return usage.characters
    return [...text].length + (text.match(/\p{Script=Han}/gu) || []).length
  }
  function cost(voiceId, text, {usage, finished}) {
    const {input_tokens, output_tokens} = usage || {}
    const inTokens = audioVoices[voiceId] && Number.isFinite(input_tokens) && Number.isFinite(output_tokens) && input_tokens + output_tokens > 0
    // Qwen-Audio has no known price per character, so without its token counts the Qwen3-TTS-Flash price stands in.
    const reported = inTokens ? listCost("qwen-audio-3.1-tts-flash", {input_tokens, output_tokens})
      : listCost("qwen3-tts-flash", {characters: billedCharacters(text, usage)})
    // An answer that broke off may have reported only what was spoken so far.
    return finished ? reported : Math.max(reported, listCost("qwen3-tts-flash", {characters: billedCharacters(text)}))
  }
  this.speak = function(utterance, options, playbackState$) {
    const urlPromise = getAudioUrl(utterance, options)
    return playAudio(urlPromise, options, playbackState$)
  }
  this.prefetch = function(utterance, options) {
    getAudioUrl(utterance, options)
      .catch(console.error)
  }
  this.getVoices = async function() {
    const qwenCreds = await getSetting("qwenCreds")
    if (!qwenCreds) return []
    return voices.map(voice => ({voiceName: "Qwen " + voice, langs}))
      .concat(Object.keys(audioVoices).map(voice => ({voiceName: "Qwen " + voice, langs: ["de-DE", "de-CH", "de-AT"]})))
  }
  this.getAudioUrl = getAudioUrl
  function request(apiKey, text, voice, languageType, stream) {
    const headers = {"Content-Type": "application/json", "Authorization": "Bearer " + apiKey}
    if (stream) headers["X-DashScope-SSE"] = "enable"
    return {
      method: "POST",
      headers,
      body: JSON.stringify(audioVoices[voice]
        ? {model: "qwen-audio-3.1-tts-flash", input: {text, voice: audioVoices[voice], format: "wav", sample_rate: 24000}}
        : {model: "qwen3-tts-flash", input: {text, voice, language_type: languageType}})
    }
  }
  function getAudioUrl(text, {voice, lang}) {
    assert(text && voice)
    if ((lang || "").toLowerCase().startsWith("de")) text = spokenGermanDates(text)
    const voiceId = voice.voiceName.slice(5)
    if (audioVoices[voiceId]) text = spokenCurrency(text)
    const languageType = languageTypes[(lang || "").toLowerCase().split("-")[0]] || "Auto"
    return cache.fetchCached(
      JSON.stringify(["qwen", text, voiceId, languageType]),
      async () => {
        const {type, bytes} = await fetchAudio("qwen", {text, voiceId, languageType})
        return URL.createObjectURL(new Blob([bytes], {type}))
      },
      blobUrl => URL.revokeObjectURL(blobUrl)
    )
  }
  this.fetchAudio = async function({text, voiceId, languageType}) {
    const {qwenCreds} = await getSettings(["qwenCreds"])
    if (!qwenCreds) throw new Error("No Qwen key is saved.")
    for (let attempt = 1; ; attempt++) {
      const res = await fetchWithRetry(audioVoices[voiceId] ? audioEndpoint : endpoint, request(qwenCreds.apiKey, text, voiceId, languageType, true), {engine: "qwen", method: "POST", voice: voiceId, text})
      const answer = {}
      try {
        const wav = await readWav(res, answer)
        logRequest({engine: "audio-step", text: "qwen stream read: " + text.slice(0, 40)})
        return {type: "audio/wav", bytes: wav}
      }
      catch (err) {
        if (!err.midStream || attempt > 1) throw err
      }
      finally {
        // Each request that got a 200 answer is billed, also one that broke off and is asked again.
        if (!answer.refused) await countCost(cost(voiceId, text, answer))
      }
    }
  }
  // The first event's audio starts with a WAV header whose sizes are placeholders; later events are raw PCM.
  async function readWav(res, answer) {
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    const parts = []
    let buffer = ""
    const handle = line => {
      if (!line.startsWith("data:")) return
      const event = JSON.parse(line.slice(5))
      if (event.usage) answer.usage = event.usage
      if (event.code || event.status_code >= 400) {
        // An error ahead of any audio is a refusal, which is not billed.
        answer.refused = !parts.length
        throw new Error(event.message || event.code || "Server returned " + event.status_code)
      }
      const data = event.output && event.output.audio && event.output.audio.data
      if (data) parts.push(Uint8Array.from(atob(data), c => c.charCodeAt(0)))
    }
    try {
      for (let done = false; !done;) {
        const chunk = await reader.read().catch(err => { err.midStream = true; throw err })
        done = chunk.done
        if (chunk.value) buffer += decoder.decode(chunk.value, {stream: true})
        const lines = buffer.split("\n")
        buffer = lines.pop()
        for (const line of lines) handle(line.trimEnd())
      }
      handle(buffer.trim())
      answer.finished = true
    }
    finally {
      reader.cancel().catch(() => {})
    }
    const wav = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
    parts.reduce((offset, part) => (wav.set(part, offset), offset + part.length), 0)
    const tag = (at, text) => [...text].every((c, i) => wav[at + i] == c.charCodeAt(0))
    if (wav.length < 44 || !tag(0, "RIFF") || !tag(8, "WAVE")) throw new Error("Qwen returned no audio")
    const view = new DataView(wav.buffer)
    view.setUint32(4, wav.length - 8, true)
    let data = 12
    while (data + 8 <= wav.length && !tag(data, "data")) {
      const size = view.getUint32(data + 4, true)
      data += 8 + size + (size & 1)
    }
    if (data + 8 > wav.length) throw new Error("Qwen returned no audio")
    view.setUint32(data + 4, wav.length - data - 8, true)
    return wav
  }
}


// Gemini 3.8 Flash TTS through OpenRouter: whole pieces only (no streaming), raw 16-bit PCM at 24 kHz mono (mp3 is refused).
function OpenRouterTtsEngine() {
  const endpoint = "https://openrouter.ai/api/v1/audio/speech"
  // The background alone turns a model name into an ID, so a page can only pick one of these two.
  const models = {lite: "google/gemini-3.8-flash-lite-tts", standard: "google/gemini-3.8-flash-tts"}
  const voices = ["Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede", "Callirrhoe", "Autonoe", "Enceladus", "Iapetus", "Umbriel", "Algieba", "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar", "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi", "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat"]
  const langs = ["en-US", "en-GB", "de-DE", "de-CH", "de-AT"]
  // Seconds of audio per character of text, the figure js/speech.js reckons with too.
  const playingTime = 0.059
  const refusals = {401: "OpenRouter refused the API key.", 402: "The OpenRouter credit is used up.", 429: "OpenRouter is busy, try again in a moment."}
  this.test = async function(apiKey) {
    const res = await fetch(endpoint, request(apiKey, "Hallo.", "Algenib", models.standard))
    if (!res.ok) throw explained(await providerErrorFrom(res))
    // The key has passed by now; audio that breaks off or hangs is billed, at the text's playing time.
    const seconds = await promiseTimeout(5000, "The audio did not end", res.arrayBuffer())
      .then(body => body.byteLength / 48000, () => playingTime * "Hallo.".length)
    return {model: "standard", characters: "Hallo.".length, seconds}
  }
  this.speak = function(utterance, options, playbackState$) {
    const urlPromise = getAudioUrl(utterance, options)
    return playAudio(urlPromise, options, playbackState$)
  }
  this.prefetch = function(utterance, options) {
    getAudioUrl(utterance, options)
      .catch(console.error)
  }
  this.getVoices = async function() {
    const openrouterCreds = await getSetting("openrouterCreds")
    if (!openrouterCreds) return []
    return voices.map(voice => ({voiceName: "OpenRouter " + voice, langs}))
  }
  this.getAudioUrl = getAudioUrl
  // Audio made or on its way for this text: a read that starts on a piece without it opens with short pieces (js/speech.js).
  this.hasAudio = (text, options) => cache.entries.has(cacheKey(text, options))
  function cacheKey(text, {voice, lang, model = "standard"}) {
    if ((lang || "").toLowerCase().startsWith("de")) text = spokenGermanDates(text)
    return JSON.stringify(["openrouter", text, voice.voiceName.slice(11), model])
  }
  function request(apiKey, text, voice, model) {
    return {
      method: "POST",
      headers: {"Content-Type": "application/json", "Authorization": "Bearer " + apiKey},
      body: JSON.stringify({model, voice, input: text, response_format: "pcm"})
    }
  }
  function explained(err) {
    return refusals[err.status] ? Object.assign(new Error(refusals[err.status] + " (" + err.message + ")"), {status: err.status}) : err
  }
  function getAudioUrl(text, {voice, lang, model = "standard"}) {
    assert(text && voice)
    const key = cacheKey(text, {voice, lang, model})
    if ((lang || "").toLowerCase().startsWith("de")) text = spokenGermanDates(text)
    const voiceId = voice.voiceName.slice(11)
    return cache.fetchCached(
      key,
      async () => {
        const {type, bytes} = await fetchAudio("openrouter", {text, voiceId, model})
        return URL.createObjectURL(new Blob([bytes], {type}))
      },
      blobUrl => URL.revokeObjectURL(blobUrl)
    )
  }
  this.fetchAudio = async function({text, voiceId, model}) {
    if (!Object.hasOwn(models, model)) throw new Error("Unknown Gemini model: " + model)
    const {openrouterCreds} = await getSettings(["openrouterCreds"])
    if (!openrouterCreds) throw new Error("No OpenRouter key is saved.")
    const prices = currentGeminiPrices()
    const res = await fetchWithRetry(endpoint, request(openrouterCreds.apiKey, text, voiceId, models[model]), {engine: "openrouter", method: "POST", voice: voiceId, text, model})
      .catch(err => { throw explained(err) })
    if (!/^audio\//.test(res.headers.get("content-type") || "")) throw new Error("OpenRouter's answer was not audio")
    const count = seconds => countCost(prices.then(known => geminiCost(known, model, text.length, seconds)))
    // An answer that breaks off is billed, so it counts at the text's playing time.
    const pcm = new Uint8Array(await res.arrayBuffer().catch(async err => {
      await count(playingTime * text.length)
      throw err
    }))
    const seconds = pcm.length / 48000
    await count(seconds)
    if (!pcm.length) throw new Error("OpenRouter returned no audio")
    // Billed by audio length, so audio far beyond the text's playing time stops the read.
    // keepCached: a fetch-ahead and the later speak of this piece get this rejection instead of a new billed request.
    if (seconds > 3 * playingTime * text.length + 10) throw Object.assign(new Error(`OpenRouter returned ${Math.round(seconds)} s of audio for ${text.length} characters; the read stops to keep the cost down`), {keepCached: true})
    const wav = new Uint8Array(44 + pcm.length)
    wav.set(new Uint8Array(wavHeader(pcm.length, 24000)), 0)
    wav.set(pcm, 44)
    return {type: "audio/wav", bytes: wav}
  }
  function wavHeader(dataSize, sampleRate) {
    const view = new DataView(new ArrayBuffer(44))
    const tag = (at, text) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
    tag(0, "RIFF"); view.setUint32(4, 36 + dataSize, true); tag(8, "WAVEfmt ")
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
    view.setUint16(32, 2, true); view.setUint16(34, 16, true)
    tag(36, "data"); view.setUint32(40, dataSize, true)
    return view.buffer
  }
}


function MistralTtsEngine() {
  const endpoint = "https://api.mistral.ai/v1"
  const voiceListUrl = endpoint + "/audio/voices?type=preset&limit=100"
  const langOf = code => {
    const c = String(code).toLowerCase().replace("-", "_")
    return c.startsWith("de") ? "de-DE" : c.startsWith("en") ? (c == "en_gb" ? "en-GB" : "en-US") : null
  }
  this.test = async function(apiKey) {
    const res = await fetch(endpoint + "/audio/speech", request(apiKey, "Hi.", "voice_481", 1))
    if (!res.ok) throw await providerErrorFrom(res)
    return {characters: "Hi.".length}
  }
  this.speak = function(utterance, options, playbackState$) {
    const urlPromise = getAudioUrl(utterance, options)
    return playAudio(urlPromise, options, playbackState$)
  }
  this.prefetch = function(utterance, options) {
    getAudioUrl(utterance, options)
      .catch(console.error)
  }
  this.getVoices = getVoices
  async function getVoices() {
    try {
      const {mistralCreds, mistralVoices} = await getSettings(["mistralCreds", "mistralVoices"])
      if (!mistralCreds) return []
      //saving or removing a key clears this cache, so it never has to hold the key to match it
      if (mistralVoices && mistralVoices.expire > Date.now()) return mistralVoices.list
      const list = await fetchVoices(mistralCreds.apiKey)
      await updateSettings({mistralVoices: {list, expire: Date.now() + 24*3600*1000}})
      return list
    }
    catch (err) {
      console.error(err)
      return []
    }
  }
  this.getAudioUrl = getAudioUrl
  async function resolveVoiceId(voiceName) {
    const found = (await getVoices()).find(v => v.voiceName == voiceName)
    if (!found) throw new Error("Mistral voice list unavailable, can't find " + voiceName)
    return found.voiceId
  }
  async function fetchVoices(apiKey) {
    const res = await fetchWithRetry(voiceListUrl, {method: "GET", headers: {"Authorization": "Bearer " + apiKey}}, {engine: "mistral", method: "GET"})
    const items = ((await res.json()).items || [])
      .map(item => ({item, langs: [...new Set((item.languages || []).map(langOf).filter(Boolean))]}))
      .filter(x => x.langs.length)
    const counts = {}
    for (const {item} of items) counts[item.name] = (counts[item.name] || 0) + 1
    return items.map(({item, langs}) => ({
      voiceName: "Mistral " + item.name + (counts[item.name] > 1 ? " (" + item.slug + ")" : ""),
      voiceId: item.slug,
      langs,
      gender: item.gender,
    }))
  }
  function request(apiKey, text, voiceId, expressiveness) {
    return {
      method: "POST",
      headers: {"Content-Type": "application/json", "Authorization": "Bearer " + apiKey},
      body: JSON.stringify({model: "voxtral-mini-tts-3-0", input: text, voice_id: voiceId, expressiveness, response_format: "mp3"})
    }
  }
  async function getAudioUrl(text, {voice, lang, expressiveness: wanted}) {
    assert(text && voice)
    if ((lang || "").toLowerCase().startsWith("de")) text = spokenGermanDates(text)
    const expressiveness = Number(wanted) >= 1 && Number(wanted) <= 3 ? Number(wanted) : 1
    return cache.fetchCached(
      JSON.stringify(["mistral", text, voice.voiceName, expressiveness]),
      async () => {
        const {type, bytes} = await fetchAudio("mistral", {text, voiceName: voice.voiceName, voiceId: voice.voiceId, expressiveness})
        return URL.createObjectURL(new Blob([bytes], {type}))
      },
      blobUrl => URL.revokeObjectURL(blobUrl)
    )
  }
  this.fetchAudio = async function({text, voiceName, voiceId, expressiveness}) {
    const {mistralCreds} = await getSettings(["mistralCreds"])
    if (!mistralCreds) throw new Error("No Mistral key is saved.")
    if (!voiceId) voiceId = await resolveVoiceId(voiceName)
    const res = await fetchWithRetry(endpoint + "/audio/speech", request(mistralCreds.apiKey, text, voiceId, expressiveness), {engine: "mistral", method: "POST", voice: voiceId, text, expressiveness})
    await countCost(listCost("voxtral-mini-tts-3-0", {characters: text.length}))
    return {type: "audio/mpeg", bytes: Uint8Array.from(atob((await res.json()).audio_data), c => c.charCodeAt(0))}
  }
}


// German voices read "3. November 2026" as "drei November", so a date's day goes to them as an ordinal word,
// declined after the word before it: "am zehnten", "der dritte", "dritter". The page text stays as it is.
const germanOrdinals = ["erste", "zweite", "dritte", "vierte", "fünfte", "sechste", "siebte", "achte", "neunte", "zehnte",
  "elfte", "zwölfte", "dreizehnte", "vierzehnte", "fünfzehnte", "sechzehnte", "siebzehnte", "achtzehnte", "neunzehnte", "zwanzigste",
  "einundzwanzigste", "zweiundzwanzigste", "dreiundzwanzigste", "vierundzwanzigste", "fünfundzwanzigste", "sechsundzwanzigste",
  "siebenundzwanzigste", "achtundzwanzigste", "neunundzwanzigste", "dreißigste", "einunddreißigste"]
const germanDate = /(?:(\p{L}+)\s+)?(?<![\p{L}\p{N}.])(\d{1,2})\.\s*(?=(?:Januar|Jänner|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)(?!\p{L}))/gu
function spokenGermanDates(text) {
  return text.replace(germanDate, (match, word, day, offset) => {
    const ordinal = germanOrdinals[day - 1]
    if (!ordinal) return match
    const before = (word || "").toLowerCase()
    const ending = ["am", "vom", "zum", "beim", "dem", "den", "des"].includes(before) ? "n" : ["der", "die", "das"].includes(before) ? "" : "r"
    const spoken = !word && offset == 0 ? ordinal[0].toUpperCase() + ordinal.slice(1) : ordinal
    return (word ? word + " " : "") + spoken + ending + " "
  })
}
// end spoken dates

// Qwen-Audio-3.1 speaks "€" and "$" in Chinese even inside a German sentence, and the written-out word in German.
const currencyWords = {"€": "Euro", "$": "Dollar", "£": "Pfund"}
function spokenCurrency(text) {
  return text
    .replace(/(?<![\p{L}-]|\d\s?)([€$£])\s?(\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?|\d(?:[\d.,'’]*\d)?)(?:[.,][–-])?/gu,
      (match, sign, amount, offset, whole) => amount + " " + currencyWords[sign] + (/^[\p{L}\p{N}]/u.test(whole.slice(offset + match.length)) ? " " : ""))
    .replace(/(?<=[\p{L}\p{N}])(?=[€$£])|(?<=[€$£])(?=[\p{L}\p{N}])/gu, " ")
    .replace(/[€$£]/g, sign => currencyWords[sign])
}
