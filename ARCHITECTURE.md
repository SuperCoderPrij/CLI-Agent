# CLI Agent Architecture and Code Guide

This document describes the current implementation in this repository. It covers
how the CLI starts, how model requests flow through LangGraph, what each tool
does, where settings are stored, and how the main functions and state variables
fit together.

## 1. What the application does

This is an interactive Node.js command-line coding assistant. It:

1. Loads a Groq API key and preferences from the user's home directory.
2. Checks the key against the Groq models endpoint.
3. Starts a chat loop that sends messages to a Groq chat model.
4. Gives the model workspace file tools and a command tool.
5. Asks the user before writing files, deleting files, or running commands.
6. Keeps conversation messages in memory until the user exits or clears them.

It is a local CLI application, not an MCP server. The word “tool” here refers to
LangChain tools exposed to the language model; they are not MCP protocol tools.

## 2. Project layout

```text
.
├── cli.js                         # Executable entry point
├── package.json                   # Package metadata, scripts, dependencies
├── ARCHITECTURE.md                # This guide
├── src/
│   ├── main.js                    # Startup and API-key validation
│   ├── utils/
│   │   ├── constant.js            # Home and configuration directory constants
│   │   ├── file.utils.js          # Settings persistence and Groq key validation
│   │   ├── readline.js             # Shared terminal input and hidden key prompt
│   │   └── workspace.utils.js     # Workspace path and symlink checks
│   └── ai/
│       ├── graph/
│       │   ├── graph.js            # LangGraph, chat loop, slash commands
│       │   └── node.js             # Model node and tool execution node
│       └── tools/
│           ├── index.js            # Canonical list of model-available tools
│           ├── files.tool.js       # File read/write/delete/list/search tools
│           └── commands.tool.js    # Confirmed executable command tool
└── test/
    └── workspace.test.js          # Workspace, tool registry, and deletion tests
```

`node_modules/` contains installed dependencies and is not part of the
application source.

## 3. Startup and control flow

```mermaid
flowchart TD
    A["cli.js"] --> B["main()"]
    B --> C["Load ~/.cli/settings.json"]
    C --> D["Validate Groq API key"]
    D -->|missing or invalid| E["Prompt for hidden key"]
    E --> F["Save key atomically"]
    F --> D
    D -->|valid| G["initGraph()"]
    G --> H["Prompt for user input"]
    H -->|slash command| I["Handle command locally"]
    H -->|ordinary message| J["LangGraph invoke"]
    J --> K["LLMNode"]
    K -->|tool calls| L["ToolNode"]
    L -->|tools complete| K
    K -->|ordinary response| H
    H -->|exit command| M["Close readline and exit"]
```

### Entry point: `cli.js`

- The shebang lets Unix-like systems run this file as an executable.
- It imports the default `main` function from `src/main.js` and calls it.
- The package exposes this entry point as the `cli` executable and `npm start`
  runs it through Node.

### Startup: `src/main.js`

`main()` is the startup coordinator.

- `settings`: the object read from the user's settings JSON.
- `result`: the result of checking the stored API key. It is either
  `{ apiKey }` or `{ error }`.
- If no key is saved, `askHidden()` prompts for one and `saveApiKey()` stores
  it.
- Invalid/missing keys are prompted for again. Other validation errors, such
  as network failures, are reported as startup errors rather than treated as
  bad credentials.
- On success it starts `initGraph()`.
- `finally` closes the shared readline interface regardless of success or
  failure. Startup errors set `process.exitCode = 1`.

## 4. Configuration and terminal input

### `src/utils/constant.js`

- `HOME_DIR` is `os.homedir()`, the current user's home directory.
- `CONFIG_DIR` is `~/.cli`, where application settings are stored.

### `src/utils/file.utils.js`

The settings file is `~/.cli/settings.json`. The typical content is:

```json
{
  "apiKey": "your-groq-api-key",
  "model": "openai/gpt-oss-120b"
}
```

Functions and important variables:

- `atomicWriteJson(settingsFilePath, value)` (private): serializes JSON to a
  unique temporary file and renames it over the destination. `temporaryPath`
  includes the process ID and a random UUID to avoid collisions. If writing or
  renaming fails, it attempts to remove the temporary file and rethrows the
  original failure.
