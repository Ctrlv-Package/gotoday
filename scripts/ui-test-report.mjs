#!/usr/bin/env node
// Nightly UI-test failure reporting — the site-watch pattern, one issue per
// problem: a red night opens (or updates) ONE GitHub issue labelled
// "ui-tests" naming each failed test, where it failed and why; the next
// green night comments "back up" and closes it. Green with no open issue
// stays silent. The owner is @-mentioned on a new issue, so GitHub notifies
// him; updates to an existing issue do not re-mention.
//
// Usage: node scripts/ui-test-report.mjs [playwright-json-report]
// Env:   GH_TOKEN (gh CLI auth), REPO (owner/name), OWNER, RUN_URL,
//        E2E_BASE_URL (the target the suite ran against).
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";

const reportPath = process.argv[2] || "ui-results.json";
const REPO = process.env.REPO;
const OWNER = process.env.OWNER;
const RUN_URL = process.env.RUN_URL || "";
const BASE = process.env.E2E_BASE_URL || "https://mygotoday.com";
const LABEL = "ui-tests";

function gh(args) {
  return execFileSync("gh", ["api", ...args], {encoding: "utf8"});
}
function openIssueNumber() {
  const arr = JSON.parse(gh([`repos/${REPO}/issues?state=open&labels=${LABEL}&per_page=1`]) || "[]");
  return arr[0]?.number;
}

let failures = [];
try {
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  const walk = (suite, path) => {
    const here = [...path, suite.title].filter(Boolean);
    for (const spec of suite.specs || []) {
      for (const t of spec.tests || []) {
        for (const r of t.results || []) {
          if (r.status === "failed" || r.status === "timedOut") {
            const raw = (r.errors && r.errors[0] && r.errors[0].message) || (r.error && r.error.message) || "unknown error";
            const error = String(raw).replace(/\[[0-9;]*m/g, "").slice(0, 800);
            failures.push({
              title: [...here, spec.title].join(" › "),
              project: t.projectName || "",
              file: `${spec.file}:${spec.line}`,
              error,
            });
          }
        }
      }
    }
    for (const s of suite.suites || []) walk(s, here);
  };
  for (const s of report.suites || []) walk(s, []);
} catch (e) {
  failures = [{title: "The UI test report could not be read", project: "", file: reportPath, error: String(e).slice(0, 800)}];
}

const now = new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";
const open = openIssueNumber();

if (failures.length) {
  const lines = failures
    .map((f) => `### ${f.title}\n- Project: ${f.project || "—"} · ${f.file}\n- Target: ${BASE}\n- Error:\n\n\`\`\`\n${f.error}\n\`\`\``)
    .join("\n\n");
  if (open) {
    gh([`repos/${REPO}/issues/${open}/comments`, "-f", `body=Still failing (${now}) — ${failures.length} test(s). Run: ${RUN_URL}\n\n${lines}`]);
    console.log(`updated issue #${open} with ${failures.length} failure(s)`);
  } else {
    try {
      gh(["--method", "POST", `repos/${REPO}/labels`, "-f", `name=${LABEL}`, "-f", "color=d73a4a"]);
    } catch { /* label already exists */ }
    const body = `@${OWNER} The nightly UI suite failed ${failures.length} test(s) (${now}). Run: ${RUN_URL} — traces and screenshots are attached to the run as artifacts.\n\n${lines}\n\nThis issue updates itself each night and closes on the next green run.`;
    gh([`repos/${REPO}/issues`, "-f", "title=🔴 Nightly UI tests failing", "-f", `body=${body}`, "-f", `labels[]=${LABEL}`]);
    console.log(`opened a ui-tests issue with ${failures.length} failure(s)`);
  }
} else if (open) {
  gh([`repos/${REPO}/issues/${open}/comments`, "-f", `body=✅ Back to green (${now}). Run: ${RUN_URL}`]);
  gh(["--method", "PATCH", `repos/${REPO}/issues/${open}`, "-f", "state=closed"]);
  console.log(`closed issue #${open} — suite is green`);
} else {
  console.log("green, and no open ui-tests issue — staying silent");
}
