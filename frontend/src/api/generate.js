import client from './client'

export async function generateXml(config, signal) {
  const { data } = await client.post('/generate', config, { signal })
  return data
}
