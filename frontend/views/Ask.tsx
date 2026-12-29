"use client";

import { useEffect, useRef, useState } from "react";
import type { ViewProps } from "@/components/Shell";
import { Certainty, Loading, Problem, Prose } from "@/components/ui";
import { api, type ApiError } from "@/lib/api";
import { FileLink, SymbolLink, To, useNav } from "@/lib/nav";
import type { Answer } from "@/lib/types";

const EXAMPLES = [
  "Where is user authentication implemented, and which files will be affected if I change it?",
  "How are database connections opened?",
  "Where are HTTP errors handled?",
];

export function AskView({ base, config }: ViewProps) {
  const nav = useNav();
  const question = nav.get("q");
  const [round, setRound] = useState(0);
  const [state, setState] = useState<{ q: string; answer?: Answer; error?: ApiError } | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!question) return;
    const abort = new AbortController();
    if (box.current) box.current.value = question;
    api<Answer>(`${base}/ask`, { method: "POST", body: { question }, signal: abort.signal }).then(
      (answer) => setState({ q: question, answer }),
      (error) => !abort.signal.aborted && setState({ q: question, error }),
    );
    return () => abort.abort();
  }, [base, question, round]);

  const current = state?.q === question ? state : null;
  return (
    <div className="ask">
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
          <p className="hint">
            {config.llm.enabled
              ? `${config.llm.model} writes the answer from excerpts found here. Every citation is checked against the index.`
              : "Answers are composed from the search index and the call graph, without a language model. Every statement cites a line that exists."}
          </p>
        </section>
      )}
      {question && !current && <Loading label={config.llm.enabled ? "Claude is reading the excerpts" : "Reading the index"} />}
      {current?.error && <Problem error={current.error} retry={() => (setState(null), setRound((r) => r + 1))} />}
      {current?.answer && <AnswerPage answer={current.answer} />}
    </div>
  );
}

function AnswerPage({ answer }: { answer: Answer }) {
  const target = answer.impact?.targets.length === 1 ? answer.impact.targets[0] : null;
  return (
    <div className="answer">
      <div className="answer-body">
        <p className={`engine ${answer.engine}`}>
          {answer.engine === "claude" ? `Written by ${answer.model}` : "Local answer, composed from the index without a language model"}
          <span>
            {answer.citations_checked - answer.citations_rejected} citations checked, {answer.took_ms.toLocaleString("en")} ms
          </span>
        </p>
        {answer.sections.map((section) => (
          <section key={section.title}>
            <h2>{section.title}</h2>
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
      </div>
      {(answer.impact || answer.primary.length > 0) && (
        <aside aria-label="Summary">
          {answer.impact && (
            <>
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
                  <dt>functions and classes</dt>
                </div>
              </dl>
              {target && (
                <To place={{ view: "impact", path: target.path, line: target.name_line }} className="button">
                  See all of it
                </To>
              )}
            </>
          )}
          {answer.primary.length > 0 && (
            <>
              <h2>Starting points</h2>
              <ul className="starting">
                {answer.primary.map((f) => (
                  <li key={f.path}>
                    <FileLink path={f.path} />
                    <ul>
                      {f.symbols.map((s) => (
                        <li key={s.id}>
                          <SymbolLink symbol={s} />{" "}
                          <To place={{ view: "impact", path: s.path, line: s.name_line }} className="aside-link" aria-label={`Impact of ${s.qualname}`}>
                            impact
                          </To>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </>
          )}
        </aside>
      )}
    </div>
  );
}
