//includes html-doc.js

// Wikipedia's metadata dates the article's creation, not a publication worth reading out.
readAloudDoc.skipDate = true

readAloudDoc.ignoreTags += ", #siteNotice, #centralNotice, .cn-fundraising, .mw-editsection, .mw-jump-link, .navbox, .reflist, .references, .hatnote, .sistersitebox, .sisterproject, .ambox"

// Trailing link and source sections, by heading id (en, de). Reading stops being useful there.
var wikipediaUnreadSections = ["See_also", "Notes", "References", "Citations", "Sources", "Further_reading", "External_links",
  "Siehe_auch", "Literatur", "Weblinks", "Einzelnachweise", "Anmerkungen", "Fußnoten", "Quellen",
  "Kritische_Ausgaben", "Übersetzungen_und_Kommentare", "Übersetzungen", "Ausgaben", "Werke", "Editions", "Translations", "Bibliography"]

document.querySelectorAll("h2[id]").forEach(function(heading) {
  if (wikipediaUnreadSections.indexOf(heading.id) == -1) return
  var section = heading.closest("section[aria-labelledby]")
  if (section && section.getAttribute("aria-labelledby") == heading.id) {
    section.classList.add("no-read-aloud")
    return
  }
  // Legacy parser output: the section is the heading and its siblings up to the next h2.
  var start = heading.closest(".mw-heading") || heading
  start.classList.add("no-read-aloud")
  for (var node = start.nextElementSibling; node && !node.matches("h2, .mw-heading2"); node = node.nextElementSibling)
    node.classList.add("no-read-aloud")
})


// A definition list of bare terms followed (within one paragraph) by a list is a timetable under pseudo-headings: operator, then its lines.
document.querySelectorAll("dl").forEach(function(dl) {
  if (dl.querySelector("dd")) return
  var list = dl.nextElementSibling
  if (list && list.matches("p")) list = list.nextElementSibling
  if (!list || !list.matches("ul, ol")) return
  dl.classList.add("no-read-aloud")
  list.classList.add("no-read-aloud")
})
