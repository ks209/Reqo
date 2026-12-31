import { z } from 'zod';

const MAX_TEXT = 60_000;
const id = (what) => z.string().uuid().describe(`The ${what}'s id.`);
const optionalId = (what) => id(what).optional();

const keyValue = z.object({ name: z.string(), value: z.string(), enabled: z.boolean().default(true) });
const formField = keyValue.extend({
  file: z.boolean().optional().describe('A file to upload, for MULTIPART. Only files the user picked in Reqo can be sent.'),
});

const definition = z
  .object({
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']),
    url: z.string().describe('May use {{variables}} of the environment, such as {{baseUrl}}/users.'),
    params: z.array(keyValue).default([]),
    headers: z.array(keyValue).default([]),
    body: z
      .object({
        type: z.enum(['NONE', 'JSON', 'TEXT', 'FORM_URLENCODED', 'MULTIPART', 'GRAPHQL']),
        text: z.string().default('').describe('The body, or the query for GRAPHQL.'),
        fields: z.array(formField).default([]),
        variables: z.string().default('').describe('For GRAPHQL: the variables as a JSON object.'),
      })
      .default({ type: 'NONE', text: '', fields: [], variables: '' }),
    auth: z
      .object({
        type: z.enum(['NONE', 'BEARER', 'BASIC', 'API_KEY', 'OAUTH2']),
        token: z.string().nullish(),
        username: z.string().nullish(),
        password: z.string().nullish(),
        keyName: z.string().nullish(),
        keyValue: z.string().nullish(),
        keyIn: z.enum(['HEADER', 'QUERY']).nullish(),
        oauth2: z
          .object({
            grant: z.enum(['CLIENT_CREDENTIALS', 'PASSWORD']).default('CLIENT_CREDENTIALS'),
            tokenUrl: z.string().default(''),
            clientId: z.string().default(''),
            clientSecret: z.string().nullish(),
            scope: z.string().default(''),
            clientIn: z.enum(['HEADER', 'BODY']).default('HEADER'),
          })
          .nullish()
          .describe('For OAUTH2. Reqo gets the token and sends it as a bearer token; PASSWORD uses username and password.'),
      })
      .default({ type: 'NONE' }),
    checks: z
      .array(
        z.object({
          source: z.enum(['STATUS', 'TIME', 'HEADER', 'BODY']),
          path: z.string().default('').describe('A JSONPath such as $.id for BODY, a header name for HEADER.'),
          operator: z.enum(['EQUALS', 'NOT_EQUALS', 'CONTAINS', 'GREATER_THAN', 'LESS_THAN', 'EXISTS']),
          expected: z.string().default(''),
        }),
      )
      .max(50)
      .default([])
      .describe('Run on every response; the results come back as "checks". Give the saved ones back to keep them.'),
    options: z
      .object({
        followRedirects: z.boolean().default(false),
        timeoutSeconds: z.number().int().min(1).max(300).nullish().describe('Empty for 30 seconds.'),
        keepCookies: z.boolean().default(false).describe('Keep cookies from responses and send them with later requests that keep them.'),
      })
      .default({ followRedirects: false }),
  })
  .describe(
    'A request. Prefer {{variables}} for credentials, such as a bearer token of {{token}}. Secrets read from Reqo show as ' +
      '"••••••••": send that back unchanged to keep the stored value, which only goes to the address it was saved with.',
  );

const step = z.object({
  id: z.string().regex(/^[A-Za-z0-9-]{1,36}$/).describe('Unique in the workflow, such as "login".'),
  name: z.string().default('').describe('Empty to show the step by its kind, or by its request.'),
  x: z.number().int().default(0),
  y: z.number().int().describe('Steps run from top to bottom where the connections allow both orders. Space them by 120.'),
  config: z
    .record(z.string(), z.unknown())
    .describe(
      'By "type": HTTP_REQUEST {requestId}; EXTRACT_VARIABLE {from: step id, variables: [{name, source: STATUS|TIME|HEADER|BODY, ' +
        'path: a JSONPath such as $.token or a header name}]}; ASSERTION {from, checks: [{source, path, operator, expected}]}; ' +
        'CONDITION {left, operator, right}, with TRUE and FALSE connections; DELAY {milliseconds}; TRANSFORM {variables: ' +
        '[{name, value}]}; MOCK_REQUEST {status, body, milliseconds}. Operators: EQUALS, NOT_EQUALS, CONTAINS, GREATER_THAN, ' +
        'LESS_THAN, EXISTS. Text may use {{variables}}.',
    ),
});

