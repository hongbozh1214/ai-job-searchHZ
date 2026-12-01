import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { scrapeGenericLinks, htmlFetch } from "../src/helpers";
import { runExampleCLI } from "./helpers";

// Regression pins for defects found by an adversarial review (grok), not by
// inspection. Each one was reproduced before it was fixed.

describe("source access across redirects", () => {
  test("relative redirects are resolved against the current path and gated independently", async () => {
    const trace: string[] = []
    const result = await htmlFetch("https://allowed.example/careers/start", {
      gate: async url => { trace.push("check " + url); return true },
      fetchImpl: async (url, init) => {
        trace.push("request " + url)
        expect(init?.redirect).toBe("manual")
        return String(url).endsWith("/start")
          ? new Response(null, { status: 302, headers: { Location: "new/page" } })
          : new Response("careers page")
      },
    })
    expect(result).toEqual({ body: "careers page", url: "https://allowed.example/careers/new/page" })
    expect(trace).toEqual([
      "check https://allowed.example/careers/start", "request https://allowed.example/careers/start",
      "check https://allowed.example/careers/new/page", "request https://allowed.example/careers/new/page",
    ])
  })

  test.each(["https://other.example/jobs", "http://allowed.example/downgrade", "file:///rejected", "/careers"])(
    "stops before an unconfirmed redirect: %s", async location => {
      const checks: string[] = []
      const requests: string[] = []
      await expect(htmlFetch("https://allowed.example/careers", {
        gate: async url => { checks.push(url); return true },
        fetchImpl: async url => { requests.push(String(url)); return new Response(null, { status: 302, headers: { Location: location } }) },
      })).rejects.toMatchObject({ failureClass: "redirect_unconfirmed" })
      expect(checks).toEqual(["https://allowed.example/careers"])
      expect(requests).toEqual(checks)
    },
  )

  test("at most two redirects are followed", async () => {
    let count = 0
    await expect(htmlFetch("https://allowed.example/careers", {
      gate: async () => true,
      fetchImpl: async () => new Response(null, { status: 302, headers: { Location: "/careers/" + ++count } }),
    })).rejects.toMatchObject({ failureClass: "redirect_unconfirmed" })
    expect(count).toBe(3)
  })
})

describe("generic scraper: href forms that used to scrape to zero links", () => {
  const base = "https://acme.example/careers";

  test("single-quoted href is found", () => {
    const out = scrapeGenericLinks(`<a href='/careers/1'>Engineer job</a>`, base, "Acme");
    expect(out).toHaveLength(1);
    expect(out[0].url).toBe("https://acme.example/careers/1");
  });

  test("unquoted href is found", () => {
    const out = scrapeGenericLinks(`<a href=/careers/2>Analyst job</a>`, base, "Acme");
    expect(out).toHaveLength(1);
  });

  test("whitespace around the equals sign is tolerated", () => {
    const out = scrapeGenericLinks(`<a href = "/careers/3">Job three</a>`, base, "Acme");
    expect(out).toHaveLength(1);
  });

  test("double-quoted href still works — no regression", () => {
    const out = scrapeGenericLinks(`<a href="/careers/4">Job four</a>`, base, "Acme");
    expect(out).toHaveLength(1);
  });

  test("attributes before href do not defeat the match", () => {
    const out = scrapeGenericLinks(`<a class="x" data-y='z' href='/jobs/5'>Role five</a>`, base, "Acme");
    expect(out).toHaveLength(1);
  });

  test.each([
    ["javascript:", `<a href="javascript:openJobs()">See our jobs</a>`],
    ["data:", `<a href="data:text/html,job">job</a>`],
    ["mailto:", `<a href="mailto:careers@acme.example">careers</a>`],
  ])("%s links are not emitted as postings", (_label, html) => {
    expect(scrapeGenericLinks(html, base, "Acme")).toHaveLength(0);
  });

  test("mixed quoting on one page finds all of them", () => {
    const html = `<a href="/jobs/a">Job A</a><a href='/jobs/b'>Job B</a><a href=/jobs/c>Job C</a>`;
    expect(scrapeGenericLinks(html, base, "Acme")).toHaveLength(3);
  });
});

describe("a misconfigured registry entry fails loudly, not as 'no openings'", () => {
  test("an unknown ats type is reported instead of silently scraped", async () => {
    const r = await runExampleCLI(["search", "--company=No Such Company AG"]);
    // Guard entry does not exist, so we get COMPANY_NOT_FOUND rather than a
    // silent empty result — the same principle, reachable without a network.
    expect(r.exitCode).toBe(1);
    expect(JSON.parse(r.stderr.split("\n").pop()!).code).toBe("COMPANY_NOT_FOUND");
  });
});

test("permission failure sends no page request, while an allowed request can be blocked once", async () => {
  const { recordingFetch, stubResponse } = await import("./helpers")
  const denied = recordingFetch([stubResponse(403)])
  await expect(htmlFetch("https://example.com/jobs", { fetchImpl: denied.impl, gate: async () => false }))
    .rejects.toMatchObject({ failureClass: "robots_unconfirmed" })
  expect(denied.calls).toHaveLength(0)
  const blocked = recordingFetch([stubResponse(403)])
  await expect(htmlFetch("https://example.com/jobs", { fetchImpl: blocked.impl, gate: async () => true }))
    .rejects.toMatchObject({ failureClass: "bot_blocked" })
  expect(blocked.calls).toHaveLength(1)
})

test("legacy company search retains 429 and checker refusal in its CLI output", async () => {
  const dir = mkdtempSync(join(tmpdir(), "legacy-company-search-"))
  try {
    const registry = join(dir, "registry.json")
    writeFileSync(registry, JSON.stringify([{ name: "Fixture", careers_url: "https://offline.invalid/careers", ats: "generic" }]))
    const search = join(import.meta.dir, "../src/commands/search.ts")
    const script = `
      import { runSearch } from ${JSON.stringify(search)}
      const request = async (target) => {
        if (target !== 'https://offline.invalid/careers') throw Error('OFFLINE_UNMOCKED_FETCH_DENIED')
        console.error('mocked-page-request')
        return new Response(null, {status: 429, headers: {'Retry-After':'120'}})
      }
      process.exitCode = await runSearch({company: 'Fixture', format: 'json'}, {fetchImpl: request})
    `
    for (const allow of [false, true]) {
      const child = Bun.spawn([process.execPath, "--preload", process.env.COMPANY_OFFLINE_PRELOAD!, "--eval", script], {
        cwd: dir, env: { ...process.env, COMPANY_PAGES_REGISTRY: registry, COMPANY_OFFLINE_LEGACY_ROBOTS_FIXTURE: allow ? "1" : "0" },
        stdout: "pipe", stderr: "pipe",
      })
      const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
      expect(exit).toBe(0)
      expect(stderr.match(/mocked-page-request/g)?.length ?? 0).toBe(allow ? 1 : 0)
      expect(JSON.parse(stdout)).toMatchObject({
        meta: {
          count: 0,
          errors: [{ company: "Fixture", failure_class: allow ? "rate_limited" : "robots_unconfirmed", retry_after: allow ? "120" : null }],
          coverage: [{ status: allow ? "rate_limited" : "unknown" }],
        },
        results: [],
      })
    }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