- `getSettingsFile()`: creates the configuration directory if needed, reads
  and parses the JSON, or creates an empty settings file when it does not yet
  exist. Invalid JSON and other I/O failures are reported.
- `saveApiKey(apiKey)`: loads existing settings, trims the supplied key, and
  saves it without discarding other settings.
- `saveSetting(key, value)`: currently permits only the `model` setting and
  requires it to be a non-empty string.
- `removeApiKey()`: removes only the `apiKey` property and preserves other
  settings.
- `getStoredApiKey()`: returns a stored key without making a network request.
  The model node uses this after startup validation.
- `getApiKey()`: loads the stored key and checks it with
  `GET https://api.groq.com/openai/v1/models`. It uses a 10-second timeout
  and returns a consistent success or error object.

Directory and settings-file creation request modes `0700` and `0600`
respectively on systems that implement POSIX file permissions.

### `src/utils/readline.js`

- `rl`: one shared `readline/promises` interface connected to standard input
  and output. It is used for chat prompts and tool confirmations.
- `askHidden(prompt)`: prompts for a key. On a TTY, it switches standard input
  to raw mode, displays `*` for each typed character, handles backspace, and
  restores normal input mode when Enter or Ctrl+C is received. In non-TTY
  environments, it falls back to `rl.question()`; input may therefore be
  visible in redirected/non-interactive use.

## 5. Workspace path handling

### `src/utils/workspace.utils.js`

- `WORKSPACE_DIR`: `path.resolve(process.cwd())` at process startup. The
  directory from which the user launches the CLI is the workspace; it is not
  necessarily the directory containing the installed package.
- `isWithinWorkspace(targetPath)`: resolves a target and checks whether it is
  the workspace root or a descendant. `path.relative()` is used to distinguish
  paths inside the workspace from paths such as a sibling whose name merely
  starts with the workspace name.
- `resolveWorkspacePath(inputPath)`: validates a non-empty string, resolves
  relative paths against `WORKSPACE_DIR`, rejects lexical traversal outside
  the workspace, then checks the real path of the target or its nearest
  existing ancestor. This also helps reject symlinks that resolve outside the
  workspace. It returns the resolved lexical path for subsequent filesystem
  operations.

All file tools use this helper before accessing paths. The command tool uses it
to validate its working directory.

## 6. LangGraph conversation flow

### `src/ai/graph/graph.js`

This module defines the conversation graph and the command-line chat loop.

Graph state and construction:

- `stateFormat`: a Zod object that requires a `messages` array. The array uses
  `z.any()`; individual message shapes are not strongly validated here.
- `graph`: compiled `StateGraph` with two nodes:
  - `LLMNode`: asks the model for a response.
  - `ToolNode`: executes requested tools.
- `START` leads to `LLMNode`.
- `ToolNode` returns to `LLMNode`, allowing the model to observe a tool result
  and respond or request another tool.
- A conditional edge after `LLMNode` checks the final message. If it has
  `tool_calls`, the graph routes to `ToolNode`; otherwise the graph ends that
  user turn.

`initGraph()`:

- Loads settings for the `/model` command.
- Initializes `messages` with a `SystemMessage` describing response style,
  workspace root, and tool-result honesty requirements.
- Repeatedly prompts with `[User]:`.
- `userInput` is the complete line; `trimmed` is used for slash-command
  recognition.
- Exit aliases are `/bye`, `/exit`, and `/quit`.
- `/help` prints available commands.
- `/clear` replaces the conversation with a shorter system message. The
  replacement currently does not repeat all the original system-message
  instructions.
- `/workspace` prints `WORKSPACE_DIR`.
- `/model` prints the current model; `/model <name>` persists a model name.
  The actual model name is validated by Groq only when a later request is made.
- `/key` removes the current key, prompts for a replacement, saves it, and
  validates it. The prompt currently reports validation errors but does not
  force another retry in the same command.
- Non-empty input is appended as a `HumanMessage`, then passed to
  `graph.invoke({ messages })`.
- If graph execution fails, the error is printed and the just-added user
  message is removed from the local history.

The conversation history is held in memory only; it is not persisted between
CLI runs.

## 7. Model and tool execution nodes

### `src/ai/graph/node.js`

