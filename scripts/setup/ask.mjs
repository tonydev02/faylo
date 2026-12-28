// Asks one question in the terminal (#249). A hidden answer is not shown, not kept in a history and not written anywhere.
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { BackupError } from "../backup/lib.mjs";

export async function ask(question, { hidden = false, valid = (answer) => answer !== "", hint = "Please enter a value." } = {}) {
  for (;;) {
    const stop = new AbortController();
    const nowhere = new Writable({ write: (chunk, encoding, done) => done() });
    // The reader takes over the terminal first; only then is the question shown. So nothing typed can be echoed.
    const reader = createInterface({ input: process.stdin, output: hidden ? nowhere : process.stdout, terminal: true, historySize: 0 });
    reader.once("SIGINT", () => stop.abort());
    reader.once("close", () => stop.abort());
    let answer;
    try {
      if (hidden) process.stdout.write(`${question} (hidden): `);
      answer = (await reader.question(hidden ? "" : `${question}: `, { signal: stop.signal })).trim();
    } catch {
      throw new BackupError("Stopped. Run the same command again to start over.");
    } finally {
      reader.close();
      if (hidden) process.stdout.write("\n");
    }
    if (valid(answer)) return answer;
    process.stdout.write(`${hint}\n`);
  }
}
