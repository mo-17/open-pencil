---
title: AI Chat
description: Built-in AI assistant with a curated 50+ tools for creating and modifying designs.
---

# AI Chat

Press <kbd>⌘</kbd><kbd>J</kbd> (<kbd>Ctrl</kbd> + <kbd>J</kbd>) to open the AI assistant. Describe what you want — it creates shapes, sets styles, manages layout, works with components, and analyzes your design.

## Setup

The first time you open OpenPencil, guided setup asks what AI should help with and what you already use: a [coding agent](./coding-agents) such as Claude Code, Codex, Antigravity CLI, Gemini CLI, Cursor, Grok Build, or Pi in the desktop app, an API account, or a local or company server. It connects that access and assigns it to the **Design agent** and **Vision** roles, keeping anything you configured by hand. With OpenRouter you can sign in instead of pasting an API key. Skip it to start designing, and run it again from **Settings → Models → Run guided setup**. To configure models by hand:

1. Open the AI chat panel (<kbd>⌘</kbd><kbd>J</kbd>)
2. Open the model picker under the message field and choose **Manage models and roles…**
3. Add a model and configure its provider, model ID, credentials, and capabilities
4. Save the model and assign it to **Design agent**

You can configure multiple reusable models and separately assign models for design work, reviews, fast tasks, and image input. A model assigned to **Fast tasks** names each conversation after its first reply, and, when it is an API model whose context window its catalog gives, writes compaction summaries; while Fast tasks is **Same as Design** or **None**, conversations keep their first message as the title and the Design model writes the summaries. A model assigned to **Review** writes the [design reviews](#design-reviews) you ask for; while Review is **Same as Design**, the Design model writes them. Models using the same provider connection reuse its stored credential.

The chat composer grows with multiline prompts. Type `@` to mention a layer, page, or skill, and `/` at the start of a message to run a skill, `/review`, `/compact`, or one of an ACP agent's commands. Mentions show as chips, in replies too, where the assistant names the layers it touched; click one to show the layer on the canvas. Assistant messages show provider reasoning in collapsible sections and provide a per-response copy action. Image attachments remain available for visual references when a Vision model is configured. Streaming responses use a hardened Markdown renderer with Shiki-highlighted code blocks; unsafe link protocols and embedded data images are blocked.

## ACP context usage

The desktop ACP chat panel shows **Context window** when an agent reports its usage: used tokens, capacity, percentage and update time. Expand the row for the latest input/output token report. Agents differ on whether that report describes one turn or a cumulative total; it is not the context occupancy.

Unreported, invalid and expired reports have explicit labels instead of a zero estimate. Reports expire after five minutes without an update. Changing the session, agent or reported model clears the previous usage; late events from an older agent cannot replace the current report. Reports stay in memory and are not saved in a design document.

Skill description shortening and conversation-history compression are separate concepts. The protocol provides neither a per-Skill usage breakdown nor a reliable compression event. The panel does not estimate Skill shares or infer compression from a drop in usage. The quality impact of shortened descriptions depends on the task and cannot be established by these counters. OpenPencil does not disable skills/plugins or change the agent's global configuration.

## Step limit

In **Settings → Models → Chat**, set **Maximum steps per message** to a whole number from 1 to 1,000. The default is 50. Press Enter or leave the field to save a valid value; invalid drafts do not replace the saved preference. Higher limits allow longer tool-driven tasks but can increase latency and provider cost.

The built-in AI captures this limit when each message starts. Stopping, remaining-step warnings, and the **Continue** action use that same budget. Changing it does not interrupt an ongoing request; the next message or continuation uses the new limit. A step is one model iteration and can include multiple tool calls. ACP and Pi agents manage their own limits.

## Tool access

Open **Settings → Tool access** to choose which tools direct AI model connections can use. Search by name or description, expand read-only or side-effect groups, and toggle individual tools or an entire group. Group switches affect all tools in that group, not only search results. **Restore defaults** restores the default tool set: the core editing and inspection tools, the library tools (`list_components`, `list_libraries`, `insert_library_component`), comments, variables, `lint` and `lint_fix`, `export_image`, `list_pages`, and `create_page`. Extended tools such as `convert_to_components` can be enabled individually.

Preferences are saved locally and apply to the next message, including in an existing conversation. They do not change an already-running request. Enabling many tools increases the schemas sent to the model.

The **Local MCP** segment has independent settings for clients connected to OpenPencil's MCP server, including ACP and Pi agents. Restart the server and reconnect stdio clients after changing those settings. Remote MCP connections, WebMCP access, and Pi's shell/filesystem permissions remain separate.

Tool toggles control which tools are offered, not which operations scripts may perform. An enabled `eval` or other script-capable tool can perform design operations whose dedicated tools are disabled; these switches are not a sandbox.

## Skills

Skills are folders with a `SKILL.md` in the [Agent Skills](https://agentskills.io/specification) format: instructions for a kind of work, with optional reference files. The built-in AI sees each enabled skill's name and description and loads its instructions when a request matches. It can read the skill's files, but scripts in a skill do not run.

Open **Settings → Skills** to see where skills come from:

- **Uploaded**: upload a ZIP of a skill's folder or a single `SKILL.md`. Uploads stay in OpenPencil and work in the browser too.
- **Next to this document** (desktop): `.agents/skills` and `.claude/skills` folders from the open document's folder up to its repository. They stay off until you choose **Trust folder**, because a skill gives the AI instructions it follows.
- **Shared agent skills** and **Claude Code skills** (desktop): `~/.agents/skills` and `~/.claude/skills`, where other coding agents install skills. Most of those are coding workflows, so these folders start off; the review step of the AI setup lists their skills for you to pick the ones that help with design.

Uploads are on as soon as you add them, and any folder or skill can be switched on or off. The page lists them as Tool access lists tools: each source is a group with its own switch, and each skill has a switch beside it. Open a skill to read its instructions, see its files, or check warnings about how it departs from the specification. When two skills share a name, the first in that order is used.

To run a skill yourself, type `/` at the start of a message and pick it, which starts the message with `/skill:name`. Pi gets the enabled skills as its own. ACP agents such as Claude Code and Codex load their own skills.

## Saved Conversations

Use **Conversation history** to return to a saved chat, start a **New chat**, or rename or delete a conversation. History and attachment previews are stored locally; **All chats** lets you browse transcripts from other documents.

A conversation belonging to another document is read-only until you open that document. A saved agent transcript is not a guarantee that its external agent session can resume: when resumption is unavailable, start a new chat. Local history is not cloud synchronization or a backup.

In the Chat settings beside the model overview, choose whether reasoning is **Collapsed by default**, **Expand while thinking**, or **Expanded by default**. Disclosure animations follow the app's reduced-motion preference. Expanding older reasoning does not force the conversation to scroll to the bottom.

## Supported Providers

The chat works with OpenRouter, Anthropic, OpenAI, Google AI, DeepSeek, Z.ai, MiniMax, your ChatGPT plan, any OpenAI- or Anthropic-compatible server, and your [OpenPencil Cloud](/cloud/ai) account. [Models and Providers](./models-and-providers) lists each provider's models and how to connect it, what works in the browser, and how to choose a model.

**ChatGPT** uses your ChatGPT plan instead of an API key, through the same backend and sign-in as OpenAI's Codex CLI. Signing in opens the browser and returns to the desktop app on `localhost:1455`, the only address OpenAI accepts for it, so close a running `codex login` first. The sign-in is stored like a key and refreshes itself; the model list comes from your account. The browser app does not offer it.

## Review a Design Brief

Open **Design handoff** from the **Assets** workbench or the **Code** tab. Choose the current page, selected nodes or the whole document, and select English or Simplified Chinese for the output. Generate the brief, review its design facts, then add your implementation notes in the separate author-notes field.

The brief describes the inspected nodes, layout, styles, variable references and configured interaction metadata. Backend coverage is limited to resource and command references found in bindings; it does not inspect a deployed backend or verify that an application works. Large designs receive an explicit truncation notice. Internal library pages, raw module configuration and executable expressions are excluded. Visible authored text can still be included, so review the output before sharing it.

Changes to the design, scope or output language mark the previous brief as out of date. Choose **Update brief** before copying, downloading or handing it to AI. Updating preserves your author notes. Notes remain available when reopening the dialog during the current document session; they are not saved into the design file or restored after restarting the app.

Choose **Copy**, **Download Markdown** or **Place in AI input**. Clipboard/save failures remain visible and leave the text available for selection and retry. The AI action appends the reviewed brief to the current document's existing input and opens the AI tab; it does not send a message. If an AI provider is not connected, complete the existing Settings setup, then review and send the retained draft. Normal provider usage applies only when you send it.

Agents can also request the read-only `get_design_brief` tool. It uses the same bounded design-fact builder as the dialog and does not change the canvas.

## External MCP connections

Desktop ACP agents can also use trusted remote [Model Context Protocol](https://modelcontextprotocol.io/) servers. In **Settings → MCP**, under MCP connections, add a named Streamable HTTP endpoint, optionally save a bearer token, and enable the connection. OpenPencil stores the token in the configured credential backend rather than ordinary settings and resolves it only when starting the ACP session.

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

## What It Can Do

The configurable tool catalog covers these categories; the tools offered to a model depend on your Tool access settings:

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

## Design reviews

`/review` asks the Review model to review the selection, or the current page when nothing is selected, as an art director would: alignment, spacing, contrast, hierarchy, and anything that looks broken. Text after it says what to focus on, such as `/review typography`, and images attached to it are references the design is compared against, such as a screenshot of a site you admire. The model sees the layers rendered when its profile has image input, together with their structure and the design lint's findings; an API model can also ask once to see a few layers closer before it settles its findings. A model without image input reviews from the structure and lint findings alone, and cannot take references.

Each AI edit's change preview also offers **Review this change**, which asks the Review model whether that edit improved the design: what got better, what got worse, and what was lost, judged from the images of the changed region before and after it and the layers' JSX, or from the JSX alone for a model without image input or an edit kept without images. The review appears in the conversation as a card, with each finding linking to its layer. No model reads it on its own: **Fix these** sends its findings to the Design model as your message. `/review` asks the Review model whichever model or agent holds the chat, so an ACP agent's own `/review` is not offered. Pi cannot review.

## Prompts

**Settings → Prompts** holds the instructions OpenPencil gives its models, for you to change:

::: v-pre

- **Design agent**: your own instructions for the chat, added after OpenPencil's, or, with **Replace OpenPencil's**, in their place. **Start from OpenPencil's** puts OpenPencil's instructions in the field to edit. The design JSX reference always follows, since the model needs it to write layers; without OpenPencil's instructions it may use its tools poorly. A change applies to chats started afterwards.
- **Review**, **Chat titles**, and **Compaction summaries**: the prompts for design reviews, conversation names, and the summaries that compact a conversation. They are [Knap](https://knap.md) templates: `{{ focus }}` puts a value in, and `{% if sees_images %}…{% endif %}` includes text only when it applies. Each lists the variables it can use, underlines what stops it rendering and variables it does not have, and previews how it reads with sample values. A prompt with errors is not used until they are fixed; OpenPencil's is used meanwhile.

:::

**Reset to default** brings back OpenPencil's prompt. A prompt left as OpenPencil's follows OpenPencil's updates.

## Context and compaction

A model reads a limited amount of conversation at once, its context window. With a model the chat calls itself, the header shows how full the window is; click it for the token count, when the conversation compacts, and the Cloud credits left. When the window is nearly full, a bar over the message field offers to compact.

Compacting asks the conversation's model for a summary, which then stands for everything before it: later requests send the summary and what followed, while the transcript keeps every message, with a divider where the summary opens. **Compact automatically** in **Settings → Chat**, on by default, compacts before a message would leave too little room for the reply, and between the steps of a long reply whose tool calls fill the window, where the divider then appears inside the reply. `/compact` compacts at once, and instructions after it say what the summary should keep. A compaction that fails changes nothing and offers Retry; a request that is already too long for the model offers **Compact and retry**. Pi keeps its own context: `/compact` asks Pi to compact it, and a divider appears once Pi confirms. Pi reports no summary of it, so the divider has none to open. When Pi compacts on its own during a reply, the divider appears inside the reply with Pi's summary. ACP agents compact their own context too, and an ACP agent's own `/compact` reaches it as written.

Hover a reply to see the tokens it used; **Settings → Chat → Token usage** shows them always or never.

## Messages while the assistant works

You can keep typing while a reply runs. **Enter** sends the message as soon as the current step's tool calls finish, so the built-in AI can change course without being stopped; **Alt+Enter** waits until it has finished all work. Waiting messages show dimmed below the reply, with a button to remove each. **Escape** stops the reply and sends what is waiting at once, and **Up** on the first line takes waiting messages back to edit. ACP agents and Pi take a waiting message once their turn ends.

## Stopping a reply

**Stop** ends a reply at once. A tool call already running finishes, and its edit counts as part of the reply; calls still waiting for their turn change nothing. The reply is marked _Stopped_, its reasoning and any unfinished calls stop showing as running, and your next message tells the assistant whether those calls changed the document.

## Undoing the assistant's edits

Each tool call that changes the document is one step in Edit → Undo. Undoing it with <kbd>⌘</kbd><kbd>Z</kbd> marks the call _Undone_ in the chat. A reply with only some edits undone says how many; one with all of them undone is dimmed and marked _Changes reverted_. Redo removes the marks. The marks are saved with the conversation.

**Revert changes** on a reply undoes its edits while nothing has been edited since, and **Restore changes** brings undone edits back while Redo still can. **Regenerate** and editing your last message undo the replaced reply's edits first when they can.

Your next message tells the assistant which of its edits you undid or redid, so it does not build on edits that are gone. If you undo the assistant's edits while it is still working, it hears about it with its next tool call.

## Following the assistant

With **Follow agents** on, the crosshair button at the top of the AI panel, your view follows the assistant while it works, including to another page when it edits layers there. Following ends when the reply finishes, is stopped, or fails. Clicking, scrolling, zooming, switching pages, or Escape stops following yourself.

## Notifications

When an agent asks for permission and you have not answered for a few seconds, OpenPencil sends a system notification, so you can work in another app while it runs. **Settings → Notifications** also turns on notifications when a reply finishes or fails. They are sent only while OpenPencil is in the background or shows another document, and clicking one opens that document's chat. In the browser, click **Allow notifications** there first; the desktop app follows your system's notification settings.

## Example Prompts

- "Create a card with a title, description, and a blue button"
- "Make all buttons on this page use the same border radius"
- "What fonts are used in this file?"
- "Change the background of the selected frame to a gradient from blue to purple"
- "Export the selected frame as SVG"
- "Find all text nodes with font size less than 12"
- "Describe the selected component — what role does it look like?"
- "Show me the JSX for this frame"
- "Make this component a switch that I can try in preview"

## Tips

- Select nodes before asking — the assistant knows what's selected.
- Be specific about colors, sizes, and positions for precise results.
- The assistant can modify multiple nodes in one message.
- You can browse other pages while a reply runs: the assistant keeps working on the page where the message started, and its previews show when you return. While you're away, the chat says which page it is working on, with **Go to page** to return.
- Undo anything you don't like with Edit → Undo or **Revert changes**; the chat and the assistant both see it.
- All layout is recomputed automatically after each tool execution.
