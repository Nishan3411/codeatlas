import type { Metadata } from "next";
import { REPO } from "~/components/repo";
import calls from "../../../eval/results/callgraph.json";
import large from "../../../eval/results/search_redash_onnx.json";
import small from "../../../eval/results/search_redash_static.json";
import speed from "../../../eval/results/benchmark_redash.json";

export const metadata: Metadata = { title: "Accuracy", description: "How often the references, the search and the levels of certainty of CodeAtlas are right, and how that was measured." };
const names: Record<string, string> = { go: "Go", java: "Java", python: "Python", typescript: "TypeScript" };
const languages = Object.entries(names).map(([key, name]) => {
  const l = calls[key as keyof typeof calls] as unknown as { levels: Record<string, [number, number]>; labelled: number };
  const [right, total] = Object.values(l.levels).reduce((s, v) => [s[0] + v[0], s[1] + v[1]] as [number, number], [0, 0] as [number, number]);
  return { name, right, total, labelled: l.labelled };
});
const all = languages.reduce((s, l) => ({ right: s.right + l.right, total: s.total + l.total, labelled: s.labelled + l.labelled }), { right: 0, total: 0, labelled: 0 });
const ranks = [
  ["Words only", small.modes.lexical],
  ["Small model, meaning", small.modes.semantic],
  ["Small model, both. This is the default", small.modes.hybrid],
  ["Larger model, meaning", large.modes.semantic],
  ["Larger model, both", large.modes.hybrid],
] as const;
const part = (a: number, b: number) => `${a} of ${b}`;

export default function Accuracy() {
  return (
    <article className="page">
      <header>
        <h1>Accuracy</h1>
        <p className="lede">Three checks, with their weak points. All labels and verdicts are the work of an AI agent, and no person has verified them.</p>
      </header>
      <section>
        <h2>References in real code</h2>
        <p>144 references from Redash, Flask, Gin and Gson, 48 of each level, drawn at random after the last change to the engine.</p>
        <div className="table-wrap" tabIndex={0} role="group" aria-label="References in real code">
          <table>
            <thead>
              <tr>
                <th scope="col">Level</th>
                <th scope="col" className="right">Right</th>
                <th scope="col">What that means</th>
              </tr>
            </thead>
            <tbody>
              <tr><th scope="row">exact</th><td className="right">48 of 48</td><td>At least 92.6% in general, at 95% confidence</td></tr>
              <tr><th scope="row">import</th><td className="right">48 of 48</td><td>The same</td></tr>
              <tr><th scope="row">name</th><td className="right">20 of 48</td><td>Wrong more often than right. Always marked as a guess</td></tr>
            </tbody>
          </table>
        </div>
        <p>This says how many of the references found are right. How many are missing in these projects is not known. In Redash, 19% of all calls could not be resolved. They are counted, not guessed.</p>
      </section>
      <section>
        <h2>Small programs with known answers</h2>
        <p>Written to be awkward, with every call labelled. Mistakes in the first run were used to improve the engine, so this is a development score and not an independent one.</p>
        <div className="table-wrap" tabIndex={0} role="group" aria-label="Small programs with known answers">
          <table>
            <thead>
              <tr>
                <th scope="col">Language</th>
                <th scope="col" className="right">Found ones that are right</th>
                <th scope="col" className="right">Labelled ones that were found</th>
              </tr>
            </thead>
            <tbody>
              {languages.map((l) => (
                <tr key={l.name}>
                  <th scope="row">{l.name}</th>
                  <td className="right">{part(l.right, l.total)}</td>
                  <td className="right">{part(l.right, l.labelled)}</td>
                </tr>
              ))}
              <tr>
                <th scope="row">Together</th>
                <td className="right">{part(all.right, all.total)}</td>
                <td className="right">{part(all.right, all.labelled)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <section>
        <h2>Search</h2>
        <p>{small.queries} questions about Redash, written from its source without looking at any result. The settings were chosen on Flask, and Redash was scored once.</p>
        <div className="table-wrap" tabIndex={0} role="group" aria-label="Search">
          <table>
            <thead>
              <tr>
                <th scope="col">Ranking</th>
                <th scope="col" className="right">First result is right</th>
                <th scope="col" className="right">One of the first five is</th>
              </tr>
            </thead>
            <tbody>
              {ranks.map(([name, m]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td className="right">{part(Math.round(m["hit@1"] * small.queries), small.queries)}</td>
                  <td className="right">{part(Math.round(m["hit@5"] * small.queries), small.queries)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>The larger model is better, but indexing Redash with it took 52 seconds and 1,155 MB of memory, instead of {speed.index_cold.seconds} seconds and {speed.index_cold.peak_mb} MB.</p>
      </section>
      <section>
        <h2>Repeat it</h2>
        <p>
          The scripts, the labels and the raw results are in <a href={`${REPO}/tree/main/eval`}>the repository</a>. The times are from a MacBook with an M5 and 16 GB of memory, with nothing else heavy running.
        </p>
      </section>
    </article>
  );
}
