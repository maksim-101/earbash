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
      const items = JSON.parse(await navigator.clipboard.readText())
      await brapi.storage.local.set(items)
      $("import-status").textContent = "imported: " + Object.keys(items).join(", ")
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
  $("log-cap").onchange = e => brapi.storage.local.set({requestLogCap: Math.max(1, Math.floor(Number(e.target.value)) || 500)}).then(render)
  render()
})
