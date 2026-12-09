#!/usr/bin/env node
// Fast commit-time load budget gate: runs the budget tests and fails if Jest fails
// OR if zero tests matched (so a renamed test can never silently disable this check).
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function run() {
  if (!existsSync(join(root, "node_modules", "jest-cli"))) {
    console.error("check-load-budget: node_modules not installed");
    return 75;
  }

  const dir = mkdtempSync(join(tmpdir(), "clayjs-load-budget-"));
  const outFile = join(dir, "jest.json");

  try {
    const res = spawnSync(
      process.execPath,
      [
        "scripts/test-guard.mjs",
        "tests/unit/build/load-budget.test.js",
        "tests/unit/mode-load-budget.test.js",
        "-t",
        "budget|stays below|a declaration",
        "--json",
        `--outputFile=${outFile}`,
      ],
      { cwd: root, stdio: "inherit" },
    );
    if (res.status !== 0) {
      return res.status ?? 1;
    }
    let report;
    try {
      report = JSON.parse(readFileSync(outFile, "utf8"));
    } catch (err) {
      console.error(`check-load-budget: could not read Jest JSON output: ${err.message}`);
      return 1;
    }
    if (!report.numPassedTests || report.numPassedTests <= 0 || !report.numPassedTestSuites || report.numPassedTestSuites < 2) {
      console.error("check-load-budget: expected both load-budget test suites to run and pass");
      return 1;
    }
    return 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

process.exitCode = run();
