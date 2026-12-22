
function Speech(texts, options) {
  options.rate = (options.rate || 1) * (isGoogleNetworkVoice(options.voice) ? 0.9 : 1);

  const wordReplacements = parseWordReplacements(options.wordReplacements).rules
  if (wordReplacements.length) {
    const replaceWords = createWordReplacer(wordReplacements)
    texts = texts.map(replaceWords)
  }
  for (var i=0; i<texts.length; i++) if (/[\w)]$/.test(texts[i])) texts[i] += '.';
  if (texts.length) texts = getChunks(texts.join("\n\n"));
  // A chunk without a letter or digit ("🧵👇" after an embedded tweet) has nothing to speak, and AssemblyAI rejects it; only its paragraph break is kept.
  texts = Array.from(texts).reduce((kept, text) => {
    if (/[\p{L}\p{N}]/u.test(text)) kept.push(text)
    else if (kept.length) kept[kept.length - 1] += text.match(/\s*$/)[0]
    return kept
  }, [])

  const engine = pickEngine()
  // A long first sentence of a read plays as two requests under the same chunk index, so the reader keeps one sentence highlighted.
  // A short title (or date) before it plays in a moment, so the cap goes to the first long chunk among the first three.
  let firstSplit = null
  if (options.capFirstChunk && engine.stop == null && isCloudVoice(options.voice) && !isParagraphVoice(options.voice)) {
    const start = options.startIndex || 0
    for (let index = start; index < Math.min(start + 3, texts.length); index++) {
      const pieces = splitFirstChunk(texts[index])
      if (pieces) {
        firstSplit = {index, pieces}
        break
      }
    }
  }
  // OpenRouter: chunk index → the pieces it plays as, for a read that started on a chunk with no audio ready (planRamp).
  let rampPlan = new Map()
  const statusId = crypto.randomUUID()
  let navigationRevision = 0
  let enginePlaybackState

  this.options = options;
  this.play = () => playbackState$.next("resumed")
  this.pause = () => playbackState$.next("paused")
  this.stop = () => cmd$.error({name: "CancellationException", message: "Playback cancelled"})
  this.getState = getState;
  this.getInfo = getInfo;
  this.canForward = () => engine.forward != null || playlist.canForward()
  this.canRewind = () => engine.rewind != null || playlist.canRewind()
  this.forward = () => { navigationRevision++; cmd$.next({name: "forward", delay: 750}) }
  this.rewind = () => { navigationRevision++; cmd$.next({name: "rewind", delay: 750}) }
  this.seek = index => {
    navigationRevision++
    cmd$.next({name: "seek", index})
    playbackState$.next("resumed")
  }
  this.gotoEnd = () => { navigationRevision++; cmd$.next({name: "gotoEnd"}) }

  function pickEngine() {
    if (isAssemblyai(options.voice)) return assemblyaiTtsEngine;
    if (isQwen(options.voice)) return qwenTtsEngine;
    if (isMistral(options.voice)) return mistralTtsEngine;
    if (isOpenrouter(options.voice)) return openrouterTtsEngine;
    // Catch silent playback stalls when the word-based duration estimate misses
    // Chrome's built-in Google TTS extension's 15-second playback limit.
    if (isGoogleNetworkVoice(options.voice)) return new TimeoutTtsEngine(browserTtsEngine, 3*1000, 16*1000);
    return browserTtsEngine;
  }

  function getChunks(text) {
    var isEA = /^(zh|ko|ja)(?:-|$)/i.test(options.lang);
    var punctuator = createPunctuator(options.lang);
    // A paragraph per request keeps the voice's manner from jumping between sentences; the reader then highlights the paragraph.
    // Qwen-Audio-3.1 picks its language per request: a short block alone (title, date, price) came out in Chinese or English,
    // joined to its neighbour in German, so no block with fewer than 60 letters goes out alone.
    // OpenRouter returns a piece only once it is whole (about 1 s + 1.35 s per 100 characters), so an English read opens with short pieces.
    if (isOpenrouter(options.voice)) {
      const blocks = new CharBreaker(800, punctuator, 1).breakText(text)
      return isGerman(options.lang) ? germanChunks(blocks, punctuator, 800) : rampChunks(blocks, punctuator, 800)
    }
    if (isParagraphVoice(options.voice)) return joinShortChunks(new CharBreaker(800, punctuator, 1).breakText(text), 60, 800);
    // Our cloud voices read one sentence per request so the reader highlights sentence by sentence.
    if (isAssemblyai(options.voice) || isQwen(options.voice) || isMistral(options.voice)) {
      // Qwen3-TTS-Flash rejects input over 600 characters.
      return new SentenceBreaker(500, punctuator).breakText(text);
    }
    if (isOfflineVoice(options.voice)) {
      return new SentenceBreaker(Infinity, punctuator).breakText(text);
    }
    if (isGoogleNetworkVoice(options.voice)) {
      // Historically Chrome's built-in Google TTS extension can go silent after ~15 seconds
      // without an error or event, through either chrome.tts or Web Speech.
      // These language/rate-adjusted word budgets approximate that duration;
      // the 16-second engine timeout catches segments that still run too long.
      var wordLimit = (/^(de|ru|es|pt|id)/.test(options.lang) ? 32 : 36) * (isEA ? 2 : 1) * options.rate;
      return new WordBreaker(wordLimit, punctuator).breakText(text);
    }
    else {
      // Prefer 750-character synthesis chunks; combine small paragraphs up to
      // 200 characters to reduce request overhead while retaining boundaries.
      return new CharBreaker(750, punctuator, 200).breakText(text);
    }
  }

  async function getState() {
    if (playbackState$.value == "resumed") {
      return await rxjs.firstValueFrom(isLoading$) ? "LOADING" : "PLAYING"
    } else {
      return "PAUSED"
    }
  }

  function getInfo() {
    return {
      texts: enginePlaybackState ? enginePlaybackState.texts : texts,
      position: {
        index: enginePlaybackState ? enginePlaybackState.index : playlist.getIndex()
      },
      statusId,
      navigationRevision,
      voiceName: options.voice.voiceName,
      voiceLocation: isOfflineVoice(options.voice) ? "offline" : "cloud",
      detectedLang: options.lang,
      voiceLanguages: getVoiceLanguages(options.voice),
      isRTL: /^(ar|az|dv|he|iw|ku|fa|ur)\b/.test(options.lang)
    }
  }



  const playbackState$ = new rxjs.BehaviorSubject("paused")
  const playlist = makePlaylist()
  const cmd$ = new rxjs.Subject()
  const isLoadingSubject = new rxjs.BehaviorSubject(false)
  const isLoading$ = isLoadingSubject.pipe(
    rxjs.distinctUntilChanged(),
    rxjs.scan((previous$, isLoading) =>
      rxjs.iif(() => previous$ && isLoading, rxjs.timer(2000), rxjs.of(0)).pipe(
        rxjs.map(() => isLoading)
      ),
      null
    ),
    rxjs.switchAll(),
    rxjs.shareReplay({bufferSize: 1, refCount: false})
  )

  cmd$.pipe(
    rxjs.startWith({name: "first"}),
    rxjs.scan((current, cmd) => {
      switch (cmd.name) {
        case "first": {
          const playback$ = playlist.first()
          // The opening pieces of a whole-piece voice go out at Play; the first plays as soon as it is ready.
          if (playback$ && isOpenrouter(options.voice)) {
            prefetchAfter(playlist.getIndex())
            return {playback$, ts: Date.now()}
          }
          // A short first chunk (a one-word title) ends before a request sent at its start can return.
          if (playback$ && engine.prefetch != null && texts[playlist.getIndex()].length < 100) {
            const waitFor = prefetchAfter(playlist.getIndex())
            // Qwen streams a clip at about real time, so at speed 2.0 the title would end long before the next clip has arrived; it starts once they are ready.
            if (engine.getAudioUrl && waitFor.length) {
              const ready = Promise.all(waitFor.map(index => engine.getAudioUrl(textToRequest(index), options).catch(() => {})))
              return {playback$: rxjs.from(ready).pipe(rxjs.concatMap(() => playback$)), ts: Date.now()}
            }
          }
          return playback$ ? {playback$, ts: Date.now()} : null
        }
        case "forward": {
          if (engine.forward != null) {
            engine.forward()
            return current
          } else {
            const playback$ = playlist.forward()
            return playback$ ? {playback$, ts: Date.now(), delay: cmd.delay} : null
          }
        }
        case "rewind": {
          if (engine.rewind != null) {
            engine.rewind()
            return current
          } else if (Date.now()-current.ts > 3000) {
            const playback$ = playlist.seek(playlist.getIndex())
            return playback$ ? {playback$, ts: Date.now()} : current
          } else {
            const playback$ = playlist.rewind()
            return playback$ ? {playback$, ts: Date.now(), delay: cmd.delay} : current
          }
        }
        case "seek": {
          if (engine.seek != null) {
            engine.seek(cmd.index)
            return current
          } else {
            const playback$ = playlist.seek(cmd.index)
            return playback$ ? {playback$, ts: Date.now()} : current
          }
        }
        case "gotoEnd": {
          const playback$ = playlist.gotoEnd()
          return playback$ ? {playback$, ts: Date.now()} : current
        }
      }
    }, null),
    rxjs.takeWhile(x => x),
    rxjs.distinctUntilChanged(),
    rxjs.debounce(x => x.delay ? rxjs.timer(x.delay) : rxjs.of(0)),
    rxjs.switchMap(x =>
      rxjs.concat(
        rxjs.of({type: "load"}),
        x.playback$
      )
    )
  )
  .subscribe({
    next(event) {
      isLoadingSubject.next(event.type == "load")
      switch (event.type) {
        case "start":
          if (event.sentenceStartIndicies) {
            enginePlaybackState = {
              texts: event.sentenceStartIndicies.map((startIndex, i, arr) => texts[0].slice(startIndex, arr[i+1])),
              sentenceStartIndicies: event.sentenceStartIndicies,
              index: 0
            }
          } else if (engine.prefetch != null) {
            prefetchAfter(playlist.getIndex())
          }
          break
        case "sentence":
          if (enginePlaybackState) {
            enginePlaybackState.index = enginePlaybackState.sentenceStartIndicies.indexOf(event.startIndex)
          }
          break
        case "end":
          if (enginePlaybackState) {
            cmd$.complete()
          } else {
            cmd$.next({name: "forward"})
          }
          break
      }
    },
    complete: () => {
      if (this.onEnd) this.onEnd()
    },
    error: err => {
      if (err.name != "CancellationException") {
        if (this.onEnd) this.onEnd(err)
      }
    }
  })



  function makePlaylist() {
    let index
    return {
      getIndex() {
        return index
      },
      first() {
        const startIndex = options.startIndex || 0
        if (startIndex < texts.length) {
          index = startIndex
          return makePlayback(texts[index], index)
        }
      },
      canForward() {
        return index+1 < texts.length
      },
      canRewind() {
        return index > 0
      },
      forward() {
        if (index+1 < texts.length) {
          index++
          return makePlayback(texts[index], index)
        }
      },
      rewind() {
        if (index > 0) {
          index--
          return makePlayback(texts[index], index)
        }
      },
      seek(toIndex) {
        if (toIndex >= 0 && toIndex < texts.length) {
          index = toIndex
          return makePlayback(texts[index], index)
        }
      },
      gotoEnd() {
        const toIndex = texts.length - 1
        if (toIndex >= 0) {
          index = toIndex
          return makePlayback(texts[index], index)
        }
      }
    }
  }



  // A short next chunk may finish before its successor can load, so that one goes out too.
  function prefetchAfter(index) {
    if (isOpenrouter(options.voice)) return prefetchByPlayingTime(index)
    const nextText = texts[index + 1]
    if (!nextText) return []
    engine.prefetch(textToRequest(index + 1), options)
    if (nextText.length < 100 && texts[index + 2]) {
      engine.prefetch(textToRequest(index + 2), options)
      return [index + 1, index + 2]
    }
    return [index + 1]
  }

  // A whole-piece voice: a later piece goes out now if the pieces between the next one and it would play for less time than
  // it takes to make (plus 2 s), since the next chance to request it is when the next piece starts. At most 5 ahead.
  function prefetchByPlayingTime(index) {
    const requested = []
    let between = 0
    const longestMakingTime = wholePieceMakingTime({length: 800})
    for (let i = index + 1; i < texts.length && requested.length < 5 && between < longestMakingTime + 2; i++) {
      if (i == index + 1 || between < wholePieceMakingTime(texts[i]) + 2) {
        for (const piece of rampPlan.get(i) || [texts[i]]) engine.prefetch(piece, options)
        requested.push(i)
      }
      between += wholePiecePlayingTime(texts[i], options.rate)
    }
    return requested
  }

  // The chunk that will be split is requested as its head, so a prefetch must ask for the head too.
  function textToRequest(index) {
    return firstSplit && firstSplit.index === index ? firstSplit.pieces[0] : texts[index]
  }

  function makePlayback(text, index) {
    if (firstSplit && firstSplit.index === index) {
      const pieces = firstSplit.pieces
      firstSplit = null
      return playPieces(pieces)
    }
    // A whole-piece voice reaching a chunk with no audio made or on its way (a start mid-article, a seek, a rewind past the
    // cache) plans growing pieces from it on, as at the article's head, instead of waiting about 12 s for a whole paragraph.
    if (isOpenrouter(options.voice)) {
      const isJump = !rampPlan.has(index) && !engine.hasAudio(text, options)
      if (isJump) rampPlan = planRamp(index)
      const pieces = rampPlan.get(index)
      if (pieces && pieces.length > 1) return playPieces(pieces)
      // A short paragraph would end before the long one after it is made, if that were requested only when the sound starts.
      if (isJump && isGerman(options.lang)) {
        const playing$ = engine.speak(text, options, playbackState$)
        return rxjs.defer(() => { prefetchByPlayingTime(index); return playing$ })
      }
    }
    if (engine.stop != null) return makePlaybackLegacy(text)
    else return engine.speak(text, options, playbackState$)
  }

  // In German the chunk is cut once, after 200 to 300 characters.
  // Otherwise each chunk from index on is cut into pieces of at most three times the text planned before it, inside its own chunk so
  // the reader's highlighting and navigation keep their chunks, until a whole paragraph fits. A piece with nothing to speak
  // (the paragraph break after a title) stays with the piece before it.
  function planRamp(index) {
    const punctuator = createPunctuator(options.lang), plan = new Map()
    if (isGerman(options.lang)) {
      const rest = [texts[index]], head = takeGermanOpening(rest, punctuator)
      const isCut = texts[index].trimEnd().length > GERMAN_OPENING_MAX && /[\p{L}\p{N}]/u.test(rest[0])
      return plan.set(index, isCut ? [head, ...rest] : [texts[index]])
    }
    let before = 0
    for (let i = index; i < texts.length && Math.max(80, 3 * before) < 800; i++) {
      plan.set(i, rampChunks([texts[i]], punctuator, 800, before).reduce((kept, piece) => {
        if (kept.length && !/[\p{L}\p{N}]/u.test(piece)) kept[kept.length - 1] += piece
        else kept.push(piece)
        return kept
      }, []))
      before += texts[i].length
    }
    return plan
  }

  // Several requests played as one chunk: the first goes out now, the others are fetched at once; only the first
  // piece's start and the last piece's end reach the reader, so the chunk stays highlighted throughout.
  function playPieces(pieces) {
    const last = pieces.length - 1
    pieces.slice(1).forEach(piece => engine.prefetch(piece, options))
    return rxjs.concat(...pieces.map((piece, i) => {
      const playing$ = i == 0 ? engine.speak(piece, options, playbackState$) : rxjs.defer(() => engine.speak(piece, options, playbackState$))
      return playing$.pipe(rxjs.filter(event => (i == 0 || event.type != "start") && (i == last || event.type != "end")))
    }))
  }

  function makePlaybackLegacy(text) {
    return playbackState$.pipe(
      rxjs.distinctUntilChanged(),
      rxjs.scan((playing$, state) => {
        if (state == "resumed") {
          if (playing$) {
            engine.resume()
            return playing$
          } else {
            return new rxjs.Observable(observer => {
              engine.speak(text, options, event => {
                if (event.type == "error") observer.error(event.error)
                else observer.next(event)
              })
            })
          }
        } else if (state == "paused") {
          if (playing$) {
            if (isGoogleNetworkVoice(options.voice) || isChromeOSNative(options.voice)) {
              engine.stop()
              return null
            } else {
              engine.pause()
              return playing$
            }
          } else {
            return null
          }
        }
      }, null),
      rxjs.distinctUntilChanged(),
      rxjs.switchMap(playing$ => {
        if (playing$) {
          return playing$.pipe(
            rxjs.finalize(() => engine.stop())
          )
        } else {
          return rxjs.EMPTY
        }
      }),
      rxjs.takeWhile(event => event.type != "end", true)
    )
  }



}

