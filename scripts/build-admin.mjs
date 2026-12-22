// Builds public/admin/index.html from public/index.html so the admin home screen app
// always runs the same code, with its own icon, name and start screen (Report).
import { readFileSync, writeFileSync } from "node:fs"

const swaps = [
  ['<link rel="apple-touch-icon" href="/icon-180.png">', '<link rel="apple-touch-icon" href="/admin/icon-180.png">'],
  ['<link rel="manifest" href="/manifest.webmanifest">', '<link rel="manifest" href="/admin/manifest.webmanifest">'],
  ['<meta name="apple-mobile-web-app-title" content="IPPE Promos">', '<meta name="apple-mobile-web-app-title" content="Promos Admin">'],
  ["<title>Tradeshow Promo Register</title>", "<title>IPPE Promos Admin</title>"],
  ["<h1>Tradeshow Promo Register</h1>", "<h1>IPPE Promos Admin</h1>"],
  ["<body>", '<body data-start="requests" data-mode="admin">'],
]

let html = readFileSync("public/index.html", "utf8")
for (const [from, to] of swaps) {
  if (!html.includes(from)) throw new Error(`build-admin: expected to find ${from}`)
  html = html.replace(from, to)
}
writeFileSync("public/admin/index.html", html)
console.log("build-admin: wrote public/admin/index.html")
