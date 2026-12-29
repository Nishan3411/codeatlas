/** The client and the commands against a real server process. `vscode` itself is replaced by a small stand-in. */

import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { after, before, test } from "node:test";
import { Client } from "../src/client";
import { explanation } from "../src/format";
import { symbolsAtCursor } from "../src/locate";
import { FILES, TestServer } from "./server";

const TOKEN = "test-token-0123456789abcdef";
let server: TestServer;
let client: Client;

before(async () => {
  server = await TestServer.start(TOKEN);
  client = new Client(server.url, TOKEN);
});
after(() => server?.stop());

const lineOf = (file: string, text: string) => FILES[file]!.split("\n").findIndex((l) => l.includes(text)) + 1;

test("the server refuses a missing or wrong token, and the client says what to do", async () => {
  await assert.rejects(new Client(server.url).repos(), /Set Access Token/);
  await assert.rejects(new Client(server.url, "wrong").repos(), /Set Access Token/);
});

test("search finds a function by name", async () => {
  const results = await client.search(server.repo, "check password");
  assert.equal(results[0]?.symbol.qualname, "check_password");
});

test("the cursor on a call means the function that is called", async () => {
  const at = async (file: string, line: number, word: string | null) =>
    (await symbolsAtCursor(client, server.repo, file, line, word)).map((s) => s.qualname);
  const call = lineOf("app/auth.py", "return check_password(");
  assert.deepEqual(await at("app/auth.py", call, "check_password"), ["check_password"]);
  assert.deepEqual(await at("app/auth.py", call, "return"), ["login"]);
  assert.deepEqual(await at("app/auth.py", lineOf("app/auth.py", "def login"), "login"), ["login"]);
  assert.deepEqual(await at("app/auth.py", lineOf("app/auth.py", "user = find_user"), "find_user"), ["find_user"]);
  assert.deepEqual(await at("missing.py", 1, null), []);
});

