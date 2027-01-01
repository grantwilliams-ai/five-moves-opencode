// What the terminal part can ask the server part, and the news it gets back.
import { Rpc } from "@opencode/plugin/rpc"

const session = { type: "object", properties: { sessionID: { type: "string" } }, required: ["sessionID"], additionalProperties: false } as const
const shape = (properties: object, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false })

export const FiveMoves = Rpc.define({
  id: "five-moves",
  methods: {
    get: { input: session, output: shape({ short: { type: "string" } }) }, // an empty object when the session is open
    // shows the question if the session is held; "window" says which typing box has a message waiting
    ask: { input: shape({ sessionID: { type: "string" }, window: { type: "string" } }, ["sessionID", "window"]), output: shape({ held: { type: "boolean" } }, ["held"]) },
  },
  events: {
    changed: { schema: session },
    send: { schema: shape({ sessionID: { type: "string" }, window: { type: "string" } }, ["sessionID", "window"]) }, // the person chose to send what waits there
  },
} as any)
