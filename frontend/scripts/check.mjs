// Checks a running CodeAtlas in a real browser: errors on every page, overflow at every supported size, accessibility
// rules in both themes, and the main tasks.
//   BASE=http://127.0.0.1:7302 LOCAL=/an/allowed/folder npm run check
// It needs an index of github.com/pallets/flask. It adds and removes the folder LOCAL, so use a server with its own
// CODEATLAS_DATA_DIR.
import { AxeBuilder } from "@axe-core/playwright";
import { chromium } from "@playwright/test";

const base = process.env.BASE ?? "http://127.0.0.1:7300";
const problems = [];
const sizes = [[1920, 1080], [1728, 1117], [1512, 982], [1440, 900], [1366, 768], [1280, 800], [1024, 768], [768, 1024], [430, 932], [390, 844], [375, 812]];
const repos = await (await fetch(`${base}/api/repos`)).json();
const flask = repos.find((r) => r.name === "pallets/flask" && r.indexed_at);
if (!flask) throw new Error("Index https://github.com/pallets/flask first.");
const at = (view, more = "") => `/?repo=${flask.id}&view=${view}${more}`;
const APP = "&path=src/flask/app.py";
// NO_GPU=1 checks the flat pictures, which computers without a graphics card show.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: process.platform === "darwin" && !process.env.NO_GPU ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] : [] });

const settle = async (page) => {
  await page.waitForFunction(() => document.querySelector("h1, h2") && !document.querySelector(".loading"), null, { timeout: 30000 });
  await page.waitForTimeout(80);
};
const open = async (path, options = {}) => {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", ...options })).newPage();
  page.on("pageerror", (e) => problems.push(`${path}: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/ 4\d\d /.test(m.text())) problems.push(`${path}: ${m.text().slice(0, 300)}`);
  });
  page.setDefaultTimeout(15000);
  await page.goto(base + path);
  await settle(page).catch(() => problems.push(`${path}: still loading after 30 seconds`));
  return page;
};
const axe = async (page, where) => {
  await page.evaluate(() => (scrollTo(0, 0), document.querySelector("#main")?.scrollTo(0, 0)));
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  for (const v of violations) problems.push(`${where}: ${v.id}, ${v.help}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} ${n.any[0]?.message ?? n.all[0]?.message ?? ""}`).join(" | ")}`);
};

const pages = ["/", "/?view=import", "/?view=integrations", "/?view=settings", "/?repo=000000000000", at("overview"), at("files"), at("files", `${APP}&line=1007`), at("files", `${APP}&tab=graph`), at("files", `${APP}&tab=tree`), at("files", `${APP}&side=src/flask/ctx.py:100`), at("files", "&flagged=1"), at("map"), at("map", "&prefix=src/flask"), at("map", "&as=galaxy&tests=true"), at("search"), at("search", "&q=session+cookie"), at("ask"), at("ask", "&q=How+are+sessions+stored%3F"), at("deps"), at("deps", "&part=outside"), at("functions"), at("functions", "&q=zzzz"), at("symbol", `${APP}&line=1007`), at("impact"), at("impact", "&path=src/flask/ctx.py"), at("docs"), at("docs", APP), at("history"), at("history", "&part=files"), at("history", APP), at("nowhere")];
const queue = [...pages];
const looks = async () => {
  for (let path = queue.shift(); path; path = queue.shift()) {
    const page = await open(path);
    await axe(page, path);
    await page.evaluate(() => localStorage.setItem("codeatlas-prefs", JSON.stringify({ theme: "light" })));
    await page.reload();
    await settle(page).catch(() => problems.push(`${path}: still loading after 30 seconds`));
    if (await page.evaluate(() => document.documentElement.dataset.theme !== "light")) problems.push(`${path}: the light theme is not kept`);
    await axe(page, `${path} light`);
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(70);
      const measure = () =>
        page.evaluate(() => {
          const wide = (e) => (e ? e.scrollWidth - e.clientWidth : 0);
          return Math.max(wide(document.documentElement), wide(document.querySelector("#main")));
        });
      let over = await measure();
      // The code editor measures itself a moment later than the page.
      if (over > 0) {
        await page.waitForTimeout(400);
        over = await measure();
      }
      if (over > 0) problems.push(`${path} at ${width}: ${over}px too wide`);
    }
    await settle(page);
    await axe(page, `${path} phone`);
    await page.context().close();
  }
};

