import client from './client'

export async function validateXml(schemaId, xmlText, signal) {
  const { data } = await client.post('/validate', {
    schema_id: schemaId,
    xml_text: xmlText,
  }, { signal })
  return data
}
