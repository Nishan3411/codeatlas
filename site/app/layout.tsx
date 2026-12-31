import "@fontsource-variable/geist/wght.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "../../frontend/styles/tokens.css";
import "../../frontend/styles/parts.css";
import "../../frontend/styles/pages.css";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { preload } from "react-dom";
import { Footer, Header } from "~/components/frame";

const FONT = new URL("@fontsource-variable/geist/files/geist-latin-wght-normal.woff2", import.meta.url).href;

export const metadata: Metadata = {
  title: { default: "CodeAtlas: understand any codebase", template: "%s | CodeAtlas" },
  description: "Index a repository on your own computer, see how it hangs together, ask where something is, and find out what a change would reach. Every statement has a file and a line.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#080C14", colorScheme: "dark" };

export default function Layout({ children }: { children: ReactNode }) {
  preload(FONT, { as: "font", type: "font/woff2", crossOrigin: "" });
  return (
    <html lang="en" data-theme="dark">
      <body>
        <Header />
        <main id="main">{children}</main>
        <Footer />
      </body>
    </html>
  );
}
