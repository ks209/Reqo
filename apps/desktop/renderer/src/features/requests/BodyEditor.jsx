import { CodeEditor } from '@/components/CodeEditor';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { formatJson, jsonProblem } from '@/lib/json';
import { api } from '@/services/api';
import { KeyValueEditor } from './KeyValueEditor';

const TYPES = [
  ['NONE', 'No body'],
  ['JSON', 'JSON'],
  ['TEXT', 'Text'],
  ['FORM_URLENCODED', 'Form (URL-encoded)'],
  ['MULTIPART', 'Form data (multipart)'],
  ['GRAPHQL', 'GraphQL'],
];

/** The backend sends GraphQL variables only as a JSON object. */
function variablesProblem(text) {
  if (!text.trim()) return null;
  const problem = jsonProblem(text);
  if (problem) return `Variables: ${problem}`;
  try {
    const parsed = JSON.parse(text);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return 'Write the variables as a JSON object, such as {"id": 1}.';
  } catch {
    // Variables such as {{id}} are filled in when sent.
  }
  return null;
}

export function BodyEditor({ body, onChange }) {
  const set = (changes) => onChange({ ...body, ...changes });
  const isText = body.type === 'JSON' || body.type === 'TEXT';
  const variables = body.variables ?? '';
  const problem = body.type === 'JSON' ? jsonProblem(body.text) : body.type === 'GRAPHQL' ? variablesProblem(variables) : null;
  // Only text without variables can be reformatted.
  const formatted = body.type === 'JSON' ? formatJson(body.text) : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-3 px-4 py-2">
        <Select
          aria-label="Body type"
          className="w-48"
          value={body.type}
          onChange={(event) => set({ type: event.target.value })}
        >
          {TYPES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        {formatted !== null && formatted !== body.text && (
          <Button variant="ghost" onClick={() => set({ text: formatted })}>
            Format
          </Button>
        )}
        {problem && <p className="text-warning">{problem}</p>}
        {body.type === 'MULTIPART' && <p className="text-muted-foreground">Up to 50 MB of files.</p>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {isText && (
          <CodeEditor
            ariaLabel="Request body"
            language={body.type === 'JSON' ? 'json' : 'plaintext'}
            value={body.text}
            onChange={(text) => set({ text })}
          />
        )}
        {(body.type === 'FORM_URLENCODED' || body.type === 'MULTIPART') && (
          <div className="px-2 pb-2">
            <KeyValueEditor
              label="Form fields"
              rows={body.type === 'MULTIPART' ? body.fields : body.fields.filter((field) => !field.file)}
              chooseFile={body.type === 'MULTIPART' ? () => api.files.choose() : undefined}
              onChange={(fields) => set({ fields: body.type === 'MULTIPART' ? fields : [...fields, ...body.fields.filter((field) => field.file)] })}
            />
          </div>
        )}
        {body.type === 'GRAPHQL' && (
          <div className="flex h-full min-h-0 flex-col">
            <div className="min-h-0 flex-[3]">
              <CodeEditor ariaLabel="GraphQL query" language="graphql" value={body.text} onChange={(text) => set({ text })} />
            </div>
            <p className="shrink-0 border-t border-border px-4 py-1 text-muted-foreground">Variables (JSON)</p>
            <div className="min-h-0 flex-1">
              <CodeEditor ariaLabel="GraphQL variables" language="json" value={variables} onChange={(text) => set({ variables: text })} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
