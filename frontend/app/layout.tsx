import type { Metadata, Viewport } from "next";
import "@fontsource/cabin/400.css";
import "@fontsource/cabin/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/600.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "CodeAtlas",
  description: "Search, map and question a source code repository.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// Set before the first paint, otherwise a stored dark theme would flash light.
const theme = `try{var t=localStorage.getItem("codeatlas-theme");if(t)document.documentElement.dataset.theme=t}catch(e){}`;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: theme }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
