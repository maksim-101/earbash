
const queryString = getQueryString()

const providers = {
  assemblyai: {
    setting: "assemblyaiCreds",
    clear: ["assemblyaiCreds"],
    engine: assemblyaiTtsEngine,
    origins: ["https://tts.eu.assemblyai.com/*"],
    success: "AssemblyAI voices are enabled.",
  },
  qwen: {
    setting: "qwenCreds",
    clear: ["qwenCreds", "qwenProbeKey"],
    engine: qwenTtsEngine,
    origins: ["https://dashscope-intl.aliyuncs.com/*"],
    success: "Qwen voices are enabled.",
  },
  mistral: {
    setting: "mistralCreds",
    clear: ["mistralCreds", "mistralVoices"],
    engine: mistralTtsEngine,
    origins: ["https://api.mistral.ai/*"],
    success: "Mistral voices are enabled.",
  },
  openrouter: {
    setting: "openrouterCreds",
    clear: ["openrouterCreds"],
    engine: openrouterTtsEngine,
    origins: ["https://openrouter.ai/*"],
    success: "OpenRouter voices are enabled.",
  },
}

const previewSamples = {
  de: "Hallo, so klinge ich, wenn ich dir eine Seite vorlese.",
  en: "Hi, this is how I sound when I read a page to you.",
}
const previewAudio = new Audio()

//the provider listed first in each language's menu
const providerOrder = {de: [openrouterTtsEngine, qwenTtsEngine, assemblyaiTtsEngine, mistralTtsEngine], en: [assemblyaiTtsEngine, openrouterTtsEngine, qwenTtsEngine, mistralTtsEngine]}

domReady().then(init).catch(err => showStatus("#main-status", err.message, "error"))

async function init() {
  document.getElementById("version").textContent = "Version " + brapi.runtime.getManifest().version
  document.getElementById("open-setup").onclick = () => showView("setup")
  document.getElementById("no-keys-setup").onclick = event => { event.preventDefault(); showView("setup") }
  document.getElementById("close-setup").onclick = () => showView("main")
  document.getElementById("play").onclick = onPlay
  document.getElementById("pause").onclick = onPause
  document.getElementById("stop").onclick = onStop
  const rate = document.getElementById("rate")
  rate.oninput = () => document.getElementById("rate-value").textContent = Number(rate.value).toFixed(1) + "×"
  rate.onchange = () => updateSettings({rate: Number(rate.value)})
  for (const select of document.querySelectorAll("#voices select")) select.onchange = onVoiceChange
  for (const radio of document.querySelectorAll(".model input")) radio.onchange = onModelChange
  for (const button of document.querySelectorAll(".preview")) button.onclick = onPreview
  for (const card of document.querySelectorAll(".card")) initCard(card)
  brapi.storage.onChanged.addListener(changes => {
    if (changes.geminiPrices) showEstimate().catch(console.error)
    if (changes.spending) showMonth().catch(console.error)
  })

  measure().catch(console.error)
  // As a window the popup stays open while its tab may go to another page.
  if (queryString.tab) window.addEventListener("focus", () => measure().catch(console.error))
  await refreshMain()
  await refreshPlaybackControls()
  setInterval(() => refreshPlaybackControls().catch(console.error), 1000)
}

function showView(name) {
  document.getElementById("main").hidden = name != "main"
  document.getElementById("setup").hidden = name != "setup"
  if (name == "main") refreshMain().catch(err => showStatus("#main-status", err.message, "error"))
}

