import { Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { ExpectedInput } from '@/features/requests/ExpectedInput';
import { upstream } from './graph';
import { givesResponse, OPERATORS, SOURCES, STEP_TYPES, stepTitle } from './stepTypes';

/**
 * The settings of one step.
 *
 * @param step     the React Flow node
 * @param onChange called with the changed parts of its data: { name } or { config }
 */
export function StepSettings({ step, nodes, edges, workspace, requests, problem, onChange, onDelete, onClose }) {
  const { name, config } = step.data;
  const { label, description, icon: Icon, color } = STEP_TYPES[config.type];
  const Fields = FIELDS[config.type];
  const set = (changes) => onChange({ config: { ...config, ...changes } });

  return (
    <aside
      aria-label="Step settings"
      className="flex h-full flex-col"
      // Leaves the field, so that the number keys add the next step.
      onKeyDown={(event) => event.key === 'Escape' && event.target.blur()}
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b pr-2 pl-4">
        <Icon className={`size-4 ${color}`} />
        <h2 className="flex-1 font-medium">{label}</h2>
        <Button variant="ghost" size="icon" title="Delete step (Delete)" aria-label="Delete step" onClick={onDelete}>
          <Trash2 />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Close settings" onClick={onClose}>
          <X />
        </Button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4">
        <p className="text-muted-foreground">{description}.</p>
        {problem && (
          <p role="status" className="text-warning">
            {problem}
          </p>
        )}
        <Labelled label="Name">
          <Input
            maxLength={120}
            placeholder={stepTitle({ name: '', config }, requests)}
            value={name}
            onChange={(event) => onChange({ name: event.target.value })}
          />
        </Labelled>
        <Fields config={config} set={set} step={step} nodes={nodes} edges={edges} workspace={workspace} requests={requests} />
      </div>
    </aside>
  );
}

const FIELDS = {
  HTTP_REQUEST: RequestFields,
  EXTRACT_VARIABLE: ExtractFields,
  ASSERTION: AssertionFields,
  CONDITION: ConditionFields,
  DELAY: ({ config, set }) => <Milliseconds label="Wait (ms)" value={config.milliseconds} onChange={(milliseconds) => set({ milliseconds })} />,
  TRANSFORM: TransformFields,
  MOCK_REQUEST: MockFields,
};

function RequestFields({ config, set, workspace, requests }) {
  return (
    <>
      <Labelled label="Request">
        <Select value={config.requestId} onChange={(event) => set({ requestId: event.target.value })}>
          {!requests.has(config.requestId) && <option value={config.requestId}>Choose…</option>}
          {workspace?.collections.map((collection) => (
            <optgroup key={collection.id} label={collection.name}>
              {workspace.requests
                .filter(({ collectionId }) => collectionId === collection.id)
                .map(({ id, method, name }) => (
                  <option key={id} value={id}>
                    {method} {name}
                  </option>
                ))}
            </optgroup>
          ))}
        </Select>
      </Labelled>
      {workspace?.requests.length === 0 && (
        <p className="text-muted-foreground">This project has no saved requests yet. Save one in the API client first.</p>
      )}
    </>
  );
}

function ExtractFields({ config, set, ...context }) {
  return (
    <>
      <ResponseOf {...context} value={config.from} onChange={(from) => set({ from })} />
      <Rows
        label="Variable"
        rows={config.variables}
        empty={{ name: '', source: 'BODY', path: '$.' }}
        onChange={(variables) => set({ variables })}
      >
        {(row, change) => (
          <>
            <Input aria-label="Variable name" className={MONO} placeholder="Name" value={row.name} onChange={(e) => change({ name: e.target.value })} />
            <SourceFields row={row} change={change} />
          </>
        )}
      </Rows>
    </>
  );
}

function AssertionFields({ config, set, ...context }) {
  return (
    <>
      <ResponseOf {...context} value={config.from} onChange={(from) => set({ from })} />
      <Rows
        label="Check"
        rows={config.checks}
        empty={{ source: 'BODY', path: '$.', operator: 'EXISTS', expected: '' }}
        onChange={(checks) => set({ checks })}
      >
        {(row, change) => (
          <>
            <SourceFields row={row} change={change} />
            <Comparison operator={row.operator} value={row.expected} label="Expected" onChange={({ operator, value }) => change({ operator, expected: value })} />
          </>
        )}
      </Rows>
    </>
  );
}

function ConditionFields({ config, set }) {
  return (
    <div className="space-y-1.5">
      <Labelled label="If">
        <Input className={MONO} placeholder="{{status}}" value={config.left} onChange={(event) => set({ left: event.target.value })} />
      </Labelled>
      <Comparison operator={config.operator} value={config.right} label="Compare with" onChange={({ operator, value }) => set({ operator, right: value })} />
      <p className="pt-1 text-muted-foreground">Connect what comes next to the green dot if true, and to the red dot if false.</p>
    </div>
  );
}

function TransformFields({ config, set }) {
  return (
    <Rows label="Variable" rows={config.variables} empty={{ name: '', value: '' }} onChange={(variables) => set({ variables })}>
      {(row, change) => (
        <>
          <Input aria-label="Variable name" className={MONO} placeholder="Name" value={row.name} onChange={(e) => change({ name: e.target.value })} />
          <Input aria-label="Value" className={MONO} placeholder="Bearer {{token}}" value={row.value} onChange={(e) => change({ value: e.target.value })} />
        </>
      )}
    </Rows>
  );
}

function MockFields({ config, set }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Labelled label="Status">
          <NumberInput value={config.status} onChange={(status) => set({ status })} />
        </Labelled>
        <Milliseconds label="Delay (ms)" value={config.milliseconds} onChange={(milliseconds) => set({ milliseconds })} />
      </div>
      <Labelled label="Body">
        <Textarea className={`min-h-40 ${MONO}`} spellCheck={false} value={config.body} onChange={(event) => set({ body: event.target.value })} />
      </Labelled>
    </>
  );
}

