import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Client, CodeAtlasError, type RepoInfo } from "../src/client";
import { fenced, plain } from "../src/format";
import { insideRepo, matchRepo, normaliseRemote, onDisk, remotesIn } from "../src/locate";

test("different spellings of one remote are equal", () => {
  for (const url of [
    "https://github.com/Pallets/Flask",
    "https://github.com/pallets/flask.git/",
    "git@github.com:pallets/flask.git",
    "ssh://git@github.com/pallets/flask.git",
    "https://user:secret@github.com/pallets/flask",
  ])
    assert.equal(normaliseRemote(url), "github.com/pallets/flask", url);
  assert.equal(normaliseRemote("/srv/git/flask"), null);
});

test("remotes are read from a git config, origin first", () => {
  const config = '[core]\n\turl = not-a-remote\n[remote "fork"]\n\turl = git@a.com:x/y.git\n[remote "origin"]\n\turl = https://b.com/x/y\n[branch "main"]\n\tremote = origin\n';
  assert.deepEqual(remotesIn(config), ["https://b.com/x/y", "git@a.com:x/y.git"]);
});

test("a folder is matched by path, by remote, or by the chosen id", async (t) => {
  const tmp = await realpath(await mkdtemp(path.join(tmpdir(), "codeatlas-match-")));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const work = path.join(tmp, "work", "flask");
  await mkdir(path.join(work, ".git"), { recursive: true });
  await mkdir(path.join(work, "src"));
  await writeFile(path.join(work, ".git", "config"), '[remote "origin"]\n\turl = git@github.com:pallets/flask.git\n');
  const repo = (id: string, kind: "git" | "local", source: string): RepoInfo => ({ id, name: id, kind, source, indexed_at: 1 });
  const git = repo("g", "git", "https://github.com/pallets/flask");
  const outer = repo("outer", "local", path.join(tmp, "work"));
  const inner = repo("inner", "local", work);
  const sibling = repo("sibling", "local", path.join(tmp, "work", "fla"));

  assert.deepEqual(await matchRepo(path.join(work, "src"), [git]), { repo: git, root: work });
  assert.deepEqual(await matchRepo(work, [git, outer, sibling, inner]), { repo: inner, root: work });
  assert.deepEqual(await matchRepo(work, [git, inner], "g"), { repo: git, root: work });
  assert.equal(await matchRepo(work, [git], "gone"), null);
  assert.equal(await matchRepo(tmp, [git, inner]), null);
});

test("paths from the server cannot leave the folder", () => {
  assert.equal(insideRepo("/w/repo", "/w/repo/a/b.py"), "a/b.py");
  assert.equal(insideRepo("/w/repo", "/w/repo-two/b.py"), null);
  assert.equal(onDisk("/w/repo", "a/b.py"), "/w/repo/a/b.py");
  for (const bad of ["../x.py", "/etc/passwd", "a/../../x", ""]) assert.equal(onDisk("/w/repo", bad), null, bad);
});

test("text from a repository does not become markup", () => {
  assert.doesNotMatch(plain("![x](http://e.com/x.png) <img src=x> `a` [l](command:x)"), /[<>`[\]()!]/);
  const code = "a ```` b\n```\n[x](y)";
  assert.equal(fenced(code, "py`thon"), `\`\`\`\`\`python\n${code}\n\`\`\`\`\``);
});

test("the token is not sent over plain http to another machine", () => {
  assert.throws(() => new Client("http://atlas.example.com", "secret"), /plain http/);
  assert.throws(() => new Client("file:///etc"), /http/);
  assert.throws(() => new Client("nonsense"), /not a valid/);
  new Client("https://atlas.example.com", "secret");
  new Client("http://127.0.0.1:7300", "secret");
});

test("a server that is absent, wrong or redirecting gives a readable error", async (t) => {
  let seen = 0;
  const target = createServer((_, res) => (seen++, res.end("[]"))).listen(0, "127.0.0.1");
  await new Promise((r) => target.once("listening", r));
  const targetPort = (target.address() as AddressInfo).port;
  const odd = createServer((req, res) => {
    if (req.url!.startsWith("/moved")) res.writeHead(302, { Location: `http://127.0.0.1:${targetPort}/` }).end();
    else res.end("<html>hello</html>");
  }).listen(0, "127.0.0.1");
  await new Promise((r) => odd.once("listening", r));
  t.after(() => (target.close(), odd.close()));
  const base = `http://127.0.0.1:${(odd.address() as AddressInfo).port}`;
  await assert.rejects(new Client(base).repos(), /did not answer with JSON/);
  await assert.rejects(new Client(`${base}/moved`, "secret").repos(), CodeAtlasError);
  assert.equal(seen, 0, "the redirect was followed");
  odd.close();
  await assert.rejects(new Client("http://127.0.0.1:1").repos(), /No CodeAtlas server answers/);
});
