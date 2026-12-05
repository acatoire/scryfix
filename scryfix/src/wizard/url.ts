// The one check a pasted link goes through before it can enter a report. `<input type="url">` only
// validates inside a submitted <form>, which the wizard steps aren't — so nothing else stops
// "see the forum" from being stored as a URL. Mirrors the `^https?://` pattern in
// schema/report.schema.json: what this accepts, the schema accepts.
export function parseHttpUrl(input: string): string | null {
  const text = input.trim()
  if (!/^https?:\/\/\S+$/i.test(text)) return null
  try {
    const url = new URL(text)
    return url.hostname.includes('.') || url.hostname === 'localhost' ? text : null
  } catch {
    return null
  }
}

export const INVALID_URL_MESSAGE = 'Enter a full link, starting with https:// or http://.'
