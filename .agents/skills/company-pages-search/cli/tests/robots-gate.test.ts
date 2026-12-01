import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ROBOTS_CHECK_PY,
  robotsCheckPyGate,
  htmlFetch,
  jsonFetch,
  UA,
} from "../src/helpers";
import { recordingFetch, stubResponse } from "./helpers";

let dir: string;
const script = (name: string, body: string): string => {
  const p = join(dir, name);
  writeFileSync(p, body, { mode: 0o755 });
  return p;
};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "cps-robots-"));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("gate wiring", () => {
  test("ROBOTS_CHECK_PY resolves to the checker that actually ships in this repo", () => {
    // Guards against the path drifting silently: a gate pointing at nothing
    // fails closed and leaves the source coverage unconfirmed.
    expect(ROBOTS_CHECK_PY.endsWith(join("tools", "robots_check.py"))).toBe(true);
    expect(existsSync(ROBOTS_CHECK_PY)).toBe(true);
  });

  test("there is no second robots implementation to drift from it", async () => {
    const src = await Bun.file(join(import.meta.dir, "../src/helpers.ts")).text();
    expect(src).not.toContain("Disallow");
    expect(src).toContain("robots_check.py");
  });
});

describe("robotsCheckPyGate fails closed", () => {
  test("exit 0 grants permission", async () => {
    const s = script("ok.py", "import sys; sys.exit(0)\n");
    expect(await robotsCheckPyGate("https://example.com/jobs", s)).toBe(true);
  });

  test("exit 1 (disallowed or unconfirmed) refuses", async () => {
    const s = script("no.py", "import sys; sys.exit(1)\n");
    expect(await robotsCheckPyGate("https://example.com/jobs", s)).toBe(false);
  });

  test("exit 2 (usage error) refuses rather than assuming permission", async () => {
    const s = script("usage.py", "import sys; sys.exit(2)\n");
    expect(await robotsCheckPyGate("https://example.com/jobs", s)).toBe(false);
  });

  test("a crashing checker refuses", async () => {
    const s = script("boom.py", "raise SystemError('boom')\n");
    expect(await robotsCheckPyGate("https://example.com/jobs", s)).toBe(false);
  });

  test("a missing checker refuses", async () => {
    expect(await robotsCheckPyGate("https://example.com/jobs", join(dir, "absent.py"))).toBe(false);
  });

  test("a missing python interpreter refuses", async () => {
    const s = script("ok2.py", "import sys; sys.exit(0)\n");
    expect(await robotsCheckPyGate("https://example.com/jobs", s, "python3-does-not-exist")).toBe(false);
  });

  test("the URL is passed through to the checker verbatim", async () => {
    const out = join(dir, "seen.txt");
    const s = script(
      "echo.py",
      `import sys\nopen(${JSON.stringify(out)}, "w").write(sys.argv[1])\nsys.exit(0)\n`,
    );
    const url = "https://example.com/careers/?q=security#frag";
    expect(await robotsCheckPyGate(url, s)).toBe(true);
    expect(await Bun.file(out).text()).toBe(url);
  });
});

test("a checker that throws cannot start HTML or JSON reads", async () => {
  for (const read of [htmlFetch, jsonFetch]) {
    const { impl, calls } = recordingFetch([stubResponse(200)])
    const gate = async () => { throw new Error("checker failed") }
    await expect(read("https://example.invalid/jobs", { fetchImpl: impl, gate }))
      .rejects.toMatchObject({ failureClass: "robots_unconfirmed" })
    expect(calls).toHaveLength(0)
  }
})

test("strict checker option sends the same product user agent and fails closed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "strict-gate-")); const argsPath = join(dir, "args.json")
  const s = join(dir, "checker.py")
  writeFileSync(s, `import json,sys\nopen(${JSON.stringify(argsPath)},'w').write(json.dumps(sys.argv[1:]))\nsys.exit(1)\n`)
  try {
    expect(await robotsCheckPyGate("https://example.invalid/jobs", s, "python3", true)).toBe(false)
    expect(JSON.parse(await Bun.file(argsPath).text())).toEqual(["https://example.invalid/jobs", "--strict", "--user-agent", UA.split("/")[0]])
  } finally { rmSync(dir, {recursive:true,force:true}) }
})
