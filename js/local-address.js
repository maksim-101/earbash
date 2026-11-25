// Safari hides a local file tab's address from extensions; this decides what the address the native code returns may be.
function localAddressKind(url) {
  let path
  try { path = new URL(url).protocol == "file:" && new URL(url).pathname } catch {}
  if (!path) return "not-local"
  if (/\.(html?|xhtml)$/i.test(path)) return "html"
  if (/\.pdf$/i.test(path)) return "pdf"
  return "other"
}
