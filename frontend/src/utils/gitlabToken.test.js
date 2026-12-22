import { expect, it } from 'vitest'
import { gitlabTokenLink } from './gitlabToken'

it('prefills the standard GitLab maximum of 365 days even across leap day', () => {
  const link = gitlabTokenLink('https://git.example.org:8443', new Date('2027-12-22T23:59:00Z'))
  const url = new URL(link.href)
  expect(url.origin).toBe('https://git.example.org:8443')
  expect(url.pathname).toBe('/-/user_settings/personal_access_tokens')
  expect(link.date).toBe('2028-12-21')
  expect(Object.fromEntries(url.searchParams)).toEqual({
    name: 'xml-generator', description: 'Token for XML generator', scopes: 'api', expires_at: link.date,
  })
  expect(gitlabTokenLink('').href).toBe('')
})
