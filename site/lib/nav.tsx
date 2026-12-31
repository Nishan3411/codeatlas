import type { ComponentProps } from "react";

// Components of the app navigate through @/lib/nav. This site has other places to go, so here they get a stand-in
// (see tsconfig.json), and the site passes its own handlers to them.
export type View = string;
export type Place = Record<string, string | number | null | undefined>;
const nowhere = { repo: null, view: "home", get: (_key: string) => null, here: (change: Place = {}) => change, href: (_place: Place) => "/", go: (_place: Place) => {}, replace: (_place: Place) => {} };
export const useNav = () => nowhere;
export const To = ({ place: _, ...rest }: { place: Place } & ComponentProps<"span">) => <span {...rest} />;
