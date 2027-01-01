# How CodeAtlas works

This document follows a repository through the system: from a URL to an answer. Paths are relative to `backend/codeatlas`.

```mermaid
flowchart LR
  subgraph worker["Worker process, one per job"]
    git[ingest/git<br/>shallow clone] --> scan[ingest/scan<br/>choose files]
    scan --> lang[lang/*<br/>tree-sitter to facts]
    lang --> res[resolver + modules<br/>facts to edges]
    lang --> emb[search/embed<br/>code to vectors]
  end
  res --> db[(SQLite<br/>one file per repository)]
  emb --> db
  lang --> db
  subgraph server["Server process"]
    db --> search[search/engine]
    db --> impact[impact]
    db --> arch[architecture, docs]
    search --> ask[ask]
    impact --> ask
    search & impact & arch & ask --> api[api + security]
  end
  api --> ui[Web interface]
  api --> vsc[VS Code extension]
```

## 1. Getting the code safely

A repository is untrusted input. `ingest/git.py` accepts exactly `https://<allowed host>/<owner>/<name>` and passes git a URL rebuilt from
the validated parts. Hooks, filters, LFS, submodules, symlinks and every transport except https are off, the user's git configuration is
not read, and the environment of the git process holds only what it needs. git has no size limit, so a loop watches the
directory while it runs and ends the process group when it grows too large or takes too long. The token for private
repositories travels in git's environment configuration, never on the command line, and only to github.com.

`ingest/scan.py` then picks source files: regular files only, opened without following symlinks, honouring `.gitignore`, skipping
dependency folders, minified and oversized files. Nothing from a repository is ever executed.

Indexing runs in a separate process. It returns its memory when it ends, can be stopped when it takes too long, and a crash in a native
parser does not reach the server. The worker checks whether its server is still alive, so it never runs on alone.

## 2. From syntax to facts

Each language has one extractor in `lang/` that walks the tree-sitter tree and produces `FileFacts` (`lang/ir.py`): symbols, imports,
exports, and references. This format is the contract between the two halves of the analysis. Extractors know a grammar and
nothing about other files; the resolver knows the repository and no grammar. Adding a language means writing one extractor and one
import resolver.

References keep only the part of an expression that matters for name resolution, as small nested lists:

```
self.store.find(name)   ->  ["a", ["a", ["s"], "store"], "find"]      s = self, a = attribute
make_store().find()     ->  ["a", ["c", ["n", "make_store"]], "find"]  c = call result, n = name
```

For each function the extractor records which expressions are assigned to which local variable, and for each class what its attributes
are assigned or declared as. The facts are stored per file with the content hash. An unchanged file is never parsed again.

## 3. From facts to a call graph

`resolver.py` is a small abstract interpreter. It evaluates the receiver of a call to a *value*: a module, a class, an instance of a class, a
function, something external, or unknown. It then looks up the member on that value. For `self.store.find(name)`:

1. `self` is an instance of the enclosing class.
2. `store` is an attribute of it, assigned from the constructor parameter `store: UserStore`, so it is an instance of `UserStore`.
3. `find` is looked up in `UserStore` and then in its base classes.

Every edge says how it was found, both as a rule (`constructed-type`, `declared-type`, `wildcard-import`, ...) and as one of three levels:

| Level | Meaning |
|---|---|
| `exact` | The definition is visible from the reference: same scope, class, file or package |
| `import` | Found through explicit imports, or through the declared, constructed or returned type of the receiver |
| `name` | The receiver is unknown. A method with that name exists, and there are at most four candidates |

Three decisions matter more than the rest:

- **Knowing what is external.** `requests.get()` must not be linked to some local `get`. Each language's import resolver (`modules.py`: Python
  packages and relative imports, tsconfig paths and package exports, Go modules, Java packages) answers "external" as a definite result,
  and built-in objects such as `JSON` or `Math` are external too.
- **Not guessing common names.** With an unknown receiver, `x.get()` or `x.close()` produces no edge at all. Such calls are counted as
  unresolved and shown in the statistics.
- **Resolving again in full.** One changed export can alter what references in untouched files mean. A full pass over 120,000 lines
  takes about a third of a second, so an incremental resolver would add complexity and a class of subtle bugs for little gain.

What it does not model: values passed through containers and callbacks, conditional types, monkey patching, reflection,
decorators that replace a function, and overload resolution by argument type in Java (only the number of arguments counts).

## 4. Storage

One SQLite file per repository plus one catalogue. Files (compressed, with their facts), symbols, edges, vectors and an FTS5 index are
written in a single transaction. Readers see the previous index until the commit, and a crash leaves it intact. Deleting a
repository is deleting a file.

The source text is part of the index. The server never opens a file of the repository while answering, so no path in a request can
escape anywhere, and a cited line is always the text that was analysed.

`store/graph.py` and `store/vectors.py` define the interfaces that the rest of the code uses. A graph database or a vector database could
implement them. None is included, because at this size SQLite with two indexes and an exact scan over a numpy matrix answer in
milliseconds.

