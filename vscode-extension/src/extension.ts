import * as vscode from "vscode";
import { type AffectedFile, Client, CodeAtlasError, type Confidence, type Impact, type SymbolRef } from "./client";
import { affectedDetail, explanation, impactSummary } from "./format";
import { insideRepo, type Match, matchRepo, onDisk, symbolsAtCursor } from "./locate";

const TOKEN = "codeatlas.token";
const SCHEME = "codeatlas";

export function activate(context: vscode.ExtensionContext): void {
  const pages = new Pages();
  const tree = new ImpactTree();
  const view = vscode.window.createTreeView("codeatlas.impact", { treeDataProvider: tree });

  const settings = () => vscode.workspace.getConfiguration("codeatlas", vscode.window.activeTextEditor?.document.uri);
  const connect = async () =>
    new Client(settings().get("serverUrl", "http://127.0.0.1:7300"), (await context.secrets.get(TOKEN)) ?? "");

  const folder = (): string => {
    const active = vscode.window.activeTextEditor?.document.uri;
    const found = (active && vscode.workspace.getWorkspaceFolder(active)) ?? vscode.workspace.workspaceFolders?.[0];
    if (!found) throw new CodeAtlasError("Open a folder first.");
    return found.uri.fsPath;
  };

  const chooseRepo = async (client: Client): Promise<Match | null> => {
    const ready = (await client.repos()).filter((r) => r.indexed_at !== null);
    if (!ready.length) throw new CodeAtlasError("The server has no indexed repository yet. Add one in its web interface.");
    const picked = await vscode.window.showQuickPick(
      ready.map((repo) => ({ label: repo.name, description: repo.source, repo })),
      { placeHolder: "Which repository on the server is this folder?" },
    );
    if (!picked) return null;
    await settings().update("repository", picked.repo.id, vscode.ConfigurationTarget.WorkspaceFolder);
    return matchRepo(folder(), ready, picked.repo.id);
  };

  const session = async (): Promise<{ client: Client; match: Match } | null> => {
    const client = await connect();
    const match = (await matchRepo(folder(), await client.repos(), settings().get("repository", ""))) ?? (await chooseRepo(client));
    return match && { client, match };
  };

  const symbolHere = async (client: Client, match: Match): Promise<SymbolRef | null> => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) throw new CodeAtlasError("Put the cursor on a function or class first.");
    const file = insideRepo(match.root, editor.document.uri.fsPath);
    if (!file) throw new CodeAtlasError(`This file is not part of ${match.repo.name}.`);
    const at = editor.selection.active;
    const range = editor.document.getWordRangeAtPosition(at, /[A-Za-z_$][\w$]*/);
    const word = range ? editor.document.getText(range) : null;
    const found = await symbolsAtCursor(client, match.repo.id, file, at.line + 1, word);
    if (!found.length) throw new CodeAtlasError("The index has nothing at this position. The file may have changed since it was indexed.");
    if (found.length === 1) return found[0]!;
    const picked = await vscode.window.showQuickPick(
      found.map((symbol) => ({ label: symbol.qualname, description: `${symbol.path}:${symbol.name_line}`, symbol })),
      { placeHolder: `${found.length} definitions are possible. Which one?` },
    );
    return picked?.symbol ?? null;
  };

  const command = (id: string, title: string, run: () => Promise<void>) =>
    vscode.commands.registerCommand(id, () =>
      vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title }, async () => {
        try {
          await run();
        } catch (error) {
          if (!(error instanceof CodeAtlasError)) throw error;
          void vscode.window.showErrorMessage(`CodeAtlas: ${error.message}`);
        }
      }),
    );

  context.subscriptions.push(
    view,
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, pages),
    vscode.commands.registerCommand("codeatlas.open", openAt),

    command("codeatlas.search", "Searching", async () => {
      const s = await session();
      if (s) await search(s.client, s.match);
    }),

    command("codeatlas.explain", "Reading the symbol", async () => {
      const s = await session();
      const symbol = s && (await symbolHere(s.client, s.match));
      if (symbol) await pages.show(symbol.qualname, explanation(await s.client.symbol(s.match.repo.id, symbol.id)));
    }),

    command("codeatlas.impact", "Tracing dependents", async () => {
      const s = await session();
      const symbol = s && (await symbolHere(s.client, s.match));
      if (!symbol) return;
      const impact = await s.client.impact(
        s.match.repo.id,
        symbol.id,
        settings().get("impactDepth", 5),
        settings().get<Confidence>("weakestReference", "name"),
      );
      tree.show(impact, s.match.root);
      view.message = `${symbol.qualname}: ${impactSummary(impact)}`;
      await vscode.commands.executeCommand("setContext", "codeatlas.hasImpact", true);
      await vscode.commands.executeCommand("codeatlas.impact.focus");
    }),

    command("codeatlas.ask", "Reading the index", async () => {
      const question = await vscode.window.showInputBox({
        prompt: "Ask about the code",
        placeHolder: "Where is user authentication implemented, and which files will be affected if I change it?",
        validateInput: (text) => (text.trim().length < 3 || text.length > 500 ? "Between 3 and 500 characters." : null),
      });
      const s = question && (await session());
      if (s) await pages.show("Answer", await s.client.ask(s.match.repo.id, question.trim()));
    }),

    command("codeatlas.pickRepository", "Listing repositories", async () => {
      await chooseRepo(await connect());
    }),

    command("codeatlas.setToken", "Saving the token", async () => {
      const token = await vscode.window.showInputBox({ prompt: "Access token of the CodeAtlas server. Leave empty to forget it.", password: true });
      if (token === undefined) return;
      if (token.trim()) await context.secrets.store(TOKEN, token.trim());
      else await context.secrets.delete(TOKEN);
    }),
  );
}