`toolsByName` is a `Map` from every registered tool's public name to its tool
object. It is built from `availableTools` so the model's offered tools and the
executor's lookup table stay aligned.

#### `LLMNode(state)`

- `state.messages`: current system, user, AI, and tool messages in the graph.
- Loads settings to choose `settings.model` or the default
  `openai/gpt-oss-120b`.
- Loads the already-validated API key using `getStoredApiKey()`.
- Creates a `ChatGroq` instance and calls `bindTools(availableTools)`.
- Calls `.stream(state.messages)` and writes response text chunks to stdout
  after `[AI]:`.
- `aiMessage` accumulates chunks with `.concat()` so text and tool-call chunks
  become a complete AI message.
- Returns the existing messages plus the completed AI message.

#### `ToolNode(state, config)`

- Reads `lastMessage`, the latest AI message, and its `tool_calls`.
- For each `toolCall`, finds the matching tool in `toolsByName`.
- Prompts for explicit approval before invoking:
  - `upsertFiles`
  - `deleteFiles`
  - `executeCommand`
- Declined operations produce a `ToolMessage` explaining the cancellation;
  the requested tool is not invoked.
- Read and list tools produce a short status line but do not require approval.
- Invokes the tool with its tool-call data and LangChain `config`.
- If invocation fails, it adds a `ToolMessage` containing the error instead of
  failing silently.
- Returns existing messages followed by all tool results.

`ToolMessage` includes the originating `tool_call_id`, which lets the model
associate each result with the request it made.

## 8. Tool registry

### `src/ai/tools/index.js`

- Imports all file tools and the command tool.
- `availableTools` is the canonical array passed to
  `model.bindTools(availableTools)`.
- The same array populates `toolsByName` in the executor.
- Named exports expose each tool to other modules.
- Tool names are API-facing identifiers. For example, the model must request
  `upsertFiles`, not a JavaScript variable name such as `upsertFilesTool`.

## 9. File tools

### Shared behavior in `src/ai/tools/files.tool.js`

- `tool(...)` wraps each asynchronous implementation as a LangChain tool.
- Each tool has a public `name`, description, and Zod `schema`. The schema is
  used to describe/validate the arguments sent by the model.
- `isSensitivePath(filePath)` inspects the basename in lowercase. It treats
  `.env`, `.env.*`, `*.pem`, `*.key`, and `credentials.json` as sensitive.
  Read/write/delete deny these paths; list/search omit them.
- `fs` is Node's promise-based filesystem API; `path` handles platform-specific
  paths; `crypto.randomUUID()` makes write-temporary names unique.

### `upsertFilesTool` — public tool name: `upsertFiles`

Arguments:

```json
{
  "files": [
    { "path": "relative/or/absolute/workspace/path", "content": "text" }
  ]
}
```

For each file, it resolves and checks the path, rejects sensitive names,
creates parent directories, writes content to a unique temporary file with
owner-only mode requested, and renames the temporary file into place. A failed
write/rename attempts to remove its temporary file. The result is a short
success string. The graph asks for confirmation before calling it.

### `deleteFilesTool` — public tool name: `deleteFiles`

Arguments:

```json
{
  "files": [{ "path": "relative/or/absolute/workspace/path" }]
}
```

It requires at least one path. It first resolves every path, rejects sensitive
paths, and uses `fs.lstat()` to confirm each target is a regular file or
symlink—not a directory or other filesystem object. Only after all paths pass
preflight checks does it unlink the unique paths. It returns JSON listing
deleted paths. The graph always asks for confirmation first.

### `readFilesTool` — public tool name: `readFiles`

Arguments:

```json
{ "files": [{ "path": "relative/or/absolute/workspace/path" }] }
```

It resolves each path, rejects sensitive paths, reads UTF-8 content, and
returns a JSON array containing workspace-relative paths and file content.

### `listFilesTool` — public tool name: `listFiles`

Argument: `{ "folder": "workspace path" }`.

It recursively reads a directory and returns workspace-relative file paths as
JSON. It skips directories named `node_modules`, `.git`, `dist`, and
`coverage`, and omits sensitive file names. It does not currently impose a
maximum number of results or recursion depth.

### `searchFilesTool` — public tool name: `searchFiles`