let done = 0;
const step = async (name, run) => {
  try {
    await run();
    done++;
  } catch (e) {
    problems.push(`${name}: ${e.message.split("\n").slice(0, 4).join(" ")}`);
  }
};
// Text that has the colour of its background is missed by axe inside the editor.
const readable = (page) =>
  page.waitForFunction(() => {
    const rgb = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number);
    const text = document.querySelector(".view-line .mtk1");
    const back = document.querySelector(".monaco-editor");
    return text && back && rgb(getComputedStyle(text).color).reduce((s, v, i) => s + Math.abs(v - rgb(getComputedStyle(back).backgroundColor)[i]), 0) > 300;
  });
const expect = (ok, text) => {
  if (!ok) throw new Error(text);
};
const has = (page, part) => page.waitForFunction((p) => decodeURIComponent(location.search).includes(p), part, { timeout: 8000 });
const saved = async (page, name) => {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name }).click()]);
  return file.suggestedFilename();
};

const code = async () => {
  const p = await open(at("files"));
  await step("code: open a file from the tree, look at a name, follow it", async () => {
    await p.locator(".folder", { hasText: "src/flask" }).click();
    await p.locator(".leaf", { hasText: "sessions.py" }).click();
    await p.locator(".view-lines .ref").first().waitFor({ timeout: 15000 });
    await readable(p);
    expect((await p.locator(".used-by").count()) > 0, "no counts of use");
    await p.locator(".view-lines .ref.import").first().click();
    await p.locator(".under").waitFor();
    const goal = await p.locator(".under b").innerText();
    await p.keyboard.press("F12");
    await has(p, "line=");
    await p.waitForFunction((g) => document.querySelector(".inspect h2, .under b")?.textContent.includes(g.split(".").pop()) || location.search.includes("path"), goal);
  });
  await step("code: open a definition beside the file, then close it", async () => {
    await p.goto(base + at("files", `${APP}&line=1007`));
    await p.locator(".view-lines .ref", { hasText: "raise_routing_exception" }).first().click({ modifiers: ["ControlOrMeta"] });
    await p.locator(".side .view-lines").waitFor();
    await p.getByRole("button", { name: "Close the second editor" }).first().click();
    await p.locator(".side").waitFor({ state: "detached" });
  });
  await step("code: ask in the side panel and open a citation", async () => {
    await p.getByRole("tab", { name: "Ask" }).click();
    await p.locator(".side-ask .suggested button").first().click();
    await p.locator(".side-ask .citation a").first().waitFor();
    await axe(p, "an answer beside the code");
    await p.locator(".side-ask .citation a").first().click();
    await has(p, "line=");
  });
  await step("code: the syntax tree points at lines", async () => {
    await p.getByRole("tab", { name: "Syntax" }).click();
    await p.locator(".ast-node").nth(3).click();
    await p.locator(".marked-line").first().waitFor();
  });
  await step("code: close a file and take it back", async () => {
    const n = await p.locator(".file-tabs li").count();
    await p.locator(".file-tabs li[data-on] button").click();
    await p.waitForFunction((k) => document.querySelectorAll(".file-tabs li").length === k - 1, n);
    await p.getByRole("button", { name: "Undo" }).click();
    await p.waitForFunction((k) => document.querySelectorAll(".file-tabs li").length === k, n);
  });
  await step("code: menu of a file, by the right mouse button and by keyboard", async () => {
    await p.locator(".leaf[aria-current]").click({ button: "right" });
    await axe(p, "a file menu");
    await p.keyboard.press("ArrowDown");
    await p.keyboard.press("Enter");
    await p.locator(".side .view-lines").waitFor();
  });
  await step("code: widths stay after a reload", async () => {
    const handle = p.getByRole("separator", { name: "Width of the file list" });
    await handle.focus();
    await p.keyboard.press("ArrowRight");
    const now = await handle.getAttribute("aria-valuenow");
    await p.reload();
    await handle.waitFor();
    expect((await handle.getAttribute("aria-valuenow")) === now, "the width is forgotten");
  });
};
const lists = async () => {
  const p = await open(at("functions"));
  await step("functions: filter, sort, save the view, export", async () => {
    await p.getByLabel("Name or path contains").fill("session");
    await has(p, "q=session");
    await p.getByRole("button", { name: "Lines" }).click();
    await has(p, "sort=lines");
    await p.waitForFunction(() => {
      const n = [...document.querySelectorAll("tbody tr td:nth-child(4)")].map((c) => Number(c.textContent.replace(",", "")));
      return n.length > 3 && n.every((v, i) => !i || v <= n[i - 1]);
    });
    await p.getByLabel("Saved views").selectOption("save");
    await p.locator(".toast", { hasText: "Saved" }).waitFor();
    expect((await saved(p, "Export CSV")).endsWith(".csv"), "no CSV");
    await p.locator("tbody .code-link").first().click();
    await p.getByRole("heading", { name: "Used by" }).waitFor();
  });
  await step("impact: by name, then only sure references", async () => {
    await p.goto(base + at("impact"));
    await p.getByLabel("Function, class or file path").fill("url_for");
    await p.keyboard.press("Enter");
    await p.locator(".counts, .choices").first().waitFor();
    if (await p.locator(".choices").count()) await p.locator(".choices a").first().click();
    await p.locator(".counts dd").first().waitFor();
    const all = Number(await p.locator(".counts dd").nth(2).innerText());
    await p.getByRole("radio", { name: "Exact", exact: true }).click();
    await p.waitForFunction((n) => Number(document.querySelectorAll(".counts dd")[2]?.textContent) < n, all);
  });
  await step("dependencies: a number leads to its files", async () => {
    await p.goto(base + at("deps"));
    await p.locator(".matrix td button").first().click();
    await p.locator(".matrix-links .path-link").first().waitFor();
    await axe(p, "a cell of the matrix");
    await p.getByRole("tab", { name: "Packages from outside" }).click();
    await p.locator(".bars button", { hasText: "jinja2" }).click();
    await p.getByRole("heading", { name: "jinja2" }).waitFor();
  });
  await step("history: a commit names its files", async () => {
    await p.goto(base + at("history"));
    await p.locator(".commits summary").first().click();
    await p.locator(".commits details[open] li").first().waitFor();
    await axe(p, "an open commit");
  });
};
const ways = async () => {
  const p = await open(at("overview"));
  await step("the palette finds a definition and opens it", async () => {
    await p.keyboard.press("ControlOrMeta+k");
    await p.getByRole("combobox", { name: "Page, file" }).fill("dispatch_request");
    await p.locator("#palette-list li", { hasText: "Flask.dispatch_request" }).first().waitFor();
    await axe(p, "the palette");
    await p.keyboard.press("Enter");
    await has(p, "view=files");
  });
  await step("G and a letter lead to a page, ? to the shortcuts", async () => {
    await p.goto(base + at("overview"));
    await settle(p);
    await p.keyboard.press("g");
    await p.keyboard.press("a");
    await has(p, "view=map");
    await p.keyboard.press("?");
    await p.getByRole("heading", { name: "Keyboard shortcuts" }).waitFor();
    await axe(p, "the shortcuts");
    await p.keyboard.press("Escape");
  });
  await step("a question on the overview leads to an answer with real lines", async () => {
    await p.goto(base + at("overview"));
    await p.getByLabel("Question about the code").fill("Where are templates rendered?");
    await p.keyboard.press("Enter");
    const cite = p.locator(".citation").first();
    await cite.waitFor();
    const text = (await cite.locator("code").innerText()).trim();
    const [path, line] = (await cite.locator("a").innerText()).split(":");
    const file = await (await fetch(`${base}/api/repos/${flask.id}/file?path=${encodeURIComponent(path)}`)).json();
    expect(file.content.split("\n")[line - 1].trim().startsWith(text.slice(0, 40)), "the cited line has another text");
    expect((await saved(p, "Download")).endsWith(".md"), "no Markdown");
  });
  await step("the galaxy: point at a file, open it", async () => {
    await p.goto(base + at("map", "&as=galaxy"));
    const canvas = p.locator(".galaxy canvas");
    await canvas.waitFor();
    await p.waitForTimeout(300);
    const box = await canvas.boundingBox();
    let hit = false;
    for (let y = 0.2; y < 0.85 && !hit; y += 0.02)
      for (let x = 0.15; x < 0.85 && !hit; x += 0.012) {
        await p.mouse.move(box.x + box.width * x, box.y + box.height * y);
        hit = await canvas.evaluate((c) => c.style.cursor === "pointer");
      }
    expect(hit, "no file reacts to the mouse");
    await p.mouse.down();
    await p.mouse.up();
    await has(p, "view=files");
  });
  await step("settings stay, and everything kept can be forgotten", async () => {
    await p.goto(`${base}/?view=settings`);
    await p.getByRole("radio", { name: "Light", exact: true }).check();
    await p.getByRole("radio", { name: "Large", exact: true }).check();
    await p.reload();
    await p.waitForFunction(() => document.documentElement.dataset.theme === "light" && document.documentElement.dataset.size === "large");
    await p.getByRole("button", { name: "Forget all of it" }).click();
    await axe(p, "a confirmation");
    await p.getByRole("button", { name: "Forget it" }).click();
    await p.waitForFunction(() => document.documentElement.dataset.theme === "dark" && !document.documentElement.dataset.size);
  });
};
const adding = async () => {
  const p = await open("/?view=import");
  await step("a wrong address is explained", async () => {
    await p.getByLabel("Repository URL").fill("http://example.com/x");
    await p.keyboard.press("Enter");
    await p.locator(".field-error", { hasText: "https" }).waitFor();
    await axe(p, "a wrong address");
  });
  if (process.env.LOCAL)
    await step("a folder: add it, watch it, open it, remove it", async () => {
      await p.getByRole("radio", { name: "Local folder", exact: true }).check();
      await p.getByLabel("Absolute path").fill(process.env.LOCAL);
      await p.keyboard.press("Enter");
      await p.getByRole("link", { name: "Open it" }).click({ timeout: 40000 });
      await p.locator(".galaxy canvas").waitFor();
      await p.getByText("no history that could be read").waitFor();
      await p.goto(`${base}/`);
      const name = process.env.LOCAL.split("/").pop();
      await p.getByRole("button", { name: `Actions for ${name}` }).click();
      await p.getByRole("menuitem", { name: "Remove" }).click();
      await p.getByRole("button", { name: "Remove the index" }).click();
      await p.getByRole("button", { name: `Actions for ${name}` }).waitFor({ state: "detached" });
    });
};
const phone = async () => {
  const p = await open(at("overview"), { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await step("phone: menu, file, link in the code, assistant", async () => {
    await p.getByRole("button", { name: "Navigation" }).tap();
    await axe(p, "the menu on a phone");
    await p.locator(".rail").getByRole("link", { name: "Code", exact: true }).tap();
    await p.getByPlaceholder(/^Filter/).fill("ctx");
    await p.locator(".leaf", { hasText: "src/flask/ctx.py" }).tap();
    await p.locator(".code .ref").first().tap();
    await has(p, "line=");
    await p.locator(".row.marked").waitFor();
    await p.getByRole("tab", { name: "Links" }).tap();
    await p.locator(".dock .spine li[data-center]").waitFor();
    await axe(p, "links on a phone");
  });
};

const began = Date.now();
await Promise.all([looks(), looks(), looks(), looks(), code(), lists(), ways(), adding(), phone()]);
await browser.close();
console.log(problems.length ? [...new Set(problems)].join("\n") : `${pages.length} views at ${sizes.length} sizes, accessibility rules in both themes and ${done} tasks: no problems.`);
console.log(`${Math.round((Date.now() - began) / 1000)} s`);
process.exit(problems.length ? 1 : 0);
