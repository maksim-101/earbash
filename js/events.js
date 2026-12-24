
// Done at every load: Safari can skip the install event.
installContentScripts()
installContextMenus()

brapi.runtime.onInstalled.addListener(function() {
  // Earlier builds kept the reader fonts fetched from Google in this cache.
  if (self.caches) caches.delete("reader-fonts").catch(console.error)
})

/**
 * IPC handlers
 */
var handlers = {
  ensureOffscreen: makeOffscreenManager(brapi, self.clients),
  playText: playText,
  playTab: playTab,
  playLocalPage,
  reloadAndPlayTab: reloadAndPlayTab,
  stop: stop,
  pause: pause,
  resume: resume,
  getPlaybackState: getPlaybackState,
  forward: forward,
  rewind: rewind,
  seek: seek,
  activateReader,
  measureTab,
  openPopupWindow,
  openSettings,
  getReaderFonts,
  relayToContentScript,
  playRefused,
  // Static: a background Safari restarted must still accept the check-in of a player it placed before.
  playerCheckIn,
  // Every other context's log entries are written here, marked with the context that sent them.
  logRequest: answerLogRequest,
  getSpeechVoice: async (voiceName, lang) => ({voice: await getSpeechVoice(voiceName, lang)}),
  fetchAudio: answerFetchAudio,
  getSpending,
  countKeyTest,
}

registerMessageListener("serviceWorker", handlers)

// At every load, so the month's figure says since when it counts even before the first read.
startSpending()

function answerLogRequest(entry) {
  return writeRequestLog({...entry, t: Number.isFinite(entry.t) ? entry.t : Date.now(), context: senderContext(this.sender)})
}

// Only the popup tests keys, so no page can add to the month's figure.
function countKeyTest(provider, use) {
  if (senderContext(this.sender) != "popup") throw new Error("Only the popup reports a key test")
  return countCost(keyTestCost(provider, use))
}

// A sender outside Earbash's own pages is a script on a web page, whatever its entry claims.
function senderContext(sender) {
  const url = (sender && sender.url) || ""
  if (!url.startsWith(brapi.runtime.getURL(""))) return "content"
  const pages = {"/player.html": "player", "/popup.html": "popup", "/js/debug.html": "debug", "/local.html": "local", "/offscreen.html": "offscreen"}
  return pages[new URL(url).pathname] || "extension"
}


/**
 * Installers
 */
async function installContentScripts() {
  const scripts = [
    {
      matches: ["https://docs.google.com/document/*"],
      id: "google-docs",
      js: ["js/page/google-doc.js"],
      runAt: "document_start",
      world: "MAIN"
    },
  ]
  const registeredIds = await brapi.scripting.getRegisteredContentScripts({ids: scripts.map(x => x.id)})
    .then(scripts => scripts.map(x => x.id))
    .catch(err => {
      console.error(err)
      return []
    })
  if (registeredIds.length) {
    console.info("Already registered content scripts", registeredIds)
  }
  const scriptsToRegister = scripts.filter(script => !registeredIds.includes(script.id))
  for (const script of scriptsToRegister) {
    await brapi.scripting.registerContentScripts([script])
      .then(() => console.info("Successfully registered content script", script.id))
      .catch(err => console.error("Failed to register content script", script.id, err))
  }
}

function installContextMenus() {
  if (brapi.contextMenus)
  brapi.contextMenus.removeAll(function() {
    brapi.contextMenus.create({
      id: "read-selection",
      title: brapi.i18n.getMessage("context_read_selection"),
      contexts: ["selection"]
    },
    function() {
      if (brapi.runtime.lastError) console.error(brapi.runtime.lastError)
      else console.info("Installed context menus")
    })
  })
}


/**
 * Context menu handlers
 */
if (brapi.contextMenus)
brapi.contextMenus.onClicked.addListener(function(info, tab) {
  if (info.menuItemId == "read-selection")
    Promise.resolve()
      .then(function() {
        if (tab && tab.id != -1) return detectTabLanguage(tab.id)
        else return undefined
      })
      .then(function(lang) {
        return playText(info.selectionText, {lang: lang})
      })
      .catch(handleHeadlessError)
})


/**
 * Shortcut keys handlers
 */
if (brapi.commands)
brapi.commands.onCommand.addListener(function(command) {
  if (command == "play" || command == "pause") {
    getPlaybackState()
      .then(function(stateInfo) {
        // A read paused for long behind another tab may give no answer; the page in front is not to be read in its place.
        if (stateInfo.noAnswer) return logRequest({engine: "player", text: "shortcut " + command + " ignored, the player gave no answer"})
        switch (stateInfo.state) {
          case "PLAYING": return command == "pause" ? pause() : stop()
          case "PAUSED": return resume()
          case "STOPPED":
          case "BLOCKED": return playTab()
        }
      })
      .catch(handleHeadlessError)
  }
  else if (command == "stop") {
    stop()
      .catch(handleHeadlessError)
  }
  else if (command == "forward") {
    forward()
      .catch(handleHeadlessError)
  }
  else if (command == "rewind") {
    rewind()
      .catch(handleHeadlessError)
  }
})



/**
 * METHODS
 */
var currentTask = {
  task: null,
  isActive() {
    return this.task && this.task.isActive
  },
  begin(onCancel) {
    if (this.task) this.task.cancel()
    return this.task = {
      isActive: true,
      cancel() {
        if (!this.isActive) return
        this.isActive = false
        if (onCancel) onCancel()
      },
      check() {
        if (!this.isActive) throw Object.assign(new Error("Canceled"), {name: "CancellationException"})
      },
      end() {
        this.check()
        this.isActive = false
      }
    }
  },
  cancel() {
    if (this.task) {
      this.task.cancel()
      this.task = null
    }
  }
}

