// What the voices cost, and what Earbash has spent this month. Only the background counts.

// OpenRouter's Gemini models, in dollars per token. The prices are those of 2026-12-23 and count until
// OpenRouter's public list has been read once.
const geminiStartPrices = {
  standard: {id: "google/gemini-3.8-flash-tts", input: 0.0000005, output: 0.000009},
  lite: {id: "google/gemini-3.8-flash-lite-tts", input: 0.0000005, output: 0.000006},
}
const priceListUrl = "https://openrouter.ai/api/v1/models?output_modalities=speech"

// Gemini bills 25 tokens per second of audio and about a quarter token per character of text.
function geminiCost(prices, model, characters, seconds) {
  return seconds * 25 * prices[model].output + characters * 0.25 * prices[model].input
}

// The other providers' list prices in dollars per million characters or tokens. Read them again before a release.
const listPrices = {
  "assemblyai-tts": {perMillionCharacters: 15, source: "AssemblyAI's pricing page", read: "2026-12-23"},
  "qwen3-tts-flash": {perMillionCharacters: 10, source: "Alibaba Cloud Model Studio's pricing page, Singapore", read: "2026-12-23"},
  "qwen-audio-3.1-tts-flash": {perMillionInputTokens: 0.23, perMillionOutputTokens: 1.87, source: "Alibaba Cloud Model Studio's pricing page, Singapore", read: "2026-12-23"},
  "voxtral-mini-tts-3-0": {perMillionCharacters: 13, source: "Mistral's API pricing page", read: "2026-12-23"},
}

function listCost(model, {characters, input_tokens, output_tokens}) {
  const price = listPrices[model]
  return price.perMillionCharacters
    ? characters * price.perMillionCharacters / 1e6
    : (input_tokens * price.perMillionInputTokens + output_tokens * price.perMillionOutputTokens) / 1e6
}

// What a key test used, priced here so that no message can name an amount. A test is a few characters and about a
// second of audio, so anything much larger is refused.
function keyTestCost(provider, use) {
  const {characters, seconds, model} = use || {}
  const fits = (value, max) => Number.isFinite(value) && value >= 0 && value <= max
  if (!fits(characters, 100)) throw new Error("Not the use of a key test")
  if (provider == "openrouter") {
    if (!fits(seconds, 60) || !Object.hasOwn(geminiStartPrices, model)) throw new Error("Not the use of a key test")
    return currentGeminiPrices().then(prices => geminiCost(prices, model, characters, seconds))
  }
  const models = {assemblyai: "assemblyai-tts", qwen: "qwen3-tts-flash", mistral: "voxtral-mini-tts-3-0"}
  if (!Object.hasOwn(models, provider)) throw new Error("Unknown provider: " + provider)
  return listCost(models[provider], {characters})
}

// Seconds of audio per character with Algenib, from the clips billed in December 2026. English rests on one text of
// 285 characters and one full article for each model.
const algenibPace = {standard: {de: 0.0619, en: 0.0611}, lite: {en: 0.0630}}
// Measured on the standard model, on one text of about 300 characters in each language. In English a full article is
// read more slowly than that text, so there each voice keeps its measured distance to Algenib.
const standardPace = {Algieba: {de: 0.0657, en: 0.0625}, Schedar: {de: 0.0596, en: 0.0628}, Umbriel: {de: 0.0652, en: 0.0629}}
// Every voice on one German text of 204 characters with the lite model: how much slower or faster it is than Algenib.
const voicePace = {
  Zephyr: 0.0692, Puck: 0.0698, Charon: 0.0686, Kore: 0.0718, Fenrir: 0.0671, Leda: 0.0696, Orus: 0.0712, Aoede: 0.0682,
  Callirrhoe: 0.0669, Autonoe: 0.0645, Enceladus: 0.0692, Iapetus: 0.0751, Umbriel: 0.0735, Algieba: 0.0747, Despina: 0.0729,
  Erinome: 0.0729, Algenib: 0.0641, Rasalgethi: 0.0641, Laomedeia: 0.0751, Achernar: 0.0653, Alnilam: 0.0710, Schedar: 0.0669,
  Gacrux: 0.0702, Pulcherrima: 0.0700, Achird: 0.0729, Zubenelgenubi: 0.0710, Vindemiatrix: 0.0678, Sadachbia: 0.0645,
  Sadaltager: 0.0729, Sulafat: 0.0665,
}

function secondsPerCharacter(voice, model, lang) {
  if (model == "standard" && standardPace[voice]) return standardPace[voice][lang]
  return algenibPace[model]?.[lang] * voicePace[voice] / voicePace.Algenib
}

