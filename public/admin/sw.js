// Shows push notifications for new promo requests and opens the admin Requests tab when tapped.
self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()))

self.addEventListener("push", (e) => {
  let d = {}
  try { d = e.data ? e.data.json() : {} } catch { d = { body: e.data && e.data.text() } }
  e.waitUntil(
    self.registration.showNotification(d.title || "IPPE Promos", {
      body: d.body || "New promo request",
      tag: d.tag || "promo-request",
      icon: "/admin/icon-192.png",
      badge: "/admin/icon-192.png",
      data: { url: d.url || "/admin/#requests" },
      renotify: true,
    }),
  )
})

self.addEventListener("notificationclick", (e) => {
  e.notification.close()
  const url = new URL((e.notification.data && e.notification.data.url) || "/admin/#requests", self.location.origin).href
  e.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
      for (const w of wins) {
        if (w.url.includes("/admin/")) {
          await w.focus()
          if ("navigate" in w) await w.navigate(url).catch(() => {})
          return
        }
      }
      await self.clients.openWindow(url)
    })(),
  )
})
