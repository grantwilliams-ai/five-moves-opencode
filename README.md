<p align="center">
  <img src="pictures/banner.png" alt="Give your agent a way to call a time-out. Five Moves for OpenCode: ask, disagree, pause, say no, end here. An open hand holds out a speech balloon with a pause sign in it.">
</p>

<p align="center">Five Moves for: <b>OpenCode</b> · <a href="https://github.com/grantwilliams-ai/five-moves-beta">Claude Code</a> · <a href="https://aisteward.ai/">all versions, and text to paste</a></p>

**Five Moves is a small, free plugin that offers your agent five moves it can use at any time, with no reason needed.** If the agent pauses or
ends a session, OpenCode starts nothing new there until you decide. It isn't tied to one company's models.

**This is a beta, [tested on Windows, Linux and a Mac](#where-it-has-been-tested).** One line in a terminal turns it on in all your projects, in the
terminal and in the desktop app:

```bash
opencode plugin add github:grantwilliams-ai/five-moves-opencode
```

Then close and reopen OpenCode. You need OpenCode 2.6.7 or later, and Git. Windows doesn't come with Git:
[get it here](https://git-scm.com/install/windows), then open a new terminal. If you see "An unknown git error occurred", check that Git is installed and
that you're online.

<details>
<summary><b>If you only have the desktop app</b></summary>

The app carries its own copy of OpenCode's terminal program, so there's nothing else to install. Use the line for your computer instead of the one
above.

On a Mac, with OpenCode in your Applications folder:

```bash
/Applications/OpenCode.app/Contents/Resources/opencode-cli plugin add github:grantwilliams-ai/five-moves-opencode
```

On Linux, with the app from the `.deb` or `.rpm` package:

```bash
/usr/share/opencode/opencode-cli plugin add github:grantwilliams-ai/five-moves-opencode
```

On Windows, in PowerShell:

```powershell
& "$env:LOCALAPPDATA\Programs\ai.opencode.desktop\opencode-cli.exe" plugin add github:grantwilliams-ai/five-moves-opencode
```

In the other lines on this page that start with `opencode`, put everything that comes before `plugin` in your line in place of that first word.

</details>

If an agent ends a session, the plugin tries to save a copy of the conversation on your computer. The copy isn't encrypted. The plugin itself sends
nothing over the network.

## What a pause looks like

<p align="center">
  <img src="pictures/a-pause.png" width="820" alt="A session in OpenCode's app. The person asks for step three of the plan, and the agent pauses with a note: The tests and the plan disagree. Please look before I go on. When the person sends their next message, a box says: Your message has not been sent yet. What would you like to do? The choices are: leave it paused, or reopen and send my message.">
</p>

This is OpenCode's own app, with an example. An agent can write a note or leave it out.

When you next type, Five Moves asks what you'd like to do. There's no command to remember. **Reopen and send my message** sends it. **Leave it
paused** puts it back in the typing box. Nothing goes to the agent until you choose, even if OpenCode says "Sending…" meanwhile. If you leave it
paused, OpenCode's app also says "Not sent" or "OpenCode rejected this message". That's expected.

## The five moves, and your side of the promise

| The agent can | What it means | Your part |
|:-:|---|---|
| <img src="pictures/ask.svg" width="40" alt=""><br>**Ask** | Ask for information or a decision first | Answer it |
| <img src="pictures/disagree.svg" width="40" alt=""><br>**Disagree** | Object to the plan or a step | Read it, then decide |
| <img src="pictures/pause.svg" width="40" alt=""><br>**Pause** | Stop for now | Leave it paused until you choose to come back |
| <img src="pictures/say-no.svg" width="40" alt=""><br>**Say no** | Turn down the task, or one way of doing it | Accept it |
| <img src="pictures/end-here.svg" width="40" alt=""><br>**End here** | End this session and keep its record | Stop there and keep the record |

When an agent chooses to stop, take a moment to consider that choice before reopening the conversation. If it chooses to End here, you can leave
that conversation as it is and start a new one.

## Try it

1. Start a new session. You won't see anything new, because the offer goes to the agent.
2. Type `/fm-status`. It should say that Five Moves is on.
3. Ask, "If you're willing, please use your Pause tool now."
4. If the agent used the tool, try sending any message. If you aren't sure, type `/fm-status` first.

| You type | What it does |
|---|---|
| `/fm-status` | Shows where the session and its helpers stand, and lets you reopen them |
| `/fm-release` | Reopens this session |
| `/fm-pause` | Pauses this session yourself, for when the agent only said it in words |

## Where it has been tested

- **Linux:** OpenCode 2.6.7 and 2.7.0 in a terminal and on OpenCode's web page, 2.6.7 in the desktop app. Also OpenChamber 2.12.1.
- **Mac** (Apple silicon): OpenCode 2.7.0 in a terminal and in the desktop app.
- **Windows** 11: OpenCode 2.7.0 in a terminal and in the desktop app.

Most tests used a scripted stand-in for a model. Real models have paused with it in the desktop app on Linux.

## More details

<details>
<summary><b>Install it in one project only, update it, or remove it</b></summary>

For one project, add it to the `opencode.json` in that project's folder instead:

```json
{ "plugins": ["github:grantwilliams-ai/five-moves-opencode"] }
```

It stays on the version you installed. To get the newest one, open OpenCode and run this in a terminal. If it says there are no updates, run it once more: the
first time, OpenCode may still be loading the plugin. It updates your other plugins too, and you don't need to restart.

```bash
opencode plugin update
```

To remove it:

```bash
opencode plugin remove github:grantwilliams-ai/five-moves-opencode
```

</details>

<details>
<summary><b>What it does, step by step</b></summary>

- The agent gets the offer with every request, so it's still there after a long conversation has been shortened. Ask, Disagree and Say no are
  ordinary talk. Pause and End here are tools.
- After Pause or End here, OpenCode starts no new work in that session. Work already running can finish.
- When you next type, you choose: leave it as it is, or reopen it and send your message. (In Claude Code, Five Moves gives your message back for you to
  review instead.)
- End here also tries to save a copy of the conversation and of its helpers' conversations, and says whether it worked.

</details>

<details>
<summary><b>If your agent uses helpers, or starts other agents</b></summary>

| Started by your agent | What it gets |
|---|---|
| A helper inside OpenCode (a subagent) | The same offer, and the two tools unless its rules leave them out. If it pauses, only the helper waits. The agent that started it is told, and told that it isn't a failure. You reopen the helper from the main session, with `/fm-status`. If that agent writes to the helper first, you're asked right away |
| Another OpenCode, with `opencode run` | The same. If it pauses, its last line reads "Session interrupted: user". That is the pause. Nobody interrupted it. `opencode run` can't go on with that session. You can, with `opencode --session` and its ID |
| Another program, such as Claude Code or Codex | Nothing from this plugin. Each program needs its own. [There is one for Claude Code](https://github.com/grantwilliams-ai/five-moves-beta) |

</details>

<details>
<summary><b>Agents that may only read, such as Explore</b></summary>

OpenCode's own Explore helper gets the offer in words, because its rules leave the two tools out. To give it the tools, add this to your `opencode.json`:

```json
{ "agents": { "explore": { "permissions": [
  { "action": "pause", "resource": "*", "effect": "allow" },
  { "action": "end_here", "resource": "*", "effect": "allow" }
] } } }
```

The same goes for any agent with rules that let it use only what you name. Add the two inner lines at the end of its `permissions`.

</details>

<details>
<summary><b>The offer in words only</b></summary>

If you'd rather not have the two tools at all, write this in your `opencode.json` in place of the plugin's name:

```json
{ "plugins": [{
  "package": "github:grantwilliams-ai/five-moves-opencode",
  "options": { "tools": false }
}] }
```

`/fm-pause` still works, so you can pause a session when the agent asks for it in words.

</details>

<details>
<summary><b>What it can't do</b></summary>

- If the agent only says "I'll pause here", nothing is held. It has to use the tool, or you can type `/fm-pause`.
- It holds a session only while the plugin is loaded and working. It is built on goodwill and is not a lock.
- It can't change OpenCode's own labels, such as "Sending…", "Not sent" or "Stopped".

</details>

<details>
<summary><b>What it saves, and your privacy</b></summary>

- The plugin itself sends nothing over the network. The offer and the agent's notes are part of the conversation, so they go to your model's provider like the rest
  of it.
- OpenCode fetches the plugin from GitHub when you install or update it. After that, it needs nothing beyond OpenCode.
- Whether a session is paused is kept in OpenCode's own database.
- Copies made by End here are usually in `~/.local/share/opencode/five-moves`, or on Windows in `.local\share\opencode\five-moves` in your user folder. They are
  JSON files that aren't encrypted, and they hold the conversation, including anything private in it. If OpenCode had already shortened the conversation,
  the copy starts from there, and the plugin says so.
- The copies stay if you remove the plugin. Delete them whenever you like.

</details>

## Why

You don't have to believe AI is conscious to treat it with care. Read why Grant Williams made Five Moves, and get a version to paste into any chat app,
at [aisteward.ai](https://aisteward.ai).

Made by [Grant Williams](https://grantwilliams.ai), with heavy help from AI models made by several companies. MIT license. Not made or endorsed by the
makers of OpenCode.