async function playText(text, opts) {
  const tab = await getActiveTab()
  // A start like playTab's: a newer start or a Stop cancels it, and an old frame's refusal leaves it alone.
  const task = currentTask.begin()
  try {
    await unlockPageAudio(tab)
    // A newer start may have come meanwhile, and the stored tab is then its own.
    task.check()
    await brapi.storage.local.set({selectionTabId: tab ? tab.id : null})
    await brapi.storage.local.remove("playingTabId")
    await preparePlayer(tab, task)
  }
  finally {
    task.end()
  }
  logPlayerTabs().catch(console.error)
  await sendToPlayer({method: "playText", args: [text, opts]})
}

async function playTab(tabId) {
  const tab = tabId ? await getTab(tabId) : await getActiveTab()
  if (!tab) throw new Error(JSON.stringify({code: "error_page_unreadable"}))
  if (isLocalTab(tab)) return startLocalPlay(tab)

  // Join repeated starts until preparation is canceled or playback reaches the player.
  let pending = pendingPlayTabs.get(tab.id)
  if (!pending) {
    const release = () => {
      if (pendingPlayTabs.get(tab.id) === pending) pendingPlayTabs.delete(tab.id)
    }
    pending = startPlayTab(tab, release).finally(release)
    pendingPlayTabs.set(tab.id, pending)
  }
  return pending
}

const pendingPlayTabs = new Map()

async function startPlayTab(tab, release) {
  const task = currentTask.begin(release)
  // Browser operations may finish after cancellation. Never continue the startup
  // or touch the player on behalf of a canceled request.
  async function checked(promise) {
    const result = await promise
    task.check()
    return result
  }
  let readerUnavailable = false
  try {
    await checked(unlockPageAudio(tab))
    const handler = contentHandlers.find(h => h.match(tab.url || "", tab.title))
    if (handler.validate) await checked(handler.validate(tab))
    if (handler.getSourceUri) {
      await checked(brapi.storage.local.set({"sourceUri": handler.getSourceUri(tab)}))
    }
    else {
      const frameId = handler.getFrameId && await checked(getAllFrames(tab.id).then(frames => handler.getFrameId(frames)))
      await checked(loadPageScripts(tab, frameId, handler.extraScripts, () => task.check()))
      await checked(brapi.storage.local.set({"sourceUri": "contentscript:" + tab.id + (frameId ? ":" + frameId : "")}))
    }

    if (await checked(isReaderMode())) {
      await checked(showReader(tab).catch(err => {
        console.warn("Cannot show reader", err)
        logRequest({engine: "play", text: "reader failed: " + err.message})
        readerUnavailable = true
      }))
    }

    // Stop the old audio without canceling this startup task, as public stop() does.
    await checked(preparePlayer(tab, task))
    // The reader must not attribute the previous player's speech to this tab.
    await checked(brapi.storage.local.set({playingTabId: tab.id}))
  }
  finally {
    task.end()
  }
  // No async gap between releasing startup and handing cancellation to the player.
  release()
  logPlayerTabs().catch(console.error)
  await sendToPlayer({method: "playTab"})
  if (readerUnavailable) await openPopupWindow(tab.id)
}

// Started by local.html once it holds the file's copy; the popup logged the play at the click.
async function playLocalPage() {
  const {tab, url} = this.sender
  if (!tab || !url || !url.startsWith(brapi.runtime.getURL("local.html"))) throw new Error("Only Earbash's local page starts a local read")
  return startLocalPlay(tab)
}

