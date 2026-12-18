import client from './client'

export async function analyzeStructure(xmlText, signal) {
  const { data } = await client.post('/xml-compare/structure', {
    xml_text: xmlText,
  }, { signal })
  return data
}

export async function explainStructure({
  rootElement,
  uniquePaths,
  closest,
  closestPaths,
  snippets,
  dtdDocs,
  llmAlias,
}, signal) {
  const payload = {
    root_element: rootElement || '',
    unique_paths: uniquePaths || [],
    closest: closest || null,
    closest_paths: closestPaths || [],
    snippets: snippets || [],
    dtd_docs: dtdDocs || {},
  }
  if (llmAlias) {
    payload.llm_alias = llmAlias
  }
  const { data } = await client.post('/xml-compare/explain', payload, { signal })
  return data
}