export function deactivate(): void {}

/** A quick pick that asks the server while the user types. */
function search(client: Client, match: Match): Promise<void> {
  type Item = vscode.QuickPickItem & { symbol: SymbolRef };
  const box = vscode.window.createQuickPick<Item>();
  box.placeholder = `Search ${match.repo.name} by name or by meaning`;
  let running: AbortController | undefined;
  let timer: NodeJS.Timeout | undefined;

  box.onDidChangeValue((value) => {
    clearTimeout(timer);
    running?.abort();
    const query = value.trim();
    if (!query) {
      box.items = [];
      box.busy = false;
      return;
    }
    box.busy = true;
    timer = setTimeout(async () => {
      const mine = (running = new AbortController());
      try {
        const results = await client.search(match.repo.id, query, mine.signal);
        if (mine.signal.aborted) return;
        box.title = results.length ? undefined : "Nothing matches";
        box.items = results.map(({ symbol }) => ({
          label: symbol.qualname,
          description: symbol.kind,
          detail: `${symbol.path}:${symbol.name_line}`,
          alwaysShow: true, // the server has ranked them, by meaning too
          symbol,
        }));
      } catch (error) {
        if (mine.signal.aborted) return;
        box.items = [];
        box.title = error instanceof CodeAtlasError ? error.message : String(error);
      }
      box.busy = false;
    }, 200);
  });

  return new Promise((resolve) => {
    box.onDidAccept(() => {
      const chosen = box.selectedItems[0];
      if (!chosen) return;
      void openAt(match.root, chosen.symbol.path, chosen.symbol.name_line);
      box.hide();
    });
    box.onDidHide(() => {
      clearTimeout(timer);
      running?.abort();
      box.dispose();
      resolve();
    });
    box.show();
  });
}

async function openAt(root: string, relative: string, line: number): Promise<void> {
  const file = onDisk(root, relative);
  if (!file) return;
  try {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    const at = new vscode.Position(Math.max(0, Math.min(line, document.lineCount) - 1), 0);
    await vscode.window.showTextDocument(document, { selection: new vscode.Range(at, at) });
  } catch {
    void vscode.window.showErrorMessage(`CodeAtlas: ${relative} is in the index but not in this folder.`);
  }
}

/** Read-only pages, shown in the built-in Markdown preview, which runs no scripts from a document. */
class Pages implements vscode.TextDocumentContentProvider {
  private readonly content = new Map<string, string>();
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changed.event;

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.content.get(uri.toString()) ?? "This page has expired. Run the command again.";
  }

  async show(title: string, markdown: string): Promise<void> {
    const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${title.replace(/[^\w.$ -]+/g, "_")}.md` });
    if (this.content.size >= 20) this.content.delete(this.content.keys().next().value!);
    this.content.set(uri.toString(), markdown);
    this.changed.fire(uri);
    await vscode.commands.executeCommand("markdown.showPreviewToSide", uri);
  }
}

type Node = { group: string; files: AffectedFile[] } | { file: AffectedFile };

class ImpactTree implements vscode.TreeDataProvider<Node> {
  private groups: Node[] = [];
  private root = "";
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  show(impact: Impact, root: string): void {
    this.root = root;
    this.groups = [
      { group: "Source files", files: impact.files },
      { group: "Tests to run", files: impact.tests },
    ].filter((g) => g.files.length);
    this.changed.fire();
  }

  getChildren(node?: Node): Node[] {
    if (!node) return this.groups;
    return "files" in node ? node.files.map((file) => ({ file })) : [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if ("files" in node) {
      const item = new vscode.TreeItem(node.group, vscode.TreeItemCollapsibleState.Expanded);
      item.description = String(node.files.length);
      return item;
    }
    const { file } = node;
    const item = new vscode.TreeItem(file.path);
    item.description = affectedDetail(file);
    item.tooltip = `${file.path}:${file.line} ${file.relation} ${file.via}`;
    item.command = { command: "codeatlas.open", title: "Open", arguments: [this.root, file.path, file.line] };
    return item;
  }
}
