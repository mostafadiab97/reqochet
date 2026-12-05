// 1.0.4 (the owner): every start of the development tool logged a huge 404 with all response headers.
import { describe, expect, it } from 'vitest'
import { isPrivateDevFeed, shortError } from '../src/modules/updater'

describe('update check log (1.0.4)', () => {
  it('logs one short line: the first line of the message, never the headers', () => {
    const e = new Error('HttpError: 404 \n"method: GET url: https://github.com/x/y/releases.atom\\n\\nPlease double check"\nHeaders: {\n  "server": "github.com",\n  "date": "…"\n}')
    expect(shortError(e)).toBe('HttpError: 404 ')
    expect(shortError('x'.repeat(500))).toHaveLength(201)
    expect(shortError(undefined)).toBe('undefined')
  })
  it('the private development feed is recognised; the public one is not', () => {
    expect(isPrivateDevFeed('Claude_WorkSpace')).toBe(true)
    expect(isPrivateDevFeed('reqochet')).toBe(false)
  })
})
