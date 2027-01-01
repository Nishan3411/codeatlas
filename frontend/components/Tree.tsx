"use client";

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useActions } from "@/components/Shell";
import { To } from "@/lib/nav";
import type { FileInfo } from "@/lib/types";
import { Icon } from "./icons";
import { Grow, MenuList, plural, type MenuItem } from "./ui";

interface Folder {
  name: string;
  path: string;
  folders: Map<string, Folder>;
  files: FileInfo[];
  count: number;
}

function build(files: FileInfo[]): Folder {
  const root: Folder = { name: "", path: "", folders: new Map(), files: [], count: 0 };
  for (const file of files) {
    let at = root;
    at.count++;
    for (const part of file.path.split("/").slice(0, -1)) {
      let next = at.folders.get(part);
      if (!next) at.folders.set(part, (next = { name: part, path: at.path ? `${at.path}/${part}` : part, folders: new Map(), files: [], count: 0 }));
      at = next;
      at.count++;
    }
    at.files.push(file);
  }
  return root;
}

type Ask = (path: string, at: { x: number; y: number }) => void;

export function Tree({ files, selected, initial }: { files: FileInfo[]; selected: string | null; initial: string }) {
  const [filter, setFilter] = useState(initial);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; items: MenuItem[]; path: string } | null>(null);
  const actions = useActions();
  const needle = useDeferredValue(filter.trim().toLowerCase());
  const matches = useMemo(() => (needle ? files.filter((f) => f.path.toLowerCase().includes(needle)) : null), [files, needle]);
  const root = useMemo(() => build(files), [files]);
  const ask: Ask = (path, at) => setMenu({ at, items: actions(path), path });
  return (
    <div className="tree-pane">
      <div className="tree-find">
        <input type="search" aria-label={`Filter ${plural(files.length, "file")}`} placeholder={`Filter ${plural(files.length, "file")}`} value={filter} onChange={(e) => setFilter(e.target.value)} spellCheck={false} />
      </div>
      <div className="tree-scroll">
        {matches ? (
          <ul className="tree flat">
            {matches.length === 0 && <li className="hint">No path contains that.</li>}
            <Grow items={matches} first={100} render={(f) => <Leaf key={f.path} file={f} label={f.path} selected={selected} ask={ask} />} />
          </ul>
        ) : (
          <ul className="tree">
            <Entries folder={root} selected={selected} ask={ask} />
          </ul>
        )}
      </div>
      {menu && <MenuList {...menu} label={`Actions for ${menu.path}`} onClose={() => setMenu(null)} />}
    </div>
  );
}

function Entries({ folder, selected, ask }: { folder: Folder; selected: string | null; ask: Ask }) {
  return (
    <>
      {[...folder.folders.values()].map((f) => (
        <Branch key={f.path} folder={f} selected={selected} ask={ask} />
      ))}
      {folder.files.map((f) => (
        <Leaf key={f.path} file={f} label={f.path.split("/").pop()!} selected={selected} ask={ask} />
      ))}
    </>
  );
}

function Branch({ folder: given, selected, ask }: { folder: Folder; selected: string | null; ask: Ask }) {
  // A folder that holds nothing but another folder is shown together with it, as in src/flask.
  let folder = given;
  let name = given.name;
  while (folder.files.length === 0 && folder.folders.size === 1) {
    folder = [...folder.folders.values()][0]!;
    name += `/${folder.name}`;
  }
  const holds = selected?.startsWith(`${folder.path}/`) ?? false;
  const [open, setOpen] = useState(holds);
  useEffect(() => {
    if (holds) setOpen(true);
  }, [holds]);
  return (
    <li>
      <button type="button" className="folder" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="right" size={14} />
        {name} <span className="count">{folder.count}</span>
      </button>
      {open && (
        <ul>
          <Entries folder={folder} selected={selected} ask={ask} />
        </ul>
      )}
    </li>
  );
}

function Leaf({ file, label, selected, ask }: { file: FileInfo; label: string; selected: string | null; ask: Ask }) {
  const on = file.path === selected;
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (on) link.current?.scrollIntoView({ block: "nearest" });
  }, [on]);
  return (
    <li>
      <To
        ref={link}
        place={{ view: "files", path: file.path }}
        aria-current={on ? "page" : undefined}
        className={file.is_test ? "leaf test" : "leaf"}
        scroll={false}
        onContextMenu={(e) => {
          e.preventDefault();
          ask(file.path, { x: e.clientX, y: e.clientY });
        }}
      >
        <i className={`lang l-${file.lang}`} aria-hidden="true" />
        <span>{label}</span>
        {file.flags > 0 && <em className="warn">flagged</em>}
      </To>
    </li>
  );
}
