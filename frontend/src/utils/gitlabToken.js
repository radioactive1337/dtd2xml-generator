export function gitlabTokenLink(origin, now = new Date()) {
  const expiry = new Date(now)
  expiry.setUTCDate(expiry.getUTCDate() + 365)
  const date = expiry.toISOString().slice(0, 10)
  const params = new URLSearchParams({
    name: 'xml-generator',
    scopes: 'api',
    description: 'Token for XML generator',
    expires_at: date,
  })
  const href = origin ? `${origin}/-/user_settings/personal_access_tokens?${params}` : ''
  return { href, date }
}
