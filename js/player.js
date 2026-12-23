
const isEmbedded = top != self
var queryString = new URLSearchParams(location.search)
const playerId = queryString.get("id")
// The URL id is the check-in ticket a page can copy; commands are addressed to this token, which never leaves the player and the background.
const playerToken = crypto.randomUUID()
// A frame in a page takes nothing from its URL but its id.
if (isEmbedded) queryString = new URLSearchParams(playerId ? {id: playerId} : "")
var activeDoc;
var playbackError = null;
var playbackCompleted = false;

maintainPlaybackWakeLock(async () => {
  const doc = activeDoc
  return !!doc && await doc.getState() == "PLAYING" && doc == activeDoc
})


const idleSubject = new rxjs.BehaviorSubject(true)

if (queryString.has("autoclose")) {
  idleSubject.pipe(
    rxjs.switchMap(isIdle =>
      rxjs.iif(
        () => isIdle,
        rxjs.timer(5*60*1000),
        rxjs.EMPTY
      )
    )
  ).subscribe(closePlayer)
}


var messageHandlers = {
  playText: playText,
  playTab: playTab,
  stop: stop,
  pause: pause,
  resume: resume,
  getPlaybackState: getPlaybackState,
  forward: forward,
  rewind: rewind,
  seek: seek,
  close: closePlayer,
  shouldPlaySilence: shouldPlaySilence.bind({}),
}

// Commands carry the id of the player the background placed; these senders are extension pages that do not know it.
const idlessMethods = ["shouldPlaySilence", "offscreenPlaybackEvent"]
function addressedToThisPlayer(request) {
  return request.playerId ? request.playerId === playerToken : idlessMethods.includes(request.method)
}

registerMessageListener("player", messageHandlers, addressedToThisPlayer)

if (queryString.has("opener")) {
  brapi.runtime.sendMessage({dest: queryString.get("opener"), method: "playerCheckIn"})
    .catch(console.error)
} else {
  bgPageInvoke("playerCheckIn", [playerId, playerToken])
    .catch(console.error)
}

// The Search browser keeps a page that was left for the Back button, with this frame in it; the read would go on there.
if (isEmbedded && inSearchBrowser) window.addEventListener("pagehide", stop)

document.addEventListener("DOMContentLoaded", initialize)



async function initialize() {
  if (!queryString.has("autoclose")) $(".intro [data-i18n=player_tab_explanation]").attr("data-i18n", "player_tab_explanation_session")
  setI18nText()
  $("#start-sound").click(startSoundClicked)
}

function playText(text, opts, resume) {
  opts = opts || {}
  playbackError = null
  if (!activeDoc) {
    openDoc(new SimpleSource(text.split(/(?:\r?\n){2,}/), {lang: opts.lang}), function(err) {
      if (err) playbackError = err
    }, resume, {method: "playText", args: [text, opts]})
  }
  const doc = activeDoc
  return activeDoc.play()
    .catch(function(err) {
      if (doc == activeDoc) {
        handleError(err);
        closeDoc();
      }
      throw err;
    })
}

function playTab(resume) {
  playbackError = null
  if (!activeDoc) {
    openDoc(new TabSource(), function(err) {
      if (err) playbackError = err
    }, resume, {method: "playTab", args: []})
  }
  const doc = activeDoc
  return activeDoc.play()
    .catch(function(err) {
      if (doc == activeDoc) {
        handleError(err);
        closeDoc();
      }
      throw err;
    })
}

function stop() {
  playbackCompleted = false
  clearBlockedRead()
  if (activeDoc) {
    activeDoc.stop();
    closeDoc();
  }
  return true;
}

function pause() {
  if (activeDoc) return activeDoc.pause();
  else return Promise.resolve();
}

function resume() {
  if (activeDoc) return activeDoc.play()
  else return Promise.resolve()
}

function getPlaybackState() {
  if (blockedRead) return Promise.resolve({state: "BLOCKED", resumePoint: blockedRead.resume})
  if (activeDoc) {
    const doc = activeDoc
    return Promise.all([doc.getState(), doc.getActiveSpeech()])
      .then(function(results) {
        return {
          state: results[0],
          resumePoint: doc.getResumePoint(),
          speechInfo: results[1] && results[1].getInfo(),
          playbackError: errorToJson(playbackError),
        }
      })
      .finally(() => {
        playbackError = null
      })
  }
  else {
    return {
      state: "STOPPED",
      playbackCompleted,
      playbackError: errorToJson(playbackError),
    }
  }
}

function openDoc(source, onEnd, resume, restart) {
  playbackCompleted = false
  const doc = new Doc(source, function(err) {
    if (activeDoc !== doc) return
    if (isEmbedded && err && err.message == "NotAllowedError") {
      const resumePoint = doc.getResumePoint()
      closeDoc()
      // Safari refused sound in the page: a click in this frame unlocks it, so the frame asks for one. A play refused
      // even after that click goes on in the player tab from this chunk; neither is an error of the read.
      if (!doc.afterClick) {
        askForClick({...restart, resume: resumePoint})
        return
      }
      bgPageInvoke("playRefused", [playerToken, {...restart, resume: resumePoint}]).catch(failure => {
        handleError(err)
        if (typeof onEnd == "function") onEnd(err)
        console.error(failure)
      })
      return
    }
    playbackCompleted = !err
    handleError(err);
    closeDoc();
    if (typeof onEnd == "function") onEnd(err);
  }, resume)
  activeDoc = doc
  idleSubject.next(false)
}

