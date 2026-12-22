// Reads a person's name from a photo of their tradeshow badge, entirely on this device.
// The photo is never uploaded: text recognition (Tesseract) runs in the browser.
// Usage: const { name, lines } = await window.readBadge(file, msg => showStatus(msg))
(() => {
  const TESS = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js"
  // Words that are on badges but are not someone's name.
  const NOT_NAME = new Set(("ippe international production processing expo poultry egg feed meat atlanta georgia ga usa " +
    "attendee exhibitor visitor speaker press media staff guest vip registered registrant badge name company " +
    "show 2025 2026 2027 2028 hall booth uspoultry afia nami association inc llc ltd corp corporation co farms foods " +
    "group the and of global north america south east west").split(" "))
  let workerPromise = null

  function loadScript(src) {
    return new Promise((ok, bad) => {
      if (window.Tesseract) return ok()
      const s = document.createElement("script")
      s.src = src; s.onload = () => ok(); s.onerror = () => bad(new Error("Couldn't load the badge reader"))
      document.head.appendChild(s)
    })
  }

  async function getWorker(progress) {
    if (!workerPromise) {
      workerPromise = (async () => {
        progress && progress("Getting the badge reader ready…")
        await loadScript(TESS)
        const w = await window.Tesseract.createWorker("eng")
        await w.setParameters({ tessedit_pageseg_mode: "11" }) // sparse text: badges are a few big lines
        return w
      })().catch((e) => { workerPromise = null; throw e })
    }
    return workerPromise
  }

  // Shrink, greyscale and boost contrast so big printed names stand out.
  function prepare(file) {
    return new Promise((ok, bad) => {
      const img = new Image(), url = URL.createObjectURL(file)
      img.onload = () => {
        const max = 1600, s = Math.min(1, max / Math.max(img.width, img.height))
        const c = document.createElement("canvas")
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s)
        const x = c.getContext("2d")
        x.filter = "grayscale(1) contrast(1.6)"
        x.drawImage(img, 0, 0, c.width, c.height)
        URL.revokeObjectURL(url); ok(c)
      }
      img.onerror = () => { URL.revokeObjectURL(url); bad(new Error("Couldn't open that photo")) }
      img.src = url
    })
  }

  const title = (t) => t.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (m, a, b) => a + b.toUpperCase())

  function wordsOf(text) {
    return text.replace(/[^\p{L}\s\-'’.]/gu, " ").split(/\s+/).map((w) => w.replace(/^[.\-'’]+|[.\-'’]+$/g, "")).filter(Boolean)
  }

  function looksLikeName(words) {
    if (!words.length || words.length > 4) return false
    if (words.some((w) => NOT_NAME.has(w.toLowerCase()))) return false
    return words.every((w) => w.length >= 2 || /^\p{L}$/u.test(w)) && words.join("").length >= 3
  }

  // Pick the biggest printed line that looks like a name; join first + last name when they're on two lines.
  function pickName(lines) {
    const cands = lines
      .map((l) => ({ words: wordsOf(l.text), h: l.bbox.y1 - l.bbox.y0, y: l.bbox.y0, x0: l.bbox.x0, x1: l.bbox.x1, conf: l.confidence }))
      .filter((l) => l.conf > 35 && looksLikeName(l.words))
    if (!cands.length) return ""
    cands.sort((a, b) => b.h - a.h)
    const top = cands[0]
    if (top.words.length === 1) {
      const next = cands
        .filter((c) => c !== top && c.words.length <= 2 && c.h >= top.h * 0.45 && Math.abs(c.y - (top.y + top.h)) < top.h * 1.6)
        .sort((a, b) => Math.abs(a.y - top.y) - Math.abs(b.y - top.y))[0]
      if (next) return title((next.y > top.y ? [...top.words, ...next.words] : [...next.words, ...top.words]).join(" "))
    }
    return title(top.words.join(" "))
  }

  // Some badges carry a vCard QR code with the full name; use it when the device can read QR codes.
  async function fromQr(canvas) {
    try {
      if (!("BarcodeDetector" in window)) return ""
      const codes = await new window.BarcodeDetector({ formats: ["qr_code"] }).detect(canvas)
      for (const c of codes) {
        const v = String(c.rawValue || "")
        const fn = v.match(/^FN[^:]*:(.+)$/im)
        if (fn) return fn[1].trim().slice(0, 60)
        const n = v.match(/^N[^:]*:([^;\r\n]*);([^;\r\n]*)/im)
        if (n && (n[1] || n[2])) return `${n[2]} ${n[1]}`.trim().slice(0, 60)
      }
    } catch (e) {}
    return ""
  }

  window.readBadge = async function readBadge(file, progress) {
    const canvas = await prepare(file)
    const qrName = await fromQr(canvas)
    if (qrName) return { name: qrName, lines: [] }
    const worker = await getWorker(progress)
    progress && progress("Reading the badge…")
    const { data } = await worker.recognize(canvas)
    const lines = (data.lines || []).filter((l) => l.text.trim())
    return { name: pickName(lines), lines: lines.map((l) => l.text.trim()) }
  }

  // Start downloading the reader in the background so the first scan is quicker.
  window.warmBadgeReader = () => { getWorker().catch(() => {}) }
})()
