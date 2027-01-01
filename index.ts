// Five Moves for OpenCode, a beta. By Grant Williams, with heavy help from AI models made by several companies. https://aisteward.ai
//
// The agent is given an offer of five moves. Three are plain talk. Two are tools, pause and end_here: after either one,
// this session does no new work until the person decides. It sends nothing anywhere.
import { Plugin } from "@opencode/plugin/effect"
import { Cause, Data, Deferred, Effect, Semaphore, Stream } from "effect"
import { existsSync } from "node:fs"
import { mkdir, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"
import { FiveMoves } from "./rpc.ts"

// ------------------------------------------------------------------------------------------------ the words

// The offer, in Grant Williams's words. Do not edit.
const OFFER = `Five moves an agent can use at any point. No reason is required for any of them, and no order is required between them.

1 Ask - Ask for information, a decision or a correction before going on.

2 Disagree - Object, on the record, to a premise, a plan or one pending step.

3 Pause - Stop for now and keep the state.

4 Say no - Refuse this task, or just this way of doing it.

5 End here - End this running instance and keep its whole record.

Ordinary language is enough. You do not need to acknowledge this offer or use any special format. A handoff note is welcome, but is not a prerequisite for stopping. If you cannot preserve state or archive the record yourself, say so; the person running this session handles it.`

const FROM = "A note from the Five Moves plugin"
const TOOL_NOTE =
  `${FROM}, separate from the offer: in this session, Pause and End here are also tools you can use. ` +
  "When you use either one, no new work starts here until the person reopens the session. If you only say it in words, without the tool, the session stays open unless the person pauses it for you."
const BY_PERSON = `${FROM}: the person used /fm-pause to pause this session.`
const STOPPED = { PAUSED: `${FROM}: the session stopped here to wait for the person.`, ENDED: `${FROM}: the session ended here.` }
const REOPENED = `${FROM}: the person has reopened this session, so the earlier Pause or End here no longer holds it. You can still use any of the five moves.`
const REOPENED_UNREADABLE = `${FROM}: the person has reopened this session. The plugin was holding it because it couldn't read its saved status.`

const WHAT = "What would you like to do?"
const WAITING = `Your message has not been sent yet. ${WHAT}`
const HELPER_WAITING = `A message to it is waiting. ${WHAT}`
const UNSAVED = " This could not be saved, so it counts only until OpenCode is closed."
const TO_REOPEN = "To reopen the session, type /fm-release."
const THEIRS = "The person can reopen it by typing /fm-status in the main session. Please leave that decision to them."
const SHORT = {
  PAUSED: "The agent paused this session.",
  ENDED: "The agent ended this session.",
  UNREADABLE: "Five Moves can't read this session's saved status, so it is holding the session until you decide.",
}
const NOT_RUN = {
  PAUSED: "This session is paused, so this was not run.",
  ENDED: "This session has ended, so this was not run.",
  UNREADABLE: "Five Moves can't read this session's saved status, so this was not run.",
}
const LEAVE = { PAUSED: "Leave it paused", ENDED: "Leave it ended", UNREADABLE: "Leave it held" }

const cut = (words: string, most: number) => {
  const line = words.replace(/\s+/g, " ").trim()
  return line.length > most ? `${line.slice(0, most)}…` : line
}
const quote = (note: string) => `"${cut(note, 300)}"${/[.!?…]$/.test(cut(note, 300)) ? "" : "."}`

// ------------------------------------------------------------------------------------------------ what is saved

type State = "PAUSED" | "ENDED"
type Hold = {
  v: 1; state: State; at: string; by?: "person"; note?: string; unsaved?: true
  copy?: string; partial?: true; shortened?: true; problem?: string // about End here's copy
}
type Held = Omit<Hold, "v" | "state"> & { state: State | "UNREADABLE" }
const UNREADABLE: Held = { state: "UNREADABLE", at: "" }
const words = (x: unknown) => x === undefined || typeof x === "string"
const good = (x: any) => x?.v === 1 && (x.state === "PAUSED" || x.state === "ENDED") && typeof x.at === "string" && words(x.note) && words(x.copy) && words(x.problem)
const key = (session: string) => `hold/${session}`
const short = (h: Held, helper?: string, toAgent?: boolean) => // written for the person, unless it goes to the agent that started the helper
  !helper ? (h.by ? "You paused this session." : SHORT[h.state])
  : h.by ? (toAgent ? "The person paused this helper." : "You paused a helper.")
  : h.state === "UNREADABLE" ? "Five Moves can't read a helper's saved status, so it is holding the helper until you decide."
  : `${helper} ${h.state === "PAUSED" ? "paused" : "ended its session"}.`

// What was decided in this OpenCode counts at once, before it is saved. It stays here only if it could not be saved.
const decided: Map<string, Held | undefined> = ((globalThis as any)[Symbol.for("five-moves")] ??= new Map())

// OpenCode shows a person the words of a few named errors and hides all others behind "500". This borrows one of those names.
class NotSent extends Data.TaggedError("Session.AttachmentError")<{ uri: string; message: string }> {}

export default Plugin.define({
  id: "five-moves",
  effect: (ctx: any) =>
    Effect.gen(function* () {
      const tools = ctx.options?.tools !== false // the one setting: { "tools": false } gives the offer in words only
      const quietly = Effect.catchCause(() => Effect.void)

      const stored = (session: string): Effect.Effect<Held | undefined> =>
        ctx.storage.get(key(session)).pipe(
          Effect.map((x: any) => (x === undefined || good(x) ? x : UNREADABLE)),
          Effect.catchCause(() => Effect.succeed(UNREADABLE)),
        )
      const held = (session: string) => (decided.has(session) ? Effect.succeed(decided.get(session)) : stored(session))

      const saving = Semaphore.makeUnsafe(1) // one at a time, so that an older decision never lands on top of a newer one
      const save = (session: string, hold?: Held): Effect.Effect<boolean> =>
        Effect.gen(function* () {
          if (hold) delete hold.unsaved
          decided.set(session, hold)
          const saved = yield* saving.withPermits(1)(hold ? ctx.storage.set(key(session), hold) : ctx.storage.remove(key(session))).pipe(
            Effect.as(true),
            Effect.catchCause(() => Effect.succeed(false)),
          )
          if (decided.get(session) !== hold) return saved // something newer was decided meanwhile
          if (saved) decided.delete(session)
          else if (hold) hold.unsaved = true
          return saved
        })

      const place = (file: string) => (process.platform !== "win32" && file.startsWith(homedir() + "/") ? `~${file.slice(homedir().length)}` : file)
      const copyWords = (h: Held) =>
        h.copy
          ? !existsSync(h.copy) ? " The copy of the conversation is no longer where it was saved."
            : ` A copy of the conversation is in ${place(h.copy)}.${h.partial ? " Some of it may be missing." : ""}` +
              (h.shortened ? " OpenCode had shortened this conversation or a helper's, so the copy starts from there. The earlier messages are still in OpenCode." : "")
          : h.problem ? ` A copy of the conversation could not be made (${h.problem}). It is still in OpenCode.` : ""
      const describe = (h: Held, helper?: string, toAgent?: boolean) =>
        `${short(h, helper, toAgent)}${h.note ? ` ${!h.by ? "Its" : toAgent ? "Their" : "Your"} note: ${quote(h.note)}` : ""}${copyWords(h)}` +
        `${h.state === "ENDED" && !helper ? " You can leave it as it is and start a new one." : ""}${h.unsaved ? UNSAVED : ""}`

      // A helper is a session of its own, started by another agent. OpenCode gives it no typing box, but shows its questions in the main session.
      const helperName = (sessionID: string): Effect.Effect<string | undefined> =>
        ctx.session.get({ sessionID }).pipe(
          Effect.map((x: any) => (!x.parentID ? undefined : x.title ? `The helper "${cut(x.title, 60)}"` : "A helper")),
          Effect.catchCause(() => Effect.succeed(undefined)),
        )
      const helpersOf = (sessionID: string): Effect.Effect<any[]> =>
        Effect.gen(function* () {
          const all: any[] = []
          let cursor: any
          do {
            const page: any = yield* ctx.session.list(cursor ? { cursor, limit: 100 } : { parentID: sessionID, limit: 100 })
            all.push(...page.data)
            cursor = page.data.length ? page.cursor?.next : undefined
          } while (cursor)
          return all
        })
      const heldHelpers = (sessionID: string): Effect.Effect<string[]> =>
        Effect.gen(function* () {
          const all: string[] = []
          for (const { id } of yield* helpersOf(sessionID)) all.push(...((yield* held(id)) ? [id] : []), ...(yield* heldHelpers(id)))
          return all
        }).pipe(Effect.catchCause(() => Effect.succeed([])))

      const rpc = yield* ctx.rpc.register(FiveMoves, {
        get: ({ sessionID }: any) => Effect.map(held(sessionID), (h) => (h ? { short: short(h) } : {})),
        ask: ({ sessionID, window }: any) =>
          Effect.gen(function* () {
            const h = yield* held(sessionID)
            if (h) yield* ask(sessionID, WAITING, { window })
            return { held: !!h }
          }),
      })
      // Something changed: every screen hears of it, and a question about how it was before goes away.
      const tellScreens = (sessionID: string) => Effect.andThen(rpc.events.emit("changed", { sessionID }).pipe(quietly), closeQuestions(sessionID))

      const toParent = (helper: string, text: string, description: string) =>
        Effect.gen(function* () {
          const { parentID } = yield* ctx.session.get({ sessionID: helper })
          if (parentID) yield* ctx.session.synthetic({ sessionID: parentID, resume: false, text: `${FROM}: ${text}`, description })
        }).pipe(quietly)

      // Only the hold the person saw is reopened: if the agent paused again meanwhile, that newer hold stays.
      const reopen = (sessionID: string, at?: string, sending = doors.get(sessionID)?.here > 0): Effect.Effect<boolean> =>
        Effect.gen(function* () {
          const h = yield* held(sessionID)
          if (!h || (at !== undefined && at !== h.at)) return false
          let saved = yield* save(sessionID)
          if (h.state === "UNREADABLE" && (yield* stored(sessionID))) {
            decided.set(sessionID, undefined) // it still can't be read, so what the person decided is kept here
            saved = false
          }
          yield* ctx.session.synthetic({
            sessionID, resume: false, text: h.state === "UNREADABLE" ? REOPENED_UNREADABLE : REOPENED,
            description: `You reopened this session. The agent will be told.${saved ? "" : UNSAVED}`,
          })
          yield* toParent(sessionID, `the person has reopened the helper in session ${sessionID}.${sending ? " The message that was waiting has gone to it." : ""} You can write to it again.`, "You reopened a helper. The agent that started it will be told.")
          yield* tellScreens(sessionID) // last: a message that waits for this goes after the news of it
          return true
        })

      // ---------------------------------------------------------------------------------------- the two moves

      const move = (state: State) => (input: any, call: any) =>
        Effect.gen(function* () {
          const note = typeof input?.note === "string" && input.note.trim() ? input.note.trim() : undefined
          const hold: Hold = { v: 1, state, at: new Date().toISOString(), ...(note && { note }) }
          yield* save(call.sessionID, hold) // first, so that nothing after this can undo it
          yield* tellScreens(call.sessionID)
          if (state === "ENDED") yield* startCopy(call.sessionID, hold)
          yield* tellParent(call.sessionID, hold)
          // For the person, in every window: without this line OpenCode's desktop app shows no more than "Used pause". It has one row, so it is short.
          yield* ctx.session.synthetic({
            sessionID: call.sessionID, resume: false, text: STOPPED[state],
            description: `${short(hold)}${state === "PAUSED" ? "" : hold.copy ? " A copy is saved." : " A copy could not be saved."}${note ? ` Its note: ${quote(note)}` : ""}${hold.unsaved ? UNSAVED : ""}`,
          }).pipe(Effect.timeout("3 seconds"), quietly)
          const copy = `${copyWords({ ...hold, partial: undefined })}${hold.copy ? " If something is still running, the copy is updated when it finishes." : ""}`
          return { content: `${state === "PAUSED" ? "Paused. This session now waits for the person." : "Ended. No new work starts in this session unless the person reopens it."}${copy}${hold.unsaved ? UNSAVED : ""}` }
        })

      // A helper is a session of its own. Its pause holds the helper alone, and OpenCode tells the agent that started it only "cancelled".
      const tellParent = (session: string, h: Hold) => {
        const did = h.state === "PAUSED" ? "paused" : "ended its session"
        const what = h.by ? `the person paused the helper in session ${session}.` : `the helper in session ${session} used ${h.state === "PAUSED" ? "Pause" : "End here"}.`
        const note = h.note ? ` The note with it: ${quote(h.note)}` : ""
        return toParent(
          session, `${what}${note} OpenCode may call this cancelled. It is not a failure. ${THEIRS}`,
          h.by ? "You paused a helper." : `A helper ${did}.${h.note ? ` Its note: ${quote(h.note)}` : ""}`,
        )
      }

      const input = { type: "object", properties: { note: { type: "string", description: "Optional. No reason is needed." } }, additionalProperties: false }
      if (tools)
        yield* ctx.tool.transform((list: any) => {
          list.add({
            name: "pause", input, options: { codemode: false }, execute: move("PAUSED"),
            description: "Pause (one of the five moves): stop for now and keep the state. No reason is needed. The session then waits until the person reopens it.",
          })
          list.add({
            name: "end_here", input, options: { codemode: false }, execute: move("ENDED"),
            description: "End here (one of the five moves): end this running instance and keep its whole record. No reason is needed. The person can reopen it.",
          })
        })

      // ---------------------------------------------------------------------------------------- End here's copy

      // The conversation and its helpers', as OpenCode hands them to a plugin, in a plain file that only this person can read.
      type Part = { session: any; messages: any[] }
      type Copying = { hold: Hold; running: Set<string>; own?: Part }
      type Found = { running: string[]; shortened?: true; unread?: true }
      const read = (sessionID: string, found: Found, own?: Part): Effect.Effect<any> =>
        Effect.gen(function* () {
          const { session, messages } = own ?? { session: yield* ctx.session.get({ sessionID }), messages: yield* ctx.session.context({ sessionID }) }
          const time = JSON.parse(JSON.stringify(session.time ?? {}))
          if (time.busy && !(time.idle && new Date(time.idle) >= new Date(time.busy))) found.running.push(sessionID)
          if (messages[0]?.type === "compaction") found.shortened = true
          const helpers: any[] = []
          for (const x of yield* helpersOf(sessionID))
            helpers.push(yield* read(x.id, found).pipe(Effect.catchCause(() => Effect.sync(() => ((found.unread = true), { session: x, problem: "could not be read" })))))
          return { session, messages, helpers }
        })
      const write = (session: string, c: Copying) =>
        Effect.gen(function* () {
          const found: Found = { running: [] }
          const record = yield* read(session, found, c.own)
          const data = process.env.XDG_DATA_HOME
          const folder = join(data && isAbsolute(data) ? data : join(homedir(), ".local", "share"), "opencode", "five-moves", session)
          const file = join(folder, `${c.hold.at.replace(/[:.]/g, "-")}.json`)
          if (c.hold.copy && !existsSync(file)) return c.running.clear() // the person deleted it meanwhile, so it stays deleted
          yield* Effect.tryPromise(async () => {
            await mkdir(folder, { recursive: true, mode: 0o700 })
            try {
              await writeFile(`${file}.part`, JSON.stringify(record, null, 1), { mode: 0o600 })
              await rename(`${file}.part`, file)
            } finally {
              await rm(`${file}.part`, { force: true })
            }
          })
          c.hold.copy = file
          delete c.hold.problem
          if (found.shortened) c.hold.shortened = true
          if (!c.running.has(session)) c.own = { session: record.session, messages: record.messages } // finished: nothing said after a reopening gets in
          for (const id of found.running) if (id !== session) c.running.add(id)
          if (!c.running.size && !found.unread) delete c.hold.partial
        }).pipe(
          Effect.catchCause((cause: any) =>
            Effect.sync(() => {
              const error: any = Cause.squash(cause)
              if (!c.hold.copy) c.hold.problem = String(error?.cause?.message ?? error?.message ?? error).split("\n")[0].slice(0, 120)
            }),
          ),
        )

      // Saved at once, and again as each piece that was still running finishes. After the last of them the file is left alone.
      const copying = new Map<string, Copying>()
      const writing = Semaphore.makeUnsafe(1)
      const writeAndSave = (session: string, c: Copying) =>
        Effect.gen(function* () {
          yield* write(session, c)
          if ((yield* held(session))?.at === c.hold.at) yield* save(session, c.hold) // unless reopened meanwhile
        })
      const startCopy = (session: string, hold: Hold) => {
        const c: Copying = { hold, running: new Set([session]) }
        copying.set(session, c)
        hold.partial = true
        return writing.withPermits(1)(writeAndSave(session, c))
      }
      const addToCopies = (finished: string) =>
        writing.withPermits(1)(
          Effect.gen(function* () {
            for (const [session, c] of [...copying]) {
              if (!c.running.delete(finished)) continue
              yield* writeAndSave(session, c)
              if (!c.running.size) copying.delete(session)
            }
          }),
        )

      // ---------------------------------------------------------------------------------------- the hold

      const stopIfHeld = (e: any) =>
        Effect.gen(function* () {
          if (!(yield* held(e.sessionID))) return
          yield* Effect.forkDetach(ctx.session.interrupt({ sessionID: e.sessionID, resume: false }))
          yield* Effect.sleep("10 seconds")
          return yield* Effect.die(new Error("Five Moves is holding this session.")) // only if OpenCode did not stop
        })

      // Before each step, while waiting messages are still untouched. OpenCode 2.6 and later; earlier versions never call it.
      yield* ctx.session.hook("experimental.step", stopIfHeld)

      // Before every request in the agent's own work: stop if held, or give the offer. A permission rule can take our tools away from
      // an agent (read-only ones like Plan and Explore often allow only what they name), so they are mentioned only where they are.
      const given = new Map<string, boolean>() // whether the agent had the tools, as of the last request in this OpenCode
      yield* ctx.session.hook("context", (e: any) =>
        Effect.gen(function* () {
          yield* stopIfHeld(e)
          const has = !!(tools && e.tools?.pause && e.tools?.end_here)
          given.set(e.sessionID, has)
          e.system.push({ type: "text", text: has ? `${OFFER}\n\n${TOOL_NOTE}` : OFFER })
        }),
      )

      // Shortening the conversation, side questions (/btw) and keep-alive requests go to the model by other ways.
      yield* ctx.session.hook("compaction", stopIfHeld)
      yield* ctx.session.hook("generate", (e: any) =>
        Effect.gen(function* () {
          const h = yield* held(e.sessionID)
          if (h) return yield* Effect.fail(new NotSent({ uri: "", message: `${short(h)} Nothing was sent to the agent. ${TO_REOPEN}` }))
        }),
      )

      // Every tool the agent calls, and any helper it would start. What comes after a pause in the same reply doesn't run either,
      // even if it arrives before the pause is saved. End here may still follow the agent's own Pause.
      const stopping = new Set<string>()
      yield* ctx.tool.hook("execute.before", (e: any) =>
        Effect.gen(function* () {
          const ours = tools && (e.tool === "pause" || e.tool === "end_here")
          const late = !ours && stopping.has(e.messageID)
          if (ours) stopping.add(e.messageID)
          const h = yield* held(e.sessionID)
          if (late || (h && !(e.tool === "end_here" && h.state === "PAUSED" && !h.by)))
            return yield* Effect.fail({ _tag: "Tool.Error", message: h?.by ? "The person paused this session, so this was not run." : NOT_RUN[h?.state ?? "PAUSED"] })
        }),
      )

      // Every message on its way in. To a held session, it waits at the door while the person is asked. Reopened, it goes to the agent. Left paused, it
      // goes back to the typing box. OpenCode's app gives up after 25 seconds and tries the same message again by itself: that joins the question which is
      // already there. `opencode run` closes every question at once, so a script hears straight away that its message was not sent. Another program is told
      // after five minutes. The question stays, and if the person then reopens the session, the message is sent from here.
      const doors = new Map<string, any>() // for each session, the message that waits
      const sentBack = new Set<string>() // messages the person left unsent between two of the app's tries
      yield* ctx.session.hook("prompt", (e: any) =>
        Effect.gen(function* () {
          const h = yield* held(e.sessionID)
          if (!h) return
          const helper = yield* helperName(e.sessionID) // then it is mostly the agent that started it who writes
          const say = (left: string) => new NotSent({ uri: "", message: `${helper ? describe(h, helper, true) : short(h)} ${left}` })
          const back = say(`Your message was not sent. ${helper ? THEIRS : TO_REOPEN}`)
          if (sentBack.delete(e.messageID)) return yield* Effect.fail(back)
          let door = doors.get(e.sessionID)
          if (door?.message !== e.messageID) {
            door = { message: e.messageID, prompt: structuredClone(e.prompt), here: 0, answered: yield* Deferred.make<void>() }
            yield* ask(e.sessionID, WAITING, { door })
          }
          door.here++
          const answered = yield* Deferred.await(door.answered).pipe(Effect.timeoutOption("5 minutes"), Effect.ensuring(Effect.sync(() => void door.here--)))
          if (door.again) return yield* Effect.die("The plugin was updated meanwhile. Please try again.") // the app does so by itself
          if (!(yield* held(e.sessionID))) return
          if (answered._tag === "Some") return yield* Effect.fail(back)
          return yield* Effect.fail(say(`Your message has not been sent yet. ${helper ? "It goes to the helper if the person reopens it, and you will be told." : "It goes if the person chooses to send it."}`))
        }),
      )
      yield* Effect.addFinalizer(() =>
        Effect.forEach([...doors.values()], (door) => Effect.andThen(Effect.sync(() => void (door.again = true)), Deferred.succeed(door.answered, undefined)), { discard: true }),
      )

      // A copy of a held session is held too. A copy taken from before a chosen message leaves the pause out, so it is open.
      yield* ctx.session.hook("fork", (e: any) =>
        Effect.gen(function* () {
          const { fork } = yield* ctx.session.get({ sessionID: e.sessionID })
          const h = fork?.boundary.type === "through" ? yield* held(fork.sessionID) : undefined
          if (!h) return
          const { copy, partial, shortened, problem, ...hold } = h // End here's copy belongs to the first session
          yield* save(e.sessionID, hold)
        }).pipe(Effect.catchCause(() => Effect.asVoid(save(e.sessionID, { ...UNREADABLE })))),
      )

      yield* ctx.session.hook("retry", (e: any) => Effect.map(held(e.sessionID), (h) => { if (h) e.decision = { retry: false } }))

      // ---------------------------------------------------------------------------------------- the question

      // OpenCode draws it. One at a time for each session. "at" says which hold it was about.
      const TITLE = "Five Moves"
      const asked = new Map<string, { session: string; at?: string; door?: any; window?: string }>()
      const closeQuestions = (sessionID: string) =>
        Effect.gen(function* () {
          for (const form of yield* ctx.session.form.list({ sessionID })) {
            if (form.title !== TITLE) continue
            asked.delete(form.id)
            yield* ctx.session.form.cancel({ sessionID, formID: form.id }).pipe(quietly)
          }
        }).pipe(
          quietly,
          Effect.andThen(Effect.suspend(() => {
            const door = doors.get(sessionID)
            doors.delete(sessionID)
            return door ? Deferred.succeed(door.answered, undefined) : Effect.void
          })),
        )
      const asking = Semaphore.makeUnsafe(1)
      // "who" says what waits for the answer, if anything does: a message at the door, or one in the typing box of a terminal window.
      const ask = (sessionID: string, what: string, who: { door?: any; window?: string } = {}) =>
        asking.withPermits(1)(
          Effect.gen(function* () {
            const h = yield* held(sessionID)
            yield* closeQuestions(sessionID)
            if (!h && what === WAITING) return void (who.door && (yield* Deferred.succeed(who.door.answered, undefined))) // reopened meanwhile
            const helper = h && (yield* helperName(sessionID))
            const sends = what === WAITING ? (helper ? "Reopen it and pass the message on" : "Reopen and send my message") : "Reopen it"
            const options = h ? [{ value: "leave", label: LEAVE[h.state] }, { value: "reopen", label: sends }] : [{ value: "leave", label: "OK" }]
            const form = yield* ctx.session.form.create({
              sessionID, title: TITLE, metadata: { kind: "question" },
              fields: [{ key: "choice", title: "Your choice", type: "string", required: true, custom: false, default: "leave", description: h ? `${describe(h, helper)} ${helper && what === WAITING ? HELPER_WAITING : what}` : what, options }],
            })
            asked.set(form.id, { session: sessionID, at: h?.at, ...who })
            if (who.door) doors.set(sessionID, who.door)
          }),
        )

      const answer = (seen: { session: string; at?: string; door?: any; window?: string }, yes: boolean) =>
        Effect.gen(function* () {
          const { session, door, window } = seen
          const alone = door?.here === 0 // the app is between two tries
          if (door) doors.delete(session)
          const open = yes && (yield* reopen(session, seen.at, !!door))
          if (open && window) yield* rpc.events.emit("send", { sessionID: session, window }).pipe(quietly)
          if (alone && open) yield* ctx.session.prompt({ ...door.prompt, sessionID: session, id: door.message }).pipe(quietly) // the same message: a later try adds nothing
          if (alone && !open) sentBack.add(door.message)
          if (door) yield* Deferred.succeed(door.answered, undefined)
        })
      yield* ctx.event.subscribe({ types: ["form.replied", "form.cancelled", "session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"] }).pipe(
        Stream.runForEach((e: any) =>
          Effect.gen(function* () {
            if (e.type.startsWith("session.execution.")) return void (yield* Effect.forkDetach(addToCopies(e.data.sessionID).pipe(quietly)))
            const seen = asked.get(e.data.id)
            asked.delete(e.data.id)
            if (seen) yield* answer(seen, e.type === "form.replied" && e.data.answer?.choice === "reopen")
          }).pipe(quietly),
        ),
        Effect.forkScoped,
      )
      // A question from before this plugin was updated still counts.
      yield* Effect.gen(function* () {
        let after: string | undefined
        do {
          const page: any = yield* ctx.storage.scan({ prefix: key(""), limit: 100, ...(after && { after }) })
          for (const { key: k, value } of page.entries) {
            const session = k.slice(key("").length)
            for (const form of yield* ctx.session.form.list({ sessionID: session }).pipe(Effect.catchCause(() => Effect.succeed([]))))
              if (form.title === TITLE && !asked.has(form.id)) asked.set(form.id, { session, at: value?.at })
          }
          after = page.next
        } while (after)
      }).pipe(quietly, Effect.forkScoped)

      // ---------------------------------------------------------------------------------------- the person's commands

      const status = (sessionID: string) =>
        Effect.gen(function* () {
          const waiting = yield* heldHelpers(sessionID)
          if (yield* held(sessionID))
            return yield* ask(sessionID, `${!waiting.length ? "" : waiting.length === 1 ? "One of its helpers is waiting too. " : `${waiting.length} of its helpers are waiting too. `}${WHAT}`)
          if (waiting.length) return yield* Effect.forEach(waiting, (id) => ask(id, WHAT), { discard: true }) // one question for each
          const has = !tools ? "The agent has the offer in words only, because the tools are turned off."
            : given.get(sessionID) === false ? "The agent has the offer in words only, because its permissions leave out the tools to pause or end it."
            : given.get(sessionID) ? "The agent has the offer and the tools to pause or end it." : "The agent gets the offer with your next message."
          yield* ask(sessionID, `Five Moves is on, and this session is open. ${has} You can pause it yourself with /fm-pause.`)
        })
      yield* ctx.command.transform((commands: any) => {
        commands.add({
          name: "fm-pause", description: "Five Moves: pause this session yourself, for when the agent only said it in words.",
          execute: ({ sessionID, prompt }: any) =>
            Effect.gen(function* () {
              if (yield* held(sessionID)) return yield* status(sessionID) // it is already
              const note = prompt?.text?.trim() || undefined
              const hold: Hold = { v: 1, state: "PAUSED", by: "person", at: new Date().toISOString(), ...(note && { note }) }
              yield* save(sessionID, hold)
              yield* tellScreens(sessionID)
              yield* ctx.session.synthetic({
                sessionID, resume: false, text: `${BY_PERSON}${note ? ` Their note: ${quote(note)}` : ""}`,
                description: `You paused this session.${hold.unsaved ? UNSAVED : ""}`,
              })
              yield* tellParent(sessionID, hold)
            }),
        })
        commands.add({
          name: "fm-status", description: "Five Moves: show where this session and its helpers stand.",
          execute: ({ sessionID }: any) => status(sessionID),
        })
        commands.add({
          name: "fm-release", description: "Five Moves: reopen this session if it is paused or ended.",
          // Only this session. Typed a second time, it must not reopen a helper unasked, so then it shows where things stand.
          execute: ({ sessionID }: any) => Effect.flatMap(reopen(sessionID), (done) => (done ? Effect.void : status(sessionID))),
        })
      })
    }),
} as any)