/**
 * Keep Google native voice segments below the historically reported ~15-second
 * cutoff by using a caller-supplied word budget as a duration estimate.
 *
 * Split at sentence boundaries, then pack phrases up to wordLimit.
 * Paragraphs and sentences are never combined. Oversized phrases are emitted
 * separately in balanced word groups; their leftovers are not packed with the
 * next phrase. Word tokens retain the separators supplied by the punctuator.
 */
function WordBreaker(wordLimit, punctuator) {
  this.breakText = function(text) {
    const chunks = createChunkCollector();
    for (const paragraph of punctuator.getParagraphs(text)) {
      for (const sentence of punctuator.getSentences(paragraph)) {
        for (const phrase of punctuator.getPhrases(sentence)) {
          let words = punctuator.getWords(phrase);
          if (words.length <= wordLimit) {
            chunks.append(phrase, words.length, wordLimit);
            continue;
          }

          chunks.flush();
          // Prefer halves over a nearly full chunk followed by a tiny tail.
          // E.g. 40 words with a limit of 36 become 20 + 20, not 36 + 4.
          const wordsPerChunk = Math.min(Math.ceil(words.length / 2), wordLimit);
          while (words.length) {
            chunks.emit(words.slice(0, wordsPerChunk).join(""));
            words = words.slice(wordsPerChunk);
          }
        }
        chunks.flush();
      }
    }
    return chunks.result;
  };
}

