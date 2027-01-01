# CodeAtlas

Index a repository, then search it by meaning, see its structure, and find out what a change would affect, with a file and line behind every statement.

![An answer about where authentication is implemented and what a change would affect](docs/images/ask.png)

## What it does and why

New code bases raise the same two questions again and again: *where is this done?* and *what breaks if I touch it?* Text search answers the first
badly when you do not know the right word, and does not answer the second at all.

CodeAtlas parses a repository, resolves which function each call refers to, and answers both. For example:

> Where is user authentication implemented, and which files will be affected if I change it?

On [Redash](https://github.com/getredash/redash) (970 source files, 120,000 lines) the answer takes well under a second. It lists the authentication
modules of the backend and the client, 40 source files that depend on them and 17 test files. Each entry has the line that proves the dependency.

It runs on your machine. No code leaves it unless you add a Claude API key, and nothing from an indexed repository is ever executed.

## Features

- **Repositories** from GitHub, GitLab, Bitbucket and Codeberg by URL, or from a local folder. Indexing again reads only changed files.
- **Five languages**: Python, JavaScript, TypeScript (with JSX), Go and Java, parsed with tree-sitter.
- **Call graph with stated certainty.** Each reference is marked as exact, found through imports or types, or a guess by name.
- **Search** by identifier, by meaning, or both, with a small local embedding model.
- **Questions in plain English**, answered from the index with checked citations. Claude can write the answers if you add a key.
- **Impact analysis**: direct and indirect dependents with distance and certainty, and the tests to run.
- **Code editor** in which every resolved name is a link. A solid line under it means certain, a dashed one means followed through an import.
- **Architecture map** that you can walk into, folder by folder. It marks the references that close dependency cycles.
- **Galaxy**: every file as a point, every reference as a line, in 3D.
- **Dependency matrix** between folders, packages from outside, and a list of all definitions by use, size or name.
- **History**: the last 200 commits, and which files change most.
- **Generated documentation** in Markdown, with diagrams. Undocumented code is listed as such instead of being described.
- **Syntax tree viewer**, linked with the source.
- **VS Code extension** for search, explanation, impact and questions.

| | |
|---|---|
| ![The code editor with links and an outline](docs/images/code.png) | ![Every file of Redash as a point](docs/images/galaxy.png) |
| ![Architecture map](docs/images/map.png) | ![Impact of a change](docs/images/impact.png) |
| ![Search by meaning](docs/images/search.png) | ![Syntax tree](docs/images/ast.png) |

## Architecture

```mermaid
flowchart LR
  repo[Repository] --> clone[Hardened clone<br/>or folder scan]
  clone --> parse[tree-sitter extractors<br/>5 languages]
  parse --> facts[Language-neutral facts]
  facts --> resolve[Resolver<br/>imports, types, scopes]
  facts --> embed[Local embedding model]
  resolve --> db[(SQLite index<br/>source, graph, full text, vectors)]
  embed --> db
  db --> search[Hybrid search]
  db --> impact[Impact analysis]
  db --> map[Map and docs]
  search --> ask[Answers with<br/>checked citations]
  impact --> ask
  search & impact & map & ask --> api[FastAPI]
  api --> web[Web interface]
  api --> ext[VS Code extension]
```

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the engine step by step. [docs/DESIGN.md](docs/DESIGN.md) explains the interface.

## Quick start

Needs Python 3.12 or newer, [uv](https://docs.astral.sh/uv/), Node 24 or newer, and git.

```bash
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r requirements.txt -e .
.venv/bin/python -m codeatlas models pull static     # 65 MB, once; without it, search is by words only
(cd frontend && npm ci && npm run build)
.venv/bin/python -m codeatlas serve
```

Open http://127.0.0.1:7300, paste a repository URL, and choose "Read this repository". To index a folder instead, start the server with
`--allow-root ~/Projects`; only folders under an allowed root can be added.

[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) covers containers, TLS, backup, upgrade, and what to do before real use.

## Usage

### Command line

```console
$ .venv/bin/python -m codeatlas index https://github.com/getredash/redash
$ .venv/bin/python -m codeatlas search redash "prevent requests to internal addresses"
redash/utils/ssrf/__init__.py:42  function local_addresses
redash/utils/requests_session.py:1  module requests_session.py
redash/utils/ssrf/__init__.py:1  module __init__.py
redash/utils/requests_session.py:14  method ConfiguredSession.request

$ .venv/bin/python -m codeatlas impact redash User.hash_password
User.hash_password in redash/models/users.py:219
  create  redash/cli/users.py:110  [calls, import, depth 1]
  create_org  redash/handlers/setup.py:46  [calls, import, depth 1]
  create_root  redash/cli/users.py:182  [calls, name, depth 1]
  ...
```

Other commands: `ask`, `docs`, `list`.

### HTTP API

```console
$ curl -s "127.0.0.1:7300/api/repos/$REPO/ask" -H 'Content-Type: application/json' \
    -d '{"question": "Where is user authentication implemented, and which files will be affected if I change it?"}' | jq -r .markdown
## Where it is implemented

- `login` is a function in `redash/authentication/remote_user_auth.py`. [redash/authentication/remote_user_auth.py:20]
- `request_loader` is a function in `redash/authentication/__init__.py`. [redash/authentication/__init__.py:64]
- `load_user` is a function in `redash/authentication/__init__.py`. [redash/authentication/__init__.py:46]
...
## Files affected by a change

- `redash/handlers/users.py` calls `invite_link_for_user`, reached directly, with 6 affected symbols in total. (import) [redash/handlers/users.py:50]
...
```

The schema of all endpoints is at `/api/openapi.json`.

### VS Code

See [vscode-extension/README.md](vscode-extension/README.md). Build it with `npm ci && npm run package` in `vscode-extension/`.

## Design decisions

- **Certainty is part of the data.** Static analysis of dynamic languages has to guess sometimes. Hiding that makes a tool either silent or
  wrong. Here each edge carries its level, a path is as certain as its weakest edge, and you choose how far to trust.
- **Unknown calls are counted, not guessed.** `x.get()` with an unknown `x` produces no edge, however many `get` methods exist.
- **Incremental parsing, full resolution.** Parsing and embedding are cached by content hash. Name resolution always runs in full, because one changed
  export can alter references in files that did not change. It takes about a third of a second for 120,000 lines.
- **The source is in the index.** The server never opens repository files while answering, so requests cannot reach other files, and
  citations always match what was analysed. The cost is an index that is as confidential as the code.
- **SQLite and an exact vector scan instead of a graph and a vector database.** Both sit behind small interfaces. At this size they answer
  in milliseconds, need no operations, and an approximate index would only lose results.
- **The default answers use templates, not a language model.** They are dry, but every statement comes from the graph. Claude writes better prose
  from the same evidence and goes through the same citation check.

## Tests and measurements

```bash
uv pip install --python .venv/bin/python -r requirements-dev.txt
.venv/bin/python -m pytest -q -n 2 backend/tests     # 240 tests, some against a real server process
(cd frontend && npm test && npm run typecheck)       # 12 tests
(cd vscode-extension && npm ci && npm test)          # 14 tests, some against a real server process
(cd site && npm ci && npm run build && npm run check) # the public site in Chromium
```

`npm run check` in `frontend/` opens 32 views of a running server at 11 sizes, applies the WCAG 2.2 AA rules of axe in both themes and carries out
19 tasks. The top of `frontend/scripts/check.mjs` says what it needs. Neither browser check replaces a test with a screen reader, which has not been done.

All measurements were made on a MacBook with an Apple M5, 10 cores and 16 GB, on Redash at commit `9c5f14b` unless stated otherwise.
Speed was measured with nothing else heavy running.
Raw results are in [eval/results](eval/results).

### Speed

`python eval/benchmark.py <redash> --out eval/results/benchmark_redash.json`

| Indexing 970 files, 120,639 lines | Time | Peak memory |
|---|---|---|
| From nothing | 2.34 s | 218 MB |
| Nothing changed | 0.22 s | 177 MB |
| One file changed | 0.55 s | 211 MB |

Two more runs from nothing took 2.21 seconds each. On a busy machine it was 7.5 to 15.7 seconds. Cloning is not included. The index is
16 MB.

| Query, without HTTP | Median | 95th percentile |
|---|---|---|
| Hybrid search, 40 questions | 1.7 ms | 3.0 ms |
| Impact of a symbol, 200 random symbols | 0.4 ms | 2.3 ms |
| Local answer to a question, 45 runs | 2.3 ms | 7.1 ms |
| Architecture map, whole repository | 7.9 ms | 8.2 ms |

### Call graph

There are two checks. Labels and verdicts are by Claude, an AI agent, not by a human.

**Fixtures with known targets**: small programs in four languages, written to be awkward (`python eval/callgraph_eval.py`).

| | Before fixes | After fixes |
|---|---|---|
| Precision | 122 / 128 (95%) | 131 / 136 (96%) |
| Recall | 122 / 140 (87%) | 131 / 140 (94%) |

The errors of the first run were used to improve the resolver, so the second column is a development score.

**Random sample from real code**: 144 edges from Redash, Flask, Gin and Gson, drawn after the last change to the resolver and judged by reading the source.

| Level | Correct |
|---|---|
| exact | 48 / 48 (95% interval: at least 92.6%) |
| import | 48 / 48 (95% interval: at least 92.6%) |
| name | 20 / 48 (42%) |

Name-only references are wrong more often than right. They are off by default in the neighbourhood drawing and always marked; in the impact view one
click removes them. This sample measures precision only: how many real calls are missing in these repositories is not known. In Redash, 19% of all calls
could not be resolved and are counted as such.

### Search

40 questions about Redash, written and labelled by Claude (an AI agent) from the source, without looking at search results. The constants
were chosen on a separate set for Flask, and the Redash set was scored once.

| Ranking | First result right | One of first 5 right | Recall@10 | MRR |
|---|---|---|---|---|
| words only | 0.425 | 0.625 | 0.575 | 0.524 |
| potion-code-16M (default), meaning | 0.450 | 0.625 | 0.619 | 0.541 |
| potion-code-16M (default), both | 0.450 | 0.775 | 0.635 | 0.574 |
| bge-small, quantised (optional), meaning | 0.575 | 0.875 | 0.800 | 0.709 |
| bge-small, quantised (optional), both | 0.575 | 0.875 | 0.808 | 0.694 |

`python eval/search_eval.py --db <index> --queries eval/queries_test_redash.json`

Merging words and meaning helps the small default model. With the stronger model it does not: meaning alone is about as good.
That model ranks clearly better, but indexing Redash took 52 seconds instead of 2.3 and 1,155 MB of memory
instead of 218. To use it, install `requirements-onnx.txt`, run `models pull onnx` and set `CODEATLAS_EMBEDDER=onnx`.

## Project layout

```
backend/codeatlas/   ingest, language extractors, resolver, store, search, impact, answers, API, command line
backend/tests/       unit, API and real-process tests
frontend/            Next.js interface, exported as static files and served by the backend
site/                public website, built from recorded data
vscode-extension/    VS Code extension
eval/                call-graph fixtures, search questions, benchmark scripts and results
docs/                architecture, design and deployment
```

## Limitations

- Static analysis misses calls made through callbacks, containers, reflection and dependency injection. An empty impact list is not a proof.
- In Java, overloads with the same number of arguments can be confused.
- The local answers say where and what, not why. The Claude path has been tested against a simulated API only, not the real one.
- The labels of all evaluations come from an AI agent, and the search set covers one repository.
- The container has been built and run on linux/arm64 only, before the current interface. The VS Code extension has not been run inside the editor.
- The history starts at the newest commit and is limited. It does not show who wrote which line.
- Repositories above 500 MB or 20,000 source files are refused by default. The largest one indexed so far has 120,000 lines.
- One shared access token, no user accounts. See the list in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#before-real-use).

## Roadmap

- Overload resolution by argument type for Java, and more value tracking through containers
- Impact of a diff or a pull request instead of a chosen symbol
- Rust and C#
- Human-labelled search questions over several repositories

## Licence

[MIT](LICENSE). The embedding models are downloaded separately: [potion-code-16M](https://huggingface.co/minishlab/potion-code-16M) (MIT) and, optionally, a
[quantised build](https://huggingface.co/Xenova/bge-small-en-v1.5) of [bge-small-en-v1.5](https://huggingface.co/BAAI/bge-small-en-v1.5) (MIT).
