import { Code, Settings2 } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AuthEditor } from './AuthEditor';
import { BodyEditor } from './BodyEditor';
import { ChecksEditor } from './ChecksEditor';
import { DEFAULT_OPTIONS, hasOptions } from './checks';
import { CodePanel } from './CodePanel';
import { KeyValueEditor } from './KeyValueEditor';
import { OptionsEditor } from './OptionsEditor';

const active = (rows) => rows.filter(({ enabled, name }) => enabled && name.trim()).length;

/** Everything about a request except its method and URL. `part` names the visible tab. */
export function RequestEditor({ definition, part, variables, environmentId = null, onChange, onPartChange }) {
  const set = (changes) => onChange({ ...definition, ...changes });
  const checks = definition.checks ?? [];
  const options = definition.options ?? DEFAULT_OPTIONS;
  return (
    <Tabs value={part} onValueChange={onPartChange} className="flex h-full min-h-0 flex-col">
      <TabsList aria-label="Request parts">
        <TabsTrigger value="params" count={active(definition.params)}>
          Params
        </TabsTrigger>
        <TabsTrigger value="body" marked={definition.body.type !== 'NONE'}>
          Body
        </TabsTrigger>
        <TabsTrigger value="headers" count={active(definition.headers)} marked={definition.auth.type !== 'NONE'}>
          Headers & Auth
        </TabsTrigger>
        <TabsTrigger value="checks" count={checks.length}>
          Checks
        </TabsTrigger>
        <TabsTrigger value="options" className="ml-auto" marked={hasOptions(options)} title="Redirects and time limit" aria-label="Options">
          <Settings2 className="size-3.5" />
        </TabsTrigger>
        <TabsTrigger value="curl" title="The request as cURL or code">
          <Code className="size-3.5" />
          Code
        </TabsTrigger>
      </TabsList>
      <TabsContent value="params" className="p-2">
        <KeyValueEditor label="Query parameters" rows={definition.params} onChange={(params) => set({ params })} />
      </TabsContent>
      <TabsContent value="headers" className="p-2">
        <div className="px-2 pb-1.5">
          <AuthEditor auth={definition.auth} onChange={(auth) => set({ auth })} />
        </div>
        <KeyValueEditor label="Headers" rows={definition.headers} onChange={(headers) => set({ headers })} />
      </TabsContent>
      <TabsContent value="body">
        <BodyEditor body={definition.body} onChange={(body) => set({ body })} />
      </TabsContent>
      <TabsContent value="checks">
        <ChecksEditor checks={checks} onChange={(next) => set({ checks: next })} />
      </TabsContent>
      <TabsContent value="options">
        <OptionsEditor options={options} environmentId={environmentId} onChange={(next) => set({ options: next })} />
      </TabsContent>
      <TabsContent value="curl">
        <CodePanel definition={definition} variables={variables} />
      </TabsContent>
    </Tabs>
  );
}