/**
 * Split a long first sentence so a cloud voice can start on a short request.
 * Returns [head, rest] with head + rest == text, or null when no split is needed or possible.
 * The head ends at the last comma, semicolon, colon or dash that leaves 21-80 characters,
 * else at the last space within 80.
 */
function splitFirstChunk(text, max = 80, min = 20) {
  if (text.trimEnd().length <= max) return null
  //every cut leaves at least min characters behind, so no word is spoken on its own
  const last = Math.min(max, text.trimEnd().length - min)
  let at = -1
  for (const match of text.slice(0, max + 1).matchAll(/(?:[,;:\u2013\u2014]|(?<=\s)-)(?=\s)/g)) {
    if (match.index + 1 > min && match.index + 1 <= last) at = match.index + 1
  }
  if (at < 0) at = text.slice(0, last + 1).search(/\s\S*$/)
  return at > 0 ? [text.slice(0, at), text.slice(at)] : null
}

/**
 * The opening of a read for a voice that returns whole pieces: each piece is at most three times as long as all text
 * before it (at least 80 characters, at most limit), so it is made before the pieces ahead of it have played.
 * The first two blocks (title, date) stay alone; later short blocks in a row are packed up to the cap, so a list of
 * prices cannot use up the pieces fetched ahead. After the opening, blocks under 60 letters join a neighbour.
 * `before` counts text already planned ahead of these chunks (a read that starts mid-article plans chunk by chunk).
 */
