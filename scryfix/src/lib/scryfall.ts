// Minimal Scryfall API client: rate-limited fetch + URL parsing + search/lookup helpers.
// https://scryfall.com/docs/api

import { SCRYFALL_LANGUAGES } from '../data/scryfallLanguages'

export interface ScryfallCard {
  id: string
  name: string
  lang: string
  set: string
  set_name: string
  collector_number: string
  released_at: string
  layout: string
  scryfall_uri: string
  prints_search_uri: string
  image_uris?: ScryfallImageUris
  card_faces?: Array<{ image_uris?: ScryfallImageUris; name: string }>
}

export interface ScryfallImageUris {
  small: string
  normal: string
  large: string
  png: string
  art_crop: string
  border_crop: string
}

export interface ScryfallList<T> {
  object: 'list'
  total_cards?: number
  has_more: boolean
  next_page?: string
  data: T[]
}

export interface ScryfallErrorBody {
  object: 'error'
  code: string
  status: number
  details: string
}

export class ScryfallApiError extends Error {
  code: string
  status: number

  constructor(body: ScryfallErrorBody) {
    super(body.details)
    this.code = body.code
    this.status = body.status
  }
}

const API_BASE = 'https://api.scryfall.com'

// Hard rate limits per https://scryfall.com/docs/api/rate-limits (full breakdown, CORS/CSP notes,
// and the not-yet-needed /cards/manifest bucket: doc/scryfall-integration.md):
// /cards/search, /cards/named, /cards/random, /cards/collection -> 2/sec (500ms)
// everything else -> 10/sec (100ms)
type Bucket = 'throttled' | 'default'

const BUCKET_INTERVAL_MS: Record<Bucket, number> = {
  throttled: 500,
  default: 100,
}

const lastCallAt: Record<Bucket, number> = { throttled: 0, default: 0 }
const queue: Record<Bucket, Promise<void>> = {
  throttled: Promise.resolve(),
  default: Promise.resolve(),
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function throttle(bucket: Bucket): Promise<void> {
  const next = queue[bucket].then(async () => {
    const wait = lastCallAt[bucket] + BUCKET_INTERVAL_MS[bucket] - Date.now()
    if (wait > 0) await sleep(wait)
    lastCallAt[bucket] = Date.now()
  })
  queue[bucket] = next
  return next
}

// How long to wait before the single retry of a 429. `Retry-After` is honoured when the browser
// lets us read it (it isn't a CORS-safelisted header, so it's often null) and it's short; a long
// one means Scryfall has locked this client out, and retrying into that only extends it.
const RATE_LIMIT_DEFAULT_WAIT_MS = 1000
const RATE_LIMIT_MAX_WAIT_MS = 5000

function retryAfterMs(response: Response): number | null {
  const header = response.headers?.get('Retry-After')
  if (!header) return RATE_LIMIT_DEFAULT_WAIT_MS
  const seconds = Number(header)
  if (!Number.isFinite(seconds) || seconds < 0) return RATE_LIMIT_DEFAULT_WAIT_MS
  return seconds * 1000 <= RATE_LIMIT_MAX_WAIT_MS ? seconds * 1000 : null
}

function httpError(status: number): ScryfallApiError {
  const details =
    status === 429
      ? 'Scryfall is receiving too many requests right now — wait a minute and try again.'
      : status >= 500
        ? `Scryfall is having trouble right now (HTTP ${status}) — try again in a moment.`
        : `Scryfall answered with an unexpected error (HTTP ${status}).`
  return new ScryfallApiError({ object: 'error', code: 'http_error', status, details })
}

async function scryfallFetchUrl<T>(url: string, bucket: Bucket, isRetry = false): Promise<T> {
  await throttle(bucket)
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
  })

  if (response.status === 429 && !isRetry) {
    const wait = retryAfterMs(response)
    if (wait !== null) {
      await sleep(wait)
      return scryfallFetchUrl<T>(url, bucket, true)
    }
  }

  // A 429 or a 5xx is often served as HTML by the edge, not as Scryfall's JSON error object.
  let body: unknown
  try {
    body = await response.json()
  } catch {
    if (!response.ok) throw httpError(response.status)
    throw new ScryfallApiError({
      object: 'error',
      code: 'bad_response',
      status: response.status,
      details: 'Scryfall sent an answer that could not be read. Please try again.',
    })
  }

  const isErrorBody = typeof body === 'object' && body !== null && (body as { object?: unknown }).object === 'error'
  if (isErrorBody && typeof (body as ScryfallErrorBody).details === 'string') {
    throw new ScryfallApiError(body as ScryfallErrorBody)
  }
  if (!response.ok || isErrorBody) throw httpError(response.status)
  return body as T
}

function scryfallFetch<T>(path: string, bucket: Bucket): Promise<T> {
  return scryfallFetchUrl<T>(`${API_BASE}${path}`, bucket)
}

export interface ParsedScryfallUrl {
  set: string
  number: string
  lang?: string
}