// The read waiting for a click on the frame's Start sound button: its restart and the chunk it stopped at.
var blockedRead = null

function askForClick(restart) {
  logRequest({engine: "player", text: "play refused in the frame at chunk " + (restart.resume && restart.resume.chunk) + ", asking for a click"})
  blockedRead = restart
  document.documentElement.classList.add("blocked")
  parent.postMessage({readAloudPlayerBlocked: true}, "*")
}

function startSoundClicked() {
  const restart = blockedRead
  if (!restart) return
  logRequest({engine: "player", text: "start sound clicked"})
  // Safari allows the element that plays every chunk once it has played inside the click itself; the read starts later.
  const audio = getSingletonAudio()
  audio.src = "sound/silence.mp3"
  audio.play().catch(err => logRequest({engine: "player", text: "silence at the click: " + err.name}))
  clearBlockedRead()
  const read = restart.method == "playText" ? playText(...restart.args, restart.resume) : playTab(restart.resume)
  if (activeDoc) activeDoc.afterClick = true
  read.catch(console.error)
}

function clearBlockedRead() {
  if (!blockedRead) return
  blockedRead = null
  document.documentElement.classList.remove("blocked")
  parent.postMessage({readAloudPlayerBlocked: false}, "*")
}

function closeDoc() {
  if (activeDoc) {
    activeDoc.close();
    activeDoc = null;
    idleSubject.next(true)
  }
}

function forward() {
  if (activeDoc) return activeDoc.forward();
  else return Promise.reject(new Error("Can't forward, not active"));
}

function rewind() {
  if (activeDoc) return activeDoc.rewind();
  else return Promise.reject(new Error("Can't rewind, not active"));
}

function seek(n) {
  if (activeDoc) return activeDoc.seek(n);
  else return Promise.reject(new Error("Can't seek, not active"));
}

function closePlayer() {
  if (top == self) window.close()
  else location.href = "about:blank"
}

function handleError(err) {
  if (err) {
    reportError(err);
  }
}

function reportError(err) {
  if (err && err.stack) {
    var details = err.stack;
    if (!details.startsWith(err.name)) details = err.name + ": " + err.message + "\n" + details;
    console.error(details)
    logRequest({engine: "player-error", text: details.slice(0, 500)})
  }
}

function playAudio(urlPromise, options, playbackState$) {
  if (brapi.offscreen && !inSearchBrowser) {
    return playAudioOffscreen(urlPromise, options, playbackState$)
  }
  else if (isEmbedded) {
    // The page played sound at the click on Play (unlockPageAudio), and Safari lets this frame play after it.
    return playAudioHere(urlPromise, {...options, loadTimeout: true}, playbackState$)
  }
  else {
    return playAudioHere(requestAudioPlaybackPermission().then(() => urlPromise), {...options, playInFront}, playbackState$)
  }
}

var audioPlaybackPermission, permissionDialogTabs
function requestAudioPlaybackPermission() {
  // An unanswered dialog sits in a background tab once the user switches away; every Play shows it again.
  if (permissionDialogTabs) {
    const dialogTabs = permissionDialogTabs
    logRequest({engine: "audio-step", text: "permission dialog shown again"})
    showPlayerTab().then(tabs => {
      if (tabs.prevTab.id != tabs.thisTab.id) dialogTabs.prevTab = tabs.prevTab
    }).catch(handleError)
  }
  // A rejected click must not stick: the next playback asks again.
  return audioPlaybackPermission || (audioPlaybackPermission = askAudioPlaybackPermission().catch(err => {
    audioPlaybackPermission = null
    throw err
  }))
}

async function showPlayerTab() {
  const thisTab = await brapi.tabs.getCurrent()
  const prevTab = await brapi.tabs.query({windowId: thisTab.windowId, active: true}).then(tabs => tabs[0])
  await brapi.tabs.update(thisTab.id, {active: true})
  return {thisTab, prevTab}
}

// WebKit refuses sound to a hidden tab that has been silent for some 20 seconds, as after a pause, and allows it again
// without a click while the tab is in front.
async function playInFront(play) {
  logRequest({engine: "audio-step", text: "play refused in the hidden tab, tried in front"})
  const {thisTab, prevTab} = await showPlayerTab()
  try {
    if (document.hidden) {
      await Promise.race([
        new Promise(resolve => document.addEventListener("visibilitychange", resolve, {once: true})),
        new Promise(resolve => setTimeout(resolve, 2000)),
      ])
    }
    await play()
  }
  catch (err) {
    // The next Play asks for the click again.
    if (err.name == "NotAllowedError") audioPlaybackPermission = null
    throw err
  }
  finally {
    // The user may have gone to another tab meanwhile, or closed the previous one.
    if (prevTab.id != thisTab.id && (await brapi.tabs.get(thisTab.id)).active) await brapi.tabs.update(prevTab.id, {active: true}).catch(() => {})
  }
}

