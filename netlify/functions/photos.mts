import type { Config, Context } from "@netlify/functions"
import { pinOk, readItems, safeId, store } from "../lib/common.mts"

// GET  /api/photos/<itemId>   – public, so <img> tags can load product photos
// PUT  /api/photos/<itemId>   – booth PIN required; body is a JPEG/PNG/WebP image
// DELETE /api/photos/<itemId> – booth PIN required
const TYPES = ["image/jpeg", "image/png", "image/webp"]
const MAX = 3 * 1024 * 1024

export default async (req: Request, context: Context) => {
  const id = safeId(new URL(req.url).pathname.split("/").pop())
  if (!id) return new Response("Not found", { status: 404 })
  const s = store()

  if (req.method === "GET") {
    const entry = await s.getWithMetadata(`photos/${id}`, { type: "arrayBuffer" })
    if (entry === null) return new Response("Not found", { status: 404 })
    return new Response(entry.data as ArrayBuffer, {
      headers: {
        "content-type": String(entry.metadata?.type ?? "image/jpeg"),
        // URLs carry ?v=<version>, so a new upload gets a new URL
        "cache-control": "public, max-age=31536000, immutable",
      },
    })
  }

  if (!pinOk(req)) return new Response("PIN required", { status: 401 })

  try {
    const items = await readItems()
    const idx = items.findIndex((i) => i.id === id)
    if (idx < 0) return new Response("Save the item before adding a photo", { status: 404 })

    if (req.method === "PUT") {
      const type = (req.headers.get("content-type") ?? "").split(";")[0].trim()
      if (!TYPES.includes(type)) return new Response("Use a JPEG, PNG or WebP image", { status: 415 })
      const body = await req.arrayBuffer()
      if (!body.byteLength || body.byteLength > MAX) return new Response("Image too large", { status: 413 })
      await s.set(`photos/${id}`, body, { metadata: { type } })
      items[idx].photo = Date.now()
      await s.setJSON("items", items)
      return Response.json({ id, photo: items[idx].photo })
    }

    if (req.method === "DELETE") {
      await s.delete(`photos/${id}`)
      items[idx].photo = 0
      await s.setJSON("items", items)
      return new Response(null, { status: 204 })
    }

    return new Response("Method not allowed", { status: 405 })
  } catch (e) {
    console.error(e)
    return new Response("Server error", { status: 500 })
  }
}

export const config: Config = { path: "/api/photos/*" }