// Canonical shape is /card/{set}/{number}(/{lang})?(/{slug})?(?query|#fragment)? — but Scryfall
// omits the lang segment entirely for English printings, so a bare slug can immediately follow
// the number (e.g. /card/woe/287/decadent-dragon-expensive-taste has no lang segment at all).
// The only reliable way to tell a lang segment from a slug is to check it against the real list
// of language codes, not just "2-3 lowercase letters" (a slug can coincidentally be that short).
const SCRYFALL_CARD_URL_RE = /^https?:\/\/(?:www\.)?scryfall\.com\/card\/([a-z0-9]+)\/([^/?#]+)(\/[^?#]*)?(?:[?#].*)?$/i
const SCRYFALL_LANGUAGE_CODES = new Set(SCRYFALL_LANGUAGES.map((lang) => lang.code))

export function parseScryfallUrl(input: string): ParsedScryfallUrl | null {
  const match = SCRYFALL_CARD_URL_RE.exec(input.trim())
  if (!match) return null
  const [, set, number, rest] = match
  const firstSegment = rest?.split('/').filter(Boolean)[0]
  const lang = firstSegment && SCRYFALL_LANGUAGE_CODES.has(firstSegment.toLowerCase())
    ? firstSegment.toLowerCase()
    : undefined
  let decodedNumber: string
  try {
    decodedNumber = decodeURIComponent(number)
  } catch {
    // A stray `%` that isn't a valid escape — not a URL we can look up.
    return null
  }
  return {
    set: set.toLowerCase(),
    number: decodedNumber,
    lang,
  }
}

export function getCardByUrl(url: string): Promise<ScryfallCard> {
  const parsed = parseScryfallUrl(url)
  if (!parsed) throw new Error('Not a recognized Scryfall card URL.')
  return getCardBySetNumberLang(parsed.set, parsed.number, parsed.lang)
}

export function getCardBySetNumberLang(
  set: string,
  number: string,
  lang?: string,
): Promise<ScryfallCard> {
  const path = lang
    ? `/cards/${set}/${number}/${lang}`
    : `/cards/${set}/${number}`
  return scryfallFetch<ScryfallCard>(path, 'default')
}

// First page only (up to 175 cards), on purpose: this feeds a pick-one list, and nobody scrolls
// past that — the caller compares `data.length` with `total_cards` to say "refine your search".
export function searchCards(query: string): Promise<ScryfallList<ScryfallCard>> {
  // Scryfall's default search only matches English names; without `lang:`, a foreign printed
  // name (e.g. "Ange de miséricorde") returns no results at all. Opt in to all languages unless
  // the caller already specified one.
  const effectiveQuery = /\blang:/i.test(query) ? query : `${query} lang:any`
  return scryfallFetch<ScryfallList<ScryfallCard>>(
    `/cards/search?q=${encodeURIComponent(effectiveQuery)}`,
    'throttled',
  )
}

export function cardImageUris(card: ScryfallCard): ScryfallImageUris | undefined {
  return card.image_uris ?? card.card_faces?.[0]?.image_uris
}

// Scryfall lists come 175 cards to a page. Following `next_page` goes through the same throttle
// queue as any other call, so a long list is simply slow (2 pages a second), never over the limit.
// The cap bounds how long that can take; `truncated` says the cap was hit before the list ended.
const MAX_LIST_PAGES = 10

async function scryfallFetchAllPages<T>(
  firstUrl: string,
  bucket: Bucket,
): Promise<{ data: T[]; truncated: boolean }> {
  const data: T[] = []
  let url: string | undefined = firstUrl
  for (let page = 0; url && page < MAX_LIST_PAGES; page++) {
    const result: ScryfallList<T> = await scryfallFetchUrl<ScryfallList<T>>(url, bucket)
    data.push(...result.data)
    // Only ever follow a link back to the API itself — the URL comes out of a response body.
    url = result.has_more && result.next_page?.startsWith(`${API_BASE}/`) ? result.next_page : undefined
  }
  return { data, truncated: url !== undefined }
}

// A name search collapses to one printing per card by default (Scryfall's `unique=cards` behavior),
// so a card's other set versions have to be fetched separately via its own prints_search_uri.
// Every page is fetched before sorting: a basic land has several hundred printings, and sorting
// only the first page would put "newest first" in the wrong order.
export async function getCardPrints(card: ScryfallCard): Promise<ScryfallCard[]> {
  const { data } = await scryfallFetchAllPages<ScryfallCard>(card.prints_search_uri, 'throttled')
  return data.sort((a, b) => b.released_at.localeCompare(a.released_at))
}

// All language printings of one specific set + collector number (e.g. every translation of "10e #2").
export async function getCardLanguages(card: ScryfallCard): Promise<ScryfallCard[]> {
  // Quoted: an unquoted `cn:2★` (or one with a space) matches nothing at all. A `"` can't be escaped
  // inside a quoted term, so it is dropped — the exact-match filter below still pins the result.
  const query = `set:${card.set} cn:"${card.collector_number.replaceAll('"', '')}" lang:any`
  const result = await scryfallFetch<ScryfallList<ScryfallCard>>(
    `/cards/search?q=${encodeURIComponent(query)}&unique=prints`,
    'throttled',
  )
  // Belt and braces — an unquoted `cn:2` used to return the foil `2★` variant too.
  const exact = result.data.filter((printing) => printing.collector_number === card.collector_number)
  const byLang = new Map<string, ScryfallCard>()
  for (const printing of exact.length > 0 ? exact : result.data) {
    if (!byLang.has(printing.lang)) byLang.set(printing.lang, printing)
  }
  // Guarantee the card we were asked about is always a selectable option, even if the search
  // response happened to surface a different (but equivalent) object for its language.
  byLang.set(card.lang, card)
  return [...byLang.values()].sort((a, b) => a.lang.localeCompare(b.lang))
}

export interface ScryfallSet {
  code: string
  name: string
  set_type: string
  released_at?: string
}

// Confirms a set code exists on Scryfall (used by the unlisted_printing wizard — the set may exist
// even when the exact printing doesn't). Throws ScryfallApiError (404) for an unknown code.
export function getSet(code: string): Promise<ScryfallSet> {
  return scryfallFetch<ScryfallSet>(`/sets/${encodeURIComponent(code.trim().toLowerCase())}`, 'default')
}