const MONO = 'font-mono text-xs';

function Labelled({ label, children }) {
  return (
    <label className="block space-y-1.5">
      <span className="block font-medium">{label}</span>
      {children}
    </label>
  );
}

/** Chooses the step whose response is read. Only those that run before this one can be. */
function ResponseOf({ step, nodes, edges, requests, value, onChange }) {
  const before = upstream(step.id, edges);
  const choices = nodes.filter(({ id, data }) => before.has(id) && givesResponse(data.config.type));
  return (
    <Labelled label="Response of">
      <Select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">The latest request</option>
        {choices.map(({ id, data }) => (
          <option key={id} value={id}>
            {stepTitle(data, requests)}
          </option>
        ))}
        {value && !choices.some(({ id }) => id === value) && <option value={value}>Not available</option>}
      </Select>
    </Labelled>
  );
}

/** Says which part of the response a row is about. */
function SourceFields({ row, change }) {
  const changeSource = (source) => change({ source, path: source === 'BODY' ? '$.' : '' });
  return (
    <div className="flex gap-1.5">
      <Select aria-label="Part of the response" className="w-28 shrink-0" value={row.source} onChange={(event) => changeSource(event.target.value)}>
        {Object.entries(SOURCES).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Select>
      {row.source === 'BODY' && (
        <Input aria-label="Path" className={MONO} placeholder="$.data.id" value={row.path} onChange={(event) => change({ path: event.target.value })} />
      )}
      {row.source === 'HEADER' && (
        <Input aria-label="Header name" className={MONO} placeholder="Content-Type" value={row.path} onChange={(event) => change({ path: event.target.value })} />
      )}
    </div>
  );
}

function Comparison({ operator, value, label, onChange }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <Select aria-label="Comparison" className="w-36 shrink-0" value={operator} onChange={(event) => onChange({ operator: event.target.value, value })}>
        {Object.entries(OPERATORS).map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </Select>
      <ExpectedInput operator={operator} value={value} label={label} className={MONO} onChange={(next) => onChange({ operator, value: next })} />
    </div>
  );
}

/** A list of small forms. `children` renders one, given the row and a function that changes parts of it. */
function Rows({ label, rows, empty, onChange, children }) {
  return (
    <div className="space-y-2">
      {rows.map((row, index) => (
        // Rows have no identity of their own.
        <div key={index} role="group" aria-label={`${label} ${index + 1}`} className="flex gap-1 rounded-lg border p-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            {children(row, (changes) => onChange(rows.map((other, i) => (i === index ? { ...other, ...changes } : other))))}
          </div>
          <Button variant="ghost" size="icon-sm" aria-label={`Remove ${label.toLowerCase()} ${index + 1}`} onClick={() => onChange(rows.filter((_, i) => i !== index))}>
            <X />
          </Button>
        </div>
      ))}
      <Button variant="ghost" className="-ml-2 px-2" onClick={() => onChange([...rows, empty])}>
        <Plus /> Add {label.toLowerCase()}
      </Button>
    </div>
  );
}

function Milliseconds({ label, value, onChange }) {
  return (
    <Labelled label={label}>
      <NumberInput value={value} onChange={onChange} />
    </Labelled>
  );
}

/** A whole number. Nine digits fit the backend's integers. The id and aria props come from the label around it. */
function NumberInput({ value, onChange }) {
  return (
    <Input
      inputMode="numeric"
      className={MONO}
      value={value}
      onChange={(event) => onChange(Number(event.target.value.replace(/\D/g, '').slice(0, 9)))}
    />
  );
}
