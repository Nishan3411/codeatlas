import React, { useEffect } from "react";
import Money, { format } from "@acme/money";
import * as lib from "@lib/index";
import { Store, formatDate } from "../lib";
import { start } from "../legacy";
import { Row } from "./Row";

const store = new Store(); // -> src/lib/store.ts::Store

export function App({ onReady, format: fmt }) {
  useEffect(() => {
    start(); // -> src/legacy.js::start
    onReady(); // -> none
    store.load("a"); // -> src/lib/store.ts::Store.load
  }, []);
  function parse(x: string) {
    return format(Number(x)); // -> packages/money/src/index.ts::format
  }
  fmt(1); // -> none
  parse("1"); // -> src/ui/App.tsx::App.parse
  formatDate(new Date()); // -> src/lib/dates.ts::format
  lib.formatDate(new Date()); // -> src/lib/dates.ts::format
  lib.createClient().get("/x"); // -> src/lib/http.ts::createClient, src/lib/http.ts::Client.get
  Money.zero().plus(new Money(2)); // -> packages/money/src/index.ts::Money, packages/money/src/index.ts::Money.zero, packages/money/src/index.ts::Money.plus
  return <Row label={format(3)} />; // -> src/ui/Row.tsx::Row, packages/money/src/index.ts::format
}

export async function lazy(thing: any) {
  const mod = await import("../lib/dates"); // -> external
  mod.parse("y"); // -> src/lib/dates.ts::parse
  thing.fetchKey("k"); // -> src/lib/store.ts::Store.fetchKey
  thing.map((x) => x.load()); // -> src/lib/store.ts::Store.load
}