test("an explanation has callers, callees and source, and no live markup from the doc comment", async () => {
  const [symbol] = await client.symbolsNamed(server.repo, "check_password");
  const text = explanation(await client.symbol(server.repo, symbol!.id));
  assert.match(text, /## Used by 1\n\n- \*\*login\*\* calls/);
  assert.match(text, /## Uses 0/);
  assert.match(text, /```python\ndef check_password/);
  assert.doesNotMatch(text.split("## Source")[0]!, /!\[/);
});

test("impact reaches the web handler and the test", async () => {
  const [symbol] = await client.symbolsNamed(server.repo, "find_user");
  const impact = await client.impact(server.repo, symbol!.id, 5, "name");
  assert.deepEqual(impact.files.map((f) => f.path).sort(), ["app/auth.py", "app/web.py"]);
  assert.deepEqual(impact.tests.map((f) => f.path), ["tests/test_auth.py"]);
});

test("impact of one function names each dependent", async () => {
  const [symbol] = await client.symbolsNamed(server.repo, "check_password");
  const impact = (await client.impact(server.repo, symbol!.id, 5, "name")) as any;
  assert.deepEqual(
    impact.dependents.map((d: any) => `${d.depth} ${d.symbol.kind} ${d.symbol.qualname}`).sort(),
    ["1 function login", "2 function post_login", "2 function test_login", "2 module test_auth.py", "2 module web.py"],
  );
});

test("the commands work together", async () => {
  const code = fakeVscode();
  const load = (Module as any)._load;
  (Module as any)._load = (id: string, ...rest: unknown[]) => (id === "vscode" ? code.api : load(id, ...rest));
  try {
    require("../src/extension").activate(code.context);
  } finally {
    (Module as any)._load = load;
  }
  const manifest = require(path.resolve(__dirname, "../../package.json"));
  for (const { command } of manifest.contributes.commands) assert.ok(code.commands.has(command), `${command} is not registered`);

  // Without a token the user is told how to set one.
  await code.run("codeatlas.impact");
  assert.match(code.errors.pop()!, /Set Access Token/);
  code.input = ` ${TOKEN} `;
  await code.run("codeatlas.setToken");

  code.cursor("app/auth.py", lineOf("app/auth.py", "return check_password("), "check_password");
  await code.run("codeatlas.explain");
  assert.match(code.preview, /^# check&#95;password/);

  await code.run("codeatlas.impact");
  // login, post_login and test_login, and the two modules that import login. The changed file itself is not listed.
  assert.equal(code.view.message, "check_password: 1 source file, 1 test file, 5 dependents");
  const tree = code.view.provider;
  const groups = tree.getChildren();
  assert.deepEqual(groups.map((g: any) => tree.getTreeItem(g).label), ["Source files", "Tests to run"]);
  const item = tree.getTreeItem(tree.getChildren(groups[1])[0]);
  assert.equal(item.label, "tests/test_auth.py");
  await code.run(item.command.command, ...item.command.arguments);
  assert.equal(code.opened, path.join(server.folder, "tests/test_auth.py"));

  code.input = "Where is login implemented?";
  await code.run("codeatlas.ask");
  assert.match(code.preview, /app\/auth\.py:/);

  const searching = code.run("codeatlas.search");
  await code.type("find_user");
  assert.equal(code.box.items[0].label, "find_user");
  code.box.accept(code.box.items[0]);
  await searching;
  assert.equal(code.opened, path.join(server.folder, "app/store.py"));
  assert.deepEqual(code.errors, []);
});

/** Just enough of the editor API to run the commands. */
function fakeVscode() {
  const commands = new Map<string, (...args: any[]) => any>();
  const secrets = new Map<string, string>();
  let provider: any;
  let opening: Promise<void> | undefined;
  const event = () => {
    const listeners: ((x: any) => void)[] = [];
    return { on: (l: any) => listeners.push(l), fire: (x?: any) => listeners.forEach((l) => l(x)) };
  };
  class EventEmitter {
    private readonly inner = event();
    event = this.inner.on;
    fire = this.inner.fire;
  }
  class TreeItem {
    constructor(readonly label: string, readonly collapsibleState = 0) {}
  }
  const uri = (scheme: string, p: string) => ({ scheme, path: p, fsPath: p, toString: () => `${scheme}:${p}` });
  const state: any = {
    commands,
    errors: [] as string[],
    input: undefined as string | undefined,
    preview: "",
    opened: "",
    context: {
      subscriptions: [],
      secrets: {
        get: async (k: string) => secrets.get(k),
        store: async (k: string, v: string) => void secrets.set(k, v),
        delete: async (k: string) => void secrets.delete(k),
      },
    },
    run: async (id: string, ...args: any[]) => {
      await commands.get(id)!(...args);
      await opening;
    },
    cursor: (file: string, line: number, word: string) => {
      api.window.activeTextEditor = {
        document: {
          uri: uri("file", path.join(server.folder, file)),
          getWordRangeAtPosition: () => ({}),
          getText: () => word,
        },
        selection: { active: { line: line - 1 } },
      };
    },
    type: async (text: string) => {
      while (!state.box?.shown) await new Promise((r) => setTimeout(r, 10));
      state.box.changed.fire(text);
      while (state.box.busy) await new Promise((r) => setTimeout(r, 10));
    },
  };
  const settings: Record<string, unknown> = { serverUrl: server.url };
  const api: any = {
    EventEmitter,
    TreeItem,
    TreeItemCollapsibleState: { Expanded: 2 },
    ProgressLocation: { Window: 10 },
    ConfigurationTarget: { WorkspaceFolder: 3 },
    Position: class {},
    Range: class {},
    Uri: { file: (p: string) => uri("file", p), from: (u: any) => uri(u.scheme, u.path) },
    commands: {
      registerCommand: (id: string, run: any) => void commands.set(id, run),
      executeCommand: async (id: string, arg: any) => {
        if (id === "markdown.showPreviewToSide") state.preview = provider.provideTextDocumentContent(arg);
      },
    },
    workspace: {
      workspaceFolders: [{ uri: uri("file", server.folder) }],
      getWorkspaceFolder: () => ({ uri: uri("file", server.folder) }),
      getConfiguration: () => ({ get: (k: string, d: unknown) => settings[k] ?? d, update: async (k: string, v: unknown) => void (settings[k] = v) }),
      registerTextDocumentContentProvider: (_: string, p: any) => void (provider = p),
      openTextDocument: async (u: any) => ({ uri: u, lineCount: 100 }),
    },
    window: {
      activeTextEditor: undefined,
      createTreeView: (_: string, o: any) => (state.view = { provider: o.treeDataProvider }),
      withProgress: (_: unknown, run: () => Promise<void>) => run(),
      showErrorMessage: async (m: string) => void state.errors.push(m),
      showInputBox: async () => state.input,
      showQuickPick: async (items: any[]) => items[0],
      showTextDocument: async (d: any) => void (state.opened = d.uri.fsPath),
      createQuickPick: () => {
        const [changed, accepted, hidden] = [event(), event(), event()];
        return (state.box = {
          changed,
          items: [],
          selectedItems: [],
          onDidChangeValue: changed.on,
          onDidAccept: accepted.on,
          onDidHide: hidden.on,
          show: () => (state.box.shown = true),
          hide: () => hidden.fire(),
          dispose: () => {},
          accept: (item: any) => ((state.box.selectedItems = [item]), accepted.fire()),
        });
      },
    },
  };
  api.window.activeTextEditor = undefined;
  state.api = api;
  state.cursor("app/auth.py", 1, "x");
  return state;
}
