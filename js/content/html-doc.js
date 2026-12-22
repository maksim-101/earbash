// The publication date a news page states, as a calendar date "YYYY-MM-DD" taken as written (no time zone shift).
var readAloudArticleDate = {
  find: function(doc, title) {
    var meta = doc.querySelector("meta[property='article:published_time'], meta[name='article:published_time'], meta[itemprop='datePublished']")
    var date = meta && this.parse(meta.getAttribute("content"))
    if (!date) {
      doc.querySelectorAll("script[type='application/ld+json']").forEach(function(script) {
        if (!date) try { date = readAloudArticleDate.fromJsonLd(JSON.parse(script.textContent)) } catch (err) {}
      })
    }
    // Microdata on an element that is not a <meta> (Blogger: <abbr itemprop=datePublished title=…> in the post footer),
    // taken from the title's own item, else after the title, so a list of other posts above it does not lend its date.
    if (!date) {
      var marks = Array.prototype.slice.call(doc.querySelectorAll("[itemprop='datePublished']"))
      var item = title && title.closest && title.closest("[itemscope]")
      // A property belongs to the nearest item above it, so a post card inside a page-wide item keeps its own date.
      var itemOf = function(el) {return (el.hasAttribute("itemscope") ? el.parentElement : el).closest("[itemscope]")}
      if (item) marks = marks.filter(function(el) {return itemOf(el) == item})
      else if (title && title.compareDocumentPosition) marks = marks.filter(function(el) {return title.compareDocumentPosition(el) & 4})
      marks.forEach(function(el) {
        ;["content", "datetime", "title"].forEach(function(name) {date = date || readAloudArticleDate.parse(el.getAttribute(name))})
      })
    }
    if (!date && title) date = this.afterTitle(doc, title)
    return date
  },
  fromJsonLd: function(node) {
    if (!node || typeof node != "object") return null
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) { var found = this.fromJsonLd(node[i]); if (found) return found }
      return null
    }
    return this.parse(node.datePublished) || this.fromJsonLd(node["@graph"])
  },
  // A <time datetime> or a written date in the first few hundred characters after the title (the byline line).
  afterTitle: function(doc, title) {
    var walker = doc.createTreeWalker(doc.body, 5, null)
    walker.currentNode = title
    var seen = 0, longParagraphs = 0
    for (var node = walker.nextNode(); node && seen < 400; node = walker.nextNode()) {
      if (node.nodeType == 1) {
        var datetime = node.tagName == "TIME" && this.parse(node.getAttribute("datetime"))
        if (datetime) return datetime
        // A written date inside a long paragraph is history in the prose; past a dek and the lede, only a <time> still dates the article.
        if (this.isLong(node)) longParagraphs++
      }
      else if (!title.contains(node)) {
        var paragraph = node.parentElement && readAloudPrune.paragraphOf(node.parentElement)
        var date = longParagraphs < 2 && !(paragraph && this.isLong(paragraph)) && this.fromText(node.nodeValue)
        if (date) return date
        seen += node.nodeValue.trim().length
      }
    }
    return null
  },
  isLong: function(el) {
    return readAloudPrune.isParagraph(el) && el.textContent.replace(/\s+/g, " ").trim().length > 200
  },
  parse: function(value) {
    var match = /^\s*(\d{4})-(\d{2})-(\d{2})/.exec(value || "")
    return match ? match[1] + "-" + match[2] + "-" + match[3] : null
  },
  fromText: function(text) {
    var match = /(?:^|[^\d.])(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})(?!\.?\d)/.exec(text) || /(?:^|\D)(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(text)
    var parts = match && (match[1].length == 4 ? [match[1], match[2], match[3]] : [match[3], match[2], match[1]])
    return parts ? this.format(parts[0], parts[1], parts[2]) : this.fromWritten(text)
  },
  format: function(year, month, day) {
    month = Number(month)
    day = Number(day)
    if (month < 1 || month > 12 || day < 1 || day > 31) return null
    return year + "-" + ("0" + month).slice(-2) + "-" + ("0" + day).slice(-2)
  },
  // "1st September 2026", "1 September 2026", "1. September 2026", "September 1, 2026"; English and German month names.
  months: {january: 1, januar: 1, jan: 1, february: 2, februar: 2, feb: 2, march: 3, "märz": 3, maerz: 3, mar: 3, "mär": 3, april: 4, apr: 4, may: 5, mai: 5,
    june: 6, juni: 6, jun: 6, july: 7, juli: 7, jul: 7, august: 8, aug: 8, september: 9, sept: 9, sep: 9, october: 10, oktober: 10, oct: 10, okt: 10,
    november: 11, nov: 11, december: 12, dezember: 12, dec: 12, dez: 12},
  fromWritten: function(text) {
    var word = "([A-Za-z\u00e4]{3,9})\\.?"
    var dayFirst = new RegExp("(?:^|[^\\d])(\\d{1,2})(?:st|nd|rd|th|\\.)?\\s+(?:of\\s+)?" + word + ",?\\s+(\\d{4})(?!\\d)", "g")
    var monthFirst = new RegExp("(?:^|[^A-Za-z\u00e4])" + word + "\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})(?!\\d)", "g")
    var found = null
    var self = this
    text.replace(dayFirst, function(all, day, name, year) { found = found || self.named(year, name, day) })
    if (!found) text.replace(monthFirst, function(all, name, day, year) { found = found || self.named(year, name, day) })
    return found
  },
  // A text that is the given date alone ("Saturday, May 25, 2019", "Posted 31st December 2024"): the page's own date line,
  // which the reader replaces with the date it reads after the title. A sentence that starts with the date is prose.
  isDateLine: function(text, date) {
    if (text.length > 60 || this.fromText(text) != date) return false
    var rest = text.toLowerCase().replace(/\b\d{1,2}[:.]\d{2}\b/g, " ").replace(/\d+(?:st|nd|rd|th)?/g, " ").replace(/[\p{L}]+/gu, function(word) {
      return readAloudArticleDate.monthOf(word) || readAloudArticleDate.dateWords.indexOf(word) >= 0 ? " " : word
    })
    return !/[\p{L}\p{N}]/u.test(rest)
  },
  dateWords: ["posted", "published", "veröffentlicht", "am", "on", "of", "at", "um", "uhr", "pm",
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "mon", "tue", "wed", "thu", "fri", "sat", "sun",
    "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag", "sonntag"],
  // Own keys only: a word such as "constructor" is not a month.
  monthOf: function(word) {
    return Object.prototype.hasOwnProperty.call(this.months, word) ? this.months[word] : null
  },
  named: function(year, name, day) {
    var month = this.monthOf(name.toLowerCase())
    return month ? this.format(year, month, day) : null
  },
  // The page's language with its region; og:locale fills a missing region, and bare English reads day first.
  locale: function(doc) {
    var lang = (doc.documentElement.lang || "").replace(/_/g, "-")
    var og = doc.querySelector("meta[property='og:locale']")
    var ogLocale = og && (og.getAttribute("content") || "").replace(/_/g, "-")
    if (lang.indexOf("-") < 0 && ogLocale && (!lang || ogLocale.toLowerCase().indexOf(lang.toLowerCase() + "-") == 0)) lang = ogLocale
    return lang.toLowerCase() == "en" ? "en-GB" : lang
  },
  spoken: function(date, lang) {
    var parts = date.split("-").map(Number)
    var options = {dateStyle: "long", timeZone: "UTC"}
    var format
    try { format = new Intl.DateTimeFormat(lang || undefined, options) }
    catch (err) { format = new Intl.DateTimeFormat(undefined, options) }
    return format.format(Date.UTC(parts[0], parts[1] - 1, parts[2]))
  }
}

