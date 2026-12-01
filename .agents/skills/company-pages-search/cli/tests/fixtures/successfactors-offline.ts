import { appendFileSync, readFileSync } from 'node:fs'

const fixtures = JSON.parse(readFileSync(process.env.COMPANY_OFFLINE_SUCCESSFACTORS_RESPONSES!, 'utf8'))
globalThis.fetch = async (input, init) => {
  const url = String(input)
  appendFileSync(process.env.COMPANY_OFFLINE_SUCCESSFACTORS_LOG!, url + '\n')
  if (!Object.hasOwn(fixtures, url)) throw Error('OFFLINE_UNMOCKED_FETCH_DENIED')
  if (init?.method !== 'GET' || init.redirect !== 'manual' || init.credentials !== 'omit' || !init.signal) throw Error('OFFLINE_UNSAFE_OPTIONS')
  return new Response(fixtures[url], { headers: { 'content-type': 'text/html' } })
}
