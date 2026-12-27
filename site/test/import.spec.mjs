import { expect, test } from "@playwright/test";
import { OPEN } from "../offered.mjs";
import { fixture } from "./fixtures.mjs";

test.describe("the converters in the browser give the score of the command line", () => {
  for (const format of OPEN) {
    test(format, async ({ page }) => {
      const { name, bytes, score } = await fixture(format);
      await page.goto("./");
      const source = await page.evaluate(async ([data, file, id]) => {
        const worker = new Worker("compiler.worker.js", { type: "module" });
        const answer = new Promise((resolve, reject) => {
          worker.onmessage = ({ data: reply }) => resolve(reply);
          worker.onerror = () => reject(new Error("the worker did not load"));
        });
        worker.postMessage({ id: 1, op: "import", bytes: new Uint8Array(data), name: file, format: id });
        const reply = await answer;
        worker.terminate();
        return reply.ok ? reply.result.source : `ERROR ${reply.error.message}`;
      }, [[...bytes], name, format]);
      expect(source).toBe(score);
    });
  }
});
