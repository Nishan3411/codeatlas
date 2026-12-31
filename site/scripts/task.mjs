import { expect } from "@playwright/test";

export const pages = ["/", "/accuracy/", "/docs/"];

/** Ask in the hero, open a citation, ask something unknown, follow names through Flask and back, look at a wrong guess, move the reach. */
export async function task(page) {
  await page.getByRole("textbox", { name: "Ask this one something" }).fill("alerts evaluated where");
  await page.keyboard.press("Enter");
  const ask = page.locator("#ask");
  const said = ask.getByRole("status");
  await expect(ask.getByRole("textbox")).toHaveValue("Where are alerts evaluated?");
  await expect(said).toContainText("closest recorded question");
  const cite = ask.locator(".cite").nth(1);
  await cite.click();
  await expect(cite).toHaveAttribute("aria-pressed", "true");
  const [path, line] = (await cite.textContent()).split(":");
  await expect(ask.locator(".ask-source > p")).toHaveText(`${path}:${line}`);
  await expect(ask.locator(".row.marked .gutter")).toHaveText(line);
  await expect(ask.locator(".galaxy canvas")).toBeVisible();
  await ask.getByRole("textbox").fill("coffee machine warranty");
  await ask.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(said).toContainText("not among the recorded questions");
  await ask.getByRole("button", { name: "How do I bake a cake?" }).click();
  await expect(ask.locator(".wry")).toBeVisible();

  const follow = page.locator("#follow");
  await follow.scrollIntoViewIfNeeded();
  const where = follow.locator(".sheet:not([aria-hidden]) .desk-where");
  await follow.locator('[data-line="1049"] .ref, [data-line="1048"] .ref, [data-line="1047"] .ref, [data-line="1050"] .ref').first().click();
  await expect(where).not.toHaveText("src/flask/app.py:1023");
  await expect(follow.locator(".desk-trail li")).toHaveCount(2);
  await expect(follow.locator(".row.marked")).toBeVisible();
  await follow.getByRole("button", { name: "sessions.py" }).click();
  await expect(where).toHaveText("src/flask/sessions.py:1");
  await follow.getByRole("button", { name: "One step back" }).click();
  await follow.getByRole("button", { name: "One step back" }).click();
  await expect(where).toHaveText("src/flask/app.py:1023");

  const sure = page.locator(".sure");
  await expect(sure.locator(".sure-count b")).toHaveText(["48", "48", "20"]);
  await sure.locator('[aria-pressed="true"]').focus();
  await expect(sure.locator(".sure-one")).toContainText("Wrong");
  await page.keyboard.press("ArrowUp");
  await expect(sure.locator(".sure-one")).toContainText("Right");

  const change = page.locator(".change");
  await change.getByRole("radio", { name: /^Query/ }).check();
  const tests = change.locator(".counts dd").nth(1);
  const few = Number(await tests.textContent());
  await change.getByRole("slider").focus();
  await page.keyboard.press("End");
  expect(Number(await tests.textContent())).toBeGreaterThan(few);
  await expect(change.locator(".rings :is(canvas, svg)").first()).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Accuracy" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Accuracy");
  await expect(page.getByRole("row", { name: /^Together/ })).toContainText("131 of 136");
}