async function refreshMain() {
  const settings = await getSettings(["preferredVoices", "rate"])
  const preferredVoices = settings.preferredVoices || {}
  let anyVoice = false
  for (const select of document.querySelectorAll("#voices select")) {
    const lang = select.dataset.lang
    const voices = []
    for (const engine of providerOrder[lang]) voices.push(...(await engine.getVoices()).filter(voice => speaksLang(voice, lang)))
    select.replaceChildren(...voices.map(voice => new Option(voice.voiceName)))
    anyVoice = anyVoice || voices.length > 0
    //the same choice getSpeechVoice makes, so the menu shows what plays
    const chosen = pickCloudVoice(voices, lang, preferredVoices[lang])
    if (chosen) select.value = chosen.voiceName
    await refreshModel(lang)
  }
  document.getElementById("no-keys").hidden = anyVoice
  document.getElementById("voices").hidden = !anyVoice
  document.getElementById("play").disabled = !anyVoice
  const rate = document.getElementById("rate")
  rate.value = settings.rate || defaults.rate
  rate.oninput()
  showEstimate().catch(console.error)
  showMonth().catch(console.error)
}

// What Play would read, as {characters, lang}, or nothing: then the button says Play alone.
let measured
let measureCount = 0, measuredLast = 0

// The price shown stands until the answer is there. An answer that a newer one has overtaken is dropped.
async function measure() {
  const count = ++measureCount
  const result = await bgPageInvoke("measureTab", [await getTargetTabId()])
  if (count < measuredLast) return
  measuredLast = count
  measured = result
  await showEstimate()
}

async function showEstimate() {
  const article = measured
  const lang = article && parseLang(article.lang).lang
  const select = lang && document.getElementById("voice-" + lang)
  const [{geminiPrices}, model] = await Promise.all([getSettings(["geminiPrices"]), select && getGeminiModel(lang)])
  // A newer measure shows its own price.
  if (article !== measured) return
  const cost = select && select.value ? estimateCost(geminiPrices || geminiStartPrices, select.value, model, lang, article.characters) : null
  document.getElementById("play").textContent = cost == null ? "Play" : "Play · " + (cost < 0.01 ? "" : "about ") + dollarText(cost)
}

async function showMonth() {
  // Asking also has the background read an old price list again.
  const spending = await bgPageInvoke("getSpending")
  const month = document.getElementById("month")
  // Without a start date nothing has been counted, and $0.00 would look like a figure.
  month.hidden = !spending || !spending.since || !document.getElementById("no-keys").hidden
  if (month.hidden) return
  const now = new Date(), since = new Date(spending.since)
  const firstMonth = since.getFullYear() == now.getFullYear() && since.getMonth() == now.getMonth()
  month.textContent = (firstMonth
    ? "Since " + since.getDate() + " " + since.toLocaleString("en-US", {month: "short"})
    : now.toLocaleString("en-US", {month: "long"}) + " so far") + ": " + dollarText(spending.dollars)
}

function dollarText(dollars) {
  return dollars > 0 && dollars < 0.01 ? "under $0.01" : "$" + dollars.toFixed(2)
}

async function onVoiceChange(event) {
  const preferredVoices = (await getSetting("preferredVoices")) || {}
  preferredVoices[event.target.dataset.lang] = event.target.value
  await updateSettings({preferredVoices})
  await refreshModel(event.target.dataset.lang)
  await showEstimate()
}

// Only Gemini voices come in two models, so the switch shows under them alone; German has none.
async function refreshModel(lang) {
  const box = document.querySelector(`.model[data-lang="${lang}"]`)
  if (!box) return
  box.hidden = !isOpenrouter({voiceName: document.getElementById("voice-" + lang).value})
  if (!box.hidden) box.querySelector(`input[value="${await getGeminiModel(lang)}"]`).checked = true
}

async function onModelChange(event) {
  const geminiModels = (await getSetting("geminiModels")) || {}
  geminiModels[event.target.closest(".model").dataset.lang] = event.target.value
  await updateSettings({geminiModels})
  await showEstimate()
}

