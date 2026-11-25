// Earbash's tab for a local HTML file. Safari keeps extensions out of the file's own tab, so this page turns
// itself into a copy of the file's page, without anything that runs or loads from outside, and is read like a web page.

function stripCssLoads(css) {
  return css.replace(/@import[^;]*;?/gi, "").replace(/url\([^)]*\)/gi, "none")
}

function cleanLocalCopy(doc) {
  // JSON-LD stays: it is data the browser never runs, and the extractor reads the publication date from it.
  doc.querySelectorAll("script:not([type='application/ld+json' i]), noscript, iframe, frame, frameset, object, embed, applet, link, base, meta[http-equiv]").forEach(el => el.remove())
  for (const el of doc.querySelectorAll("*")) {
    for (const {name, value} of Array.from(el.attributes)) {
      const loads = /^(src|srcset|poster|background|data|ping)$/i.test(name)
        || (/^(href|xlink:href)$/i.test(name) && /^(image|use|feimage)$/i.test(el.localName))
      const runs = /^on/i.test(name) || (/^(href|xlink:href|action|formaction)$/i.test(name) && /^\s*javascript:/i.test(value))
      if (loads || runs) el.removeAttribute(name)
    }
    if (el.hasAttribute("style")) el.setAttribute("style", stripCssLoads(el.getAttribute("style")))
  }
  for (const style of doc.querySelectorAll("style")) style.textContent = stripCssLoads(style.textContent)
  return doc
}

function showLocalCopy(url, html) {
  const doc = cleanLocalCopy(new DOMParser().parseFromString(html, "text/html"))
  document.title = doc.title || decodeURIComponent(url.split(/[?#]/)[0].split("/").pop())
  const root = doc.documentElement
  const lang = root.getAttribute("lang") || root.getAttribute("xml:lang")
  if (lang) document.documentElement.lang = lang
  if (root.className) document.documentElement.className = root.className
  if (root.dir) document.documentElement.dir = root.dir
  for (const el of doc.head.querySelectorAll("meta:not([charset]), style, script[type='application/ld+json' i]")) document.head.appendChild(document.importNode(el, true))
  document.body.replaceWith(document.importNode(doc.body, true))
}

function loadScript(file) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script")
    script.src = brapi.runtime.getURL(file)
    script.onload = resolve
    script.onerror = () => reject(new Error("Cannot load " + file))
    document.head.appendChild(script)
  })
}

// The page places its own player frame, as js/events.js createPlayerFrame does in a web page; while Safari waits for a
// click, the frame shows its Start sound button over the reader's slot for it.
const playerFrames = []
const FRAME_HIDDEN = "position:absolute;width:0;height:0;border-width:0"

function frameShown() {
  const slot = typeof window.readAloudStartSlot == "function" && window.readAloudStartSlot()
  const r = slot || {left: innerWidth / 2 - 80, top: innerHeight - 110, width: 160, height: 44}
  return "position:fixed;inset:auto;margin:0;padding:0;border:0;overflow:hidden;background:transparent;"
    + "border-radius:999px;z-index:2147483647;color-scheme:normal;"
    + `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`
}

const localPageHandlers = {
  createPlayerFrame(id) {
    const frame = document.createElement("iframe")
    frame.src = brapi.runtime.getURL("player.html") + "?id=" + id
    frame.style.cssText = FRAME_HIDDEN
    // The reader calls this when its bar moves, as it does for the frame in a web page.
    // Kept equal to createPlayerFrame in events.js.
    frame.readAloudPlace = restack => {
      if (!frame.readAloudBlocked) {
        if (frame.popover) {
          try { frame.hidePopover() } catch (err) {}
          frame.removeAttribute("popover")
        }
        frame.style.cssText = FRAME_HIDDEN
        return
      }
      frame.style.cssText = frameShown()
      // The top layer keeps the button above the reader's own popover.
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
    playerFrames.push(frame)
    window.readAloudPlayerFrames = playerFrames
    return true
  },
  countPlayerFrames() {
    return playerFrames.filter(frame => frame.isConnected).length
  },
  removePlayerFrames() {
    for (const frame of playerFrames.splice(0)) {
      window.removeEventListener("message", frame.readAloudListener)
      frame.remove()
    }
    return true
  },
}

if (typeof brapi != "undefined" && brapi.tabs) {
  (async function() {
    const tab = await brapi.tabs.getCurrent()
    window.readAloudLocalTab = tab.id
    const store = localSourceStore()
    const {localSource} = await store.get(["localSource"])
    await store.remove("localSource")
    if (!localSource) {
      document.body.textContent = "Press Play in Earbash on the local file to read it here."
      return
    }
    window.readAloudLocalUrl = localSource.url
    showLocalCopy(localSource.url, localSource.html)
    registerMessageListener("localPage", localPageHandlers, request => request.tabId == tab.id)
    await loadScript("js/content.js")
    for (const file of window.readAloudLocalHandlers.getRequireJs()) await loadScript(file)
    const first = (await readAloudDoc.getTexts(0) || [])[0] || ""
    logRequest({engine: "local", text: "copy ready: " + document.title + " (" + document.documentElement.lang + "): " + String(first).slice(0, 60)})
    await readAloudReader.show({tabId: tab.id})
    await bgPageInvoke("playLocalPage")
  })().catch(err => {
    console.error(err)
    logRequest({engine: "local", text: "failed: " + err.message})
  })
}