async function askAudioPlaybackPermission() {
  logRequest({engine: "audio-step", text: "permission asked"})
  const dialogTabs = permissionDialogTabs = await showPlayerTab()
  $("#dialog-backdrop, #audio-playback-permission-dialog").show()
  const dialog = $("#audio-playback-permission-dialog")
  try {
    // Safari rejects play() without a user gesture instead of holding it, so play from the click. It must be the
    // element that plays the clips: one that never played while the page was visible does not load in a hidden tab.
    await new Promise((resolve, reject) => {
      dialog.find(".btn-primary").one("click", () => {
        logRequest({engine: "audio-step", text: "permission clicked"})
        const audio = getSingletonAudio()
        audio.src = brapi.runtime.getURL("sound/silence.mp3")
        audio.play().then(resolve, reject)
      })
      dialog.find(".close").one("click", () => reject(new Error("Audio playback not allowed")))
    })
    logRequest({engine: "audio-step", text: "permission granted"})
  }
  catch (err) {
    logRequest({engine: "audio-step", text: "permission failed: " + err.message})
    throw err
  }
  finally {
    permissionDialogTabs = null
    dialog.find(".btn-primary, .close").off("click")
    $("#dialog-backdrop, #audio-playback-permission-dialog").hide()
    await brapi.tabs.update(dialogTabs.prevTab.id, {active: true})
    logRequest({engine: "audio-step", text: "tab restored"})
  }
}

// Commands are ordered even when RxJS cancels a pending asynchronous start.
// Session IDs make late cleanup and events harmless to subsequent playback.
var offscreenCommandQueue = Promise.resolve()
var offscreenEventHandlers = new Map()
messageHandlers.offscreenPlaybackEvent = (event, id) => {
  const handler = offscreenEventHandlers.get(id)
  if (handler) handler(event, id)
}
function queueOffscreenCommand(command) {
  const result = offscreenCommandQueue.then(command)
  offscreenCommandQueue = result.catch(() => {})
  return result
}

function playAudioOffscreen(urlPromise, options, playbackState$) {
  return new rxjs.Observable(observer => {
    const id = crypto.randomUUID()
    let disposed = false
    let revision = 0
    let subscription
    const eventHandler = (event, sessionId) => {
      if (sessionId != id || disposed) return
      if (event.type == "error") observer.error(event.error)
      else {
        observer.next(event)
        if (event.type == "end") observer.complete()
      }
    }
    offscreenEventHandlers.set(id, eventHandler)

    Promise.resolve(urlPromise).then(url => {
      if (disposed) return
      subscription = playbackState$.pipe(rxjs.distinctUntilChanged()).subscribe({
        next(state) {
          const request = ++revision
          queueOffscreenCommand(async () => {
            if (disposed || request != revision) return
            if (state != "resumed") {
              await sendToOffscreen({method: "pause", args: [id]}).catch(() => {})
              return
            }
            for (let attempt = 0; attempt < 2; attempt++) {
              try {
                await offscreenTimeout(() => bgPageInvoke("ensureOffscreen"), 45000)
                if (disposed || request != revision) return
                // Idempotent for this session: resume existing audio, or start
                // again if Chrome discarded the document while it was paused.
                const result = await sendToOffscreen({method: "play", args: [url, options, id]})
                if (result !== true) throw new Error("Offscreen document inaccessible")
                return
              } catch (err) {
                if (disposed || request != revision) return
                if (attempt || err.offscreenApplicationError) throw err
              }
            }
          }).catch(err => {
            if (!disposed && request == revision) observer.error(err)
          })
        },
        error: err => observer.error(err)
      })
    }, err => observer.error(err))

    return () => {
      disposed = true
      revision++
      if (subscription) subscription.unsubscribe()
      offscreenEventHandlers.delete(id)
      queueOffscreenCommand(() => sendToOffscreen({method: "stop", args: [id]})).catch(() => {})
    }
  })
}

async function offscreenTimeout(operation, timeout = 5000) {
  let timer
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => timer = setTimeout(() => reject(new Error("Offscreen operation timed out")), timeout))
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function sendToOffscreen(message) {
  const result = await offscreenTimeout(() => brapi.runtime.sendMessage({...message, dest: "offscreen"}))
  if (result && result.error) {
    const err = new Error(result.error.message || String(result.error))
    err.offscreenApplicationError = true
    throw err
  }
  return result
}

async function shouldPlaySilence(providerId) {
  const should = await getPlaybackState().then(x => x.state == "PLAYING")
  const now = Date.now()
  if (providerId == this.providerId) {
    this.nextExpectedCheckIn = now + (now - this.lastCheckIn)
    this.lastCheckIn = now
    return should
  }
  else {
    if (now < this.nextExpectedCheckIn) {
      return false
    }
    else {
      this.providerId = providerId
      this.lastCheckIn = now
      return should
    }
  }
}