function rampChunks(chunks, punctuator, limit, before = 0) {
  chunks = Array.from(chunks)
  const opening = []
  let total = before, at = 0
  for (; at < chunks.length; at++) {
    let chunk = chunks[at]
    while (chunk) {
      const cap = Math.min(limit, Math.max(80, 3 * total))
      if (cap == limit) break
      while (opening.length >= 2 && at + 1 < chunks.length && chunk.length + chunks[at + 1].length <= cap) chunk += chunks[++at]
      let piece = chunk
      if (chunk.length > cap) {
        piece = ""
        for (const sentence of punctuator.getSentences(chunk)) {
          if (piece.length + sentence.length > cap) break
          piece += sentence
        }
        if (!piece) piece = (splitFirstChunk(chunk, cap) || [chunk.slice(0, cap)])[0]
      }
      opening.push(piece)
      total += piece.length
      chunk = chunk.slice(piece.length)
    }
    if (chunk) {
      chunks = [chunk, ...chunks.slice(at + 1)]
      return opening.concat(joinShortChunks(chunks, 60, limit))
    }
  }
  return opening
}

// Gemini reads a short German piece that starts with English-looking words ("Epiktet.", "Anthropics …") in English now and
// then, so a German piece holds at least this many characters. The upper bound keeps the first sound within about 6 s.
const GERMAN_PIECE_MIN = 200, GERMAN_OPENING_MAX = 300

