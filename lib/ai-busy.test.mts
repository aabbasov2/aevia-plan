import assert from "node:assert/strict";
import test from "node:test";
import { useAiBusy, withAiBusy } from "./ai-busy.ts";
test("refcount: overlapping requests glow until last finishes", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const a = withAiBusy(async () => { await gate; });
  const b = withAiBusy(async () => {});
  await b;
  assert.equal(useAiBusy.getState().count, 1);
  release(); await a;
  assert.equal(useAiBusy.getState().count, 0);
});
test("end floors at 0 and throw still clears", async () => {
  useAiBusy.getState().end();
  assert.equal(useAiBusy.getState().count, 0);
  await assert.rejects(withAiBusy(async () => { throw new Error("boom"); }));
  assert.equal(useAiBusy.getState().count, 0);
});
