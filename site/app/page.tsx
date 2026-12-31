import Link from "next/link";
import { placeSky } from "@/lib/galaxy";
import { Ask } from "~/components/ask";
import { Change } from "~/components/change";
import { Follow } from "~/components/follow";
import { BASE, REPO } from "~/components/repo";
import { Story, type Facts } from "~/components/story";
import { Sure } from "~/components/sure";
import raw from "~/data/sky.json";
import told from "~/data/story.json";
import type { SkyData } from "~/scene/data";

const { files, links } = raw as unknown as SkyData;
const me = files.findIndex((f) => f[0] === told.file);
const sky = placeSky(files.map(([path, , lines, , is_test]) => ({ path, lines, is_test })), links);
const facts: Facts = {
  files: files.length,
  lines: told.repo.lines,
  folder: sky.clusters[sky.stars[me]!.group]!.files.length,
  needs: links.filter((l) => l[0] === me).length,
  needed: links.filter((l) => l[1] === me).length,
  definitions: told.definitions.length,
  long: told.lines,
  line: told.line,
  users: told.above.length,
  uses: told.below.length,
};
const more: [string, string][] = [
  ["Architecture", "folders as a map that you walk into, with the references that close a cycle"],
  ["Search", "by name, by meaning, or both"],
  ["Functions", "every definition, sorted by how much it is used"],
  ["Dependencies", "which folder needs which, and every package from outside"],
  ["Documentation", "written from the code, with diagrams. What has no comment is listed as such"],
  ["History", "files that change often and that many others need"],
  ["VS Code", "the same answers beside the code you are editing"],
];

export default function Home() {
  return (
    <>
      <Story facts={facts} />
      <Ask />
      <Follow />
      <Sure />
      <Change />
      <section className="whole" aria-labelledby="whole-title">
        <header>
          <h2 id="whole-title">Then open your own.</h2>
          <p className="lede">The app is a workspace: files on the left, the code with its links in the middle, answers beside it.</p>
        </header>
        <img src={`${BASE}/app.webp`} width={1600} height={1000} loading="lazy" alt="The app with a file of Flask open: the file tree, the editor with underlined names, and a panel that lists what a method uses and who uses it." />
        <dl>
          {more.map(([name, what]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="own" aria-labelledby="own-title">
        <h2 id="own-title">Your code stays with you.</h2>
        <div>
          <p className="lede">Python, JavaScript, TypeScript, Go and Java. Nothing from a repository is ever executed, and nothing leaves your computer, unless you add a key for Claude to write the answers.</p>
          <p className="after">
            <Link className="button primary" href="/docs/">
              Install it
            </Link>
            <a href={`${REPO}/blob/main/README.md#limitations`}>All known limits</a>
          </p>
        </div>
      </section>
    </>
  );
}
