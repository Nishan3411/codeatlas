"use client";

import { useEffect, useState } from "react";

const NAMES = ["sky", "editor", "panel", "raised", "line", "line-strong", "ink", "ink-2", "blue", "blue-soft", "teal", "gold", "gold-soft", "bad", "violet", "c-comment", "c-string", "c-number", "c-keyword"] as const;
export type Colours = Record<(typeof NAMES)[number], string> & { dark: boolean };

const hex = (rgb: string) => {
  const [r, g, b] = rgb.match(/[\d.]+/g)!.map(Number);
  return `#${[r, g, b].map((v) => Math.round(v!).toString(16).padStart(2, "0")).join("")}`;
};

function read(): Colours {
  const probe = document.body.appendChild(document.createElement("i"));
  // Without this, a transition from one colour to the next would make every value the first one.
  probe.style.setProperty("transition", "none", "important");
  const out = Object.fromEntries(
    NAMES.map((name) => {
      probe.style.color = `var(--${name})`;
      return [name, hex(getComputedStyle(probe).color)];
    }),
  );
  probe.remove();
  const sky = parseInt(out.sky!.slice(1, 3), 16);
  return { ...out, dark: sky < 128 } as Colours;
}

/** The colours of the current theme as plain values, for a canvas and for the editor. */
export function useColours(): Colours | null {
  const [colours, setColours] = useState<Colours | null>(null);
  useEffect(() => {
    const update = () => setColours(read());
    update();
    const watch = new MutationObserver(update);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const system = matchMedia("(prefers-color-scheme: light)");
    system.addEventListener("change", update);
    return () => {
      watch.disconnect();
      system.removeEventListener("change", update);
    };
  }, []);
  return colours;
}
