import { CircleCheck, Clock, FlaskConical, GitBranch, PenLine, Send, Variable } from 'lucide-react';

/** The kinds of steps, as the backend's NodeConfig defines them. `config` is what a new one starts with. */
export const STEP_TYPES = {
  HTTP_REQUEST: {
    label: 'Request',
    description: 'Sends a saved request',
    icon: Send,
    color: 'text-primary',
    config: { requestId: '' },
  },
  EXTRACT_VARIABLE: {
    label: 'Extract',
    description: 'Keeps part of a response as a variable',
    icon: Variable,
    color: 'text-violet',
    config: { from: '', variables: [{ name: '', source: 'BODY', path: '$.' }] },
  },
  ASSERTION: {
    label: 'Check',
    description: 'Fails unless a response is as expected',
    icon: CircleCheck,
    color: 'text-success',
    config: { from: '', checks: [{ source: 'STATUS', path: '', operator: 'EQUALS', expected: '200' }] },
  },
  CONDITION: {
    label: 'Condition',
    description: 'Continues one way or the other',
    icon: GitBranch,
    color: 'text-warning',
    config: { left: '', operator: 'EQUALS', right: '' },
  },
  DELAY: {
    label: 'Wait',
    description: 'Pauses before the next step',
    icon: Clock,
    color: 'text-muted-foreground',
    config: { milliseconds: 1000 },
  },
  TRANSFORM: {
    label: 'Set variables',
    description: 'Builds variables from text and other variables',
    icon: PenLine,
    color: 'text-violet',
    config: { variables: [{ name: '', value: '' }] },
  },
  MOCK_REQUEST: {
    label: 'Mock response',
    description: 'Gives a fixed response, without the network',
    icon: FlaskConical,
    color: 'text-info',
    config: { status: 200, body: '{}', milliseconds: 0 },
  },
};

import { OPERATORS, SOURCES, takesExpected } from '@/features/requests/checks';

export { OPERATORS, SOURCES };

export const givesResponse = (type) => type === 'HTTP_REQUEST' || type === 'MOCK_REQUEST';

/** What a step is called. A request without a name of its own goes by the name of what it sends. */
export function stepTitle({ name, config }, requests) {
  return name || (config.type === 'HTTP_REQUEST' && requests.get(config.requestId)?.name) || STEP_TYPES[config.type].label;
}

/** One line on what a step does, or an empty string while there is nothing to say. */
export function stepSummary(config, requests) {
  switch (config.type) {
    case 'HTTP_REQUEST':
      return requests.get(config.requestId)?.method ?? '';
    case 'EXTRACT_VARIABLE':
    case 'TRANSFORM':
      return config.variables.map(({ name }) => name).filter(Boolean).join(', ');
    case 'ASSERTION':
      return config.checks
        .map(({ source, path, operator, expected }) => `${subject(source, path)} ${comparison(operator, expected)}`)
        .join(', ');
    case 'CONDITION':
      return config.left && `${config.left} ${comparison(config.operator, config.right)}`;
    case 'DELAY':
      return `${config.milliseconds} ms`;
    case 'MOCK_REQUEST':
      return `${config.status}${config.milliseconds > 0 ? ` after ${config.milliseconds} ms` : ''}`;
    default:
      return '';
  }
}

const subject = (source, path) => (source === 'BODY' || source === 'HEADER' ? path || SOURCES[source] : SOURCES[source]);
const comparison = (operator, value) =>
  !takesExpected(operator) ? OPERATORS[operator] : operator === 'MATCHES_SCHEMA' ? OPERATORS[operator] : `${OPERATORS[operator]} ${value}`;
