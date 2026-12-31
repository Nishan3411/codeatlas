"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Mark } from "@/components/icons";
import { BASE, REPO } from "./repo";

const links: [string, string][] = [
  ["/#ask", "Ask"],
  ["/#follow", "Follow a name"],
  ["/accuracy/", "Accuracy"],
  ["/docs/", "Install"],
];

export function Header() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [open]);
  return (
    <header className="head" data-open={open ? "" : undefined}>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Link href="/" className="brand" aria-label="CodeAtlas, home">
        <Mark size={28} />
        <span>CodeAtlas</span>
      </Link>
      <button type="button" className="head-menu" aria-expanded={open} aria-controls="nav" onClick={() => setOpen(!open)}>
        {open ? "Close" : "Menu"}
      </button>
      <nav id="nav" aria-label="Main">
        {links.map(([href, name]) => (
          <Link key={href} href={href} onClick={() => setOpen(false)} aria-current={path === href ? "page" : undefined}>
            {name}
          </Link>
        ))}
        <a href={REPO}>Source</a>
      </nav>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="foot">
      <Mark size={44} />
      <p>
        CodeAtlas is an open-source portfolio project by Nishant Panchal, built with AI assistance. This site shows source code of{" "}
        <a href="https://github.com/getredash/redash">Redash</a> (BSD-2-Clause) and <a href="https://github.com/pallets/flask">Flask</a> (BSD-3-Clause). Neither project is involved
        in CodeAtlas or endorses it. <a href={`${BASE}/licences.txt`}>Both licences</a>
      </p>
      <ul>
        <li>
          <Link href="/docs/">Install</Link>
        </li>
        <li>
          <Link href="/accuracy/">Accuracy</Link>
        </li>
        <li>
          <a href={REPO}>Source code</a>
        </li>
        <li>
          <a href={`${REPO}/blob/main/LICENSE`}>MIT licence</a>
        </li>
      </ul>
    </footer>
  );
}