function isGerman(lang) {
  return /^de(-|$)/i.test(lang || "")
}

// Takes a piece of 200 to 300 characters (title, date and the first sentences) off the text.
// The blocks stand in reverse order, the next one last: taking from the front of a very long array is slow in Chromium.
function takeGermanOpening(blocks, punctuator) {
  let head = ""
  const isShort = () => head.trim().length < GERMAN_PIECE_MIN && head.length < GERMAN_OPENING_MAX
  while (blocks.length && isShort()) {
    let block = blocks.pop()
    for (const sentence of punctuator.getSentences(block)) {
      if (!isShort()) break
      const room = GERMAN_OPENING_MAX - head.length
      const taken = sentence.trimEnd().length > room ? cutSentence(sentence, Math.max(1, GERMAN_PIECE_MIN - head.length), room) : sentence
      head += taken
      block = block.slice(taken.length)
      if (taken != sentence) break
    }
    if (block) blocks.push(block)
  }
  return head
}

// After the opening each paragraph is a piece. A short one goes with the next, or with the next one's first sentences when the
// whole of it has no room; a short end goes with the piece before it.
function germanChunks(blocks, punctuator, limit) {
  blocks = Array.from(blocks).reverse()
  const chunks = [takeGermanOpening(blocks, punctuator)]
  const isShort = text => text.trim().length < GERMAN_PIECE_MIN
  while (blocks.length) {
    let chunk = blocks.pop()
    while (isShort(chunk) && blocks.length && chunk.length + blocks[blocks.length - 1].length <= limit) chunk += blocks.pop()
    if (isShort(chunk) && blocks.length) {
      blocks.push(chunk)
      chunk = takeGermanOpening(blocks, punctuator)
    }
    const max = chunks.length == 1 ? GERMAN_OPENING_MAX : limit
    if (isShort(chunk) && chunks[chunks.length - 1].length + chunk.length <= max) chunks[chunks.length - 1] += chunk
    else chunks.push(chunk)
  }
  return chunks
}

// The start of a sentence: up to the last comma, semicolon, colon or dash between min and max characters, else to the last space.
function cutSentence(sentence, min, max) {
  const cuts = [...sentence.slice(0, max + 1).matchAll(/(?:[,;:\u2013\u2014]|(?<=\s)-)(?=\s)/g)].map(match => match.index + 1).filter(at => at >= min && at <= max)
  const space = sentence.slice(0, max + 1).search(/\s\S*$/)
  return sentence.slice(0, cuts.pop() || (space >= min ? space : max))
}

// Gemini 3.8 Flash TTS through OpenRouter, measured 2026-11-14: a piece takes about 1 s + 1.35 s per 100 characters to make
// and plays about 5.9 s per 100 characters at speed 1.
function wholePieceMakingTime(text) {
  return 1 + 0.0135 * text.length
}
function wholePiecePlayingTime(text, rate) {
  return 0.059 * text.length / (rate || 1)
}

function joinShortChunks(chunks, minLetters, limit) {
  const joined = []
  const toPrevious = text => {
    if (joined.length && joined[joined.length - 1].length + text.length <= limit) joined[joined.length - 1] += text
    else joined.push(text)
  }
  let waiting = ""
  for (const chunk of chunks) {
    if (waiting && waiting.length + chunk.length > limit) { toPrevious(waiting); waiting = "" }
    waiting += chunk
    if (waiting.replace(/\P{L}/gu, "").length >= minLetters) { joined.push(waiting); waiting = "" }
  }
  if (waiting) toPrevious(waiting)
  return joined
}

