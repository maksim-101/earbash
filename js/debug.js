// The import may only change what a person chooses in the popup and the reader, plus the log switches here.
// API keys, the background's own state and the one-hour test switch never come in from the clipboard.
const IMPORTABLE_SETTINGS = ["rate", "preferredVoices", "mistralExpressiveness", "geminiModels", "readerTextSize", "readerTypography",
  "readerTheme", "googleSlidesAutoFlip", "debugRequestLog", "requestLogCap"]

function importRefusals(items) {
  if (!items || typeof items != "object" || Array.isArray(items)) return ["not a plain object"]
  return Object.keys(items).filter(name => !IMPORTABLE_SETTINGS.includes(name))
}

function cleanLogCap(value) {
  return Math.max(1, Math.floor(Number(value)) || 500)
}

async function importSettings(items, status) {
  const refused = importRefusals(items)
  if (refused.length) status.textContent = "import refused: " + refused.join(", ")
  else {
    if ("requestLogCap" in items) items = {...items, requestLogCap: cleanLogCap(items.requestLogCap)}
    await brapi.storage.local.set(items)
    status.textContent = "imported: " + Object.keys(items).join(", ")
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const $ = id => document.getElementById(id)

  async function render() {
    const items = await brapi.storage.local.get(null)
    $("log-enabled").checked = !!items.debugRequestLog
    $("log-cap").value = items.requestLogCap || 500
    $("skip-unlock").checked = typeof items.debugSkipPageUnlock == "number" && items.debugSkipPageUnlock > Date.now()
    $("log").textContent = JSON.stringify(await readRequestLog(), null, 1)
    $("storage").textContent = Object.entries(items)
      .filter(([name]) => !isRequestLogKey(name))
      .map(([name, value]) => name + ": " + describe(value))
      .join("\n")
  }

  function describe(value) {
    if (value && typeof value == "object" && !Array.isArray(value)) {
      return "{" + Object.entries(value).map(([k, v]) => k + " len=" + JSON.stringify(v).length).join(", ") + "}"
    }
    return "len=" + JSON.stringify(value).length
  }

  $("import").onclick = async () => {
    try {
      await importSettings(JSON.parse(await navigator.clipboard.readText()), $("import-status"))
    }
    catch (err) {
      $("import-status").textContent = "import failed: " + err.message
    }
    render()
  }
  $("log-enabled").onchange = e => brapi.storage.local.set({debugRequestLog: e.target.checked}).then(render)
  $("log-refresh").onclick = render
  $("log-copy").onclick = async () => {
    await navigator.clipboard.writeText(JSON.stringify(await readRequestLog(), null, 1))
  }
  $("log-clear").onclick = () => clearRequestLog().then(render)
  $("skip-unlock").onchange = e => brapi.storage.local.set({debugSkipPageUnlock: e.target.checked ? Date.now() + 60 * 60 * 1000 : false}).then(render)
  $("log-cap").onchange = e => brapi.storage.local.set({requestLogCap: cleanLogCap(e.target.value)}).then(render)
  render()
})
