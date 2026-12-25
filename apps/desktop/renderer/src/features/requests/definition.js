export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

export const METHOD_COLORS = {
  GET: 'text-success',
  POST: 'text-warning',
  PUT: 'text-info',
  PATCH: 'text-violet',
  DELETE: 'text-destructive',
  HEAD: 'text-muted-foreground',
  OPTIONS: 'text-muted-foreground',
};

/** For places where the full method does not fit. */
export const SHORT_METHODS = { DELETE: 'DEL', OPTIONS: 'OPT' };

/** OAuth 2.0 settings with nothing filled in. */
export const BLANK_OAUTH2 = { grant: 'CLIENT_CREDENTIALS', tokenUrl: '', clientId: '', clientSecret: '', scope: '', clientIn: 'HEADER' };

/** A request with nothing filled in, in the shape the backend returns. */
export const BLANK_DEFINITION = {
  method: 'GET',
  url: '',
  params: [],
  headers: [],
  auth: { type: 'NONE', token: '', username: '', password: '', keyName: '', keyValue: '', keyIn: 'HEADER', oauth2: BLANK_OAUTH2 },
  body: { type: 'NONE', text: '', fields: [], variables: '' },
  checks: [],
  options: { followRedirects: false, timeoutSeconds: null, keepCookies: false },
};

/** Whether anything was entered. The method alone does not count. */
export function hasContent({ url, params, headers, auth, body }) {
  const filled = (rows) => rows.some(({ name, value }) => name.trim() || value.trim());
  const credentials = [auth.token, auth.username, auth.password, auth.keyName, auth.keyValue, auth.oauth2?.tokenUrl, auth.oauth2?.clientId];
  return Boolean(
    url.trim() || body.text.trim() || credentials.some(Boolean) || filled(params) || filled(headers) || filled(body.fields),
  );
}

/** The Content-Type the backend sends for each body type when the request does not set one. */
export const AUTO_CONTENT_TYPES = {
  JSON: 'application/json',
  TEXT: 'text/plain; charset=utf-8',
  FORM_URLENCODED: 'application/x-www-form-urlencoded',
  MULTIPART: 'multipart/form-data',
  GRAPHQL: 'application/json',
};

/** A short name for a request nobody has named yet, such as "orders" for https://x.test/v1/orders?a=1. */
export function suggestName({ url }) {
  const [address] = url.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[?#]/);
  const parts = address.split('/').filter(Boolean);
  return (parts.at(-1) ?? '').replace(/^\{\{|\}\}$/g, '').slice(0, 120);
}
