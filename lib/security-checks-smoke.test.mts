import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Bug #54 regression guard: scripts/security-checks.mjs crashed at the
// student probes (billing.isUniversityEmail was removed in the
// student-verification refactor and the checker was never repointed), so
// the whole 52-check suite silently stopped running. This smoke test runs
// the checker end to end and asserts it completes and emits every check.
// Findings (FAIL/WARN) are the checker's job to report, not this test's
// to judge — default (non-strict) exit code stays 0 with findings.
test("security-checks.mjs runs to completion and emits all 52 checks", { timeout: 180_000 }, () => {
  const repoRoot = fileURLToPath(new URL("..", import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), "aevia-sec-"));
  const jsonOut = join(dir, "report.json");
  try {
    execFileSync(
      process.execPath,
      ["--experimental-strip-types", "scripts/security-checks.mjs", "--json-out", jsonOut],
      { cwd: repoRoot, stdio: "pipe" },
    );
    const report = JSON.parse(readFileSync(jsonOut, "utf8"));
    assert.equal(report.checks.length, 52, "checker must emit the full 52-check suite");
    const ids = new Set(report.checks.map((c: { id: string }) => c.id));
    // The student block sits at the old crash site: its presence in the
    // output proves the run got past it.
    assert.ok(ids.has("SEC-STUDENT-01"), "SEC-STUDENT-01 emitted (past the old crash site)");
    assert.ok(ids.has("SEC-STUDENT-02"), "SEC-STUDENT-02 emitted");
    for (const c of report.checks) {
      assert.ok(["PASS", "WARN", "FAIL", "MANUAL"].includes(c.status), `${c.id} carries a valid status`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