async function onPreview(event) {
  const lang = event.currentTarget.dataset.lang
  const voice = {voiceName: document.getElementById("voice-" + lang).value}
  // Safari plays only from the click itself, so start the element before the request.
  previewAudio.src = brapi.runtime.getURL("sound/silence.mp3")
  previewAudio.play().catch(console.error)
  showStatus("#main-status", "Loading preview…")
  try {
    const engine = isOpenrouter(voice) ? openrouterTtsEngine : isQwen(voice) ? qwenTtsEngine : isMistral(voice) ? mistralTtsEngine : assemblyaiTtsEngine
    const expressiveness = await getSetting("mistralExpressiveness")
    const model = await getGeminiModel(lang)
    previewAudio.src = await engine.getAudioUrl(previewSamples[lang], {voice, lang, expressiveness, model})
    previewAudio.playbackRate = Number(document.getElementById("rate").value)
    await previewAudio.play()
    showStatus("#main-status", "")
  }
  catch (err) {
    showStatus("#main-status", "Preview failed: " + err.message, "error")
  }
}

async function getTargetTabId() {
  return queryString.tab ? Number(queryString.tab) : (await getActiveTab()).id
}

let reading = false

async function refreshPlaybackControls() {
  const [{state, playbackError, noAnswer}, {playingTabId}, tabId] = await Promise.all([
    bgPageInvoke("getPlaybackState"),
    brapi.storage.local.get(["playingTabId"]),
    getTargetTabId(),
  ])
  const active = playingTabId == tabId && (state == "PLAYING" || state == "PAUSED" || state == "LOADING")
  document.getElementById("idle-controls").hidden = active
  document.getElementById("playing-controls").hidden = !active
  document.getElementById("pause").textContent = state == "PAUSED" ? "Resume" : "Pause"
  const wasReading = reading
  // A read from the context menu stores no tab, so it may be this one's.
  reading = (playingTabId == null || playingTabId == tabId) && (state != "STOPPED" || !!noAnswer)
  if (wasReading && !reading) measure().catch(console.error)
  if (state == "STOPPED" && playbackError) showStatus("#main-status", errorText(playbackError), "error")
}

function errorText(err) {
  try {
    const {code, lang} = JSON.parse(err.message)
    return brapi.i18n.getMessage(code).replace("{lang}", lang) || err.message
  }
  catch {
    return err.message
  }
}

async function onPlay() {
  showStatus("#main-status", "Starting…")
  try {
    const tabId = await getTargetTabId()
    if (await addressHidden(tabId)) {
      // Timed from the click, so a local read's first sound includes asking Safari.
      logRequest({engine: "play", text: "local file"})
      const {state} = await askSafari("state")
      logRequest({engine: "native", text: "state " + state})
      if (state == "denied") throw new Error(JSON.stringify({code: "error_automation_denied"}))
      if (state == "undetermined") {
        // macOS asks once; the popup says why first.
        showStatus("#main-status", "")
        document.getElementById("first-use").hidden = false
        document.getElementById("continue").onclick = () => readLocalFile(tabId)
        return
      }
      return await readLocalFile(tabId)
    }
    await bgPageInvoke("activateReader", [tabId])
    window.close()
  }
  catch (err) {
    showStatus("#main-status", errorText(err) || String(err), "error")
  }
}

async function readLocalFile(tabId) {
  document.getElementById("first-use").hidden = true
  showStatus("#main-status", "Asking Safari…")
  try {
    const answer = await askSafari("read")
    logRequest({engine: "native", text: "read " + JSON.stringify({url: answer.url, source: answer.source ? answer.source.length : null, refused: answer.refused, error: answer.error})})
    if (answer.error == "denied") throw new Error(JSON.stringify({code: "error_automation_denied"}))
    const kind = localAddressKind(answer.url)
    // Safari also hides the address of its Start Page and blank tabs: those go the ordinary way.
    if (kind == "not-local") {
      await bgPageInvoke("activateReader", [tabId])
      window.close()
      return
    }
    if (kind == "pdf") throw new Error(JSON.stringify({code: "error_pdf_unsupported"}))
    if (kind == "other") throw new Error(JSON.stringify({code: "error_local_not_html"}))
    if (kind != "html" || !answer.source) throw new Error(JSON.stringify({code: "error_page_access"}))
    await localSourceStore().set({localSource: {url: answer.url, html: answer.source}})
      .catch(() => { throw new Error(JSON.stringify({code: "error_local_too_large"})) })
    const fileTab = await brapi.tabs.get(tabId)
    await brapi.tabs.create({url: brapi.runtime.getURL("local.html"), index: fileTab.index + 1, openerTabId: tabId})
    window.close()
  }
  catch (err) {
    await localSourceStore().remove("localSource").catch(() => {})
    showStatus("#main-status", errorText(err) || String(err), "error")
  }
}