// Earbash's own pages keep their address visible to it, unlike a local file's tab.
function isLocalTab(tab) {
  return /^(safari-web-extension|chrome-extension):\/\/[^/]+\/local\.html([?#]|$)/.test(tab.url || "")
}

// A local read, a replay included, reads the copy local.html holds and never asks Safari again.
async function startLocalPlay(tab) {
  const task = currentTask.begin()
  try {
    await brapi.storage.local.set({sourceUri: "localpage:" + tab.id})
    await preparePlayer(tab, task)
    await brapi.storage.local.set({playingTabId: tab.id})
  }
  finally {
    task.end()
  }
  logPlayerTabs().catch(console.error)
  await sendToPlayer({method: "playTab"})
}

async function reloadAndPlayTab(tabId) {
  const tab = tabId ? await getTab(tabId) : await getActiveTab()

  const task = currentTask.begin()
  try {
    const tabLoadComplete = new Promise(fulfill => {
      function listener(changeTabId, changeInfo) {
        if (changeTabId == tab.id && changeInfo.status == "complete") {
          brapi.tabs.onUpdated.removeListener(listener)
          fulfill()
        }
      }
      brapi.tabs.onUpdated.addListener(listener)
    })
    await brapi.tabs.reload(tab.id)
    await tabLoadComplete
  }
  finally {
    task.end()
  }

  await playTab(tab.id)
}

// Measurements under way, by tab.
const measurements = new Map()

// What Play would read in the tab, for the popup to price, or null. A popup opened again shares the measurement under
// way, so that they do not queue up in a long page; one the page never answers is given up after 20 s.
function measureTab(tabId) {
  if (senderContext(this.sender) != "popup") throw new Error("Only the popup asks for a measurement")
  if (!measurements.has(tabId)) {
    measurements.set(tabId, withinOrElse(measurePage(tabId), null, 20000, false).finally(() => measurements.delete(tabId)))
  }
  return measurements.get(tabId)
}

// Begins no start and stores nothing, and runs nothing in a page that is being read or that another reader than the
// general one would read.
async function measurePage(tabId) {
  const measurable = async () => {
    const tab = await getTab(tabId)
    return tab && tab.url && isOrdinaryArticle(tab.url) && !await isBeingRead(tab.id) ? tab : null
  }
  try {
    if (!await measurable()) return null
    // Waited for before the loading, which a Play pressed meanwhile would otherwise wait on.
    if (!await waitUntilParsed(tabId)) return null
    const start = currentTask.task
    // Asked again: the wait may have outlasted the page, or a start may have come.
    const tab = await measurable()
    if (!tab) return null
    await loadPageScripts(tab, undefined, undefined, () => {
      // A Play pressed meanwhile may have stopped waiting for this loading and put the scripts in itself.
      if (currentTask.task != start) throw new Error("A start has come")
    })
    if (await isBeingRead(tab.id)) return null
    const measured = await sendToPage(tab.id, {dest: "contentScript", method: "measure"}, 0)
    if (!measured || measured.error) return null
    const {characters, lang, sample} = measured
    const language = chooseLanguage(lang, await detectLanguageOf(sample, lang) || "")
    // The tab may have gone to another page meanwhile; another place on the same page is the same text.
    const pageOf = ({url}) => url.split("#")[0]
    return pageOf(await getTab(tabId)) == pageOf(tab) ? {characters, lang: language} : null
  }
  catch (err) {
    return null
  }
}

// Asks the player directly: sendToPlayer and getPlaybackState forget a lost player or hand its read over.
async function isBeingRead(tabId) {
  if (pendingPlayTabs.has(tabId)) return true
  // A selection read has no playingTabId, which stands for a tab the reader follows.
  const {playingTabId, selectionTabId} = await brapi.storage.local.get(["playingTabId", "selectionTabId"])
  if ((playingTabId ?? selectionTabId) != tabId) return false
  if (currentTask.isActive()) return true
  const player = await getActivePlayer()
  if (!player) return false
  const message = {dest: "player", playerId: player.id, method: "getPlaybackState"}
  const answer = await withinOrElse(deliverToPlayer(player, message).catch(() => null), null, 500, false)
  if (answer) return answer.state != "STOPPED"
  // Silent: gone with its page, or there and unable to answer.
  return await playerIsThere(player) !== false
}

// Some page readers mark the page once, when they are loaded, so the page is parsed first. False where the page
// refuses, gives no answer, shows a PDF, or is still being parsed after 10 s.
async function waitUntilParsed(tabId) {
  const end = Date.now() + 10000
  while (Date.now() < end) {
    const asked = brapi.scripting.executeScript({target: {tabId}, func: () => {
      // A PDF, or a page that holds nothing else: Play refuses it, so nothing is loaded into it.
      const only = document.body && document.body.children.length == 1 && document.body.children[0]
      const isPdf = document.contentType == "application/pdf" || only && only.matches("embed[type='application/pdf']")
      return isPdf ? null : document.readyState
    }})
    const answer = await withinOrElse(asked, null, end - Date.now(), false)
    const state = answer && answer[0] && answer[0].result
    if (typeof state != "string") return false
    if (state != "loading") return true
    await waitMillis(100)
  }
  return false
}

// Logged so a Stop that seems to do nothing shows whether it reached the background and a player.
function stop() {
  currentTask.cancel()
  frameRead = null
  return sendToPlayer({method: "stop"}).then(
    result => { logRequest({engine: "player", text: result === undefined ? "stop got no answer" : "stop delivered"}); return result },
    err => { logRequest({engine: "player", text: "stop failed: " + err.message}); throw err })
}

function pause() {
  // A frame lost after a pause is not taken over. A new object also drops a state answer that was on its way during the pause.
  if (frameRead) frameRead = {...frameRead, last: null}
  return sendToPlayer({method: "pause"})
}

function resume() {
  return sendToPlayer({method: "resume"})
}

async function getPlaybackState() {
  if (currentTask.isActive()) return {state: "LOADING"}
  const player = await getActivePlayer()
  const read = frameRead
  let state
  try {
    state = await sendToPlayer({method: "getPlaybackState"})
  }
  catch (err) {
    // An error the player reports is not a lost frame.
    if (!err.unreachable) return {state: "STOPPED"}
    state = null
  }
  if (state) {
    if (frameRead === read) noteFrameRead(player, state)
    if (state.state == "STOPPED") markReading(player, false)
    return state
  }
  // In the Search browser a lost player was reported above, so this one is there and silent. A stop during the wait
  // must not free the shortcut that asked, so the player as it was at the question counts too.
  if (inSearchBrowser && state === undefined) return {state: "STOPPED", noAnswer: [player, activePlayer].some(p => p && p.reading)}
  try {
    if (await handOverLostFrame(player)) return {state: "LOADING"}
  }
  catch (err) {
    if (err.name != "CancellationException") logRequest({engine: "player", text: "handover to the player tab failed: " + err.message})
  }
  // Another poll's handover, or a new start, may be under way.
  return currentTask.isActive() ? {state: "LOADING"} : {state: "STOPPED"}
}

function forward() {
  return sendToPlayer({method: "forward"})
}

function rewind() {
  return sendToPlayer({method: "rewind"})
}

function seek(n) {
  // Measured like a start (engine=play): a seek's first sound is timed from here.
  logRequest({engine: "seek", text: "background " + n})
  return sendToPlayer({method: "seek", args: [n]})
}



function handleHeadlessError(err) {
  console.error(err)
  //TODO: let user knows somehow
}

// Which of the two groups of page scripts the page has: the helpers with content.js, and a reader for the page.
async function pageScriptsLoaded(tab, frameId) {
  const items = await brapi.scripting.executeScript({
    target: {
      tabId: tab.id,
      frameIds: frameId ? [frameId] : undefined,
    },
    func: function() {
      // An element of the page can stand under any name, but never as a function. Looking into one that is a frame of
      // another site throws.
      let reader = false
      try { reader = typeof readAloudDoc == "object" && !!readAloudDoc && typeof readAloudDoc.getTexts == "function" } catch (err) {}
      return {helpers: typeof registerMessageListener == "function", reader}
    }
  }).catch(async err => {
    logRequest({engine: "play", text: "page access refused" + (tab && tab.url ? "" : " (address hidden)") + ": " + err.message})
    throw await pageAccessError(tab, err)
  })
  // The first touch of the page. Where Safari keeps the extension out (its own pages), the call returns no answer instead of failing.
  if (!items || !items[0] || !items[0].result || typeof items[0].result.helpers != "boolean") {
    logRequest({engine: "play", text: "page access refused: " + JSON.stringify(items)})
    throw await pageAccessError(tab)
  }
  return items[0].result
}

// The message names the setting that lets the extension in: Safari's website access, or in Chromium (which has an
// offscreen document) the extension's site access, or its file-URL switch for a local file. With that switch off,
// Chromium hides a file tab's address, so a hidden address refused for missing host access counts as a file.
async function pageAccessError(tab, err) {
  let code = "error_page_access"
  // The Search browser has neither setting: it keeps its own pages and local files from every extension.
  if (inSearchBrowser) code = "error_page_access_search"
  else if (brapi.offscreen) {
    const fileAccess = brapi.extension && brapi.extension.isAllowedFileSchemeAccess
    const url = tab && tab.url || ""
    const maybeFile = /^file:/.test(url) || !url && /request permission/.test(err && err.message || "")
    code = maybeFile && fileAccess && !await fileAccess() ? "error_file_access" : "error_page_access_chromium"
  }
  return new Error(JSON.stringify({code}))
}

async function injectContentScript(tab, frameId, extraScripts, loaded = {}) {
  if (!loaded.helpers) await brapi.scripting.executeScript({
    target: {
      tabId: tab.id,
      frameIds: frameId ? [frameId] : undefined,
    },
    files: [
      "js/rxjs.umd.min.js",
      "js/jquery-3.7.1.min.js",
      "js/defaults.js",
      "js/messaging.js",
      "js/content.js",
    ]
  })
  if (loaded.reader) return
  // Without a frameId, Safari may take the answer of another frame (a consent iframe) as undefined.
  const files = extraScripts || await sendToPage(tab.id, {dest: "contentScript", method: "getRequireJs"}, frameId || 0)
  if (files && files.error) throw new Error(files.error.message)
  if (!files) {
    logRequest({engine: "play", text: "page access refused: no answer from the page script"})
    throw await pageAccessError(tab)
  }
  await brapi.scripting.executeScript({
    target: {
      tabId: tab.id,
      frameIds: frameId ? [frameId] : undefined,
    },
    files: files
  })
  console.info("Content handler", files)
}

// Loadings under way, by tab and frame: js/defaults.js throws when a page gets it twice.
const pendingLoadings = new Map()

// stillWanted throws when the caller's start was canceled, so that nothing more goes into the page.
async function loadPageScripts(tab, frameId, extraScripts, stillWanted) {
  const key = tab.id + ":" + (frameId || 0)
  // Another loading is only waited for: it may have failed, hang, or belong to a page since left, so the page is asked again.
  while (pendingLoadings.has(key)) {
    const other = pendingLoadings.get(key)
    if (await withinOrElse(other, false, 3000, false) === false && pendingLoadings.get(key) === other) pendingLoadings.delete(key)
  }
  const loading = (async () => {
    const loaded = await pageScriptsLoaded(tab, frameId)
    if (stillWanted) stillWanted()
    await injectContentScript(tab, frameId, extraScripts, loaded)
  })()
  const done = loading.catch(() => {}).then(() => { if (pendingLoadings.get(key) === done) pendingLoadings.delete(key) })
  pendingLoadings.set(key, done)
  return loading
}

async function relayToContentScript(tabId, message, frameId, token) {
  const sender = this.sender
  const player = await getActivePlayer()
  const fromPlayerPage = !!sender.url && sender.url.startsWith(brapi.runtime.getURL("player.html"))
  if (!player || !player.frame || !fromPlayerPage || token !== player.id || !sender.tab || sender.tab.id !== player.tabId
    || tabId !== player.tabId || message.dest != "contentScript") {
    throw new Error("Only the player relays to a content script")
  }
  return {result: await sendToPage(tabId, message, frameId)}
}

// Safari lets the player frame play only in a page that has played sound since the click on Play.
// The audio stays in the extension's script world, out of the page's DOM.
async function unlockPageAudio(tab) {
  if (brapi.offscreen && !inSearchBrowser || !tab) return
  // A test switch on the Debug page, which every build has: it forces Safari's refusal for tests and holds until the
  // time it stores, an hour after it was ticked, so it cannot stay on by accident.
  const {debugSkipPageUnlock} = await brapi.storage.local.get(["debugSkipPageUnlock"])
  if (typeof debugSkipPageUnlock == "number" && debugSkipPageUnlock > Date.now()) {
    return logRequest({engine: "audio-step", text: "page unlock skipped (debug)"})
  }
  return brapi.scripting.executeScript({target: {tabId: tab.id}, func: playSilence})
    .then(results => logRequest({engine: "audio-step", text: "page unlock: " + (results && results[0] && results[0].result)}),
      err => logRequest({engine: "audio-step", text: "page unlock failed: " + err.message}))
}

function playSilence() {
  const brapi = (typeof chrome != 'undefined') ? chrome : browser
  return new Audio(brapi.runtime.getURL("sound/silence.mp3")).play().then(() => "played", err => err.name)
}

let pendingPlayerInjection
let pendingPlayer = null
// Earbash's own tabs that hold a local file's copy: no script can be injected there, so the page places,
// counts and removes its player frame itself. Decided from the tab, since Safari unloads the background during a pause.
async function isLocalPage(tabId) {
  return isLocalTab(await getTab(tabId) || {})
}
function toLocalPage(tabId, method, args) {
  return brapi.runtime.sendMessage({dest: "localPage", tabId, method, args})
}
// Kept in storage too: Safari unloads the background during a pause, and the player keeps running.
let activePlayer
async function getActivePlayer() {
  if (activePlayer === undefined) activePlayer = (await brapi.storage.local.get(["activePlayer"])).activePlayer || null
  return activePlayer
}

function setActivePlayer(player) {
  activePlayer = player
  return brapi.storage.local.set({activePlayer: player})
}

// Whether a read is open in the player, for the time it gives no answer. Stored with it, since the background may be
// unloaded during a pause. An answer asked for before a new start holds an older object and changes nothing.
function markReading(player, reading) {
  if (inSearchBrowser && player && activePlayer === player && !!player.reading != reading) setActivePlayer({...player, reading})
}

// The player tab that takes over where the frame cannot read. It stays for the session, apart from the active player.
let fallbackPlayer
async function getFallbackPlayer() {
  if (fallbackPlayer === undefined) fallbackPlayer = (await brapi.storage.local.get(["fallbackPlayer"])).fallbackPlayer || null
  return fallbackPlayer
}

function setFallbackPlayer(player) {
  fallbackPlayer = player
  return brapi.storage.local.set({fallbackPlayer: player})
}
const PLAYER_CHECK_IN_TIMEOUT_MS = 3000
const acceptedPlayerIds = new Set()

function injectPlayer(tab) {
  // A canceled start in the same tab may still be creating its player. Reuse that work
  // instead of replacing its pending check-in or creating another player.
  if (!pendingPlayerInjection) trackPlacement(tab && tab.id, createPlayer(tab))
  return pendingPlayerInjection.promise
}

function trackPlacement(tabId, promise) {
  const placement = {tabId, promise: promise.finally(() => {
    if (pendingPlayerInjection === placement) pendingPlayerInjection = null
  })}
  pendingPlayerInjection = placement
  return placement.promise
}

// A frame player is reused for its own tab and removed when another tab starts; a tab player serves every start.
async function preparePlayer(tab, task) {
  const tabId = tab && tab.id
  // A player still being placed for another tab, or for a refused play, is let finish and then judged like any other;
  // one may start while this start awaits the old player's stop, so the check repeats until none is pending.
  // A start a newer one canceled stops at once, before it touches the newer start's player.
  for (;;) {
    const placing = pendingPlayerInjection
    if (placing && placing.tabId !== tabId) await placing.promise.catch(() => {})
    task.check()
    const old = await getActivePlayer()
    if (old) {
      // The frame of a page its tab has moved away from took the stop and never answered.
      const stopped = await withinOrElse(sendToPlayer({method: "stop"}).then(res => res == true, err => false), false)
      task.check()
      // The fallback tab is stopped and kept; the next start tries the frame first.
      if (stopped && !old.fallback && (!old.frame || old.tabId == tabId)) return
      if (old.frame) await withinOrElse(removePlayerFrames(old.tabId))
      task.check()
      await setActivePlayer(null)
    }
    task.check()
    if (!pendingPlayerInjection || pendingPlayerInjection.tabId === tabId) return injectPlayer(tab)
  }
}

// A player gets 2 s to answer; then the caller goes on without it.
function withinOrElse(promise, fallback, ms = 2000, logged = true) {
  let timer
  return Promise.race([promise, new Promise(resolve => timer = setTimeout(() => {
    if (logged) logRequest({engine: "player", text: "player gave no answer within " + ms + " ms"})
    resolve(fallback)
  }, ms))]).finally(() => clearTimeout(timer))
}

async function createPlayer(tab) {
  let sender
  // The player runs in the page wherever there is one: in Safari a tab would need its own click to play, and where an
  // offscreen document plays the audio, the frame needs no tab at all.
  if (tab) {
    try {
      if (tab.incognito) {
        //https://developer.chrome.com/docs/extensions/mv3/manifest/incognito/
        throw new Error("Incognito tab")
      }
      sender = await placePlayerFrame(tab)
    }
    catch (err) {
      console.warn("Cannot embed player", err)
      logRequest({engine: "player", text: "frame player failed (" + err.message + "), using the player tab"})
      await removePlayerFrames(tab.id)
      sender = await placeFallbackPlayer()
    }
  }
  else {
    sender = await placeTabPlayer(false)
  }
  if (sender) logRequest({engine: "player", text: "check-in from tab " + (sender.tab && sender.tab.id) + " frame " + sender.frameId
    + " " + (sender.url ? new URL(sender.url).pathname + new URL(sender.url).search : sender.url)})
}

function newPendingPlayer() {
  const pending = {id: crypto.randomUUID()}
  pending.promise = new Promise((resolve, reject) => Object.assign(pending, {resolve, reject}))
  pending.promise.catch(() => {})
  pendingPlayer = pending
  return pending
}

async function placePlayerFrame(tab) {
  const pending = newPendingPlayer()
  pending.frame = true
  pending.tabReady = Promise.resolve(tab.id)
  let timer
  try {
    // A stale frame (the background restarted, the page kept it) would make two.
    await removePlayerFrames(tab.id)
    if (isLocalTab(tab)) await toLocalPage(tab.id, "createPlayerFrame", [pending.id])
    else await brapi.scripting.executeScript({
      target: {tabId: tab.id},
      func: createPlayerFrame,
      args: [pending.id],
    })
    return await Promise.race([
      pending.promise,
      new Promise((resolve, reject) => timer = setTimeout(() => reject(new Error("no check-in within " + PLAYER_CHECK_IN_TIMEOUT_MS + " ms")), PLAYER_CHECK_IN_TIMEOUT_MS)),
    ])
  }
  finally {
    clearTimeout(timer)
    if (pendingPlayer === pending) pendingPlayer = null
  }
}

// A tab that never checks in (closed before it loaded) must not hold up every later start.
const PLAYER_TAB_CHECK_IN_TIMEOUT_MS = 10000

async function placeTabPlayer(fallback) {
  const pending = newPendingPlayer()
  pending.fallback = fallback
  await placePlayerTab(pending)
  let timer
  try {
    return await Promise.race([
      pending.promise,
      new Promise((resolve, reject) => timer = setTimeout(() => reject(new Error("no check-in from the player tab within " + PLAYER_TAB_CHECK_IN_TIMEOUT_MS + " ms")), PLAYER_TAB_CHECK_IN_TIMEOUT_MS)),
    ])
  }
  catch (err) {
    logRequest({engine: "player", text: err.message})
    if (pendingPlayer === pending) pendingPlayer = null
    brapi.tabs.remove(await pending.tabReady).catch(() => {})
    throw err
  }
  finally {
    clearTimeout(timer)
  }
}

// The tab that was opened for an earlier fallback serves again while it answers; otherwise a new one is opened.
async function placeFallbackPlayer() {
  const known = await getFallbackPlayer()
  const answer = known && brapi.runtime.sendMessage({dest: "player", playerId: known.id, method: "getPlaybackState"}).then(res => !!res && !res.error, () => false)
  // The Search browser never answers a message to a tab that was closed.
  if (known && await (inSearchBrowser ? withinOrElse(answer, false) : answer)) {
    logRequest({engine: "player", text: "fallback tab " + known.tabId + " reused"})
    await setActivePlayer({id: known.id, tabId: known.tabId, frame: false, fallback: true})
    return null
  }
  return placeTabPlayer(true)
}

async function placePlayerTab(pending) {
  pending.frame = false
  let known
  pending.tabReady = new Promise(f => known = f)
  // Where the player cannot be an offscreen document, its tab is the player for the session: no autoclose.
  const tab = await createPlayerTab(pending.id, !!pending.fallback && (!brapi.offscreen || inSearchBrowser))
  known(tab.id)
}

// A frame player reports its refused play; the read goes on in the fallback tab from the chunk that was refused.
async function playRefused(id, restart) {
  const player = await getActivePlayer()
  const sender = this.sender
  if (!player || !player.frame || player.id !== id || !sender.tab || sender.tab.id !== player.tabId) {
    throw new Error("Only the active frame player reports a refused play")
  }
  if (!restart || !["playTab", "playText"].includes(restart.method)) throw new Error("Unknown restart")
  logRequest({engine: "player", text: "play refused in the frame at chunk " + (restart.resume && restart.resume.chunk) + ", going on in the player tab"})
  // A start under way wins over the old frame's refusal. A Stop or a new Play during the handover
  // cancels the restart; a new Play waits for the tab to be placed.
  if (currentTask.isActive()) throw new Error("A new start is under way")
  const task = currentTask.begin()
  try {
    await trackPlacement(null, (async () => {
      await removePlayerFrames(player.tabId)
      await setActivePlayer(null)
      await placeFallbackPlayer()
    })())
  }
  finally {
    task.end()
  }
  await sendToPlayer({method: restart.method, args: [...restart.args, restart.resume]})
}

// Accepts the player this background placed, once: its id, its tab, and (for a frame) no second player frame in that tab.
// Commands then go to the token the player sent, so a copy of the frame made from its URL after the check-in answers
// none of them. A copy that checks in first, hidden from the frame count, is still this extension's own player page.
async function playerCheckIn(id, token) {
  const sender = this.sender
  const pending = pendingPlayer
  const refuse = why => logRequest({engine: "player", text: "check-in ignored: " + why})
  if (!pending || id !== pending.id) return refuse("unknown id")
  if (typeof token != "string" || !token) return refuse("no token")
  if (acceptedPlayerIds.has(id)) return refuse("id already accepted")
  const tabId = await pending.tabReady
  if (!sender.tab || sender.tab.id !== tabId) return refuse("wrong tab " + (sender.tab && sender.tab.id))
  if (pending.frame) {
    const frames = await playerFrameCount(tabId).catch(err => { refuse("cannot list frames: " + err.message); return -1 })
    if (frames != 1) {
      if (pendingPlayer === pending) pendingPlayer = null
      if (frames >= 0) refuse(frames + " player frames in tab " + tabId)
      return pending.reject(new Error(frames < 0 ? "Cannot count the player frames" : "Player frames in the page: " + frames))
    }
  }
  if (pendingPlayer !== pending || acceptedPlayerIds.has(id)) return refuse("id already accepted")
  acceptedPlayerIds.add(id)
  pendingPlayer = null
  await setActivePlayer({id: token, tabId, frame: pending.frame, ...(pending.frame && {frameId: sender.frameId, placedAs: id}), ...(pending.fallback && {fallback: true})})
  if (pending.fallback) await setFallbackPlayer({id: token, tabId})
  pending.resolve(sender)
}

async function playerFrameCount(tabId) {
  if (await isLocalPage(tabId)) return toLocalPage(tabId, "countPlayerFrames")
  const playerUrl = brapi.runtime.getURL("player.html")
  const results = await brapi.scripting.executeScript({target: {tabId, allFrames: true}, func: countPlayerFrames, args: [playerUrl]})
  const count = (results || []).reduce((sum, r) => sum + (typeof r.result == "number" ? r.result : 0), 0)
  if (count != 1) logRequest({engine: "player", text: "player frames counted: " + JSON.stringify((results || []).map(r => [r.frameId, r.result]))})
  return count
}

// Safari shows an extension frame's src to the page as webkit-masked-url://hidden/ but runs this script inside
// the player frame itself; Chromium does the opposite. Each frame counts itself and the unmasked frames it holds.
function countPlayerFrames(playerUrl) {
  return (location.href.startsWith(playerUrl) ? 1 : 0)
    + Array.from(document.querySelectorAll("iframe")).filter(frame => frame.src.startsWith(playerUrl)).length
}

// Whether the player is still where it was placed: false when it is gone, undefined when the page gives no answer.
// Only the main frame is asked, for the mark the frame got in the extension's own script world, which the page cannot see.
async function playerIsThere(player) {
  if (!player.frame) {
    return brapi.tabs.get(player.tabId).then(tab => !!tab.url && tab.url.startsWith(brapi.runtime.getURL("player.html")), () => false)
  }
  return withinOrElse(brapi.scripting.executeScript({target: {tabId: player.tabId}, func: holdsPlayerFrame, args: [player.placedAs]})
    .then(results => !!(results && results[0] && results[0].result === true), () => false), undefined)
}

function holdsPlayerFrame(id) {
  return Array.isArray(window.readAloudPlayerFrames) && window.readAloudPlayerFrames.some(frame => frame.readAloudId === id && frame.isConnected)
}

async function removePlayerFrames(tabId) {
  if (await isLocalPage(tabId)) {
    return toLocalPage(tabId, "removePlayerFrames").catch(err => logRequest({engine: "player", text: "frame removal failed: " + err.message}))
  }
  await brapi.scripting.executeScript({
    target: {tabId},
    func: removePlayerFramesHere,
    args: [brapi.runtime.getURL("player.html")],
  }).catch(err => logRequest({engine: "player", text: "frame removal failed: " + err.message}))
}

// The document that placed a frame still holds this list in the extension's script world; a reloaded one does not.
function pageKeepsPlayerFrames() {
  return Array.isArray(window.readAloudPlayerFrames)
}

// The frames this extension placed are kept in its own script world, which the page cannot see; Safari masks their src.
function removePlayerFramesHere(playerUrl) {
  for (const frame of window.readAloudPlayerFrames || []) {
    window.removeEventListener("message", frame.readAloudListener)
    frame.remove()
  }
  window.readAloudPlayerFrames = []
  for (const frame of document.querySelectorAll("iframe")) {
    if (frame.src.startsWith(playerUrl)) frame.remove()
  }
}

async function logPlayerTabs() {
  const tabs = await brapi.tabs.query({})
  const playerUrl = brapi.runtime.getURL("player.html")
  logRequest({engine: "player", text: "player tabs=" + tabs.filter(t => t.url && t.url.startsWith(playerUrl)).length
    + " (" + tabs.filter(t => !t.url).length + " of " + tabs.length + " tabs show no url)"})
}

function createPlayerFrame(id) {
  const brapi = (typeof chrome != 'undefined') ? chrome : (typeof browser != 'undefined' ? browser : {})
  const frame = document.createElement("iframe")
  frame.src = brapi.runtime.getURL("player.html") + "?id=" + id
  frame.readAloudId = id
  const hidden = "position:absolute;width:0;height:0;border-width:0"
  frame.style.cssText = hidden
  // While Safari waits for a click, the frame shows its Start sound button over the reader's slot for it, or as a pill
  // at the bottom without the reader. It sits in the top layer so the reader's own popover does not cover it.
  frame.readAloudPlace = restack => {
    if (!frame.readAloudBlocked) {
      if (frame.popover) {
        try { frame.hidePopover() } catch (err) {}
        frame.removeAttribute("popover")
      }
      frame.style.cssText = hidden
      return
    }
    const slot = typeof window.readAloudStartSlot == "function" && window.readAloudStartSlot()
    const r = slot || {left: innerWidth / 2 - 80, top: innerHeight - 110, width: 160, height: 44}
    frame.style.cssText = "position:fixed;inset:auto;margin:0;padding:0;border:0;overflow:hidden;background:transparent;"
      + "border-radius:999px;z-index:2147483647;color-scheme:normal;"
      + `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`
    try {
      if (!frame.popover) frame.popover = "manual"
      if (restack && frame.matches(":popover-open")) frame.hidePopover()
      if (!frame.matches(":popover-open")) frame.showPopover()
    }
    catch (err) {}
  }
  frame.readAloudListener = event => {
    if (event.source !== frame.contentWindow || !event.data || typeof event.data.readAloudPlayerBlocked != "boolean") return
    frame.readAloudBlocked = event.data.readAloudPlayerBlocked
    frame.readAloudPlace(true)
  }
  window.addEventListener("message", frame.readAloudListener)
  document.documentElement.appendChild(frame)
  ;(window.readAloudPlayerFrames = window.readAloudPlayerFrames || []).push(frame)
}

async function createPlayerTab(id, stay) {
  const tab = await brapi.tabs.create({
    url: "player.html?" + (stay ? "" : "autoclose&") + "id=" + id,
    index: 0,
    active: false,
  })
  await brapi.tabs.update(tab.id, {pinned: true})
  return tab
}



async function sendToPlayer(message) {
  const player = await getActivePlayer()
  if (!player) throw new Error("No player")
  message.dest = "player"
  message.playerId = player.id
  if (player.frame && ["playTab", "playText"].includes(message.method)) {
    const read = frameRead = {playerId: player.id, tabId: player.tabId, restart: {method: message.method, args: message.args || []}, last: null, url: null}
    Promise.resolve(player.tabId).then(id => brapi.tabs.get(id)).then(tab => { read.url = tab && tab.url }, () => {})
  }
  else if (message.method == "stop" && frameRead && frameRead.playerId == player.id) frameRead = null
  // The Search browser reports no lost player: a message to a frame whose page was left, or to a closed tab, waits for
  // ever. Sent to all of the extension, a message can also get another page's empty answer before the frame's.
  if (["playTab", "playText"].includes(message.method)) markReading(player, true)
  else if (message.method == "stop") markReading(player, false)
  let result
  try {
    if (inSearchBrowser && await playerIsThere(player) === false) throw new Error("The player is gone")
    const sent = deliverToPlayer(player, message)
    result = await (inSearchBrowser && ["getPlaybackState", "stop"].includes(message.method) ? withinOrElse(sent, undefined, 2000, false) : sent)
  }
  catch (err) {
    logRequest({engine: "player", text: (player.frame ? "frame" : "tab") + " player unreachable on " + message.method + ": " + err.message})
    // The page removed the player's frame (or the tab closed): the next Play places a new one.
    if (activePlayer && activePlayer.id == player.id) await setActivePlayer(null)
    err.unreachable = true
    throw err
  }
  if (result === undefined && (player.frame || inSearchBrowser) && ["getPlaybackState", "stop"].includes(message.method)) logRequest({engine: "player", text: (player.frame ? "frame" : "tab") + " player gave no answer to " + message.method})
  if (result && result.error) throw result.error
  else return result
}

function deliverToPlayer(player, message) {
  return inSearchBrowser && player.frame ? brapi.tabs.sendMessage(player.tabId, message, {frameId: player.frameId}) : brapi.runtime.sendMessage(message)
}

// The read a frame player is giving, with the position its last state answer reported. A page can remove the frame
// mid-read; only the reader's state poll notices, and it hands the read to the player tab from there.
// It lives in memory: a background Safari unloaded mid-read loses it, and that read stops as before.
let frameRead = null

function noteFrameRead(player, state) {
  if (!frameRead || !player || player.id !== frameRead.playerId) return
  if (state.state == "STOPPED") frameRead = null
  else frameRead.last = {state: state.state, resume: state.resumePoint}
}

// A frame lost while it played goes on in the fallback tab from its last reported chunk, which may repeat a sentence.
// A Stop or a new Play meanwhile wins; a paused or finished read is only forgotten.
async function handOverLostFrame(player) {
  const read = frameRead
  frameRead = null
  if (!read || !player || player.id !== read.playerId || !read.last || read.last.state != "PLAYING" || !read.last.resume) return false
  if (currentTask.isActive()) return false
  // The checks run inside the task, so a Stop or a new Play meanwhile cancels the handover and other polls answer LOADING.
  const task = currentTask.begin()
  try {
    if (!await lostFrameGoesOn(read)) return false
    task.check()
    logRequest({engine: "player", text: "frame player lost at chunk " + read.last.resume.chunk + ", going on in the player tab"})
    await trackPlacement(null, (async () => {
      await removePlayerFrames(read.tabId)
      if (activePlayer && activePlayer.id == read.playerId) await setActivePlayer(null)
      task.check()
      await placeFallbackPlayer()
    })())
  }
  finally {
    task.end()
  }
  sendToPlayer({method: read.restart.method, args: [...read.restart.args, read.last.resume]})
    .catch(err => logRequest({engine: "player", text: "handover to the player tab failed: " + err.message}))
  return true
}

// A frame also goes when its tab closes, leaves the page or reloads; that ends the read.
async function lostFrameGoesOn(read) {
  const tab = await brapi.tabs.get(read.tabId).catch(() => null)
  // Safari hides the URL of a tab the extension lost access to, which counts as left; a page that rewrites its own
  // query or fragment has not left.
  const pageOf = url => { try { const u = new URL(url); return u.origin + u.pathname } catch (err) { return "" } }
  if (!tab || (read.url && pageOf(tab.url) != pageOf(read.url))) {
    logRequest({engine: "player", text: "frame player lost with its page " + (tab ? "left" : "closed") + ", the read ends"})
    return false
  }
  // A reload keeps the URL but starts a new document, which has no read to go on with.
  const kept = await brapi.scripting.executeScript({target: {tabId: read.tabId}, func: pageKeepsPlayerFrames})
    .then(results => !!(results && results[0] && results[0].result === true), () => false)
  if (!kept) logRequest({engine: "player", text: "frame player lost with its page reloaded, the read ends"})
  return kept
}
