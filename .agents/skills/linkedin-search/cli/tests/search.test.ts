import { afterEach, describe, expect, test } from "bun:test";
import { runSearch } from "../src/commands/search";
import { runDetail } from "../src/commands/detail";

const originalFetch = globalThis.fetch;
const originalStdoutWrite = process.stdout.write;
const originalStderrWrite = process.stderr.write;

function searchCard(id: string, title: string): string {
  return `<li>
    <div data-entity-urn="urn:li:jobPosting:${id}">
      <a class="base-card__full-link" href="https://www.linkedin.com/jobs/view/${id}"></a>
      <h3 class="base-search-card__title">${title}</h3>
    </div>
  </li>`;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  process.stdout.write = originalStdoutWrite;
  process.stderr.write = originalStderrWrite;
});

describe("bounded detail", () => {
  const page = (canonicalId?: string) => `
    <head>${canonicalId ? `<link href="https://www.linkedin.com/jobs/view/scientist-${canonicalId}/" rel="canonical">` : ""}</head>
    <h1 class="topcard__title">Lab Scientist</h1>
    <div class="show-more-less-html__markup">Develop assays and validate results.</div>`;

  test("preserves a platform description with explicit or unconfirmed identity", async () => {
    const conflicting = page("123456").replace("</head>",
      '<meta content="https://www.linkedin.com/jobs/view/654321" property="og:url"></head>');
    for (const [body, detailIdentity] of [
      [page("123456"), "verified"], [page(), "unconfirmed"], [conflicting, "unconfirmed"],
    ] as const) {
      let stdout = "";
      process.stdout.write = ((chunk: string) => { stdout += chunk; return true; }) as typeof process.stdout.write;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(String(input)).toEndWith("/jobPosting/123456");
        expect(init?.redirect).toBe("manual");
        return new Response(body);
      }) as typeof fetch;
      expect(await runDetail({ id: "123456", format: "json", singleRequest: true })).toBe(0);
      expect(JSON.parse(stdout)).toMatchObject({
        id: "123456", description: "Develop assays and validate results.", detail_identity: detailIdentity,
      });
    }
  });

  test("one attempt stops on refusal, rate limit, redirect, unknown page or wrong ID", async () => {
    for (const [status, body, code] of [
      [403, "", "DETAIL_FAILED"], [429, "", "DETAIL_FAILED"], [302, "", "DETAIL_FAILED"],
      [200, "<html>Sign in</html>", "DETAIL_UNCONFIRMED"],
      [200, page("987654"), "DETAIL_IDENTITY_MISMATCH"],
    ] as const) {
      let requests = 0;
      let stderr = "";
      process.stderr.write = ((chunk: string) => { stderr += chunk; return true; }) as typeof process.stderr.write;
      globalThis.fetch = (async () => {
        requests++;
        return new Response(body, { status, headers: status === 429 ? { "Retry-After": "45" } : {} });
      }) as typeof fetch;
      expect(await runDetail({ id: "123456", format: "json", singleRequest: true })).toBe(1);
      expect(requests).toBe(1);
      expect(JSON.parse(stderr).code).toBe(code);
      if (status === 429) expect(stderr).toContain("Retry-After: 45");
    }
  });
});

describe("runSearch", () => {
  test("single-request keeps first-page results partial and dates unknown", async () => {
    let stdout = "";
    process.stdout.write = ((chunk: string) => { stdout += chunk; return true; }) as typeof process.stdout.write;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(new URL(String(input)).searchParams.get("location")).toBe("Finland");
      expect(init?.redirect).toBe("manual");
      return new Response(searchCard("123456", "Scientist"));
    }) as typeof fetch;
    expect(await runSearch({ location: "Finland", query: "protein", jobage: 14, page: 1, format: "json", singleRequest: true })).toBe(0);
    const data = JSON.parse(stdout);
    expect(data.meta.coverage[0].status).toBe("partial");
    expect(data.results[0]).toMatchObject({ id: "123456", date: null });
  });

  test("single-request stops on denial, rate limit, redirect, or unknown HTML", async () => {
    for (const status of [403, 429, 302, 200]) {
      let requests = 0;
      let stderr = "";
      process.stderr.write = ((chunk: string) => { stderr += chunk; return true; }) as typeof process.stderr.write;
      globalThis.fetch = (async () => {
        requests++;
        return new Response("<html>Sign in</html>", {
          status,
          headers: status === 429 ? { "Retry-After": "60" } : {},
        });
      }) as typeof fetch;
      expect(await runSearch({ location: "Finland", jobage: 14, page: 1, format: "json", singleRequest: true })).toBe(1);
      expect(requests).toBe(1);
      if (status === 429) expect(stderr).toContain("Retry-After: 60");
      if (status === 200) expect(JSON.parse(stderr).code).toBe("LIST_UNCONFIRMED");
    }
  });

  test("--limit 0 emits zero results", async () => {
    globalThis.fetch = (async () => new Response(searchCard("123456", "Engineer"))) as typeof fetch;

    let stdout = "";
    process.stdout.write = ((chunk: string | Uint8Array) => {
      stdout += chunk.toString();
      return true;
    }) as typeof process.stdout.write;

    const code = await runSearch({
      location: "Copenhagen, Denmark",
      jobage: 9999,
      page: 1,
      limit: 0,
      format: "json",
    });

    expect(code).toBe(0);
    expect(JSON.parse(stdout).results).toHaveLength(0);
  });

  test("--jobage-minutes 30 constructs f_TPR=r1800 in the request URL", async () => {
    let capturedUrl = "";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      capturedUrl = typeof input === "string" ? input : input.toString();
      return new Response("");
    }) as typeof fetch;

    const code = await runSearch({
      location: "Remote",
      jobage: 9999,
      jobageMinutes: 30,
      page: 1,
      format: "json",
    });

    expect(code).toBe(0);
    expect(capturedUrl).toContain("f_TPR=r1800");
  });
});
