#!/usr/bin/env node
// Stands in for the Vercel CLI in the release tests (#248). Its state is one JSON file; it reaches nothing.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const file = process.env.FAKE_VERCEL_STATE;
const state = JSON.parse(readFileSync(file, "utf8"));
const [command, ...args] = process.argv.slice(2);
state.calls.push([command, ...args].join(" "));
if (process.env.VERCEL_TOKEN) (state.withToken ??= []).push(command);
const finish = (code, text = "") => {
  writeFileSync(file, JSON.stringify(state));
  process[code === 0 ? "stdout" : "stderr"].write(text);
  process.exit(code);
};
if (state.fail.includes(command)) finish(1, `Error: ${state.message} ${process.env.VERCEL_TOKEN}\n`);
if (command === "inspect") finish(state.current ? 0 : 1, state.current ? JSON.stringify({ id: state.current, url: "synthetic.example.invalid" }) : "Error: not found\n");
if (command === "pull") {
  mkdirSync(".vercel", { recursive: true });
  writeFileSync(".vercel/.env.production.local", `# synthetic\n${Object.entries(state.settings).map(([name, value]) => `${name}="${value}"`).join("\n")}\n`);
}
if (command === "build") {
  mkdirSync(".vercel/output", { recursive: true });
  writeFileSync(".vercel/output/config.json", "{}");
}
if (command === "deploy") {
  if (!existsSync(".vercel/output/config.json")) finish(1, "Error: nothing to deploy\n");
  if (!state.current) state.current = state.next;
  finish(0, JSON.stringify({ id: state.next, url: "https://synthetic.example.invalid" }));
}
if (command === "promote" || command === "rollback") state.current = args[0];
finish(0);
