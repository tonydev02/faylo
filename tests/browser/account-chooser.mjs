import assert from "node:assert/strict";
import { expect } from "@playwright/test";

// The account choosers of the money-entry forms (#234). `root` is the page or the drawer; `label` is the field's label.
// The field itself. The open listbox has the same label, so getByLabel alone finds two elements then.
export function chooserField(root, label) {
  return root.locator('button[role="combobox"]').and(root.getByLabel(label, { exact: true }));
}

export async function openChooser(root, label) {
  const id = await chooserField(root, label).getAttribute("id");
  const button = root.locator(`#${id}`);
  const list = root.locator(`#${id}-list`);
  // A press before hydration does nothing (#154), so it is repeated until the list shows.
  await expect(async () => {
    if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
    await expect(list).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return { button, list };
}

export async function chooserRows(list) {
  return list.locator("[data-option-id]").evaluateAll((nodes) => nodes.map((node) => ({
    id: node.dataset.optionId,
    name: node.querySelector(".ac-text-name").textContent,
    detail: node.querySelector(".ac-text small")?.textContent ?? null,
    side: node.querySelector(".ac-side")?.textContent ?? null,
    disabled: node.getAttribute("aria-disabled") === "true",
  })));
}

// target: an option id, or { name, detail } with the row's texts (detail may be left out).
export async function chooseAccount(root, label, target) {
  const { button, list } = await openChooser(root, label);
  const rows = (await chooserRows(list)).filter((row) => (typeof target === "string"
    ? row.id === target
    : row.name === target.name && (target.detail === undefined || row.detail === target.detail)));
  assert.equal(rows.length, 1, `one row of "${label}" matches ${JSON.stringify(target)}`);
  await list.locator(`[data-option-id="${rows[0].id}"]`).click();
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(root.locator(`#${await button.getAttribute("id")} + input[type="hidden"]`)).toHaveValue(rows[0].id);
}

// The id the form submits under this field name.
export async function expectChosen(root, fieldName, id) {
  await expect(root.locator(`form.transaction-drawer-form input[type="hidden"][name="${fieldName}"]`)).toHaveValue(id);
}
