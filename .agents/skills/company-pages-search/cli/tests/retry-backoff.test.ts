import { describe, expect, test } from "bun:test"
import { htmlFetch, jsonFetch, UA } from "../src/helpers"
import { recordingFetch, stubResponse } from "./helpers"

for (const read of [htmlFetch, jsonFetch]) {
  describe(read.name, () => {
    test.each<[number, string]>([[401, "bot_blocked"], [403, "bot_blocked"], [429, "rate_limited"], [503, "server_error"]])(
      "stops after one HTTP %s, preserving its failure class", async (status, failureClass) => {
        const response = new Response(null, { status, headers: { "Retry-After": "120" } })
        const { impl, calls } = recordingFetch([response])
        await expect(read("https://acme.example/careers", { fetchImpl: impl, gate: async () => true }))
          .rejects.toMatchObject({ failureClass, retryAfter: status === 429 ? "120" : null })
        expect(calls).toHaveLength(1)
        expect(calls[0].headers["User-Agent"]).toBe(UA)
      },
    )
  })
}

test("structured callers can distinguish an absent board from a successful JSON response", async () => {
  const { impl, calls } = recordingFetch([stubResponse(404)])
  expect(await jsonFetch("https://api.example/jobs", { fetchImpl: impl, gate: async () => true })).toBeNull()
  expect(calls).toHaveLength(1)
})

test("a missing careers page is reported rather than returned as an empty list", async () => {
  const { impl, calls } = recordingFetch([stubResponse(404)])
  await expect(htmlFetch("https://acme.example/careers", { fetchImpl: impl, gate: async () => true }))
    .rejects.toMatchObject({ failureClass: "url_not_found" })
  expect(calls).toHaveLength(1)
})