// What reading a text would cost, in dollars, or null where the voice's rate is not known.
function estimateCost(prices, voiceName, model, lang, characters) {
  const [provider, voice] = voiceName.split(/ (.*)/)
  if (provider == "OpenRouter") {
    const pace = secondsPerCharacter(voice, model, lang)
    return pace > 0 ? geminiCost(prices, model, characters, pace * characters) : null
  }
  if (provider == "AssemblyAI") return listCost("assemblyai-tts", {characters})
  if (provider == "Mistral") return listCost("voxtral-mini-tts-3-0", {characters})
  // Xu Nanchuan is billed by tokens, whose number per character is not known.
  if (provider == "Qwen" && voice != "Xu Nanchuan") return listCost("qwen3-tts-flash", {characters})
  return null
}

var priceRefresh = null
var priceFailedAt = 0

// The prices to count with, after reading an old list again. Pieces under way share one reading; it never rejects.
function currentGeminiPrices() {
  if (!priceRefresh) priceRefresh = refreshGeminiPrices().finally(() => priceRefresh = null)
  return priceRefresh
}

async function refreshGeminiPrices() {
  let known = geminiStartPrices
  try {
    const {openrouterCreds, geminiPrices} = await brapi.storage.local.get(["openrouterCreds", "geminiPrices"])
    if (geminiPrices) known = geminiPrices
    if (!openrouterCreds) return known
    if (geminiPrices && isWithin(geminiPrices.readAt, 3600 * 1000)) return known
    if (isWithin(priceFailedAt, 600 * 1000)) return known
    let timer
    // A list that hangs must not hold a read back for longer than this.
    const list = await Promise.race([
      fetchGeminiPrices(),
      new Promise((_, reject) => timer = setTimeout(() => reject(new Error("The price list did not answer")), 5000)),
    ]).finally(() => clearTimeout(timer))
    known = list
    // Not waited for: a write that hangs would hold back the count, and with it the read.
    brapi.storage.local.set({geminiPrices: list}).catch(noteFailure)
  }
  catch (err) {
    noteFailure(err)
  }
  return known
  function noteFailure(err) {
    priceFailedAt = Date.now()
    console.error(err)
  }
}

// A time ahead of the clock is not recent: the clock was wrong when it was noted, and it would hold for as long as that.
function isWithin(time, ms) {
  const age = Date.now() - time
  return age >= 0 && age <= ms
}

async function fetchGeminiPrices() {
  const res = await fetch(priceListUrl, {credentials: "omit", signal: AbortSignal.timeout(5000)})
  if (!res.ok) throw new Error("The price list answered " + res.status)
  const {data} = await res.json()
  const prices = {readAt: Date.now()}
  for (const [model, start] of Object.entries(geminiStartPrices)) {
    const {pricing} = data.find(entry => entry.id == start.id) || {}
    const input = Number(pricing?.prompt), output = Number(pricing?.completion)
    // A price far from the one written in is taken for a mistake in the list, which would spoil the month's total.
    const plausible = (price, known) => price >= known / 20 && price <= known * 20
    if (!plausible(input, start.input) || !plausible(output, start.output)) throw new Error("The price list has no plausible price for " + start.id)
    prices[model] = {input, output}
  }
  return prices
}

function localMonth() {
  const now = new Date(Date.now())
  return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0")
}

// Safari can have two backgrounds alive at once, so the total is read and written under a lock they share.
function changeSpending(change) {
  return navigator.locks.request("spending", async () => {
    const {spending} = await brapi.storage.local.get(["spending"])
    const changed = change(spending)
    if (changed) await brapi.storage.local.set({spending: changed})
  })
}

// Takes the amount or a promise of it. A failure is logged and never reaches the read.
async function countCost(dollars) {
  try {
    const amount = await dollars
    if (!(Number.isFinite(amount) && amount >= 0)) throw new Error("Not an amount to count: " + amount)
    const counted = changeSpending(spending => {
      const month = localMonth()
      return {month, since: spending?.since ?? Date.now(), dollars: (spending?.month == month ? spending.dollars : 0) + amount}
    }).catch(console.error)
    // Storage that does not answer must not hold back audio that is paid for; the count goes on by itself.
    let timer
    await Promise.race([counted, new Promise(resolve => timer = setTimeout(resolve, 2000))])
    clearTimeout(timer)
  }
  catch (err) {
    console.error(err)
  }
}

async function startSpending() {
  try {
    await changeSpending(spending => spending ? null : {month: localMonth(), since: Date.now(), dollars: 0})
  }
  catch (err) {
    console.error(err)
  }
}

async function getSpending() {
  currentGeminiPrices()
  const {spending} = await brapi.storage.local.get(["spending"])
  return {dollars: spending?.month == localMonth() ? spending.dollars : 0, since: spending?.since}
}
