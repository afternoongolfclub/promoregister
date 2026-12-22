import type { Config, Context } from "@netlify/functions"
import { generateVAPIDKeys, sendNotification } from "web-push"
import {
  cleanDept, cleanItem, cleanLocation, cleanPerson, givenOut, moveTotals, readLocations, newId, num, personKey, pinOk, readAll, readDepts, readItems, readPeople,
  rememberPerson, safeId, store, str,
} from "../lib/common.mts"

// ---------- web push ----------
// Keys are made once and kept in the store, so there is nothing to configure in Netlify.
async function vapid() {
  const s = store()
  let keys = (await s.get("push/vapid", { type: "json" })) as any
  if (!keys?.publicKey) {
    const fresh = generateVAPIDKeys()
    await s.setJSON("push/vapid", fresh, { onlyIfNew: true })
    keys = await s.get("push/vapid", { type: "json" }) // whoever won the race
  }
  return keys as { publicKey: string; privateKey: string }
}

async function subKey(endpoint: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint))
  return "push/subs/" + [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40)
}

async function notifyAdmins(payload: object) {
  const s = store()
  const keys = await vapid()
  const vapidDetails = { subject: "https://promoregister.netlify.app", publicKey: keys.publicKey, privateKey: keys.privateKey }
  const { blobs } = await s.list({ prefix: "push/subs/" })
  await Promise.all(
    blobs.map(async (b) => {
      const sub = await s.get(b.key, { type: "json" })
      if (!sub) return
      try {
        await sendNotification(sub as any, JSON.stringify(payload), { TTL: 3600, urgency: "high", vapidDetails })
      } catch (e: any) {
        // the device unsubscribed or the browser dropped it: forget it
        if (e?.statusCode === 404 || e?.statusCode === 410) await s.delete(b.key)
        else console.error("push failed", e?.statusCode, e?.body)
      }
    }),
  )
}

// ---------- helpers ----------
function cleanLines(lines: unknown, items: any[]) {
  if (!Array.isArray(lines)) return []
  const out: any[] = []
  for (const l of lines.slice(0, 100)) {
    const it = items.find((i) => i.id === safeId((l as any)?.id))
    const qty = Math.max(0, Math.min(999, Math.round(num((l as any)?.qty))))
    if (it && qty > 0) out.push({ id: it.id, name: it.name, kind: it.kind, qty, cost: it.cost })
  }
  return out
}

