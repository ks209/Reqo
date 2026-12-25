/** The JSON of a GraphQL request, as the backend writes it. Variables that are not a JSON object are left out. */
export function graphqlBody(query, variables) {
  let parsed = null;
  try {
    parsed = variables.trim() ? JSON.parse(variables) : null;
  } catch {
    parsed = null;
  }
  const isObject = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
  return JSON.stringify(isObject ? { query, variables: parsed } : { query });
}
