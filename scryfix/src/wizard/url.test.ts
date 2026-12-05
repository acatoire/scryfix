import { describe, expect, it } from 'vitest'
import { parseHttpUrl } from './url'

describe('parseHttpUrl', () => {
  it('accepts http and https links, trimmed', () => {
    expect(parseHttpUrl('  https://gatherer.wizards.com/card/123 ')).toBe('https://gatherer.wizards.com/card/123')
    expect(parseHttpUrl('http://example.com')).toBe('http://example.com')
  })

  it('rejects text, bare hosts and other schemes', () => {
    expect(parseHttpUrl('not a url')).toBeNull()
    expect(parseHttpUrl('example.com/page')).toBeNull()
    expect(parseHttpUrl('javascript:alert(1)')).toBeNull()
    expect(parseHttpUrl('ftp://example.com/file.png')).toBeNull()
    expect(parseHttpUrl('https://')).toBeNull()
    expect(parseHttpUrl('https://nodots')).toBeNull()
    expect(parseHttpUrl('https://example.com/a page')).toBeNull()
    expect(parseHttpUrl('')).toBeNull()
  })
})