async function onPause() {
  const {state} = await bgPageInvoke("getPlaybackState")
  await bgPageInvoke(state == "PAUSED" ? "resume" : "pause")
  await refreshPlaybackControls()
}

// Safari hides a local file tab's address from extensions; Earbash's native code asks Safari for it. Where there is no
// native code (Chromium), an address is also missing when the popup runs as a window, and the ordinary route applies.
// The Search browser offers native messaging to the Chromium build, known by its offscreen document, and refuses the call.
async function addressHidden(tabId) {
  if (brapi.offscreen || typeof brapi.runtime.sendNativeMessage != "function") return false
  const tab = await brapi.tabs.get(tabId)
  return !!tab && !tab.url
}

function askSafari(op) {
  const api = typeof browser != "undefined" ? browser : brapi
  return api.runtime.sendNativeMessage("earbash", {op})
}

async function onStop() {
  await bgPageInvoke("stop")
  await refreshPlaybackControls()
}

function initCard(card) {
  const provider = providers[card.dataset.provider]
  const status = card.querySelector(".status")
  const input = card.querySelector(".key")
  const save = card.querySelector(".save")

  const refresh = async () => {
    const creds = await getSetting(provider.setting)
    card.querySelector(".key-set").hidden = !creds
    card.querySelector(".key-mask").textContent = creds ? "Key ••••" + creds.apiKey.slice(-4) : ""
    input.placeholder = creds ? "Replace API key" : "API key"
    if (expressiveness) {
      expressiveness.hidden = !creds
      slider.value = Number((await getSetting("mistralExpressiveness")) || 1)
      slider.oninput()
    }
  }

  const expressiveness = card.querySelector(".expressiveness")
  const slider = expressiveness && expressiveness.querySelector("input")
  if (slider) {
    slider.oninput = () => expressiveness.querySelector("output").textContent = Number(slider.value).toFixed(1)
    slider.onchange = () => updateSettings({mistralExpressiveness: Number(slider.value)})
  }

  save.onclick = async () => {
    // Safari shows the host prompt only inside the click gesture, so request before any await.
    const permission = brapi.permissions.request({origins: provider.origins})
    const apiKey = input.value.trim()
    save.disabled = true
    showStatus(status, "Testing…")
    try {
      if (!apiKey) throw new Error("Paste an API key first.")
      if (!await permission) throw new Error("Permission not granted")
      const used = await provider.engine.test(apiKey)
      await updateSettings({[provider.setting]: {apiKey}})
      await clearSettings(provider.clear.filter(key => key != provider.setting))
      // After the save, since the background asks for current prices only with a saved key. The card does not wait.
      bgPageInvoke("countKeyTest", [card.dataset.provider, used]).catch(console.error)
      input.value = ""
      showStatus(status, provider.success, "ok")
      await refresh()
    }
    catch (err) {
      showStatus(status, "Test failed: " + err.message, "error")
    }
    finally {
      save.disabled = false
    }
  }

  card.querySelector(".remove").onclick = async () => {
    await clearSettings(provider.clear)
    showStatus(status, "")
    await refresh()
  }

  refresh().catch(err => showStatus(status, err.message, "error"))
}

function showStatus(target, text, type) {
  const el = typeof target == "string" ? document.querySelector(target) : target
  el.textContent = text
  el.className = "status" + (type ? " " + type : "")
}
