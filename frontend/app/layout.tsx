import type { Metadata, Viewport } from "next";
import "@fontsource-variable/geist/wght.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "@/styles/tokens.css";
import "@/styles/parts.css";
import "@/styles/shell.css";
import "@/styles/pages.css";
import "@/styles/desk.css";

export const metadata: Metadata = {
  title: "CodeAtlas",
  description: "Search, map and question a source code repository.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// Set before the first paint, otherwise a stored light theme would flash dark.
const early = `try{var p=JSON.parse(localStorage.getItem("codeatlas-prefs")||"{}"),d=document.documentElement;d.dataset.theme=p.theme||"dark";if(p.size)d.dataset.size=p.size}catch(e){}`;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: early }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