export default async (req: Request, context: Context) => {
  const route = new URL(req.url).pathname.replace(/^\/api\/?/, "")
  if (!pinOk(req)) return new Response("PIN required", { status: 401 })
  const s = store()
  try {
    // Everything the register and admin apps show.
    if (req.method === "GET" && route === "state") {
      const [items, departments, orders, requests, people, locations, moves] = await Promise.all([
        readItems(), readDepts(), readAll("orders/"), readAll("requests/"), readPeople(), readLocations(), readAll("moves/"),
      ])
      return Response.json({ items, departments, orders, requests, people, locations, moves }, { headers: { "cache-control": "no-store" } })
    }

    // What the request kiosk needs: products with how many are left, and departments. No orders.
    if (req.method === "GET" && route === "catalog") {
      const [items, departments, orders, people, moves] = await Promise.all([readItems(), readDepts(), readAll("orders/"), readPeople(), readAll("moves/")])
      const g = givenOut(orders)
      const { netOut } = moveTotals(moves)
      return Response.json(
        {
          items: items.map((i) => ({ id: i.id, name: i.name, kind: i.kind, photo: i.photo, left: i.stock - (g[i.id] ?? 0) - (netOut[i.id] ?? 0) })),
          departments,
          people: people.map(({ id, name, dept, deptCode }) => ({ id, name, dept, deptCode })),
        },
        { headers: { "cache-control": "no-store" } },
      )
    }

    if (req.method === "PUT" && route === "items") {
      const body = await req.json()
      if (!Array.isArray(body?.items) || body.items.length > 200) return new Response("Bad items", { status: 400 })
      const current = await readItems()
      // photos are only changed through /api/photos, so keep what is stored
      const items = body.items.map(cleanItem).map((i: any) => ({ ...i, photo: current.find((c) => c.id === i.id)?.photo ?? 0 }))
      await s.setJSON("items", items)
      for (const c of current) if (c.photo && !items.some((i: any) => i.id === c.id)) await s.delete(`photos/${c.id}`)
      return Response.json({ items })
    }

    if (req.method === "PUT" && route === "departments") {
      const body = await req.json()
      if (!Array.isArray(body?.departments) || body.departments.length > 300) return new Response("Bad departments", { status: 400 })
      const departments = body.departments.map(cleanDept)
      await s.setJSON("departments", departments)
      return Response.json({ departments })
    }

    // ---------- locations and stock moves ----------
    if (req.method === "PUT" && route === "locations") {
      const body = await req.json()
      if (!Array.isArray(body?.locations) || body.locations.length > 30) return new Response("Bad locations", { status: 400 })
      const locations = body.locations.map(cleanLocation)
      await s.setJSON("locations", locations)
      return Response.json({ locations })
    }

    if (req.method === "POST" && route === "moves") {
      const body = await req.json()
      const kind = ["in", "used", "return"].includes(body?.kind) ? body.kind : ""
      const qty = Math.round(num(body?.qty))
      const [items, locations, orders, moves] = await Promise.all([readItems(), readLocations(), readAll("orders/"), readAll("moves/")])
      const item = items.find((i) => i.id === safeId(body?.item))
      const loc = locations.find((l) => l.id === safeId(body?.loc))
      if (!kind || !item || !loc || qty < 1 || qty > 9999) return new Response("Bad move", { status: 400 })
      const { netOut, onHand } = moveTotals(moves)
      const atBooth = item.stock - (givenOut(orders)[item.id] ?? 0) - (netOut[item.id] ?? 0)
      const here = onHand[loc.id]?.[item.id] ?? 0
      if (kind === "in" && qty > atBooth) return new Response(`Only ${Math.max(0, atBooth)} ${item.name} left in the Closet`, { status: 409 })
      if (kind !== "in" && qty > here) return new Response(`Only ${Math.max(0, here)} ${item.name} at ${loc.name}`, { status: 409 })
      const id = newId()
      const move = { ts: Date.now(), loc: loc.id, item: item.id, name: item.name, qty, kind, note: str(body?.note, 80) }
      await s.setJSON(`moves/${id}`, move, { onlyIfNew: true })
      return Response.json({ id, ...move }, { status: 201 })
    }

    const delMove = route.match(/^moves\/([\w-]+)$/)
    if (req.method === "DELETE" && delMove) {
      await s.delete(`moves/${delMove[1]}`)
      return new Response(null, { status: 204 })
    }

    if (req.method === "PUT" && route === "people") {
      const body = await req.json()
      if (!Array.isArray(body?.people) || body.people.length > 2000) return new Response("Bad people", { status: 400 })
      const current = await readPeople()
      const byId = new Map(current.map((c) => [c.id, c]))
      const keep = new Set<string>()
      for (const raw of body.people) {
        const p = cleanPerson(raw)
        if (!p.name) continue
        const key = personKey(p.name)
        const oldId = str(raw?.id, 80)
        const old = byId.get(oldId) ?? byId.get(key.slice(7))
        await s.setJSON(key, { ...p, count: old?.count ?? 0, lastUsed: old?.lastUsed ?? 0 })
        keep.add(key)
        // renamed: drop the record under the old name
        if (oldId && "people/" + oldId !== key && byId.has(oldId)) await s.delete("people/" + oldId)
      }
      if (Array.isArray(body.removed)) {
        // only delete names the admin removed, so names added meanwhile at the kiosk stay
        for (const id of body.removed) {
          const k = "people/" + str(id, 80)
          if (!keep.has(k)) await s.delete(k)
        }
      } else {
        for (const c of current) if (!keep.has("people/" + c.id)) await s.delete("people/" + c.id)
      }
      return Response.json({ people: await readPeople() })
    }

    if (req.method === "POST" && route === "orders") {
      const body = await req.json()
      const dept = str(body?.dept, 40)
      const lines = Array.isArray(body?.lines) ? body.lines.slice(0, 100) : []
      if (!dept || !lines.length) return new Response("Department and items are required", { status: 400 })
      const order = {
        ts: Date.now(),
        dept,
        deptCode: str(body?.deptCode, 40),
        note: str(body?.note, 200),
        lines: lines
          .map((l: any) => ({
            id: str(l?.id, 40), name: str(l?.name), kind: l?.kind === "bag" ? "bag" : "addon",
            qty: Math.max(0, Math.round(num(l?.qty))), cost: Math.max(0, num(l?.cost)),
          }))
          .filter((l: any) => l.id && l.qty > 0),
      }
      if (!order.lines.length) return new Response("No items", { status: 400 })
      const id = newId()
      await s.setJSON(`orders/${id}`, order, { onlyIfNew: true })
      const who = str(body?.name, 60)
      if (who) await rememberPerson(who, dept, order.deptCode).catch((e) => console.error(e))
      return Response.json({ id, ...order }, { status: 201 })
    }

    const delOrder = route.match(/^orders\/([\w-]+)$/)
    if (req.method === "DELETE" && delOrder) {
      await s.delete(`orders/${delOrder[1]}`)
      return new Response(null, { status: 204 })
    }

    // ---------- sales rep requests ----------
    if (req.method === "POST" && route === "requests") {
      const body = await req.json()
      const name = str(body?.name, 60)
      const dept = str(body?.dept, 40)
      const items = await readItems()
      const lines = cleanLines(body?.lines, items)
      if (!name) return new Response("Name is required", { status: 400 })
      if (!dept) return new Response("Department is required", { status: 400 })
      if (!lines.length) return new Response("Pick at least one item", { status: 400 })
      const request = {
        ts: Date.now(), status: "open", name, dept, deptCode: str(body?.deptCode, 40),
        lines: lines.map(({ id, name, qty }) => ({ id, name, qty })),
      }
      const id = newId()
      await s.setJSON(`requests/${id}`, request, { onlyIfNew: true })
      await rememberPerson(name, dept, request.deptCode).catch((e) => console.error(e))
      const count = lines.reduce((t, l) => t + l.qty, 0)
      context.waitUntil(
        notifyAdmins({
          title: `New promo request: ${name}`,
          body: `${dept} · ${count} item${count === 1 ? "" : "s"}: ${lines.map((l) => `${l.qty} × ${l.name}`).join(", ")}`.slice(0, 200),
          tag: `request-${id}`,
          url: "/admin/#requests",
        }).catch((e) => console.error(e)),
      )
      return Response.json({ id, ...request }, { status: 201 })
    }

    const act = route.match(/^requests\/([\w-]+)\/(fulfill|decline)$/)
    if (req.method === "POST" && act) {
      const [, id, action] = act
      const key = `requests/${id}`
      const entry = await s.getWithMetadata(key, { type: "json" })
      if (entry === null) return new Response("Request not found", { status: 404 })
      const request = entry.data as any
      if (request.status !== "open") return new Response(`Already ${request.status}`, { status: 409 })

      if (action === "decline") {
        const { modified } = await s.setJSON(key, { ...request, status: "declined", doneAt: Date.now() }, { onlyIfMatch: entry.etag })
        if (!modified) return new Response("Someone else just handled this request", { status: 409 })
        return Response.json({ ok: true })
      }

      // fulfill: check stock, claim the request, then record the order
      const [items, orders, moves] = await Promise.all([readItems(), readAll("orders/"), readAll("moves/")])
      const g = givenOut(orders)
      const { netOut } = moveTotals(moves)
      const lines = cleanLines(request.lines, items)
      if (!lines.length) return new Response("None of these items exist any more", { status: 400 })
      const short = lines.filter((l) => {
        const it = items.find((i) => i.id === l.id)!
        return it.stock - (g[l.id] ?? 0) - (netOut[l.id] ?? 0) < l.qty
      })
      if (short.length) return new Response(`Not enough left: ${short.map((l) => l.name).join(", ")}`, { status: 409 })
      const orderId = newId()
      const { modified } = await s.setJSON(
        key, { ...request, status: "fulfilled", doneAt: Date.now(), orderId }, { onlyIfMatch: entry.etag },
      )
      if (!modified) return new Response("Someone else just handled this request", { status: 409 })
      const order = {
        ts: Date.now(), dept: request.dept, deptCode: request.deptCode ?? "",
        note: `Request from ${request.name}`, requestId: id, lines,
      }
      await s.setJSON(`orders/${orderId}`, order, { onlyIfNew: true })
      return Response.json({ ok: true, orderId })
    }

    const delReq = route.match(/^requests\/([\w-]+)$/)
    if (req.method === "DELETE" && delReq) {
      await s.delete(`requests/${delReq[1]}`)
      return new Response(null, { status: 204 })
    }

    // ---------- push sign-up (admin devices) ----------
    if (req.method === "GET" && route === "push/key") {
      return Response.json({ publicKey: (await vapid()).publicKey })
    }
    if (req.method === "POST" && route === "push/subscribe") {
      const body = await req.json()
      const sub = body?.subscription
      if (!sub?.endpoint || !/^https:\/\//.test(sub.endpoint) || !sub?.keys?.p256dh || !sub?.keys?.auth)
        return new Response("Bad subscription", { status: 400 })
      await s.setJSON(await subKey(sub.endpoint), { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } })
      return Response.json({ ok: true })
    }
    if (req.method === "POST" && route === "push/test") {
      await notifyAdmins({ title: "IPPE Promos", body: "Notifications are on for this device.", tag: "test", url: "/admin/#requests" })
      return Response.json({ ok: true })
    }

    return new Response("Not found", { status: 404 })
  } catch (e) {
    console.error(e)
    return new Response("Server error", { status: 500 })
  }
}

export const config: Config = {
  path: ["/api/state", "/api/catalog", "/api/items", "/api/departments", "/api/people", "/api/locations", "/api/moves", "/api/moves/*", "/api/orders", "/api/orders/*", "/api/requests", "/api/requests/*", "/api/push/*"],
  // Slows down PIN guessing; leaves room for several devices polling on one network.
  rateLimit: { windowLimit: 300, windowSize: 60, aggregateBy: ["ip", "domain"] },
}