function SentenceBreaker(charLimit, punctuator) {
  this.breakText = function(text) {
    return punctuator.getParagraphs(text)
      .flatMap(paragraph => punctuator.getSentences(paragraph))
      .flatMap(sentence => sentence.length > charLimit ? Array.from(new CharBreaker(charLimit, punctuator).breakText(sentence)) : [sentence]);
  }
}

/**
 * Create general synthesis chunks, balancing natural boundaries with request
 * size and network efficiency. The caller selects a preferred or server limit.
 *
 * Pack text at the coarsest boundary that fits: paragraphs, sentences, phrases,
 * then words. Only an oversized word is sliced directly.
 *
 * charLimit is measured in JavaScript UTF-16 code units (String.length), not
 * Unicode code points. paragraphCombineThreshold controls only whether adjacent
 * paragraphs are combined; a single paragraph may exceed it up to charLimit.
 * A missing or zero threshold uses charLimit, preserving the existing policy.
 *
 * Before splitting an oversized part, flush its preceding neighbors. Flush again
 * after its children so the final child never combines with the next neighbor.
 * Limits must be positive; word slicing requires charLimit >= 1.
 */
function CharBreaker(charLimit, punctuator, paragraphCombineThreshold) {
  this.breakText = function(text) {
    const chunks = createChunkCollector();
    const paragraphPackingLimit = paragraphCombineThreshold || charLimit;
    for (const paragraph of punctuator.getParagraphs(text)) {
      if (paragraph.length <= charLimit) {
        chunks.append(paragraph, paragraph.length, paragraphPackingLimit);
        continue;
      }

      chunks.flush();
      for (const sentence of punctuator.getSentences(paragraph)) {
        if (sentence.length <= charLimit) {
          chunks.append(sentence, sentence.length, charLimit);
          continue;
        }

        chunks.flush();
        for (const phrase of punctuator.getPhrases(sentence)) {
          if (phrase.length <= charLimit) {
            chunks.append(phrase, phrase.length, charLimit);
            continue;
          }

          chunks.flush();
          for (const word of punctuator.getWords(phrase)) {
            if (word.length <= charLimit) {
              chunks.append(word, word.length, charLimit);
              continue;
            }

            chunks.flush();
            for (const part of splitOversizedWord(word, charLimit)) chunks.emit(part);
          }
          chunks.flush();
        }
        chunks.flush();
      }
      chunks.flush();
    }
    chunks.flush();
    return chunks.result;
  };
}

/** Collect adjacent pieces without deciding how or when to split text. */
function createChunkCollector() {
  const result = [];
  let pendingParts = [];
  let pendingSize = 0;
  function flush() {
    if (pendingParts.length) {
      result.push(pendingParts.join(""));
      pendingParts = [];
      pendingSize = 0;
    }
  }
  return {
    result,
    flush,
    // Emit an already split chunk without packing it with neighboring pieces.
    emit(text) { result.push(text); },
    append(text, size, packingLimit) {
      if (pendingSize + size > packingLimit) flush();
      pendingParts.push(text);
      pendingSize += size;
    }
  };
}

/** Choose boundary rules independently of engine-specific duration budgets. */
function createPunctuator(lang) {
  const language = (lang || "").toLowerCase().split("-")[0];
  if (["zh", "ja", "ko"].includes(language)) return new EastAsianPunctuator();
  if (["th", "lo", "km", "my"].includes(language)) return new DictionaryPunctuator(language);
  return new SpaceDelimitedPunctuator(language);
}

/**
 * Prefer whole graphemes when slicing an oversized word. The request limit is
 * still UTF-16 units. A pathological grapheme larger than the limit must fall
 * back to code points; an individual code point must fit or the limit is invalid.
 */
function* splitOversizedWord(word, limit) {
  const segments = typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, {granularity: "grapheme"}).segment(word)
    : Array.from(word, segment => ({segment}));
  let pending = "";
  for (const {segment} of segments) {
    const pieces = segment.length > limit ? Array.from(segment) : [segment];
    for (const piece of pieces) {
      if (piece.length > limit) throw new RangeError("Character limit cannot fit a Unicode code point");
      if (pending.length + piece.length > limit) {
        yield pending;
        pending = "";
      }
      pending += piece;
    }
  }
  if (pending) yield pending;
}

/**
 * Periods after titles/references usually introduce more text. Ambiguous endings
 * (etc., company suffixes, degrees, times, acronyms) are joined only before a
 * lowercase letter or number. This is a speech-boundary heuristic, not grammar.
 * Keep language-specific entries scoped: e.g. German "Art." is English "art".
 */
