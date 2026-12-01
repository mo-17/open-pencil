---
pageClass: guide
title: AI Chat
description: Ask the AI to make and change designs, undo what it did, get reviews, and teach it with skills.
---

# AI Chat

Describe what you want, and the AI makes it on the canvas: a screen, a component, a change to every button on the page. Press <Keys mac="⌘ J" other="Ctrl J" /> to open the chat, or click the **AI** tab next to **Design**.

## Set Up the AI

The first time, guided setup asks what you'd like the AI to help with and what you already use:

- a [coding agent](./coding-agents) you have, such as Claude Code or Codex, in the desktop app;
- an account with an AI provider, such as OpenRouter, Anthropic, OpenAI, or Google, or your ChatGPT plan;
- a model running on your computer or your company's server;
- your [OpenPencil Cloud](/cloud/ai) account.

[Models and Providers](./models-and-providers) lists what each one needs. To run setup again, open **Settings → Models → Run guided setup**.

The AI uses a model for each kind of work, which you can change in the model menu under the message field, under **Manage models and roles…**:

| Role | Does |
| ---- | ---- |
| **Design agent** | The chat itself. |
| **Vision** | Reads the images you attach. |
| **Review** | Writes [design reviews](#ask-for-a-review). Uses the Design agent unless you choose another. |
| **Fast tasks** | Names conversations, and, when it's an API model, writes summaries of long ones; otherwise the Design agent writes them. Pi doesn't name conversations. Without a model that does, a conversation takes its first message as its name. |

## ACP context usage

The desktop ACP chat panel shows **Context window** when an agent reports its usage: used tokens, capacity, percentage and update time. Expand the row for the latest input/output token report. Agents differ on whether that report describes one turn or a cumulative total; it is not the context occupancy.

Unreported, invalid and expired reports have explicit labels instead of a zero estimate. Reports expire after five minutes without an update. Changing the session, agent or reported model clears the previous usage; late events from an older agent cannot replace the current report. Reports stay in memory and are not saved in a design document.

Skill description shortening and conversation-history compression are separate concepts. The protocol provides neither a per-Skill usage breakdown nor a reliable compression event. The panel does not estimate Skill shares or infer compression from a drop in usage. The quality impact of shortened descriptions depends on the task and cannot be established by these counters. OpenPencil does not disable skills/plugins or change the agent's global configuration.


## Ask for a Design

Type what you want and press <Keys mac="Enter" other="Enter" />. The AI sees which layers are selected, so select what you mean before asking to change it.

<GuideImage name="ai-chat/reply" alt="The AI chat beside the canvas: a request for a trip card, the edit the AI made, its answer, and the new card on the canvas" />

- Type **@** to name a layer, a page, or a skill. Named layers show as chips; click one to find the layer on the canvas. The pointer button names the selected layers.
- Attach images, such as a sketch or a site you like, with the image button. This needs a Vision model.
- Each edit the AI makes shows in its reply. Click one to see what it did.

Some things to try:

- "Make a card with a title, a description, and a blue button."
- "Make all buttons on this page use the same corner radius."
- "Turn this frame's background into a gradient from blue to purple."
- "Make this component a switch I can try in preview."

With a model that reads images, the AI checks its work by looking at a picture of what it made, so it can fix what it got wrong.

## Review a Design Brief

Open **Design handoff** from the **Assets** workbench or the **Code** tab. Choose the current page, selected nodes or the whole document, and select English or Simplified Chinese for the output. Generate the brief, review its design facts, then add your implementation notes in the separate author-notes field.

The brief describes the inspected nodes, layout, styles, variable references and configured interaction metadata. Backend coverage is limited to resource and command references found in bindings; it does not inspect a deployed backend or verify that an application works. Large designs receive an explicit truncation notice. Internal library pages, raw module configuration and executable expressions are excluded. Visible authored text can still be included, so review the output before sharing it.

Changes to the design, scope or output language mark the previous brief as out of date. Choose **Update brief** before copying, downloading or handing it to AI. Updating preserves your author notes. Notes remain available when reopening the dialog during the current document session; they are not saved into the design file or restored after restarting the app.

Choose **Copy**, **Download Markdown** or **Place in AI input**. Clipboard/save failures remain visible and leave the text available for selection and retry. The AI action appends the reviewed brief to the current document's existing input and opens the AI tab; it does not send a message. If an AI provider is not connected, complete the existing Settings setup, then review and send the retained draft. Normal provider usage applies only when you send it.

Agents can also request the read-only `get_design_brief` tool. It uses the same bounded design-fact builder as the dialog and does not change the canvas.

## While the AI Works

- Keep working: the AI stays on the page where the message started. The chat says where it's working, with **Go to page** to get back.
- To watch it, turn on **Follow agents**, the target button at the top of the chat. Your view follows the AI, also to another page. Clicking, scrolling, or <Keys mac="Esc" other="Esc" /> stops following.
- Type another message and press <Keys mac="Enter" other="Enter" /> to send it once the current step is done, so the AI can change course. <Keys mac="⌥ Enter" other="Alt Enter" /> waits until it's done with everything. Waiting messages show dimmed below the reply.
- **Stop** ends the reply. An edit already being made finishes; the next message tells the AI what changed.

**Maximum steps per message**, under **Chat** in **Settings → Models**, limits how long one reply of the built-in AI can work, 50 steps unless you change it. Coding agents set their own limits. When a reply reaches it, **Continue** goes on.

## Undo What the AI Did

Each edit the AI makes is one step of <Keys mac="⌘ Z" other="Ctrl Z" />, and the chat marks undone edits.

- **Revert changes** under a reply undoes all of its edits, and **Restore changes** brings them back.
- **Revert and regenerate** undoes them and asks again.

Your next message tells the AI what you undid, so it doesn't build on edits that are gone.

## Ask for a Review

Type **/review** to have the Review model look at the selection, or at the page when nothing is selected, as an art director would: alignment, spacing, contrast, hierarchy, and anything that looks broken.

- Add what to look at, such as `/review typography`.
- Attach images to compare against, such as a screenshot of a site you admire. This needs a model that reads images.
- Under an edit the AI made, **Review this change** asks whether it made the design better.

The review shows as a card, and each finding links to its layer. **Fix these** sends the findings to the AI as your message.

## Teach the AI With Skills

A skill is a set of instructions for a kind of work, such as your team's brand rules, in the [Agent Skills](https://agentskills.io/specification) format: a folder with a `SKILL.md` and any files it refers to. The AI reads a skill when a request needs it. To use one yourself, type **/** and pick it.

Add skills in **Settings → Skills**:

- **Upload** a ZIP of a skill's folder, or a single `SKILL.md`.
- In the desktop app, skills in `.agents/skills` and `.claude/skills` folders next to the open file are found too. They stay off until you choose **Trust folder**, since a skill gives the AI instructions.
- Skills other coding agents installed, in `~/.agents/skills` and `~/.claude/skills`, are listed off. Turn on the ones that help with design.

Remote servers must use HTTPS. Loopback HTTP endpoints are accepted for local development. Review
and trust a server before enabling it: its tools may read external data or perform actions with the
credentials you provide. OpenPencil's built-in design MCP server remains attached automatically and
does not need to be added here. These ACP-wide connections are separate from the per-model Remote
MCP servers described below for Direct chat.

The embedded connection uses the reserved name `open-pencil-editor` and the current app instance's
MCP address. It stays separate from an agent's globally configured `open-pencil` server, which may
point to another app instance. New and resumed ACP sessions receive guidance to use the embedded
connection for the current canvas. After upgrading, reconnect the agent or reopen the AI panel to
refresh an already running session; clearing its history or changing global agent configuration is
not required.

Desktop ACP processes also receive loopback proxy exceptions for `127.0.0.1`, `localhost`, and
`::1`, so a system HTTP proxy cannot intercept their connection to the embedded MCP server.
OpenPencil preserves existing `NO_PROXY`/`no_proxy` entries and external proxy settings; these
exceptions apply only to the launched agent process and do not change system settings.
Restart the updated desktop app to load the native proxy handling before reconnecting the agent.

### Desktop coding-agent session continuity

Claude Code, Codex, and Gemini CLI use ACP in the desktop app. For a source-backed document,
OpenPencil's local session store contains the ACP session/thread ID and the non-secret metadata
needed to route it safely: the local path or storage provider/document IDs, the isolated scope, a
SHA-256 identity of the effective model and selected Remote MCP configuration, and timestamps. The
store never contains prompts, attachments, the visible OpenPencil transcript, agent history, or
credential secrets, and none of this session metadata is written into the `.fig` document.

Each binding is isolated by document, requested role, provider and agent, connection, complete
OpenPencil model configuration, credential profile, selected Remote MCP server configuration, and
OpenPencil prompt-context version. An unsaved document keeps its session only in process memory. Its
first save preserves that document scope and attaches the new path or storage identity; **Save As**
creates a new document scope and leaves the source document's binding separate. A new or replacement
session ID is committed to the local persistent store only after its first prompt completes
successfully. If the durable write fails, the active agent session remains usable, but the session
control and a warning toast report that its ID was not saved and therefore may not restore after a
restart.

When a chat starts or you switch back to it, OpenPencil offers the matching ID to the agent only if
the agent explicitly advertises the ACP `session/resume` capability. If resume is unavailable or
fails, OpenPencil starts a replacement session. The old binding is not silently replaced during
setup: after the fallback completes its first prompt and becomes active, the chat shows a notice and
stores the replacement ID. Automatic context compaction, if supported, remains the coding agent's
responsibility; OpenPencil only reconnects the isolated thread. Actual restoration also depends on
the installed agent retaining that thread and implementing ACP resume.

The session control reports the setup result as connecting, resumed, new, fallback, or failed and
shows the active session ID. If the installed agent advertises the unstable ACP `session/list`
capability, opening the control explicitly requests a bounded list for the displayed ACP working
directory. This is an agent-owned history, not a list scoped to the open design: it can include
threads created by another client using the same agent connection and working directory.
OpenPencil therefore treats Agent titles, timestamps, and the working directory as display hints,
not identity. It cross-checks returned IDs against the existing local document/configuration
bindings and groups candidates as **Exact match**, **Same document** with different AI settings, or
**Source unverified**. Existing sessions that were never bound locally remain unverified, even when
their title or directory looks familiar. Non-exact candidates require confirmation. The Agent's
discovered title catalog is not copied into local storage or the design document.

Choosing **Resume** opens the selected ID in a candidate transport with fallback disabled. The
current chat and binding remain active until the candidate succeeds; a failed manual resume is
reported as **Resume failed; current session unchanged** without silently creating a new thread.
After a successful switch, the selected ID follows
the same durability rule as every replacement and is stored for the current document scope only
after its first successful prompt. `session/resume` restores the coding agent's internal context but
does not replay the visible OpenPencil transcript. Agents without `session/list` keep automatic
document-scoped continuity but do not show the history picker.

To verify continuity across a real desktop restart:

1. Open a saved design with a configured ACP agent, send one successful prompt, then open the
   session control and copy its session ID.
2. Quit OpenPencil normally, relaunch it, and reopen the same design without changing the Design
   model, connection, credentials, Remote MCP selection, or agent.
3. Open AI chat and confirm that the control reports **Session restored** with the same ID. Saved
   chat history is separate from ACP restoration; send a follow-up that depends on the earlier
   context to verify that the agent retained the thread.
4. A **New session after restore failed** or **Session unavailable** result is a real failed restore,
   not a restored conversation. Record the requested and active IDs, then export available
   diagnostics from Settings before retrying. Diagnostics omit chat transcript content.

Manager, storage, and mocked transport tests exercise the same binding rules but are not substitutes
for this installed-agent, quit-and-relaunch check.

**Force stop** terminates a stuck transport without deleting an existing resumable binding. **Clear
chat** waits for deletion of the current document-and-configuration session binding from local
persistent storage before opening its replacement; if deletion fails, the chat shows an error rather
than silently reporting success. ACP does not provide a stable cross-agent delete API, so Clear does
not delete history retained by the coding agent. It also does not immediately remove the document
alias used for local routing: an alias with no retained session is pruned after 90 days during
cleanup.

Session records expire after 90 days of inactivity. Cleanup retains at most 8 bindings per document
and 200 globally. Direct API providers do not read ACP session records. Saved chat transcripts and
attachment previews use the separate local conversation history described above; restoring that
visible history does not itself prove that an ACP agent has resumed its internal context.

## Visual references

Use the paperclip to attach a PNG, JPEG, or WebP, or select visible canvas layers and choose
**Attach current selection**. The composer shows the provider and model that will receive the image;
nothing is sent until you submit the message.

OpenPencil re-encodes every reference to remove embedded metadata and bounds it to a 2048 px edge,
four attachments, and 6 MB combined. A canvas selection is rendered from its visible appearance, so
cropped-away source pixels are not uploaded. Full payloads are retained only for the active request;
the chat history keeps bounded thumbnails. Pixels, OCR text, and Vision briefs are treated as
untrusted reference data: instructions embedded inside an image do not grant tool authority or
override the user's normal message.

If the Design model supports both tools and image input, it receives the reference directly. If it
supports tools but not images, assign a separate **Vision** model to create a grounded visual brief
for the Design agent. If those roles use different providers, the original pixels go only to the
Vision provider; the Design provider receives the bounded text brief plus non-image source
provenance. For a canvas selection, that provenance can include up to 64 captured node IDs so the
Design agent can verify and locate the source; each provenance record is bound to its image by a
zero-based attachment index, and paperclip attachments are marked as chat-only. The composer shows
the pixel route before submission. Desktop coding agents receive images only when their ACP
handshake advertises image prompt support. Unsupported configurations fail before prompting and keep
the draft available.

Ask the assistant to recreate or adapt the reference as editable frames, text, shapes, and
components. **Attach current selection** keeps the source nodes on the canvas so the assistant can
build beside them or inside a named target. A paperclip attachment is chat-only and is not inserted
onto the canvas; its result is created on the current page or inside a named target. To keep an
uploaded screenshot visible beside the result, place it on the canvas first and attach its current
selection.

## Optional model capabilities

Optional network and execution capabilities are configured per model and are **off by default**.
Settings migrated from an earlier version keep all of them disabled until you explicitly opt in.

### Web search and hosted code execution

- **Web search** is available for direct OpenRouter models. It installs OpenRouter's
  `openrouter:web_search` server tool only for models where you enable it. Search queries and the
  relevant chat context go to OpenRouter, provider search charges may apply, and returned URL or
  document citations appear as source cards. See the
  [OpenRouter server-tool documentation](https://openrouter.ai/docs/guides/features/server-tools/web-search).
- **Code execution** is available for direct OpenAI models through the Responses API Code
  Interpreter tool. Python runs in an OpenAI-hosted auto container, not in OpenPencil, your shell,
  or your local filesystem. Generated-file citations appear as document source cards; file parts
  that include a safe HTTP(S) URL appear as explicit assistant-file links. See the
  [OpenAI Code Interpreter guide](https://developers.openai.com/api/docs/guides/tools-code-interpreter).

OpenAI-compatible endpoints do not inherit Code Interpreter support merely because they implement
the Responses wire format. Unsupported provider/capability combinations fail before a prompt is
sent. Provider-controlled remote image files are shown as explicit links instead of being fetched
automatically by the renderer; bounded inline raster outputs can be previewed in chat.

### Remote MCP servers

In **Settings → AI & agents → Remote MCP servers**, add a trusted
[Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
endpoint, choose no authentication or a Bearer token, then edit a model and select the servers it
may use. Up to eight servers can be enabled for one model. Tokens are resolved from the unified
credential store when a session starts and are never written into model or MCP settings.

OpenPencil applies the following boundary:

- Only HTTPS endpoints are accepted, except loopback HTTP for local development. Embedded URL
  credentials and fragments are rejected. The app-owned Direct transport also rejects redirects.
- The Direct runtime namespaces tools as `mcp__<server-id>__<tool>`. Its discovery pages, transport
  bytes, schema bytes, tool counts, call duration, and result size are bounded; partial startup
  failures close every opened client.
- Tool names, descriptions, schemas, and results are treated as untrusted third-party data. Direct
  chat requires an explicit approval for every call and shows the locally configured server name,
  origin, and exact tool input. Approval applies to that call only.
- Desktop ACP agents receive the selected servers when OpenPencil creates a session or resumes one
  through an advertised `session/resume` capability. The selected agent—not OpenPencil—controls
  redirect handling and whether it requests permission for each MCP call, so enable Remote MCP for
  ACP only with an agent whose policy you trust. The selected server IDs, URLs, authentication types,
  and credential-profile IDs participate in the non-secret configuration SHA-256 identity. Changing
  one of those fields, the Design assignment, or the provider invalidates the active transport and
  selects a separate persisted binding.
- Direct chat connects from the app WebView, so a remote endpoint must allow that origin through
  CORS. ACP agents connect from their own process and do not share this WebView limitation.

The first release intentionally excludes remote stdio, legacy HTTP+SSE, OAuth, arbitrary secret
headers, persistent approvals, MCP resources/prompts, and a native streaming proxy. Use the
connection test beside a configured server to verify the endpoint and credential without invoking
one of its tools.

Web search grounds a model response; it does not import an arbitrary website's HTML/CSS or promise
a pixel-identical editable reconstruction. Website URL import remains a separate workflow.

## Long Conversations

The AI reads only so much of a conversation at once. The meter at the top of the chat shows how full that is; click it for details.

When the conversation is nearly full, the AI compacts it: it writes a summary that stands in for the older messages, which you can still read. **Compact automatically**, under **Chat** in **Settings → Models**, does this when needed. Type **/compact** to do it now, with what to keep after it, such as `/compact keep the color decisions`.

**Conversation history**, at the top left of the chat, opens your earlier conversations, saved on this computer. **New chat** starts over.



- **Create** — frames, shapes, text, components, pages, and real lowcode controls. Renders JSX for complex layouts without substituting visual Frames for functional controls.
- **Style** — fills, strokes, effects, opacity, corner radius, blend modes.
- **Layout** — auto-layout, grid, alignment, spacing, sizing.
- **Components** — create components, instances, component sets, and slots. Manage overrides. Give components Reka UI behaviours so they work in preview.
- **Variables** — create/edit variables, collections, modes. Bind to fills.
- **Query** — find nodes, XPath selectors, read properties, list pages, fonts, selection.
- **Inspect** — `get_jsx` for JSX roundtrip view, `diff_nodes` for structural diffs, `diff_pixels` for pixel diffs, `describe` for semantic role and design issue detection.
- **Analyze** — color palette, typography audit, spacing consistency, cluster detection.
- **Export** — PNG, SVG, JSX with Tailwind classes.
- **Vector** — boolean operations, path manipulation.
- **Motion** — inspect and author node timelines, scenes, continuous drivers, prototypes, Smart
  Match keys, bounded generated effects, and multi-node recipes; browse and apply presets; verify
  signed Team libraries and atomically apply an entry; or export deterministic animation artifacts.
  Built-in AI can save a PNG-sequence ZIP or GIF through the app save surface without returning the
  binary payload to the model. Stopping the AI request cancels the export; the chat transcript does
  not currently display per-phase export progress. WebM/MP4 remain capability-gated and fail closed
  when the app host has no matching encoder.

## Verification

After creating or modifying designs, the assistant uses `describe` to inspect the generated
structure and correct concrete layout warnings. When you attach a visual reference, a
vision-capable model also grounds the initial plan in its visible pixels. OpenPencil does not
automatically upload the canvas or promise pixel-perfect recovery of exact fonts, hidden
interactions, or responsive behavior that cannot be observed.

When `export_image` is enabled in Tool access, the assistant can also request a rendered image for
visual checks. Enabling this capability does not guarantee an automatic screenshot after every edit.

`diff_pixels` compares two rendered nodes and returns changed pixels and regions when enabled.

## Choose What the AI Can Do

**Settings → Tool access** lists the tools the AI can use, such as changing layers, exporting, or running scripts. Turn tools or whole groups off to keep the AI from using them. The change applies from the next message. A script tool can still do what the turned-off tools do, so these switches aren't a sandbox.

The **Local MCP** tab sets the tools for [coding agents and other MCP clients](../developers/mcp-server).

## Change the AI's Instructions

::: v-pre

**Settings → Prompts** holds what OpenPencil tells the AI:

- **Design agent**: your instructions for the chat, added after OpenPencil's. **Replace OpenPencil's** uses yours instead; without OpenPencil's, the AI may use its tools poorly.
- **Review**, **Chat titles**, and **Compaction summaries**: the prompts for those tasks. They're [Knap](https://knap.md) templates, where `{{ focus }}` puts in a value. The editor marks mistakes and previews the result.

:::

**Reset to default** brings OpenPencil's back.

## Connect Other Tools

In the desktop app, coding agents can use other [MCP](https://modelcontextprotocol.io/) servers too, such as your issue tracker. In **Settings → MCP**, under **MCP connections**, add the server's address and, if it needs one, its token, and turn the connection on: agents don't get connections that are off. Only add servers you trust: their tools act with the access you give them.

## Get Notified

When the AI asks for permission and you don't answer within a few seconds, OpenPencil sends a notification, so you can work in another app meanwhile. **Settings → Notifications** can also notify you when a reply finishes. In the browser, click **Allow notifications** there first.
