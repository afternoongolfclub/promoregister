import { getStore } from "@netlify/blobs"

// One site-wide store:
//   items, departments           – JSON lists edited in admin Setup
//   orders/<id>                  – a checkout (one blob each, so devices never overwrite each other)
//   requests/<id>                – a sales rep's promo request (open → fulfilled / declined)
//   photos/<itemId>              – product photo (JPEG)
//   locations                    – other places stock is kept (front desk, meeting rooms)
//   moves/<id>                   – stock brought to, used at, or returned from a location
//   people/<slug>                – a person who requests or receives promos (name + usual department)
//   push/subs/<hash>             – admin devices that turned on notifications
//   push/vapid                   – the site's web push keys, created on first use
export const store = () => getStore({ name: "promo-register", consistency: "strong" })

export const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
export const str = (v: unknown, max = 120) => String(v ?? "").trim().slice(0, max)
export const safeId = (v: unknown) => str(v, 40).replace(/[^\w-]/g, "")

export function pinOk(req: Request) {
  const pin = Netlify.env.get("BOOTH_PIN")
  if (!pin) return false // no PIN set: stay locked rather than open
  const given = req.headers.get("x-booth-pin") ?? ""
  if (given.length !== pin.length) return false
  let diff = 0
  for (let i = 0; i < pin.length; i++) diff |= pin.charCodeAt(i) ^ given.charCodeAt(i)
  return diff === 0
}

const SAMPLE_ITEMS = [
  { id: "bag", name: "Standard promo bag", kind: "bag", stock: 250, cost: 0 },
  { id: "hat", name: "Cap", kind: "addon", stock: 100, cost: 0 },
  { id: "tumbler", name: "Tumbler", kind: "addon", stock: 75, cost: 0 },
  { id: "shirt", name: "T-shirt", kind: "addon", stock: 120, cost: 0 },
  { id: "jacket", name: "Jacket", kind: "addon", stock: 30, cost: 0 },
  { id: "notebook", name: "Notebook", kind: "addon", stock: 150, cost: 0 },
]

const SAMPLE_DEPTS = [
  { id: "south-ana", name: "South - ANA", code: "" },
  { id: "north-ana", name: "North - ANA", code: "" },
  { id: "east-ana", name: "East - ANA", code: "" },
  { id: "west-ana", name: "West - ANA", code: "" },
  { id: "la", name: "LA", code: "" },
  { id: "eu", name: "EU", code: "" },
  { id: "corp", name: "CORP", code: "" },
  { id: "jan", name: "JAN", code: "" },
]

export function cleanItem(i: any) {
  return {
    id: safeId(i?.id) || Math.random().toString(36).slice(2, 9),
    name: str(i?.name) || "Item",
    kind: i?.kind === "bag" ? "bag" : "addon",
    stock: Math.max(0, Math.round(num(i?.stock))),
    cost: Math.max(0, num(i?.cost)),
    photo: Math.max(0, Math.round(num(i?.photo))), // photo version (0 = none)
  }
}

export function cleanDept(d: any) {
  return {
    id: safeId(d?.id) || Math.random().toString(36).slice(2, 9),
    name: str(d?.name, 60) || "Department",
    code: str(d?.code, 40),
  }
}

export async function readItems() {
  const items = await store().get("items", { type: "json" })
  return (Array.isArray(items) ? items : SAMPLE_ITEMS).map(cleanItem)
}

export async function readDepts() {
  const depts = await store().get("departments", { type: "json" })
  return Array.isArray(depts) ? depts : SAMPLE_DEPTS
}

export async function readAll(prefix: string) {
  const s = store()
  const { blobs } = await s.list({ prefix })
  const all = await Promise.all(
    blobs.map(async (b) => {
      const o = await s.get(b.key, { type: "json" })
      return o ? { ...o, id: b.key.slice(prefix.length) } : null
    }),
  )
  return all.filter(Boolean) as any[]
}

export function givenOut(orders: any[]) {
  const g: Record<string, number> = {}
  for (const o of orders) for (const l of o.lines ?? []) g[l.id] = (g[l.id] ?? 0) + num(l.qty)
  return g
}

export const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

// ---------- people ----------
export const personKey = (name: string) =>
  "people/" + (name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "x")

export function cleanPerson(p: any) {
  return {
    name: str(p?.name, 60),
    dept: str(p?.dept, 40),
    deptCode: str(p?.deptCode, 40),
    count: Math.max(0, Math.round(num(p?.count))),
    lastUsed: Math.max(0, Math.round(num(p?.lastUsed))),
  }
}

export async function readPeople() {
  const list = await readAll("people/")
  return list
    .map((p) => ({ id: p.id, ...cleanPerson(p) }))
    .filter((p) => p.name)
    .sort((a, b) => b.lastUsed - a.lastUsed)
}

// Remember a name with the department it was just used for. Safe to call on every order/request.
export async function rememberPerson(name: string, dept: string, deptCode = "") {
  name = str(name, 60)
  if (!name || name.length < 2) return
  const s = store()
  const key = personKey(name)
  const prev = ((await s.get(key, { type: "json" })) as any) ?? {}
  await s.setJSON(key, {
    name,
    dept: str(dept, 40) || prev.dept || "",
    deptCode: dept ? str(deptCode, 40) : prev.deptCode || "",
    count: Math.max(0, Math.round(num(prev.count))) + 1,
    lastUsed: Date.now(),
  })
}

// ---------- locations (front desk, meeting rooms…) ----------
const DEFAULT_LOCATIONS = [
  { id: "front-desk", name: "Front desk" },
  { id: "meeting-rooms", name: "Meeting rooms" },
]
export const cleanLocation = (l: any) => ({ id: safeId(l?.id) || Math.random().toString(36).slice(2, 9), name: str(l?.name, 40) || "Location" })
export async function readLocations() {
  const l = await store().get("locations", { type: "json" })
  return (Array.isArray(l) ? l : DEFAULT_LOCATIONS).map(cleanLocation)
}

// Per item: how much has moved from the booth to locations (brought in minus returned),
// and per location + item: what's on hand there (brought in minus used minus returned).
export function moveTotals(moves: any[]) {
  const netOut: Record<string, number> = {}
  const onHand: Record<string, Record<string, number>> = {}
  const used: Record<string, number> = {}
  for (const m of moves) {
    const q = Math.max(0, Math.round(num(m.qty)))
    const loc = (onHand[m.loc] ??= {})
    if (m.kind === "in") { netOut[m.item] = (netOut[m.item] ?? 0) + q; loc[m.item] = (loc[m.item] ?? 0) + q }
    else if (m.kind === "return") { netOut[m.item] = (netOut[m.item] ?? 0) - q; loc[m.item] = (loc[m.item] ?? 0) - q }
    else if (m.kind === "used") { loc[m.item] = (loc[m.item] ?? 0) - q; used[m.item] = (used[m.item] ?? 0) + q }
  }
  return { netOut, onHand, used }
}

// What's left at the booth: starting stock minus booth orders minus stock moved to locations.
export function boothLeft(item: any, orders: any[], moves: any[]) {
  return item.stock - (givenOut(orders)[item.id] ?? 0) - (moveTotals(moves).netOut[item.id] ?? 0)
}