// Rules for what an article's prose is not. Shared by the locator path in readAloudDoc.
var readAloudPrune = {
  // Subtrees that are never read.
  selector: "figure:not(:has(blockquote)), figcaption, picture, table, pre, aside, nav, footer, dialog, form, button, select, textarea, noscript, script, style, svg, [role=dialog], [aria-modal=true], [aria-hidden=true], [hidden], [role=navigation], [role=complementary], [role=contentinfo], [type=poll], [type=relatedArticleTeaser]",
  // class, id, aria-label and data-* tokens that mark a block as page furniture; stems match by prefix, exact words by whole token.
  stems: ["byline", "author", "share", "social", "related", "recommend", "newsletter", "subscri", "promo", "teaser", "card", "comment", "caption", "gallery", "credit", "kicker", "label", "meta", "sponsor", "reference", "reflist", "bibliograph", "footnote", "infobox", "navbox", "breadcrumb", "consent", "cookie"],
  exact: ["bio", "tag", "tags", "ad", "ads", "button", "btn"],
  // A sign-in or registration gate set between an article's paragraphs (id="sign-in-gate"); "gate" alone can name
  // a metered body wrapper that holds the article itself.
  gateWords: ["sign", "signin", "register", "registration", "login"],
  // Inline elements (links, spans, sup) are pruned only by these stems, never by the block stems.
  inlineStems: ["reference", "footnote", "editsection"],
  inlineExact: ["ref"],
  // A heading that opens a reference or link section ("Notes", "Notes and references"); the section ends at the next heading of the same or a higher level.
  refHeading: (function(names) {return new RegExp("^(?:" + names + ")(?:\\s*(?:,|and|und|&)\\s*(?:" + names + "))*[\\s:.]*$", "i")})(
    "literatur|weblinks?|links|einzelnachweise|anmerkungen|siehe auch|quellen|references|notes|further reading|external links|bibliography|see also|sources"),
  // "References[edit]", "Literatur (Auswahl)", "References#": edit links, anchors and a short qualifier do not change what the section is.
  isRefHeading: function(text) {
    return this.refHeading.test(text.replace(/\s*(\[[^\]]*\]|\([^)]{1,20}\)|[#\u00b6\u00a7])\s*$/, ""))
  },
  tokens: function(text) {
    return String(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean).flatMap(function(word) {
      var parts = word.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").split(" ")
      return parts.every(function(part) {return part.length >= 3}) ? parts.map(function(part) {return part.toLowerCase()}) : [word.toLowerCase()]
    })
  },
  blockHit: function(tokens) {
    var self = this
    if (tokens.indexOf("gate") >= 0 && tokens.some(function(token) {return self.gateWords.indexOf(token) >= 0})) return true
    return tokens.some(function(token) {return self.exact.indexOf(token) >= 0 || self.stems.some(function(stem) {return token.indexOf(stem) == 0})})
  },
  inlineHit: function(tokens) {
    var self = this
    return tokens.some(function(token) {return self.inlineExact.indexOf(token) >= 0 || self.inlineStems.some(function(stem) {return token.indexOf(stem) == 0})})
  },
  // "106 Likes", "35 Kommentare", "229 Personen gefällt dieser Artikel": engagement counters, not prose; "1 / 6": a photo's place in a gallery.
  isCountLine: function(text) {
    if (/^\d{1,3}\s*\/\s*\d{1,3}\.?$/.test(text)) return true
    var count = "\\d[\\d.,'\u2019\\s]*(?:[kKmM]|Tsd\\.?|Mio\\.?)?"
    return new RegExp("^" + count + "\\s*(?:likes?|kommentare?|comments?|abstimmungen|votes?|views?|aufrufe|shares?|reactions?|reaktionen|mal geteilt)\\.?$", "i").test(text)
      || new RegExp("^" + count + "\\s+(?:personen|leute|people|users|readers|leser|nutzer)\\b.{0,40}\\b(?:gef\u00e4llt|gef\u00e4llen|likes?|liked|found this)\\b", "i").test(text)
  },
  // "(ju)", "(dpa)", "(dpa/afp)": an editor's initials or an agency credit.
  isCreditLine: function(text) {
    return /^\(\p{L}{1,8}(?:\s*[\/,;]\s*\p{L}{1,8})*\)\.?$/u.test(text)
  },
  // The names the page gives as the article's author: meta tags and JSON-LD.
  authorNames: function(doc) {
    var names = []
    doc.querySelectorAll("meta[name='author'], meta[property='article:author']").forEach(function(meta) {
      var content = (meta.getAttribute("content") || "").trim()
      if (content && !/^https?:/.test(content)) names.push(content)
    })
    var collect = function(node) {
      if (!node || typeof node != "object") return
      if (Array.isArray(node)) return node.forEach(collect)
      if (node.author) [].concat(node.author).forEach(function(author) {
        var name = typeof author == "string" ? author : author && author.name
        if (name) names.push(String(name).trim())
      })
      collect(node["@graph"])
    }
    doc.querySelectorAll("script[type='application/ld+json']").forEach(function(script) {
      try { collect(JSON.parse(script.textContent)) } catch (err) {}
    })
    return names.filter(function(name) {return name.length >= 5})
  },
  // A paragraph is a <p>, or an inline element (a span) that the page lays out as a block holding its own text.
  isParagraph: function(el) {
    if (el.tagName == "P") return true
    if (!/^(SPAN|FONT|A|EM|I|B|STRONG|SMALL|LABEL|Q|CITE)$/.test(el.tagName)) return false
    var ownText = Array.prototype.some.call(el.childNodes, function(node) {return node.nodeType == 3 && node.nodeValue.trim().length >= 3})
    return ownText && /^(block|list-item|flow-root)$/.test(getComputedStyle(el).display)
  },
  paragraphOf: function(el) {
    for (var node = el; node && node != document.body; node = node.parentElement) if (this.isParagraph(node)) return node
    return null
  },
  // The outermost elements of a list, in list order.
  outermost: function(elements) {
    var set = new Set(elements)
    return elements.filter(function(el) {
      for (var parent = el.parentElement; parent; parent = parent.parentElement) if (set.has(parent)) return false
      return true
    })
  }
}


var readAloudDoc = new function() {
  var self = this;

  this.ignoreTags = "read-aloud-reader, select, textarea, button, label, audio, video, dialog, embed, menu, nav, noframes, noscript, object, script, style, svg, aside, footer, #footer, .no-read-aloud, [aria-hidden=true]";

  this.getCurrentIndex = function() {
    return 0;
  }

  this.getTexts = async function(index) {
    if (index == 0) {
      return locateArticle() || parse()
    }
    else return null;
  }

  this.getSelectedText = async function() {
    return window.getSelection().toString().trim()
  }



  var BLOCK = "p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, table, figure, figcaption, dl"
  var MIN_ARTICLE_CHARS = 500
  var MIN_KEPT_SHARE = 0.2
  var MIN_INLINE_PARAGRAPH = 80
  var extraPruned = new Set()

  // Mozilla Readability finds the article on a clone; its blocks are mapped back to the live page by data-ra-id stamps.
  function locateArticle() {
    var live = []
    extraPruned = new Set()
    try {
      document.querySelectorAll("*").forEach(function(el) {
        var hit = el.matches(BLOCK)
        if (!hit && /^(DIV|SECTION|ARTICLE|MAIN)$/.test(el.tagName))
          hit = Array.prototype.some.call(el.childNodes, function(node) {return node.nodeType == 3 && node.nodeValue.trim().length >= 3}) || inlineOnly(el) || inlineLines(el) || emphasisLine(el)
        if (!hit) hit = readAloudPrune.isParagraph(el)
        if (hit) {
          el.setAttribute("data-ra-id", String(live.length))
          live.push(el)
        }
      })
      var article = new Readability(document.cloneNode(true)).parse()
      // Readability's own text decides whether the page has an article: a paywalled teaser keeps under 500 characters once
      // its byline and caption are pruned, and the whole-page fallback would read them.
      if (!article || !article.content || normalize(article.textContent).length < MIN_ARTICLE_CHARS) return null
      var keptAll = keptBlocks(article.content, live)
      keptAll = keptAll.concat(twinSections(keptAll, live))
      var kept = readAloudPrune.outermost(keptAll.concat(strandedHeadings(live, keptAll))).sort(inPageOrder)
      if (!kept.length) return null
      findExtraPruned(live)
      markClosingNotes(kept)
      var refSkip = referenceSections(live)
      var titleEl = findTitle(kept, normalize(article.title || ""))
      var title = titleEl ? normalize(titleEl.textContent) : normalize(article.title || "")
      var blocks = []
      kept.forEach(function(el) {
        if (el == titleEl || refSkip.has(el) || isPruned(el) || setAside(el) || isBracketNote(el) || !el.getClientRects().length) return
        // A bold or italic line above the headline is its label ("Opinion"), not a heading of the article.
        if (titleEl && emphasisLine(el) && el.compareDocumentPosition(titleEl) & Node.DOCUMENT_POSITION_FOLLOWING) return
        var level = /^H[1-6]$/.test(el.tagName) ? Number(el.tagName[1]) : 0
        blocks.push({level: level, texts: blockTexts(el, live, keptAll)})
      })
      // A heading with nothing read under it, before the next heading of its level or a higher one, heads a section of furniture.
      var texts = [], next = 0
      for (var i = blocks.length - 1; i >= 0; i--) {
        var block = blocks[i]
        if (!block.texts.length || (block.level && next <= block.level)) continue
        next = block.level || 7
        texts = block.texts.concat(texts)
      }
      texts = texts.filter(function(text) {return text != title})
      if (title) texts.unshift(title)
      if (texts.length < (title ? 2 : 1)) return null
      // Readability found far more article than reached the reader: blocks were lost mapping back to the page, so the whole-page reading takes over.
      if (normalize(texts.join(" ")).length < MIN_KEPT_SHARE * normalize(article.textContent).length) return null
      return withDate(texts, titleEl, title ? 0 : -1)
    }
    catch (err) {
      console.error(err)
      return null
    }
    finally {
      live.forEach(function(el) {el.removeAttribute("data-ra-id")})
    }
  }

  function normalize(text) {
    return String(text).replace(/\s+/g, " ").trim()
  }

  function keptBlocks(html, live) {
    var out = document.implementation.createHTMLDocument("")
    out.body.innerHTML = html
    return Array.prototype.map.call(out.body.querySelectorAll("[data-ra-id]"), function(el) {return live[Number(el.getAttribute("data-ra-id"))]}).filter(Boolean)
  }

  // A site that splits the article body into sections between ad slots can leave Readability with the first section only;
  // sibling sections built like it, holding paragraphs on the same element path, are the rest of the article.
  function twinSections(keptAll, live) {
    if (!keptAll.length) return []
    var section = keptAll[0].parentElement
    while (section && !keptAll.every(function(el) {return section.contains(el)})) section = section.parentElement
    var alone = function(node) {
      return Array.prototype.every.call(node.parentElement.children, function(sibling) {return sibling == node || !hasParagraph(sibling)})
    }
    while (section && section.parentElement && section.parentElement != document.body && alone(section)) section = section.parentElement
    if (!section || !section.parentElement || section == document.body) return []
    var path = function(el, top) {
      var parts = []
      for (var node = el; node != top; node = node.parentElement) parts.push(node.tagName + "." + (node.getAttribute("class") || ""))
      return parts.join("<")
    }
    var paths = new Set(keptAll.filter(readAloudPrune.isParagraph).map(function(p) {return path(p, section)}))
    var twins = Array.prototype.filter.call(section.parentElement.children, function(sibling) {
      return sibling != section && sibling.tagName == section.tagName && sibling.getAttribute("class") == section.getAttribute("class") &&
        live.some(function(p) {return sibling.contains(p) && readAloudPrune.isParagraph(p) && paths.has(path(p, sibling))})
    })
    return live.filter(function(el) {return twins.some(function(twin) {return twin.contains(el)})})
  }

  // Readability drops headings whose class names look like page chrome ("header-anchor"); a heading next to kept blocks belongs to the article.
  function strandedHeadings(live, keptAll) {
    var keptSet = new Set(keptAll)
    var isKept = function(sibling) {
      return sibling && (keptSet.has(sibling) || keptAll.some(function(el) {return sibling.contains(el)}))
    }
    return live.filter(function(el) {
      return /^H[2-6]$/.test(el.tagName) && !keptSet.has(el) && (isKept(el.previousElementSibling) || isKept(el.nextElementSibling))
    })
  }

  // A copyright credit, or an italic closing note after the last paragraph, is not article prose.
  function markClosingNotes(kept) {
    kept.forEach(function(el) {
      if (/^(\u00a9|\(c\)|copyright\b)/i.test(normalize(el.textContent))) extraPruned.add(el)
    })
    var last = kept.filter(function(el) {return !extraPruned.has(el)}).slice(-1)[0]
    // A bold or italic line of its own at the very end heads nothing: a sign-off.
    if (last && emphasisLine(last)) extraPruned.add(last)
    else if (last && readAloudPrune.isParagraph(last) && normalize(last.textContent).length <= 200) {
      var italic = Array.prototype.filter.call(last.children, function(child) {return /^(EM|I)$/.test(child.tagName)})
      var italicChars = italic.reduce(function(sum, child) {return sum + normalize(child.textContent).length}, 0)
      if (italicChars >= 0.9 * normalize(last.textContent).length) extraPruned.add(last)
    }
  }

  // A container whose content is only inline elements (text split into spans and links) is laid out as one paragraph;
  // under a sentence's length it is more often a credit, a counter or a link line than prose.
  function inlineOnly(el) {
    var children = el.children
    if (!children.length || normalize(el.textContent).length < MIN_INLINE_PARAGRAPH) return false
    for (var i = 0; i < children.length; i++) if (!isInline(children[i])) return false
    return true
  }

  // A short line of its own in bold or italic (a blog's section heading or greeting written as a <div>).
  function emphasisLine(el) {
    var text = normalize(el.textContent)
    if (text.length < 3 || text.length > 200 || !el.children.length) return false
    for (var i = 0; i < el.children.length; i++) if (!isInline(el.children[i])) return false
    if (textWithin(el, function(node) {return /^(B|STRONG|I|EM)$/.test(node.tagName)}) != text) return false
    // A line that leads into links to other pages ("If you liked this post, you might also like:") is not a heading.
    var next = el.nextElementSibling
    while (next && !normalize(next.textContent)) next = next.nextElementSibling
    return !next || textWithin(next, function(node) {return node.tagName == "A" && isOtherPage(node)}) != normalize(next.textContent)
  }

  // A body whose lines are inline elements split by <br> (each line in its own <span>), with images between them.
  function inlineLines(el) {
    var hasBreak = false, text = 0
    for (var i = 0; i < el.children.length; i++) {
      var child = el.children[i]
      if (child.tagName == "BR") hasBreak = true
      else if (isInline(child)) text += normalize(child.textContent).length
    }
    return hasBreak && text >= MIN_INLINE_PARAGRAPH
  }

  function hasParagraph(root) {
    return Array.prototype.some.call(root.querySelectorAll("*"), readAloudPrune.isParagraph)
  }

  function inPageOrder(a, b) {
    return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
  }

  // The first visible h1/h2 inside the article's region, preferring the one the locator named; else the page's first h1.
  function findTitle(kept, locatorTitle) {
    var first = kept[0]
    var scope = first.closest("article, main, [role=main]") || document.body
    var usable = function(h) {
      var length = normalize(h.textContent).length
      return length >= 3 && length <= 250 && !isPruned(h) && h.getClientRects().length
    }
    var headings = Array.prototype.filter.call(scope.querySelectorAll("h1, h2"), usable)
    var h1s = Array.prototype.slice.call(document.querySelectorAll("h1"))
    // A headline outside the article element still outranks the article's section headings; a site logo (an h1 linking home) does not.
    var headline = function(h) {return usable(h) && !Array.prototype.some.call(h.querySelectorAll("a[href]"), linksHome)}
    // A blog's own name can be its only h1, with each post's title in an h3: such an h3 counts when it is the title
    // Readability found and no prose stands above it; a section heading further down does not.
    var h3s = Array.prototype.filter.call(scope.querySelectorAll("h3"), function(h) {
      return usable(h) && !kept.some(function(block) {
        return !block.contains(h) && block.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING && normalize(block.textContent).length >= 80
          && !isPruned(block) && block.getClientRects().length
      })
    })
    var all = headings.concat(h1s, h3s)
    for (var i = 0; i < all.length; i++) if (normalize(all[i].textContent) == locatorTitle) return all[i]
    return headings.filter(function(h) {return h.tagName == "H1"})[0] || h1s.filter(headline)[0] || headings[0] || h1s[0] || null
  }

  function isInline(el, style) {
    return /^inline/.test((style || getComputedStyle(el)).display)
  }

  // A floated single letter opening a paragraph (the Guardian's drop cap) is part of its word, though a float lays out as a block.
  function isDropCap(el, style) {
    return (style || getComputedStyle(el)).float == "left" && /^\p{L}$/u.test(el.textContent.trim())
  }

  // Footnote markers, right-floated pull quotes and fixed overlays; exponents and ordinals in a <sup> are read.
  function notRead(el, style) {
    if (el.matches(self.ignoreTags) || (el.tagName == "SUP" && isFootnoteMark(el))) return true
    style = style || getComputedStyle(el)
    return style.float == "right" || style.position == "fixed"
  }

  function isFootnoteMark(sup) {
    return !!sup.querySelector("a[href^='#']") || /^\s*(\[.*\]|\(.*\)|[*\u2020\u2021]+)\s*$/.test(sup.textContent)
  }

  // A note wholly in square brackets and in smaller type than the text around it ("[This post may contain advertising …]").
  function isBracketNote(el) {
    var text = normalize(el.textContent)
    if (!/^\[[^\[\]]+\]$/.test(text) || text.length > 400 || !el.parentElement) return false
    var parentSize = parseFloat(getComputedStyle(el.parentElement).fontSize)
    var ownText = Array.prototype.some.call(el.childNodes, function(node) {return node.nodeType == 3 && node.nodeValue.trim()})
    return !ownText && Array.prototype.every.call(el.children, function(child) {
      return !normalize(child.textContent) || parseFloat(getComputedStyle(child).fontSize) < 0.95 * parentSize
    })
  }

  // A kept block is skipped when it, or a wrapper inside the article, is a pull quote or overlay.
  function setAside(el) {
    var scope = el.closest("article, main, [role=main]")
    for (var node = el; node && node != scope && node != document.body; node = node.parentElement) {
      if (notRead(node)) return true
      if (!scope) break
    }
    return false
  }

  function attributeHit(el) {
    var texts = [el.getAttribute("class"), el.id, el.getAttribute("aria-label")]
    for (var i = 0; i < el.attributes.length; i++) {
      var attr = el.attributes[i]
      if (attr.name.indexOf("data-") != 0 || attr.name == "data-ra-id") continue
      texts.push(attr.name.slice(5))
      if (attr.value.length < 80) texts.push(attr.value)
    }
    return readAloudPrune.blockHit(readAloudPrune.tokens(texts.filter(Boolean).join(" ")))
  }

  function prunedSelf(el, style) {
    if (el.matches(readAloudPrune.selector) || extraPruned.has(el) || notRead(el, style)) return true
    return isInline(el, style)
      ? readAloudPrune.inlineHit(readAloudPrune.tokens([el.getAttribute("class"), el.id].filter(Boolean).join(" ")))
      : attributeHit(el)
  }

  // Attribute rules stop at the article or main element: CMS classes there (tag-*, category-*) describe the whole page.
  function isPruned(el) {
    var attributesApply = true
    for (var node = el; node && node != document.body && node != document.documentElement; node = node.parentElement) {
      if (node.matches("article, main, [role=main]")) attributesApply = false
      if (node.matches(readAloudPrune.selector) || node.matches(self.ignoreTags) || extraPruned.has(node)) return true
      if (attributesApply && (node == el || !isInline(node)) && attributeHit(node)) return true
    }
    return false
  }

  // Section headings that open a reference list; every live block up to the next heading of the same or a higher level.
  function referenceSections(live) {
    var skip = new Set()
    var level = 0
    live.forEach(function(el) {
      var headingLevel = /^H[2-6]$/.test(el.tagName) ? Number(el.tagName[1]) : 0
      if (headingLevel && !isHidden(el)) {
        if (level && headingLevel <= level) level = 0
        if (readAloudPrune.isRefHeading(normalize(el.textContent))) level = headingLevel
      }
      if (level) skip.add(el)
    })
    return skip
  }

  function linksHome(link) {
    try { var url = new URL(link.getAttribute("href"), document.baseURI) } catch (err) { return false }
    return url.origin == location.origin && /^\/?(index\.\w+)?$/.test(url.pathname)
  }

  function isOtherPage(link) {
    var href = link.getAttribute("href") || ""
    if (!href || href[0] == "#" || /^(mailto|tel|javascript):/.test(href)) return false
    try { return new URL(href, document.baseURI).href.split("#")[0] != location.href.split("#")[0] }
    catch (err) { return false }
  }

  function largestAncestor(el, maxChars) {
    var top = el
    for (var parent = el.parentElement; parent && !parent.matches("article, main, [role=main], body"); parent = parent.parentElement) {
      if (normalize(parent.textContent).length > maxChars) break
      top = parent
    }
    return top
  }

  // Blocks that are not prose however they are classed: related-article cards, bold "more on this" teasers, author bios, notes under a table.
  function findExtraPruned(live) {
    var links = function(root) {return Array.prototype.filter.call(root.querySelectorAll("a[href]"), isOtherPage)}
    var labelOf = function(link) {return normalize(link.getAttribute("aria-label") || link.getAttribute("title") || link.textContent)}
    live.forEach(function(el) {
      if (/^H[2-6]$/.test(el.tagName)) {
        var heading = normalize(el.textContent)
        var card = largestAncestor(el, 300)
        var around = el.closest("a[href]")
        var candidates = links(card).concat(around && isOtherPage(around) ? [around] : [])
        var linked = heading.length >= 8 && candidates.some(function(link) {
          var label = labelOf(link)
          return label.indexOf(heading) >= 0 || (label.length >= 8 && heading.indexOf(label) >= 0)
        })
        if (linked) extraPruned.add(card)
      }
      else if (readAloudPrune.isParagraph(el)) {
        var text = normalize(el.textContent)
        var bold = Array.prototype.filter.call(el.children, function(child) {return /^(STRONG|B)$/.test(child.tagName)})
        var boldChars = bold.reduce(function(sum, child) {return sum + normalize(child.textContent).length}, 0)
        if (text && boldChars >= 0.9 * text.length && links(el).length) extraPruned.add(el)
      }
      else if (el.tagName == "TABLE") {
        var note = el.nextElementSibling
        var noteText = note ? normalize(note.textContent) : ""
        if (noteText && noteText.length <= 250 && /^(notes?|source|sources|quelle|quellen|anmerkung|hinweis|\*|\u2020|\u00b9)/i.test(noteText)) extraPruned.add(note)
      }
    })
    // A link standing outside running text ("Alle anzeigen", a topic to follow) and the small box around it.
    document.querySelectorAll("a[href]").forEach(function(link) {
      if (normalize(link.textContent).length < 2 || !isOtherPage(link) || link.closest("p, li, h1, h2, h3, h4, h5, h6, blockquote, dd, td, figcaption")) return
      var holder = link.parentElement
      while (holder && holder != document.body && isInline(holder)) holder = holder.parentElement
      if (!holder || inlineTextAround(holder, link) >= 3) return
      var box = largestAncestor(link, 300)
      if (box != link && !box.querySelector("h1")) extraPruned.add(box)
    })
    // An info box that calls on the reader to switch on, subscribe to or install something of the site's own.
    document.querySelectorAll("[type=infobox]").forEach(function(box) {
      if (/^(?:aktivier|abonnier|installier|folg)/i.test(normalize(box.textContent))) extraPruned.add(box)
    })
    // An embedded player and the small box around it: a video's title and channel shown over its thumbnail.
    document.querySelectorAll("iframe, video, embed, object").forEach(function(player) {
      var box = largestAncestor(player, 300)
      if (box != player && !box.querySelector("h1")) extraPruned.add(box)
    })
    var names = readAloudPrune.authorNames(document).map(function(name) {return name.toLowerCase()})
    document.querySelectorAll("a[href]").forEach(function(link) {
      var label = normalize(link.textContent)
      if (!link.matches("[rel~=author]") && names.indexOf(label.toLowerCase()) < 0) return
      // Prose that names the author (a sentence well beyond a byline) keeps the link.
      var block = link.closest("p, li, blockquote, dd, div")
      if (block && normalize(block.textContent).length > Math.max(2.5 * label.length, 120)) return
      var box = largestAncestor(link, 500)
      extraPruned.add(box)
    })
  }

  // Text of the holder's inline content other than the link: running text around a link means the link is part of prose.
  function inlineTextAround(holder, link) {
    var chars = 0
    for (var node = holder.firstChild; node; node = node.nextSibling) {
      if (node.nodeType == 3 || (node.nodeType == 1 && isInline(node))) chars += normalize(node.textContent).length
    }
    return chars - normalize(link.textContent).length
  }

  function isHidden(el, style) {
    style = style || getComputedStyle(el)
    return style.display == "none" || style.visibility == "hidden"
  }

  // A short block right after an image, in smaller type or centred: a caption written without <figcaption>.
  function isCaptionAfterImage(el, style) {
    var text = normalize(el.textContent)
    if (!text || text.length > 200 || /^H[1-6]$/.test(el.tagName)) return false
    var before = el.previousSibling
    while (before && ((before.nodeType == 3 && !before.nodeValue.trim()) || before.tagName == "BR")) before = before.previousSibling
    if (!before || before.nodeType != 1 || !before.querySelector("img, picture") || normalize(before.textContent)) return false
    var parentStyle = getComputedStyle(el.parentElement)
    var parentSize = parseFloat(parentStyle.fontSize)
    // All of its text in smaller type: none of it in the block's own text nodes or a child at the body's size.
    var ownText = Array.prototype.some.call(el.childNodes, function(node) {return node.nodeType == 3 && node.nodeValue.trim()})
    var smaller = !ownText && el.children.length > 0 && Array.prototype.every.call(el.children, function(child) {
      return !normalize(child.textContent) || parseFloat(getComputedStyle(child).fontSize) < 0.95 * parentSize
    })
    // Centred on its own: a body centred as a whole centres its prose too.
    return smaller || (style.textAlign == "center" && parentStyle.textAlign != "center")
  }

  // The lines after a post's last prose, in a body whose lines are split by <br> (no <p>): links to other pages standing
  // alone (a shop link, related posts), an italic note (an affiliate disclosure) and a bold line that only leads into such links.
  function tailNodes(root) {
    var skip = new Set()
    var containers = [root].concat(Array.prototype.slice.call(root.querySelectorAll("*"))).filter(function(el) {
      return Array.prototype.some.call(el.children, function(child) {return child.tagName == "BR"})
    })
    containers.forEach(function(container) {
      var lines = [[]]
      container.childNodes.forEach(function(node) {
        if (node.tagName == "BR") lines.push([])
        else if (node.nodeType == 1 && !normalize(node.textContent)) return
        else if (node.nodeType == 1 && !isInline(node)) lines.push([node], [])
        else if (node.nodeType == 1 || node.nodeValue.trim()) lines[lines.length - 1].push(node)
      })
      // A blank line before a line sets it apart as its own paragraph (a sign-off), not a heading of the links under it.
      lines.forEach(function(line, i) {line.gapBefore = i > 0 && !lines[i - 1].length})
      lines = lines.filter(function(line) {return line.length})
      if (lines.length < 3) return
      // A list of links to other pages under a bold lead-in ("Links to previous posts:"), wherever it stands in the post.
      lines.forEach(function(line, i) {
        if (!isLinkList(line)) return
        line.forEach(function(node) {skip.add(node)})
        // Only a line that leads into the list: a bold paragraph or a section heading above a list stays read.
        var lead = i > 0 && lines[i - 1]
        if (lead && lineKind(lead) == "bold" && lineText(lead).length <= 100 && /:$/.test(lineText(lead))) lead.forEach(function(node) {skip.add(node)})
      })
      // A list closing the post under a line that ends in a colon ("check out my websites:"), with at most one short note
      // (a date) between them: pointers away from the post, though the list may be written in sentences.
      var end = lines.length - 1
      if (isList(lines[end]) && !isLinkList(lines[end]) && endsPost(container, root)) {
        var leadAt = end - 1
        if (!/:$/.test(lineText(lines[leadAt])) && lineText(lines[leadAt]).length <= 30) leadAt--
        if (leadAt > 0 && /:$/.test(lineText(lines[leadAt])) && lineText(lines[leadAt]).length <= 150) {
          // The lines above stay with the post: the disclosure and link rules below look only at a post's last lines.
          lines.slice(leadAt).forEach(function(line) {line.forEach(function(node) {skip.add(node)})})
          return
        }
      }
      var onlyLinksAfter = true, italicSeen = false, tail = []
      for (var i = lines.length - 1; i >= 0; i--) {
        var kind = lineKind(lines[i])
        if (kind == "link") tail.push(lines[i])
        // One short italic note (a disclosure); a longer italic passage is the author's prose.
        else if (kind == "italic" && !italicSeen && normalize(lines[i].map(function(node) {return node.textContent}).join(" ")).length <= 250) {
          tail.push(lines[i]); onlyLinksAfter = false; italicSeen = true
        }
        else if (kind == "bold" && onlyLinksAfter && tail.length && !SENTENCE_END.test(lineText(lines[i]))) { tail.push(lines[i]); onlyLinksAfter = false }
        // A short plain heading over links to the site's own posts ("You might also like"); a sign-off above other sites' links stays.
        else if (!kind && onlyLinksAfter && tail.length && isHeadingLine(lines[i]) && !tail[tail.length - 1].gapBefore && tail.every(linksOwnSite)) {
          tail.push(lines[i]); onlyLinksAfter = false
        }
        // A link-up note over the links ("I am linking up to Mosaic Monday, …"); it ends the tail.
        else if (!kind && tail.some(function(line) {return lineKind(line) == "link"}) && /\b(link(ing)? up|link party|linky|verlinkt|verlinke)\b/i.test(lineText(lines[i]))) { tail.push(lines[i]); break }
        else break
      }
      if (i < 0) return
      tail.forEach(function(line) {line.forEach(function(node) {skip.add(node)})})
    })
    return skip
  }

  // Nothing with text follows the container inside the root: its last line is the post's last line.
  function endsPost(container, root) {
    for (var el = container; el && el != root; el = el.parentElement) {
      for (var next = el.nextSibling; next; next = next.nextSibling) {
        if (next.nodeType == 1 ? normalize(next.textContent) : next.nodeType == 3 && next.nodeValue.trim()) return false
      }
    }
    return true
  }

  function lineText(line) {
    return normalize(line.map(function(node) {return node.textContent}).join(" "))
  }

  // A list, or a block that holds nothing but lists.
  function isList(line) {
    return line.length == 1 && line[0].nodeType == 1 &&
      textWithin(line[0], function(el) {return /^(UL|OL)$/.test(el.tagName)}) == normalize(line[0].textContent)
  }

  // A list whose every item is a link to another page, with at most a date or a few words beside it.
  function isLinkList(line) {
    if (line.length != 1 || !/^(UL|OL)$/.test(line[0].tagName)) return false
    var items = Array.prototype.slice.call(line[0].children)
    return items.length >= 2 && items.every(function(item) {
      var links = Array.prototype.filter.call(item.querySelectorAll("a"), isOtherPage)
      var linked = links.map(function(link) {return normalize(link.textContent)}).join("").length
      return item.tagName == "LI" && linked && normalize(item.textContent).length - linked <= 20
    })
  }

  var SENTENCE_END = /[.!?]["'”’)\]]*$/

  // A few words with no sentence ending: a heading, not a sign-off.
  function isHeadingLine(line) {
    var text = lineText(line)
    return text.split(" ").length <= 5 && !/[,;]/.test(text) && !SENTENCE_END.test(text)
  }

  // Every link of the line goes to the same site as the page.
  function linksOwnSite(line) {
    // The whole host, "www." aside and a country ending after com, co, org or net aside (a blog's own posts under its .com.au address).
    var site = function(host) {return host.replace(/^www\./, "").replace(/\.(com|co|org|net)\.[a-z]{2}$/, ".$1")}
    var links = []
    line.forEach(function(node) {if (node.nodeType == 1) links = links.concat(node.tagName == "A" ? [node] : Array.prototype.slice.call(node.querySelectorAll("a")))})
    return links.length > 0 && links.every(function(link) {
      try { return site(new URL(link.getAttribute("href"), document.baseURI).hostname) == site(location.hostname) }
      catch (err) { return false }
    })
  }

  function linkedText(line) {
    return normalize(line.map(function(node) {
      return node.nodeType == 1 ? textWithin(node, function(el) {return el.tagName == "A" && isOtherPage(el)}) : ""
    }).join(" "))
  }

  function lineKind(line) {
    if (isLinkList(line)) return "link"
    var elements = line.filter(function(node) {return node.nodeType == 1})
    if (elements.length < line.length || !elements.length) return null
    var all = function(test) {return elements.every(function(el) {return textWithin(el, test) == normalize(el.textContent)})}
    // A link with at most a few words beside it ("Wednesday Around the World at Communal Global").
    // A sentence that opens with a link ("Fortescue Falls is simply stunning.") is prose.
    var linked = linkedText(line), text = lineText(line)
    if (linked && text.length - linked.length <= 20 && (!SENTENCE_END.test(text) || SENTENCE_END.test(linked))) return "link"
    if (all(function(node) {return /^(I|EM)$/.test(node.tagName)})) return "italic"
    if (all(function(node) {return /^(B|STRONG)$/.test(node.tagName)})) return "bold"
    return null
  }

  // The text of an element that sits inside it or its descendants matching the test.
  function textWithin(el, test) {
    if (test(el)) return normalize(el.textContent)
    var parts = []
    el.childNodes.forEach(function(child) {if (child.nodeType == 1) parts.push(textWithin(child, test))})
    return normalize(parts.join(" "))
  }

  // One text per paragraph of the block, leaving out pruned and hidden parts and blocks the locator dropped.
  function blockTexts(root, live, kept) {
    var liveSet = new Set(live), keptSet = new Set(kept)
    var tail = tailNodes(root)
    var text = ""
    var walk = function(node) {
      if (node.nodeType == 3) {
        if (!tail.has(node)) text += node.nodeValue.replace(/\s+/g, " ")
        return
      }
      if (node.nodeType != 1) return
      if (node != root) {
        var style = getComputedStyle(node)
        if (prunedSelf(node, style) || isHidden(node, style) || tail.has(node)) return
        if (liveSet.has(node) && !keptSet.has(node)) return
        if (!isInline(node, style) && isCaptionAfterImage(node, style)) return
      }
      if (node.tagName == "BR") {
        text += "\n"
        return
      }
      var block = node != root && !isInline(node, style) && !isDropCap(node, style)
      if (block) text += "\n\n"
      for (var child = node.firstChild; child; child = child.nextSibling) walk(child)
      if (block) text += "\n\n"
    }
    walk(root)
    return addMissingPunctuation(text).split(paragraphSplitter).map(normalize).filter(function(piece) {return piece && !readAloudPrune.isCountLine(piece) && !readAloudPrune.isCreditLine(piece)})
  }

  function parse() {
    //find blocks containing text
    var start = new Date();
    var textBlocks = findTextBlocks(50);
    var countChars = textBlocks.reduce(function(sum, elem) {return sum + getInnerText(elem).length}, 0);
    console.log("Found", textBlocks.length, "blocks", countChars, "chars in", new Date()-start, "ms");

    if (countChars < 1000) {
      textBlocks = findTextBlocks(3);
      var texts = textBlocks.map(getInnerText);
      console.log("Using lower threshold, found", textBlocks.length, "blocks", texts.join("").length, "chars");

      //trim the head and the tail
      var head, tail;
      var dist = new Gaussian();
      for (var i=0; i<texts.length && !head; i++) {
        if (i >= 3 && dist.isOutlier(texts[i].length)) head = i;
        else dist.add(texts[i].length);
      }
      dist = new Gaussian();
      for (var i=texts.length-1; i>=0 && !tail; i--) {
        if (i < texts.length-3 && dist.isOutlier(texts[i].length)) tail = i+1;
        else dist.add(texts[i].length);
      }
      if (head||tail) {
        textBlocks = textBlocks.slice(head||0, tail);
        console.log("Trimmed", head, tail);
      }
    }

    //mark the elements to be read
    var toRead = [];
    for (var i=0; i<textBlocks.length; i++) {
      toRead.push.apply(toRead, findHeadingsFor(textBlocks[i], textBlocks[i-1]));
      toRead.push(textBlocks[i]);
    }
    $(toRead).addClass("read-aloud");   //for debugging only

    //extract texts
    var texts = toRead.flatMap(getTexts).filter(isNotEmpty)
    var h1 = document.querySelector("h1")
    return withDate(texts, h1, h1 ? texts.indexOf(getInnerText(h1)) : -1)
  }

  // The date goes right after the title, once; without a title among the texts there is no place for it.
  function withDate(texts, titleEl, titleAt) {
    if (self.skipDate || !titleEl || titleAt < 0) return texts
    var date = readAloudArticleDate.find(document, titleEl)
    if (!date) return texts
    // The page's own date line near the title (some sites show one only in narrow windows) would read the date twice.
    var out = [], at = -1
    texts.forEach(function(text, i) {
      if (i == titleAt) at = out.length
      else if (Math.abs(i - titleAt) <= 5 && readAloudArticleDate.isDateLine(text, date)) return
      out.push(text)
    })
    out.splice(at + 1, 0, readAloudArticleDate.spoken(date, readAloudArticleDate.locale(document)))
    return out
  }

  function findTextBlocks(threshold) {
    var skipTags = "h1, h2, h3, h4, h5, h6, p, a[href], " + self.ignoreTags;
    var isTextNode = function(node) {
      return node.nodeType == 3 && node.nodeValue.trim().length >= 3;
    };
    var isParagraph = function(node) {
      return node.nodeType == 1 && $(node).is("p:visible") && getInnerText(node).length >= threshold;
    };
    var hasTextNodes = function(elem) {
      return someChildNodes(elem, isTextNode) && getInnerText(elem).length >= threshold;
    };
    var hasParagraphs = function(elem) {
      return someChildNodes(elem, isParagraph);
    };
    var containsTextBlocks = function(elem) {
      var childElems = $(elem).children(":not(" + skipTags + ")").get();
      return childElems.some(hasTextNodes) || childElems.some(hasParagraphs) || childElems.some(containsTextBlocks);
    };
    var addBlock = function(elem, multi) {
      if (multi) $(elem).data("read-aloud-multi-block", true);
      textBlocks.push(elem);
    };
    var walk = function() {
      if ($(this).is("frame, iframe")) try {walk.call(this.contentDocument.body)} catch(err) {}
      else if ($(this).is("dl")) addBlock(this);
      else if ($(this).is("ol, ul")) {
        var items = $(this).children().get();
        if (items.some(hasTextNodes)) addBlock(this);
        else if (items.some(hasParagraphs)) addBlock(this, true);
        else if (items.some(containsTextBlocks)) addBlock(this, true);
      }
      else if ($(this).is("tbody")) {
        var rows = $(this).children();
        if (rows.length > 3 || rows.eq(0).children().length > 3) {
          if (rows.get().some(containsTextBlocks)) addBlock(this, true);
        }
        else rows.each(walk);
      }
      else {
        if (hasTextNodes(this)) addBlock(this);
        else if (hasParagraphs(this)) addBlock(this, true);
        else $(this).add(this.shadowRoot).children(":not(" + skipTags + ")").each(walk);
      }
    };
    var textBlocks = [];
    walk.call(document.body);
    return textBlocks.filter(function(elem) {
      return $(elem).is(":visible") && $(elem).offset().left >= 0;
    })
  }

  function Gaussian() {
    var count = 0, mean = 0, squaredDeviations = 0;
    this.add = function(value) {
      // Welford's update avoids rescanning chunks and subtracting large squares.
      var delta = value - mean;
      mean += delta / ++count;
      squaredDeviations += delta * (value - mean);
    };
    this.isOutlier = function(value) {
      // Population variance measures the spread of the chunks scanned so far.
      return value > mean + 2*Math.sqrt(squaredDeviations / count);
    };
  }

  function getTexts(elem) {
    var toHide = $(elem).find(":visible").filter(dontRead).hide();
    $(elem).find("ol").addBack("ol").each(addNumbering);
    var texts = $(elem).data("read-aloud-multi-block")
      ? $(elem).children(":visible").get().map(getText)
      : getText(elem).split(paragraphSplitter);
    $(elem).find(".read-aloud-numbering").remove();
    toHide.show();
    return texts;
  }

  function addNumbering() {
    var children = $(this).children();
    var text = children.length ? getInnerText(children.get(0)) : null;
    if (text && !text.match(/^[(]?(\d|[a-zA-Z][).])/))
      children.each(function(index) {
        $("<span>").addClass("read-aloud-numbering").text((index +1) + ". ").prependTo(this);
      })
  }

  function dontRead() {
    return notRead(this);
  }

  function getText(elem) {
    return addMissingPunctuation(elem.innerText).trim();
  }

  function addMissingPunctuation(text) {
    return text.replace(/(\w)(\s*?\r?\n)/g, "$1.$2");
  }

  function findHeadingsFor(block, prevBlock) {
    var result = [];
    var firstInnerElem = $(block).find("h1, h2, h3, h4, h5, h6, p").filter(":visible").get(0);
    var currentLevel = getHeadingLevel(firstInnerElem);
    var node = previousNode(block, true);
    while (node && node != prevBlock) {
      var ignore = $(node).is(self.ignoreTags);
      if (!ignore && node.nodeType == 1 && $(node).is(":visible")) {
        var level = getHeadingLevel(node);
        if (level < currentLevel) {
          result.push(node);
          currentLevel = level;
        }
      }
      node = previousNode(node, ignore);
    }
    return result.reverse();
  }

  function getHeadingLevel(elem) {
    var matches = elem && /^H(\d)$/i.exec(elem.tagName);
    return matches ? Number(matches[1]) : 100;
  }

  function previousNode(node, skipChildren) {
    if ($(node).is('body')) return null;
    if (node.nodeType == 1 && !skipChildren && node.lastChild) return node.lastChild;
    if (node.previousSibling) return node.previousSibling;
    if (node.parentNode) return previousNode(node.parentNode, true);
    return null;
  }

  function someChildNodes(elem, test) {
    var child = elem.firstChild;
    while (child) {
      if (test(child)) return true;
      child = child.nextSibling;
    }
    return false;
  }
}