## 5. Search

Each symbol is a document. The lexical side is BM25 over fields (name, qualified name, path, doc comment, body) with
identifiers split (`getHTTPResponse` becomes get, http, response) and also kept whole. The semantic side embeds a short text per symbol
that starts with its name. The rankings are merged by reciprocal rank fusion, `weight / (20 + rank)`, followed by small preferences, for
instance for a symbol whose own name the query spells out. Ranks are fused rather than scores because BM25 scores and cosines are not comparable.

Two models are available. `static` averages one stored vector per token (Model2Vec), without a neural network at run time.
`onnx` runs a small transformer (bge-small, quantised). It ranks clearly better in the evaluation and is much slower to index; the README has
the numbers. The constants were chosen on queries for Flask only and then used unchanged on Redash.

Vectors are cached by the hash of the embedded text, so a function moved within a file is not embedded again.

## 6. Change impact

"What breaks if I change this?" is a search over incoming edges. The difficulty is certainty: a path is only as good as its weakest
edge. `impact.py` runs one breadth-first search per level, first over `exact` edges only, then also `import`, then also `name`.
A node that is first reached in the second pass has a path whose weakest edge is `import`, and its depth is the shortest path at that
level. This is the widest-path problem with three widths, and three passes solve it exactly.

Some dependencies are not calls in the source, so edges are added while searching:

- A change to an overriding method affects callers of the base method, because the call may be dispatched to it. This is reported at
  `name` level.
- A change to a constructor affects everything that creates the class.
- A change to a class or a file is a change to everything inside it.

Next to that, the report has an upper bound: all files that import the changed file, directly or through others.

## 7. Architecture view

`architecture.py` groups files into at most 16 components. It splits the largest folder repeatedly instead of cutting at a fixed depth, which adapts to
the layout of the repository. References between files are summed up between components. Tarjan's algorithm finds the cycles. In a large cycle
nearly every edge is "cyclic", which helps nobody, so a second step orders the components with the Eades-Lin-Smyth heuristic and marks only the
light edges that run against that order: the ones to remove first to untangle the code.

The browser lays the graph out with dagre and draws it as plain SVG. Marked edges are laid out in reverse so that they do not
bend the main direction.

## 8. Answers

`ask/question.py` splits a question into intents (where, how, what is affected) and a topic. `answer.py` searches for the topic, groups the
hits by file and runs the impact analysis from them. Then one of two writers produces statements:

- The **local writer** fills sentence templates from the graph. It cannot say anything that is not in the index. It also cannot
  explain intent.
- The **Claude writer** (`ask/llm.py`, optional) gets numbered excerpts and must return statements with references in a fixed schema.

Both pass through the `Ledger` in `ask/evidence.py`. It checks that each cited line exists and is not blank, and for local statements that the line
contains the name in question. A statement without a valid citation is dropped, and the count of rejected citations is part of the answer.

### Prompt injection

A comment in a repository can address the model. The design assumes that this succeeds sometimes and limits what it can achieve: Claude gets
no tools, excerpts are fenced with a random marker, references are checked again on return, and the interface shows statements as plain text
without links, images or HTML. What remains possible is a misleading sentence next to a real citation. The cited line is therefore always
shown beside it. Text that looks written for a model, and invisible characters, are flagged in the file view as a warning to the reader.

## 9. Views over a whole repository

The app has pages that need all files at once. `survey.py` answers them from the same tables:

| Endpoint | Content |
|---|---|
| `/galaxy` | All files, and all references between two files at level `exact` or `import` |
| `/definitions` | All definitions with the number of uses, sorted and in pages |
| `/links` | For one file, every reference with its place in the line and its target. The editor draws its links from this. |
| `/suggest` | Files and definitions for the command palette |
| `/outside` | Imported packages that are not in the repository, with the files that import them |
| `/history` | Recent commits, and how often each file changed |

The layout of the galaxy is computed in the browser (`frontend/lib/galaxy.ts`) and does not depend on chance, so a file is always in the same place.

**History.** `ingest/history.py` fetches metadata and path names of the last 200 commits (`CODEATLAS_HISTORY`), never old file contents. An index
without a history is complete; the page then says that there is none.

## 10. Public site

`site/` is a static export without a server. `site/scripts/data.py` asks a running CodeAtlas about Redash and Flask once and records the galaxy, one
function with its surroundings, the answers to a fixed list of questions, and the source of `src/flask` with its links. The components that draw code,
the galaxy and the reach are imported from `frontend/`, so both show the same thing. Redash and Flask are open source under BSD licences, which are
part of the site.

## 11. The HTTP boundary

A server on 127.0.0.1 can still be reached by any web page the developer has open. `security.py` therefore checks the Host header against an allow
list (DNS rebinding), refuses state-changing requests with a foreign Origin (CSRF), limits bodies to 64 KB, and sends a content security policy
that allows inline scripts by hash only. Any address other than loopback requires a bearer token.
