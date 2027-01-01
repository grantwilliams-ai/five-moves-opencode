// The terminal part: a line that says the session is held, and it asks before a message leaves the typing box.
// Everything essential is in index.ts; without this file the plugin still works.
import { Plugin } from "@opencode/plugin/tui"
import { createEffect, createSignal, on, Show } from "solid-js"
import { FiveMoves } from "./rpc.ts"

type Held = { short?: string }

export default Plugin.define({
  id: "five-moves.terminal",
  setup(context: any) {
    const rpc = context.client.rpc(FiveMoves)
    const [held, setHeld] = createSignal<Record<string, Held>>({})
    const where = (id: string) => {
      const location = context.data.session.get(id)?.location
      return location ? { location } : undefined
    }
    let latest = 0
    const load = (id: string) => {
      const mine = ++latest // an older answer never replaces a newer one
      return rpc.get({ sessionID: id }, where(id)).then((h: Held) => { if (mine === latest || id !== current()) setHeld((all) => ({ ...all, [id]: h })) }, () => undefined)
    }
    const current = () => {
      const route = context.ui.router.current()
      return route.type === "session" ? (route.sessionID as string) : undefined
    }
    const now = () => { const id = current(); const h = id ? held()[id] : undefined; return h?.short ? h : undefined }

    // The person chose to send what is still in this window's typing box. The box comes back a moment after the question has gone.
    const window = crypto.randomUUID()
    let waiting = ""
    const send = (tries = 0): void => {
      const box = context.renderer.currentFocusedRenderable?.plainText
      if (waiting && box === waiting) { waiting = ""; return context.keymap.dispatch("prompt.submit") }
      if (waiting && tries < 40) return void setTimeout(() => send(tries + 1), 50)
      waiting = ""
      context.ui.toast.show({ message: "This session is open again. Press Enter to send your message.", variant: "info" })
    }

    const stops = [
      rpc.events.on("changed", (e: any) => void load(e.data.sessionID)),
      rpc.events.on("send", (e: any) => { if (e.data.window === window) void load(e.data.sessionID).then(() => send()) }),
      context.data.on("server.connected", () => { const id = current(); if (id) void load(id) }),
    ]

    context.ui.slot({
      append: "session.composer.top",
      render: (props: { sessionID: string }) => {
        createEffect(on(() => props.sessionID, (id) => void load(id)))
        return <Show when={held()[props.sessionID]?.short}><text fg={context.theme.text.base}>  ⏸ {held()[props.sessionID]?.short}</text></Show>
      },
    })

    // Enter in a held session: ask first, while the message is still in the box. Commands and shell lines go through.
    context.keymap.layer(() => ({
      priority: 100,
      enabled: () => !!now(),
      commands: [{
        bind: "return",
        run: () => {
          const h = now(), id = current(), box = context.renderer.currentFocusedRenderable?.plainText
          if (!h || !id || typeof box !== "string" || !box.trim() || /^\s*[/!]/.test(box)) return false
          waiting = box
          void rpc.ask({ sessionID: id, window }, where(id)).then(
            ({ held }: { held: boolean }) => {
              if (!held) context.ui.toast.show({ message: "This session is open again. Press Enter to send your message.", variant: "info" })
            },
            () => context.ui.toast.show({ message: `${h.short} Your message was not sent. To reopen the session, type /fm-release.`, variant: "error" }),
          ).then(() => load(id))
        },
      }],
    }))
    return () => stops.forEach((stop) => stop?.())
  },
} as any)
