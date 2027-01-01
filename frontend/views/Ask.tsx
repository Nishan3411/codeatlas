"use client";

import { useEffect, useRef, useState } from "react";
import { Galaxy } from "@/components/Galaxy";
import type { ViewProps } from "@/components/Shell";
import { Certainty, CopyButton, Head, Load, Loading, plural, Problem, Prose } from "@/components/ui";
import { api, useApi, type ApiError } from "@/lib/api";
import { FileLink, SymbolLink, To, useNav } from "@/lib/nav";
import { peek, put, save, tick, useStored } from "@/lib/store";
import type { Answer, GalaxyData } from "@/lib/types";

const EXAMPLES = [
  "Where is user authentication implemented, and which files will be affected if I change it?",
  "How are database connections opened?",
  "Where are HTTP errors handled?",
];

export function AskView({ base, config, repo }: ViewProps) {
  const nav = useNav();
  const question = nav.get("q");
  const [asked] = useStored("asked");
  const [round, setRound] = useState(0);
  const [state, setState] = useState<{ q: string; answer?: Answer; error?: ApiError } | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!question) return;
    const abort = new AbortController();
    if (box.current) box.current.value = question;
    api<Answer>(`${base}/ask`, { method: "POST", body: { question }, signal: abort.signal }).then(
      (answer) => {
        setState({ q: question, answer });
        tick("ask");
        put("asked", [{ repo: repo.id, q: question, at: Date.now() / 1000 }, ...peek("asked").filter((a) => a.repo !== repo.id || a.q !== question)].slice(0, 60));
      },
      (error) => !abort.signal.aborted && setState({ q: question, error }),
    );
    return () => abort.abort();
  }, [base, question, round, repo.id]);

  const current = state?.q === question ? state : null;
  const earlier = asked.filter((a) => a.repo === repo.id && a.q !== question);
  return (
    <div className="ask">
      <Head title="Ask">
        {config.llm.enabled
          ? `${config.llm.model} writes the answer from excerpts found here, which are sent to Anthropic. Every citation is checked against the index.`
          : "Answers are put together from the search index and the call graph, without a language model. They say where and what, not why."}
      </Head>
      <form
        className="ask-form"
        onSubmit={(event) => {
          event.preventDefault();
          const q = box.current?.value.trim();
          if (!q || q.length < 3) return box.current?.focus();
          if (q === question) {
            setState(null);
            setRound((r) => r + 1);
          } else nav.go({ view: "ask", q });
        }}
      >
        <label htmlFor="question">Question about the code</label>
        <div>
          <textarea
            id="question"
            ref={box}
            rows={2}
            maxLength={500}
            defaultValue={question ?? ""}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <button type="submit" className="primary">
            Ask
          </button>
        </div>
      </form>
      {!question && (
        <section className="examples" aria-label="Examples">
          <h2>For example</h2>
          <ul>
            {EXAMPLES.map((q) => (
              <li key={q}>
                <To place={{ view: "ask", q }}>{q}</To>
              </li>
            ))}
          </ul>
        </section>
      )}
      {question && !current && <Loading label={config.llm.enabled ? "Claude is reading the excerpts" : "Reading the index"} />}
      {current?.error && <Problem error={current.error} retry={() => (setState(null), setRound((r) => r + 1))} />}
      {current?.answer && <AnswerPage answer={current.answer} base={base} />}
      {earlier.length > 0 && (
        <section className="earlier">
          <h2>Asked before</h2>
          <ul>
            {earlier.slice(0, 8).map((a) => (
              <li key={a.q}>
                <To place={{ view: "ask", q: a.q }}>{a.q}</To>
              </li>
            ))}
          </ul>
          <button type="button" className="quiet" onClick={() => put("asked", peek("asked").filter((a) => a.repo !== repo.id))}>
            Clear the list
          </button>
        </section>
      )}
    </div>
  );
}

/** What an answer says, each statement with the lines it rests on. */
export function Statements({ answer }: { answer: Answer }) {
  return (
    <>
      {answer.sections.map((section) => (
        <section key={section.title} className="answer-part">
          <h3>{section.title}</h3>
          <ol className="statements">
            {section.statements.map((s, i) => (
              <li key={i}>
                <p>
                  <Prose text={s.text} /> {s.confidence && <Certainty level={s.confidence} />}
                </p>
                {s.citations.map((c, j) => (
                  <div key={j} className="citation">
                    <FileLink path={c.path} line={c.line} />
                    <code>{c.text}</code>
                  </div>
                ))}
              </li>
            ))}
          </ol>
        </section>
      ))}
      {answer.notes.map((note) => (
        <p key={note} className="hint">
          {note}
        </p>
      ))}
    </>
  );
}

function AnswerPage({ answer, base }: { answer: Answer; base: string }) {
  const sky = useApi<GalaxyData>(`${base}/galaxy`);
  const target = answer.impact?.targets.length === 1 ? answer.impact.targets[0] : null;
  const cited = [...new Set(answer.sections.flatMap((s) => s.statements.flatMap((x) => x.citations.map((c) => c.path))))];
  return (
    <div className="answer">
      <div className="answer-body">
        <p className="engine">
          <span>{answer.engine === "claude" ? `Written by ${answer.model}` : "Composed from the index"}</span>
          <span>{answer.citations_checked - answer.citations_rejected} citations checked</span>
          <span>{answer.took_ms.toLocaleString("en")} ms</span>
          <CopyButton text={answer.markdown} label="Copy Markdown" />
          <button type="button" className="quiet" onClick={() => save("answer.md", `# ${answer.question}\n\n${answer.markdown}`, "text/markdown")}>
            Download
          </button>
        </p>
        <Statements answer={answer} />
      </div>
      <aside aria-label="Summary">
        {cited.length > 0 && (
          <section className="answer-sky">
            <h2>Where that is</h2>
            <Load from={sky}>{(data) => <Galaxy data={data} compact marked={cited} />}</Load>
            <p className="hint">Marked: {plural(cited.length, "file")} cited by the answer.</p>
          </section>
        )}
        {answer.impact && (
          <section>
            <h2>Reach of a change</h2>
            <dl className="counts">
              <div>
                <dd>{answer.impact.summary.files}</dd>
                <dt>source files</dt>
              </div>
              <div>
                <dd>{answer.impact.summary.test_files}</dd>
                <dt>test files</dt>
              </div>
              <div>
                <dd>{answer.impact.summary.dependents}</dd>
                <dt>dependents</dt>
              </div>
            </dl>
            {target && (
              <To place={{ view: "impact", path: target.path, line: target.name_line }} className="button">
                See all of it
              </To>
            )}
          </section>
        )}
        {answer.primary.length > 0 && (
          <section>
            <h2>Starting points</h2>
            <ul className="starting">
              {answer.primary.map((f) => (
                <li key={f.path}>
                  <FileLink path={f.path} />
                  <ul>
                    {f.symbols.map((s) => (
                      <li key={s.id}>
                        <SymbolLink symbol={s} />{" "}
                        <To place={{ view: "impact", path: s.path, line: s.name_line }} aria-label={`Impact of ${s.qualname}`}>
                          impact
                        </To>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>
    </div>
  );
}
