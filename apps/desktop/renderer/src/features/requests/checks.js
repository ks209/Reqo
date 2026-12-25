/** What a check reads, and how it compares. Shared by request checks and workflow steps. */
export const SOURCES = { BODY: 'Body', HEADER: 'Header', STATUS: 'Status', TIME: 'Time (ms)' };

export const OPERATORS = {
  EQUALS: 'equals',
  NOT_EQUALS: 'does not equal',
  CONTAINS: 'contains',
  NOT_CONTAINS: 'does not contain',
  GREATER_THAN: 'is more than',
  LESS_THAN: 'is less than',
  EXISTS: 'exists',
  NOT_EXISTS: 'does not exist',
  MATCHES: 'matches (regex)',
  IS_TYPE: 'is of type',
  LENGTH_EQUALS: 'has length',
  LENGTH_GREATER_THAN: 'is longer than',
  LENGTH_LESS_THAN: 'is shorter than',
  MATCHES_SCHEMA: 'matches schema',
};

/** Whether the comparison takes an expected value. */
export const takesExpected = (operator) => operator !== 'EXISTS' && operator !== 'NOT_EXISTS';

export const JSON_TYPES = ['string', 'number', 'integer', 'boolean', 'object', 'array', 'null'];

/** What to write in the expected value, by comparison. */
export const EXPECTED_HINTS = {
  MATCHES: '^ord_[0-9]+$',
  LENGTH_EQUALS: 'Characters, items or fields',
  LENGTH_GREATER_THAN: 'Characters, items or fields',
  LENGTH_LESS_THAN: 'Characters, items or fields',
  MATCHES_SCHEMA: '{"type": "object", "required": ["id"]}',
};

/** The check a new row starts as: the status is 200. */
export const NEW_CHECK = { source: 'STATUS', path: '', operator: 'EQUALS', expected: '200' };

export const DEFAULT_OPTIONS = { followRedirects: false, timeoutSeconds: null, keepCookies: false };

export const MAX_TIMEOUT_SECONDS = 300;

/** Whether a request is sent other than by default. */
export const hasOptions = (options) => Boolean(options?.followRedirects || options?.timeoutSeconds || options?.keepCookies);
