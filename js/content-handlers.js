
var contentHandlers = [
  // Unsupported Sites --------------------------------------------------------
  {
    match: function(url) {
      return config.unsupportedSites.some(function(site) {
        return (typeof site == "string" && url.startsWith(site)) || (site instanceof RegExp && site.test(url));
      })
    },
    validate: function() {
      throw new Error(JSON.stringify({code: "error_page_unreadable"}));
    }
  },

  // Google Docs ---------------------------------------------------------------
  {
    match: function(url) {
      return url.startsWith("https://docs.google.com/document/d/")
    },
    validate: function() {
      if (this.alreadyAsked) return
      else this.alreadyAsked = true
      const perms = {
        origins: ["https://docs.google.com/document/d/"]
      }
      return brapi.permissions.contains(perms)
        .then(has => {
          if (!has) throw new Error(JSON.stringify({code: "error_add_permissions", perms: perms, reload: true}))
        })
    },
  },

  // Google Play Books ---------------------------------------------------------
  {
    match: function(url) {
      return /^https:\/\/play.google.com\/books\/reader/.test(url) || /^https:\/\/books.google.com\/ebooks\/app#reader/.test(url);
    },
    validate: function() {
      var perms = {
        permissions: ["webNavigation"],
        origins: ["https://books.googleusercontent.com/"]
      }
      return brapi.permissions.contains(perms)
        .then(function(has) {
          if (!has) throw new Error(JSON.stringify({code: "error_add_permissions", perms: perms}));
        })
    },
    getFrameId: function(frames) {
      var frame = frames.find(function(frame) {
        return frame.url.startsWith("https://books.googleusercontent.com/");
      })
      return frame && frame.frameId;
    },
    extraScripts: ["js/content/google-play-book.js"]
  },

  // OneDrive Doc -----------------------------------------------------------
  {
    match: function(url, title) {
      return url.startsWith("https://onedrive.live.com/edit.aspx") && title.includes(".docx")
        || /^https:\/\/[^/]+\.sharepoint\.com\//.test(url)
        || url.startsWith("https://www.dropbox.com/") && url.split("?")[0].endsWith(".docx")
    },
    targetOrigins: [
      "https://word-edit.officeapps.live.com/",
      "https://usc-word-edit.officeapps.live.com/",
    ],
    validate: function() {
      var perms = {
        permissions: ["webNavigation"],
        origins: this.targetOrigins
      }
      return brapi.permissions.contains(perms)
        .then(function(has) {
          if (!has) throw new Error(JSON.stringify({code: "error_add_permissions", perms: perms}));
        })
    },
    getFrameId: function(frames) {
      const frame = frames.find(frame => this.targetOrigins.some(origin => frame.url.startsWith(origin)))
      return frame && frame.frameId;
    },
    extraScripts: ["js/content/onedrive-doc.js"]
  },

  // Chegg NEW --------------------------------------------------------------
  {
    match: function(url) {
      return /^https:\/\/www\.chegg\.com\/reader\//.test(url);
    },
    validate: function() {
      var perms = {
        permissions: ["webNavigation"],
        origins: ["https://ereader-web-viewer.chegg.com/"]
      }
      return brapi.permissions.contains(perms)
        .then(function(has) {
          if (!has) throw new Error(JSON.stringify({code: "error_add_permissions", perms: perms}));
        })
    },
    getFrameId: function(frames) {
      var frame = frames.find(function(frame) {
        return frame.url.startsWith("https://ereader-web-viewer.chegg.com/");
      })
      return frame && frame.frameId;
    },
    extraScripts: ["js/content/chegg-book.js"]
  },

  // VitalSource/Chegg ---------------------------------------------------------
  {
    match: function(url) {
      return /^https:\/\/\w+\.vitalsource\.com\/(#|reader)\/books\//.test(url) ||
        /^https:\/\/\w+\.chegg\.com\/(#|reader)\/books\//.test(url)
    },
    validate: function() {
      var perms = {
        permissions: ["webNavigation"],
        origins: ["https://jigsaw.vitalsource.com/", "https://jigsaw.chegg.com/"]
      }
      return brapi.permissions.contains(perms)
        .then(function(has) {
          if (!has) throw new Error(JSON.stringify({code: "error_add_permissions", perms: perms}));
        })
    },
    getFrameId: function(frames) {
      const frame = frames.find(frame => {
        const url = new URL(frame.url)
        return url.hostname.startsWith("jigsaw.") && url.pathname.startsWith("/books/")
      })
      return frame && frame.frameId
    },
    extraScripts: ["js/content/vitalsource-book.js"]
  },

  // Liberty University ---------------------------------------------------------
  {
    match: function(url) {
      return url.startsWith("https://luoa.instructure.com/courses/")
    },
    validate: function() {
      var perms = {
        permissions: ["webNavigation"],
        origins: ["https://luoa-content.s3.amazonaws.com/"]
      }
      return brapi.permissions.contains(perms)
        .then(function(has) {
          if (!has) throw new Error(JSON.stringify({code: "error_add_permissions", perms: perms}))
        })
    },
    getFrameId: function(frames) {
      var frame = frames.find(function(frame) {
        return frame.url && frame.url.startsWith("https://luoa-content.s3.amazonaws.com/")
      })
      return frame && frame.frameId
    }
  },

  // EPUBReader ---------------------------------------------------------------
  {
    match: function(url) {
      return /^chrome-extension:\/\/jhhclmfgfllimlhabjkgkeebkbiadflb\/reader.html/.test(url);
    },
    getSourceUri: function() {
      return "epubreader:jhhclmfgfllimlhabjkgkeebkbiadflb"
    }
  },

  // Adobe Acrobat extension -------------------------------------------------
  {
    match: url => url.startsWith("chrome-extension://efaidnbmnnnibpcajpcglclefindmkaj/"),
    validate() {
      throw new Error(JSON.stringify({code: "error_pdf_unsupported"}))
    }
  },

  // Kami extension -----------------------------------------------------------
  {
    match: url => url.startsWith("https://web.kamihq.com/web/viewer.html?source=extension_pdfhandler&"),
    validate() {
      throw new Error(JSON.stringify({code: "error_pdf_unsupported"}))
    }
  },

  // LibbyApp ---------------------------------------------------------------
  {
    match: function(url) {
      return url.startsWith("https://libbyapp.com/open/")
    },
    validate: function() {
      var perms = {
        permissions: ["webNavigation"],
        origins: ["https://*.read.libbyapp.com/"]
      }
      return brapi.permissions.contains(perms)
        .then(function(has) {
          if (!has) throw new Error(JSON.stringify({code: "error_add_permissions", perms: perms}))
        })
    },
    getFrameId: function(frames) {
      var frame = frames.find(function(frame) {
        return frame.url && new URL(frame.url).hostname.endsWith(".read.libbyapp.com")
      })
      return frame && frame.frameId
    },
    extraScripts: ["js/content/libbyapp.js"]
  },

  // default -------------------------------------------------------------------
  {
    match: function() {
      return true;
    }
  }
]

// The addresses Play reads with the general article reader, Wikipedia's included. Told from the address alone, so that
// measuring runs nothing in any other page: a host that gets a reader of its own in content.js belongs here too.
function isOrdinaryArticle(url) {
  const {protocol, hostname, port, pathname} = new URL(url)
  const ownReader = ["docs.google.com", "drive.google.com", "onedrive.live.com", "digital.wwnorton.com",
    "plus.pearson.com", "www.ixl.com", "www.webnovel.com", "archiveofourown.org"]
  return (protocol == "http:" || protocol == "https:")
    && !/\.pdf$/i.test(pathname)
    && !ownReader.includes(hostname)
    && !hostname.endsWith(".khanacademy.org")
    && !hostname.endsWith("acrobatiq.com")
    && !(port == "1122" && /^\d+\.\d+\.\d+\.\d+$/.test(hostname))
    // Every rule but the last, which is the general reader itself.
    && !contentHandlers.slice(0, -1).some(handler => handler.match(url, ""))
}
