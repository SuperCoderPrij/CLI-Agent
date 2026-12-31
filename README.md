# CLI Agent

A workspace-aware coding agent powered by Groq and LangGraph.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the architecture, modules, tools,
functions, state, and execution flow.

## Setup

```bash
npm install
npm start
```

On first launch, enter a Groq API key. It is stored with owner-only permissions in `~/.cli/settings.json`.

## Features

- Interactive Groq chat with streaming responses.
- Workspace-safe file read, write, delete, list, and text search tools.
- Explicit confirmation before file updates, deletion, or command execution.
- Shell command execution with argument arrays and no shell operators.
- `/help`, `/clear`, `/workspace`, `/model`, `/key`, `/bye`, `/exit`, and `/quit` commands.
- Persistent model selection and API configuration.
- Conversation reset and graceful startup/tool errors.

## Example commands

```text
[User]: List the project files and explain the architecture
[User]: Search for getApiKey
[User]: Add a unit test for the workspace path guard
[User]: /model openai/gpt-oss-120b
[User]: /clear
```

## Development

```bash
npm test
npm run check
npm start
```
