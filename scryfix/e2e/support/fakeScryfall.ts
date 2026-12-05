// A tiny Scryfall: a fixed catalog, and the handful of endpoints src/lib/scryfall.ts calls.

export interface FakeCard {
  id: string
  oracle_id: string
  name: string
  lang: string
  set: string
  set_name: string
  collector_number: string
  released_at: string
  layout: string
  scryfall_uri: string
  prints_search_uri: string
  image_uris: Record<string, string>
}

function card(
  name: string,
  oracle: string,
  set: string,
  setName: string,
  number: string,
  lang: string,
  releasedAt: string,
): FakeCard {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const image = `https://cards.scryfall.io/normal/front/${set}-${number}-${lang}.jpg`
  return {
    id: `${set}-${number}-${lang}`,
    oracle_id: oracle,
    name,
    lang,
    set,
    set_name: setName,
    collector_number: number,
    released_at: releasedAt,
    layout: 'normal',
    scryfall_uri: `https://scryfall.com/card/${set}/${number}/${lang === 'en' ? '' : `${lang}/`}${slug}`,
    prints_search_uri: `https://api.scryfall.com/cards/search?order=released&q=oracleid%3A${oracle}&unique=prints`,
    image_uris: { small: image, normal: image, large: image, png: image, art_crop: image, border_crop: image },
  }
}

export const SELKIE = card('Cold-Eyed Selkie', 'oracle-selkie', 'afc', 'Forgotten Realms Commander', '183', 'en', '2021-07-23')
export const SELKIE_FR = card('Cold-Eyed Selkie', 'oracle-selkie', 'afc', 'Forgotten Realms Commander', '183', 'fr', '2021-07-23')
export const SELKIE_EVE = card('Cold-Eyed Selkie', 'oracle-selkie', 'eve', 'Eventide', '149', 'en', '2008-07-25')
export const AJANI = card('Ajani, the Greathearted', 'oracle-ajani', 'war', 'War of the Spark', '184', 'en', '2019-05-03')

const CATALOG = [SELKIE, SELKIE_FR, SELKIE_EVE, AJANI]
const SETS: Record<string, { code: string; name: string; set_type: string }> = {
  afc: { code: 'afc', name: 'Forgotten Realms Commander', set_type: 'commander' },
  war: { code: 'war', name: 'War of the Spark', set_type: 'expansion' },
  woe: { code: 'woe', name: 'Wilds of Eldraine', set_type: 'expansion' },
}

export interface FakeResponse {
  status: number
  body: unknown
}

const list = (data: FakeCard[]): FakeResponse => ({
  status: 200,
  body: { object: 'list', total_cards: data.length, has_more: false, data },
})
const notFound = (details: string): FakeResponse => ({
  status: 404,
  body: { object: 'error', code: 'not_found', status: 404, details },
})

function search(query: string): FakeResponse {
  const oracle = /oracleid:(\S+)/.exec(query)?.[1]
  if (oracle) return list(CATALOG.filter((c) => c.oracle_id === oracle && c.lang === 'en'))

  const set = /\bset:(\S+)/.exec(query)?.[1]
  const number = /\bcn:"([^"]*)"/.exec(query)?.[1]
  if (set && number !== undefined) {
    const found = CATALOG.filter((c) => c.set === set && c.collector_number === number)
    return found.length > 0 ? list(found) : notFound('No cards found matching that query.')
  }

  // A name search: one printing per card, like Scryfall's default `unique=cards`.
  const text = query.replace(/\blang:\S+/g, '').trim().toLowerCase()
  const byCard = new Map<string, FakeCard>()
  for (const c of CATALOG) {
    if (c.lang === 'en' && c.name.toLowerCase().includes(text) && !byCard.has(c.oracle_id)) byCard.set(c.oracle_id, c)
  }
  return byCard.size > 0 ? list([...byCard.values()]) : notFound('No cards found matching that query.')
}

export function fakeScryfall(url: URL): FakeResponse {
  const path = url.pathname
  if (path === '/cards/search') return search(url.searchParams.get('q') ?? '')

  const cardMatch = /^\/cards\/([a-z0-9]+)\/([^/]+)(?:\/([a-z]+))?$/.exec(path)
  if (cardMatch) {
    const [, set, number, lang = 'en'] = cardMatch
    const found = CATALOG.find(
      (c) => c.set === set && c.collector_number === decodeURIComponent(number) && c.lang === lang,
    )
    return found ? { status: 200, body: found } : notFound('No card found with the given set code and collector number.')
  }

  const setMatch = /^\/sets\/([a-z0-9]+)$/.exec(path)
  if (setMatch) {
    const found = SETS[setMatch[1]]
    return found ? { status: 200, body: { object: 'set', ...found } } : notFound('No Magic set found for the given code.')
  }

  return notFound(`fakeScryfall has no route for ${path}`)
}
