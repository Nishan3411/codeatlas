# CodeAtlas for VS Code

A thin client for a running CodeAtlas server.

| Command | What it does |
|---|---|
| CodeAtlas: Search Code | Finds functions and classes by name or by meaning while you type |
| CodeAtlas: Explain Symbol | Shows callers, callees, doc comment and source of the symbol under the cursor |
| CodeAtlas: Show Impact of Changing Symbol | Lists the files and tests that depend on it, directly or through other code |
| CodeAtlas: Ask a Question About the Code | Shows an answer with file and line references |
| CodeAtlas: Choose Repository | Picks the repository on the server when it cannot be matched automatically |
| CodeAtlas: Set Access Token | Stores the server's token in the editor's secret storage |

Explain and Show Impact are also in the editor's context menu for Python, JavaScript, TypeScript, Go and Java files.

The open folder is matched with a repository on the server by its path, or by its git remote.
References marked "guess, same name only" are matches by method name; check those by hand.

## Build and install

```bash
npm ci
npm test            # needs the server's Python environment in ../.venv, or CODEATLAS_PYTHON
npm run package     # writes codeatlas-0.1.0.vsix
code --install-extension codeatlas-0.1.0.vsix
```

## What has been tested

The client, the lookup of the symbol under the cursor and all commands run in the test suite against a real server process.
The editor itself is replaced by a small stand-in there: the extension has not yet been run inside VS Code.
