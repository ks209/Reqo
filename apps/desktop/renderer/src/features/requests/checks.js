/** What a check reads, and how it compares. Shared by request checks and workflow steps. */
export const SOURCES = { BODY: 'Body', HEADER: 'Header', STATUS: 'Status', TIME: 'Time (ms)' };

export const OPERATORS = {
  EQUALS: 'equals',
  NOT_EQUALS: 'does not equal',
  CONTAINS: 'contains',
  GREATER_THAN: 'is more than',
  LESS_THAN: 'is less than',
  EXISTS: 'exists',
};

/** The check a new row starts as: the status is 200. */
export const NEW_CHECK = { source: 'STATUS', path: '', operator: 'EQUALS', expected: '200' };

export const DEFAULT_OPTIONS = { followRedirects: false, timeoutSeconds: null, keepCookies: false };

export const MAX_TIMEOUT_SECONDS = 300;

/** Whether a request is sent other than by default. */
export const hasOptions = (options) => Boolean(options?.followRedirects || options?.timeoutSeconds || options?.keepCookies);