function createAbbreviationMatcher(language) {
  const prefixes = {
    en: "resp viz adm assn ave blvd bldg brig capt cmdr col comdr cpl ct dept dr drs fig figs fr ft gen gov hon lieut ln lt maj messrs mmes mr mrs ms mt mx no nos pl pres prof rd rep reps rev sen sens sgt st ste univ jan feb mar apr jun jul aug sep sept oct nov dec ch chap chs eq eqs sec secs vol vols pp ref refs vs cf approx est esp e.g i.e",
    de: "resp inkl zzgl ggü dr prof dipl ing hr fr frl nr abb abs art kap bd bsp bzgl bzw ca d.h z.b vgl s sog str gebr i.d.r i.a z.t z.zt u.u v.a m.e d.i o.g i.e.s i.w.s",
    fr: "m mm mme mmes mlle mlles dr dre pr prof me mgr no nos réf fig chap vol éd janv févr avr juil sept oct nov déc p.ex",
    es: "sr sra sres sras srta dr dra prof profr ud uds núm núms pág págs cap caps fig figs ej p.ej aprox avda",
    pt: "sr sra srs sras srta dr dra prof profa pág págs cap caps fig figs núm aprox av ex",
    ru: "г гг ул д кв стр рис табл им т.е т.к т.н см напр проф доц акад пер просп",
  };
  const ambiguous = {
    en: "lit etc inc corp co ltd jr sr ed eds misc al a.m p.m a.d b.c b.c.e c.e ph.d m.d b.a m.a b.sc m.sc d.d.s esq",
    de: "evtl ggf mind max usw etc u.a a.m v.chr n.chr s.o s.u u.ä o.ä u.v.m",
    fr: "etc env",
    es: "etc a.m p.m",
    pt: "etc",
    ru: "др пр т.д т.п",
  };
  const lang = (language || "en").toLowerCase().split("-")[0];
  const prefixWords = new Set((prefixes[lang] || "").split(" "));
  const ambiguousWords = new Set((ambiguous[lang] || "").split(" "));
  return function(previous, next) {
    // A list number the reader prefixed to an item belongs to the item.
    if (/^\d+\.[\s\u200b]+$/.test(previous)) return true;
    // A German ordinal ("am 10. November", "im 2. Jahrhundert") continues the sentence; a number of three or more digits (a year, "zwischen 59 und 105.") ends it.
    if (lang == "de" && /(?:^|[^\p{L}\p{N}.])\d{1,2}\.[\s\u200b]+$/u.test(previous) && /^[\s\u200b]*\p{L}/u.test(next)) return true;
    // A Unicode boundary prevents matching an abbreviation inside a longer word.
    // Dotted forms are matched whole, not as a trailing single-letter initial.
    const match = previous.match(/(?:^|[^\p{L}\p{M}\p{N}_.])([\p{L}\p{M}]+(?:\.[\p{L}\p{M}]+)*)\.[\s\u200b]+$/u);
    if (!match) return false;
    // Spaced forms such as "z. B." and "i. d. R." are matched as the whole chain of parts.
    const spaced = previous.match(/(?:^|[^\p{L}\p{M}\p{N}_.])((?:[\p{L}\p{M}]+\.[\s\u200b]+)*[\p{L}\p{M}]+)\.[\s\u200b]+$/u);
    // The chain may start with an unrelated dotted word ("W. i. d. R."), so every tail is tried.
    const parts = spaced ? spaced[1].toLowerCase().split(/\.[\s\u200b]+/) : [];
    const chains = parts.map((part, i) => parts.slice(i).join("."));
    if (chains.some(chain => prefixWords.has(chain))) return true;
    const abbreviation = match[1];
    const normalized = abbreviation.replace(/[\s\u200b]/g, "").toLowerCase();
    // Join inside a spaced form while the parts so far begin a listed abbreviation.
    const nextComponent = next.match(/^([\p{L}\p{M}]+)\./u);
    if (nextComponent) {
      const starts = chains.map(chain => chain + "." + nextComponent[1].toLowerCase());
      if ([...prefixWords, ...ambiguousWords].some(word => starts.some(start => word == start || word.startsWith(start + ".")))) return true;
    }
    if (prefixWords.has(normalized)) return true;
    const following = next.replace(/^[\s\u200b"'“‘«(\[（]+/u, "");
    // A gloss such as "lit. 'Rhine of the lake'" opens a quotation right after the abbreviation.
    const continues = /^[\p{Ll}\p{N}]/u.test(following) || /^[\s\u200b]*["'“‘«(]/u.test(next);
    if (ambiguousWords.has(normalized) || chains.some(chain => ambiguousWords.has(chain)) || /^(?:\p{Lu}\.)+\p{Lu}$/u.test(abbreviation)) return continues;
    // Personal initials, including Cyrillic and accented Latin letters.
    return /^\p{Lu}$/u.test(abbreviation) && /^\p{L}/u.test(following);
  };
}

/** Space-separated text across scripts; punctuation stays with preceding text. */
function SpaceDelimitedPunctuator(language = "en") {
  const continuesAfterAbbreviation = createAbbreviationMatcher(language);
  this.getParagraphs = function(text) {
    return recombine(text.split(/((?:\r?\n\s*){2,})/));
  }
  this.getSentences = function(text) {
    // Also Arabic/Urdu endings, Hebrew sof pasuq, Indic danda, Myanmar and Khmer.
    // Those marks do not require a following space to establish a boundary.
    return recombine(text.split(/([.!?]+["'”’»）)\]}」』】]*[\s\u200b]+|[؟۔׃।॥။៕។]+["'”’»）)\]}」』】]*[\s\u200b]*)/), continuesAfterAbbreviation);
  }
  this.getPhrases = function(sentence) {
    return recombine(sentence.split(/([,;:]\s+|[،؛၊]\s*|\s-+\s+|—\s*)/));
  }
  this.getWords = function(sentence) {
    var tokens = sentence.split(/([~@#%^*_+=<>]|[\s\-—/]+|\.(?=\w{2,})|,(?=[0-9]))/);
    var result = [];
    var leadingSeparators = "";
    for (var i=0; i<tokens.length; i+=2) {
      if (tokens[i]) {
        result.push(leadingSeparators + tokens[i]);
        leadingSeparators = "";
      }
      if (i+1 < tokens.length) {
        if (/^[~@#%^*_+=<>]$/.test(tokens[i+1])) {
          result.push(leadingSeparators + tokens[i+1]);
          leadingSeparators = "";
        }
        else if (result.length) result[result.length-1] += tokens[i+1];
        else leadingSeparators += tokens[i+1];
      }
    }
    if (leadingSeparators) result.push(leadingSeparators);
    return result;
  }
  function recombine(tokens, nonPunc) {
    var result = [];
    for (var i=0; i<tokens.length; i+=2) {
      var part = (i+1 < tokens.length) ? (tokens[i] + tokens[i+1]) : tokens[i];
      if (part) {
        if (nonPunc && result.length && nonPunc(result[result.length-1], part)) result[result.length-1] += part;
        else result.push(part);
      }
    }
    return result;
  }
}

/** Dictionary-backed boundaries for languages that do not separate words by spaces. */
function DictionaryPunctuator(language) {
  SpaceDelimitedPunctuator.call(this, language);
  // Older engines retain space-based splitting plus safe oversized-word slicing.
  if (typeof Intl.Segmenter !== "function") return;
  const segmenter = new Intl.Segmenter(language, {granularity: "word"});
  this.getWords = function(text) {
    const result = [];
    let leading = "";
    for (const {segment, isWordLike} of segmenter.segment(text)) {
      if (isWordLike) {
        result.push(leading + segment);
        leading = "";
      } else if (result.length) result[result.length - 1] += segment;
      else leading += segment;
    }
    if (leading) result.push(leading);
    return result;
  };
}

function EastAsianPunctuator() {
  this.getParagraphs = function(text) {
    return recombine(text.split(/((?:\r?\n\s*){2,})/));
  }
  this.getSentences = function(text) {
    return recombine(text.split(/([.!?]+["'”’»）)\]}」』】]*[\s\u200b]+|[。！？]+["'”’»）)\]}」』】]*[\s\u200b]*)/));
  }
  this.getPhrases = function(sentence) {
    return recombine(sentence.split(/([,;:]\s+|[\u2025\u2026\u3000\u3001\uff0c\uff1b]+)/));
  }
  this.getWords = function(sentence) {
    // Keep character-based counting, but never split a Unicode code point.
    // Attach whitespace to a neighboring token instead of deleting it.
    const result = [];
    let leadingWhitespace = "";
    for (const character of sentence) {
      if (/\s/u.test(character)) {
        if (result.length) result[result.length - 1] += character;
        else leadingWhitespace += character;
      } else {
        result.push(leadingWhitespace + character);
        leadingWhitespace = "";
      }
    }
    if (leadingWhitespace) result.push(leadingWhitespace);
    return result;
  }
  function recombine(tokens) {
    var result = [];
    for (var i=0; i<tokens.length; i+=2) {
      if (i+1 < tokens.length) result.push(tokens[i] + tokens[i+1]);
      else if (tokens[i]) result.push(tokens[i]);
    }
    return result;
  }
}

function createWordReplacer(rules) {
  const regexRules = rules.filter(rule => rule.pattern)
  const replaceLiteralWords = createLiteralWordReplacer(rules.filter(rule => !rule.pattern))
  return text => {
    text = replaceLiteralWords(text)
    for (const rule of regexRules) text = text.replace(rule.pattern, rule.to)
    return text
  }
}

function createLiteralWordReplacer(rules) {
  if (!rules.length) return text => text
  const lookup = Object.create(null)
  rules.forEach(rule => lookup[rule.from.toLowerCase()] = rule.to)

  const sources = rules
    .map(rule => rule.from)
    .sort((a, b) => b.length - a.length)
    .map(from => from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))

  const pattern = new RegExp(
    "(^|[^\\p{L}\\p{N}_])(" + sources.join("|") + ")(?=$|[^\\p{L}\\p{N}_])",
    "giu"
  )
  return text => text.replace(pattern, (match, prefix, source) => {
    const key = source.toLowerCase()
    return prefix + (key in lookup ? lookup[key] : source)
  })
}