Arguments:

```json
{
  "folder": "workspace path",
  "query": "text or regular expression",
  "isRegex": false
}
```

- `matcher`: a case-insensitive `RegExp` when `isRegex` is true; invalid
  expressions are reported as errors.
- Otherwise, each line is searched with a case-insensitive substring check.
- `matches`: holds path, 1-based line number, and matching line text capped at
  300 characters.
- It skips the same generated/dependency directories as `listFilesTool` and
  skips sensitive names.
- It stops collecting after 200 matches. Binary/unreadable files are skipped.

## 10. Command tool

### `src/ai/tools/commands.tool.js`

#### `ALLOWED_EXECUTABLES`

The allowlist currently contains `git`, `node`, `npm`, `npx`, `python`, and
`python3`.

#### `isAllowedExecutable(executable)`

Takes the last path component (supporting `/` and `\` separators), lowercases
it, and returns whether that name is in the allowlist. It is also used by the
test suite.

#### `executeCommandTool` — public tool name: `executeCommand`

Arguments:

```json
{
  "executable": "npm",
  "args": ["test"],
  "cwd": "optional workspace path"
}
```

- `execFileAsync` is the promise-based form of Node's `execFile`; it executes
  a program with an argument array and does not implicitly invoke a shell.
- The executable must pass `isAllowedExecutable()`.
- The current implementation rejects exact argument tokens `-c`, `--call`,
  `-e`, `--eval`, `-p`, and `--print`.
- `cwd` defaults to `WORKSPACE_DIR` and is resolved with
  `resolveWorkspacePath()`.
- Execution has a 120-second timeout and a 1 MiB output buffer. Returned
  stdout and stderr are each truncated to 12,000 characters.
- `ToolNode` asks for user confirmation before invocation.

**Important security note:** This is not an operating-system sandbox.
Allowlisted programs such as `node`, `npm`, `npx`, `git`, and Python can perform
powerful actions, and the argument-token checks are not a complete policy for
what those programs can do. Confirmation is an important safeguard; do not
treat the allowlist as proof that a command is harmless or confined to the
workspace.

## 11. Tests and package scripts

### `test/workspace.test.js`

Uses Node's built-in `node:test` and strict assertions.

- `path`: builds platform-correct test paths.
- `fs`: creates and verifies a temporary test file.
- `crypto.randomUUID()`: ensures the temporary test file name is unique.
- Tests workspace-root/nested-path acceptance and outside-path rejection.
- Tests command allowlist acceptance/rejection.
- Tests that `upsertFiles` is exposed and that the registered list includes
  `deleteFiles`.
- Tests successful deletion, refusal to delete outside the workspace,
  directory rejection, and sensitive-path rejection.

### `package.json`

- `"type": "module"` enables ES module syntax.
- `"main"` points to `src/main.js`.
- `"bin"` maps the command name `cli` to `cli.js`.
- `"start"` runs the CLI.
- `"test"` runs Node's built-in test runner.
- `"check"` runs `node --check` over project JavaScript files in `cli.js`,
  `src`, and `test`.
- `"engines"` specifies Node.js 20 or newer.
- Runtime dependencies:
  - `@langchain/groq`: Groq chat model integration.
  - `@langchain/langgraph`: graph-based conversation orchestration.
  - `langchain`: messages and tool abstractions.
  - `zod`: tool argument and graph-state schemas.
  - `axios`: Groq API-key validation request.

## 12. Operational boundaries and current caveats

- The workspace is the shell's current directory when the CLI starts. Start
  the program from the project directory if that is the directory the agent
  should operate on.
- File access is intended to remain inside this workspace, with symlink
  resolution checks performed before operations.
- Sensitive files are denied/omitted by the file tools, but the command tool
  can run powerful allowlisted programs and should be treated as capable of
  accessing data according to the user's operating-system permissions.
- Confirmation applies to the model's requested operation; users should check
  displayed paths/commands before approving.
- API keys are stored locally in plaintext JSON, protected by requested file
  permissions. This is not OS keychain encryption.
- Settings, model name, and conversation state are not shared across machines;
  the key/model settings persist in `~/.cli/settings.json`, while chat history
  exists only for the current process.
- There is no MCP protocol server/client implementation in this project.
