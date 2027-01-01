"use client";

import { useState } from "react";
import { SHORTCUTS, type MainProps } from "@/components/Shell";
import { Confirm, Head, plural, Segmented, useSay } from "@/components/ui";
import { forgetEverything, setPrefs, useStored, type Prefs } from "@/lib/store";

export function SettingsView({ config }: MainProps) {
  const [prefs] = useStored("prefs");
  const [asked] = useStored("asked");
  const [lists] = useStored("lists");
  const [sure, setSure] = useState(false);
  const say = useSay();
  return (
    <div className="settings">
      <Head title="Settings" />
      <section>
        <h2>Appearance</h2>
        <div className="fields">
          <Segmented<Prefs["theme"]>
            label="Theme"
            value={prefs.theme}
            onChange={(theme) => setPrefs({ theme })}
            options={[
              { value: "dark", label: "Dark" },
              { value: "light", label: "Light" },
              { value: "system", label: "As the computer" },
            ]}
          />
          <Segmented<Prefs["size"]>
            label="Text size"
            value={prefs.size}
            onChange={(size) => setPrefs({ size })}
            options={[
              { value: "normal", label: "Normal" },
              { value: "large", label: "Large" },
            ]}
          />
        </div>
      </section>
      <section>
        <h2>This server</h2>
        <dl className="facts">
          <div>
            <dt>Version</dt>
            <dd>{config.version}</dd>
          </div>
          <div>
            <dt>Search by meaning</dt>
            <dd>
              {config.embedder === null
                ? "Off: there are no model weights on the server. Search goes by words."
                : config.embedder_kind === "hashing"
                  ? "Hashed words, a stand-in without a model. It knows no synonyms."
                  : config.embedder.split("@")[0]}
            </dd>
          </div>
          <div>
            <dt>Answers</dt>
            <dd>{config.llm.enabled ? `Written by ${config.llm.model}. Excerpts are sent to Anthropic.` : "Composed locally. Nothing leaves this computer."}</dd>
          </div>
        </dl>
        <p className="hint">These are set by environment variables on the server, listed in .env.example.</p>
      </section>
      <section>
        <h2>Kept in this browser</h2>
        <div>
          <p>
            Open files, the layout, {plural(asked.length, "question")} and {plural(lists.length, "saved view")}. The server does not know them.
          </p>
          <button type="button" onClick={() => setSure(true)}>
            Forget all of it
          </button>
        </div>
        {sure && (
          <Confirm
            title="Forget what this browser keeps?"
            yes="Forget it"
            onClose={() => setSure(false)}
            onYes={() => {
              forgetEverything();
              say("Everything kept in this browser is gone.");
            }}
          >
            Open files, layout, questions and saved views are deleted. The indexes on the server stay.
          </Confirm>
        )}
      </section>
      <section>
        <h2>Keyboard</h2>
        <dl className="keys">
          {SHORTCUTS.map(([keys, what]) => (
            <div key={keys}>
              <dt>
                <kbd>{keys}</kbd>
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