const connection = z.object({
  source: z.string(),
  target: z.string(),
  branch: z.enum(['TRUE', 'FALSE']).optional().describe('Required from a CONDITION step, and only there.'),
});

const answer = z.object({
  status: z.number().int().min(100).max(599).default(200),
  headers: z.array(z.object({ name: z.string(), value: z.string() })).default([]),
  body: z
    .string()
    .default('')
    .describe('Text. {{path.id}}, {{query.page}}, {{header.name}}, {{body.field}}, {{uuid}} and {{now}} are filled in from the request.'),
  delayMs: z.number().int().min(0).max(60_000).default(0),
});

const mockDefinition = z.object({
  routes: z
    .array(
      z.object({
        id: z.string().regex(/^[A-Za-z0-9-]{1,36}$/),
        method: z.enum(['ANY', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']),
        path: z.string().describe('Such as /users/:id, where :id matches one part. A * at the end matches the rest.'),
        response: answer,
        variants: z.array(z.object({ scenarioId: z.string(), response: answer })).default([]).describe('Answers in scenarios.'),
      }),
    )
    .max(500)
    .default([]),
  resources: z
    .array(
      z.object({
        id: z.string().regex(/^[A-Za-z0-9-]{1,36}$/),
        path: z.string().describe('Such as /users. It answers GET and POST there, and GET, PUT, PATCH and DELETE at /users/{id}.'),
        idField: z.string().default('id'),
        seed: z.string().default('[]').describe('A JSON array of objects: the items it starts with, and returns to on reset.'),
      }),
    )
    .max(50)
    .default([]),
  scenarios: z.array(z.object({ id: z.string().regex(/^[A-Za-z0-9-]{1,36}$/), name: z.string() })).max(20).default([]),
  cors: z.boolean().default(false).describe('Whether web pages in a browser may call it. Leave off when it holds real data.'),
});

const variable = z.object({
  name: z.string(),
  value: z.string().describe('"••••••••" keeps the stored value.'),
  secret: z.boolean().default(false),
});

/** Turns a result into the text an assistant reads, cut when it is very long. */
export function asText(data) {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 1);
  if (text.length <= MAX_TEXT) return text;
  return `${text.slice(0, MAX_TEXT)}\n… cut: ${text.length - MAX_TEXT} more characters. Ask for less, such as one item by its id.`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A short account of a run, as people read it in Reqo. */
export function describeRun(run) {
  const lines = [`Run ${run.id} of “${run.workflowName}”: ${run.status}. ${run.message ?? ''}`.trim()];
  if (run.iterations?.length) {
    lines.push(
      `Iterations: ${run.iterations.map(({ number, status }) => `${number} ${status}`).join(', ')}. The steps below are of the first failed one, or the last.`,
    );
  }
  for (const step of run.steps ?? []) {
    const response = step.response ? ` → ${step.response.status} ${step.response.reason ?? ''}`.trimEnd() : '';
    lines.push(`- ${step.status} ${step.name || step.type}${response}${step.message ? `: ${step.message}` : ''}`);
    for (const check of step.checks ?? []) {
      lines.push(`    ${check.passed ? 'passed' : 'FAILED'} ${check.description}${check.passed ? '' : ` (got ${check.actual})`}`);
    }
  }
  return lines.join('\n');
}

/**
 * The tools, each with a description, input schema, whether it only reads, and what it does with `call`, which runs an
 * operation of Reqo.
 */
export function defineTools(call, { pollMs = 500 } = {}) {
  return [
    {
      name: 'list_projects',
      description: 'Lists the projects in Reqo. Everything else belongs to one, so start here.',
      readOnly: true,
      input: {},
      run: () => call('projects:list'),
    },
    {
      name: 'create_project',
      description: 'Creates a project.',
      input: { name: z.string().min(1).max(120), description: z.string().max(2000).optional() },
      run: ({ name, description }) => call('projects:create', { name, description: description ?? '' }),
    },
    {
      name: 'list_collections',
      description: "Lists a project's collections, the folders that saved requests are kept in.",
      readOnly: true,
      input: { projectId: id('project') },
      run: ({ projectId }) => call('collections:list', projectId),
    },
    {
      name: 'create_collection',
      description: 'Creates a collection in a project.',
      input: { projectId: id('project'), name: z.string().min(1).max(120) },
      run: ({ projectId, name }) => call('collections:create', projectId, name),
    },
    {
      name: 'list_requests',
      description: "Lists a project's saved requests: id, collection, name, method and URL.",
      readOnly: true,
      input: { projectId: id('project') },
      run: ({ projectId }) => call('requests:list', projectId),
    },
    {
      name: 'get_request',
      description: 'Reads a saved request whole.',
      readOnly: true,
      input: { requestId: id('request') },
      run: ({ requestId }) => call('requests:get', requestId),
    },
    {
      name: 'save_request',
      description:
        'Saves a request: give collectionId to add a new one, or requestId to change one. It shows in the API client.',
      input: {
        collectionId: optionalId('collection'),
        requestId: optionalId('request'),
        name: z.string().min(1).max(120),
        definition,
      },
      run: ({ collectionId, requestId, name, definition: request }) => {
        if (!!collectionId === !!requestId) throw new Error('Give either collectionId, for a new request, or requestId.');
        return requestId
          ? call('requests:update', requestId, { name, definition: request })
          : call('requests:create', collectionId, { name, definition: request });
      },
    },
    {
      name: 'delete_request',
      description: 'Deletes a saved request. Workflow steps that used it must be given another one.',
      destructive: true,
      input: { requestId: id('request') },
      run: async ({ requestId }) => {
        await call('requests:delete', requestId);
        return 'Deleted.';
      },
    },
    {
      name: 'send_request',
      description:
        'Sends a request through Reqo and gives the response. Send a saved one by its requestId, so its stored ' +
        "credentials are used without being shown, or give a definition. {{variables}} come from the environment. It is kept in Reqo's History.",
      input: {
        requestId: optionalId('saved request'),
        definition: definition.optional().describe('A request to send, or changes to the saved one given by requestId.'),
        environmentId: optionalId('environment'),
        projectId: optionalId('project, to list it in History under'),
      },
      run: async ({ requestId, definition: request, environmentId, projectId }) => {
        const result = await call('requests:send', environmentId ?? null, request ?? null, { projectId, requestId });
        if (result.error) return `Not sent: ${result.error.message}`;
        return result;
      },
    },
    {
      name: 'list_environments',
      description: "Lists a project's environments and the names of their variables. Values are never shown: they are \"••••••••\".",
      readOnly: true,
      input: { projectId: id('project') },
      run: ({ projectId }) => call('environments:list', projectId),
    },
    {
      name: 'save_environment',
      description:
        'Creates an environment in a project, or replaces the variables of one given by environmentId. Mark tokens and ' +
        'passwords secret; a secret one stays secret. Give every variable to keep, with "••••••••" to keep its value: those left out are removed.',
      input: {
        projectId: id('project'),
        environmentId: optionalId('environment'),
        name: z.string().min(1).max(120),
        variables: z.array(variable),
      },
      run: ({ projectId, environmentId, name, variables }) =>
        environmentId
          ? call('environments:update', environmentId, { name, variables }, projectId)
          : call('environments:create', projectId, { name, variables }),
    },
    {
      name: 'list_workflows',
      description: "Lists a project's workflows.",
      readOnly: true,
      input: { projectId: id('project') },
      run: ({ projectId }) => call('workflows:list', projectId),
    },
    {
      name: 'get_workflow',
      description: 'Reads a workflow: its steps, their settings and connections, and any problem that stops it running.',
      readOnly: true,
      input: { workflowId: id('workflow') },
      run: ({ workflowId }) => call('workflows:get', workflowId),
    },
    {
      name: 'save_workflow',
      description:
        'Creates a workflow in a project, or replaces the steps of one given by workflowId. A step runs after the steps ' +
        'connected into it, and loops are refused. Read the result: its problems say what to fix before it can run.',
      input: {
        projectId: optionalId('project, for a new workflow'),
        workflowId: optionalId('workflow'),
        name: z.string().min(1).max(120),
        steps: z.array(step).max(500),
        connections: z.array(connection).max(2000).default([]),
      },
      run: async ({ projectId, workflowId, name, steps, connections }) => {
        if (!!projectId === !!workflowId) throw new Error('Give either projectId, for a new workflow, or workflowId.');
        const target = workflowId ?? (await call('workflows:create', projectId, name)).id;
        return call('workflows:update', target, { name, nodes: steps, edges: connections });
      },
    },
    {
      name: 'delete_workflow',
      description: 'Deletes a workflow and its runs.',
      destructive: true,
      input: { workflowId: id('workflow') },
      run: async ({ workflowId }) => {
        await call('workflows:delete', workflowId);
        return 'Deleted.';
      },
    },
    {
      name: 'run_workflow',
      description:
        'Runs a workflow in Reqo and waits for it to end, then tells what each step did. The run is shown in Reqo too. ' +
        'If it goes on longer than waitSeconds, it keeps running: read it later with get_run.',
      input: {
        workflowId: id('workflow'),
        environmentId: optionalId('environment'),
        waitSeconds: z.number().int().min(0).max(600).default(120),
        keepGoing: z.boolean().default(false).describe('Run the steps that do not depend on a failed one, to see every failure.'),
        resetMocks: z.boolean().default(false).describe('Put the running mock servers of the project back to their starting data first.'),
        seed: z.number().int().nullish().describe('Makes {{$randomEmail}} and the other made-up values repeat from run to run.'),
        iterations: z.number().int().min(1).max(1000).nullish().describe('How many times to run it, when there is no data.'),
        data: z
          .string()
          .max(1_000_000)
          .default('')
          .describe('Rows to run it once each: CSV with a header line, or a JSON array of objects. Each column is a {{variable}}.'),
      },
      run: async ({ workflowId, environmentId, waitSeconds, keepGoing, resetMocks, seed, iterations, data }) => {
        let run = await call('runs:start', workflowId, environmentId ?? null, {
          keepGoing,
          resetMocks,
          seed: seed ?? null,
          iterations: iterations ?? null,
          data,
        });
        const until = Date.now() + waitSeconds * 1000;
        while (run.status === 'RUNNING' && Date.now() < until) {
          await sleep(pollMs);
          run = await call('runs:get', run.id);
        }
        return describeRun(run);
      },
    },
    {
      name: 'get_run',
      description: 'Reads a workflow run whole: every step, what it sent and received, its checks and the names of its variables.',
      readOnly: true,
      input: { runId: id('run'), summary: z.boolean().default(false).describe('Only the outcome of each step.') },
      run: async ({ runId, summary }) => {
        const run = await call('runs:get', runId);
        return summary ? describeRun(run) : run;
      },
    },
    {
      name: 'list_runs',
      description: "Lists a project's workflow runs, the latest first.",
      readOnly: true,
      input: { projectId: id('project') },
      run: ({ projectId }) => call('runs:list', projectId),
    },
    {
      name: 'stop_run',
      description: 'Stops a workflow run that goes on.',
      input: { runId: id('run') },
      run: async ({ runId }) => {
        await call('runs:cancel', runId);
        return 'Stopping.';
      },
    },
    {
      name: 'list_mocks',
      description: "Lists a project's mock servers, with their ports and whether they run.",
      readOnly: true,
      input: { projectId: id('project') },
      run: ({ projectId }) => call('mocks:list', projectId),
    },
    {
      name: 'get_mock',
      description: 'Reads a mock server: its routes, resources, scenarios, and the scenario it answers in.',
      readOnly: true,
      input: { mockId: id('mock server') },
      run: ({ mockId }) => call('mocks:get', mockId),
    },
    {
      name: 'save_mock',
      description:
        'Creates a mock server in a project, or replaces one given by mockId. It listens on 127.0.0.1 at the port once ' +
        'started, and a running one answers from the change at once.',
      input: {
        projectId: optionalId('project, for a new mock server'),
        mockId: optionalId('mock server'),
        name: z.string().min(1).max(120),
        port: z.number().int().min(1024).max(65535),
        definition: mockDefinition,
      },
      run: ({ projectId, mockId, name, port, definition: mock }) => {
        if (!!projectId === !!mockId) throw new Error('Give either projectId, for a new mock server, or mockId.');
        return mockId ? call('mocks:update', mockId, { name, port, definition: mock }) : call('mocks:create', projectId, { name, port, definition: mock });
      },
    },
    {
      name: 'run_mock',
      description: 'Starts or stops a mock server, chooses its scenario, or puts its resources back to their starting items.',
      input: {
        mockId: id('mock server'),
        action: z.enum(['start', 'stop', 'reset', 'scenario']),
        scenarioId: z.string().nullish().describe('For "scenario": the scenario to answer in, or null for the usual answers.'),
      },
      run: async ({ mockId, action, scenarioId }) => {
        if (action === 'scenario') return call('mocks:scenario', mockId, scenarioId ?? null);
        if (action === 'reset') {
          await call('mocks:reset', mockId);
          return 'Reset.';
        }
        return call(action === 'start' ? 'mocks:start' : 'mocks:stop', mockId);
      },
    },
    {
      name: 'get_mock_activity',
      description: 'Reads what reached a running mock server, oldest first, and the current items of its resources.',
      readOnly: true,
      input: { mockId: id('mock server') },
      run: ({ mockId }) => call('mocks:activity', mockId, 0),
    },
    {
      name: 'list_history',
      description: 'Lists the requests sent from Reqo, the latest first: method, URL, status and time.',
      readOnly: true,
      input: { limit: z.number().int().min(1).max(500).default(50) },
      run: async ({ limit }) => (await call('history:list')).slice(0, limit),
    },
    {
      name: 'get_history_entry',
      description: 'Reads a sent request of the History whole, with its response.',
      readOnly: true,
      input: { entryId: id('History entry') },
      run: ({ entryId }) => call('history:get', entryId),
    },
    {
      name: 'list_captured_calls',
      description:
        "Lists the calls that the Inspector captured from phones' apps, the latest first, and whether capture is on. " +
        'Filter by text in the URL, or by app.',
      readOnly: true,
      input: {
        search: z.string().optional(),
        app: z.string().optional(),
        failedOnly: z.boolean().default(false).describe('Only calls that failed or got a 4xx or 5xx.'),
        limit: z.number().int().min(1).max(1000).default(100),
      },
      run: async ({ search, app, failedOnly, limit }) => {
        const state = await call('capture:state', 0);
        const text = search?.toLowerCase();
        const calls = state.calls
          .filter((item) => (!text || item.url.toLowerCase().includes(text)) && (!app || item.app === app))
          .filter((item) => !failedOnly || item.failed || (item.status ?? 0) >= 400)
          .reverse()
          .slice(0, limit);
        return {
          capturing: state.running,
          phones: state.phones.map(({ name, connected }) => ({ name, connected })),
          shown: calls.length,
          calls,
        };
      },
    },
    {
      name: 'get_captured_call',
      description: 'Reads a captured call whole: headers and bodies. Credentials in headers are hidden.',
      readOnly: true,
      input: { callId: z.number().int().min(0) },
      run: ({ callId }) => call('capture:call', callId),
    },
  ];
}
