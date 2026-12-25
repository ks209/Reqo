import { SecretInput } from '@/components/SecretInput';
import { Input, Select } from '@/components/ui/input';
import { BLANK_OAUTH2 } from './definition';

const TYPES = [
  ['NONE', 'No auth'],
  ['BEARER', 'Bearer token'],
  ['BASIC', 'Basic'],
  ['API_KEY', 'API key'],
  ['OAUTH2', 'OAuth 2.0'],
];

/** Credentials on as few lines as they need. They are saved encrypted, unlike typed headers. */
export function AuthEditor({ auth, onChange }) {
  const set = (changes) => onChange({ ...auth, ...changes });
  const oauth2 = auth.oauth2 ?? BLANK_OAUTH2;
  const setOAuth = (changes) => set({ oauth2: { ...oauth2, ...changes } });
  const secret = (label, field, value = auth[field], change = (next) => set({ [field]: next })) => (
    <div className="min-w-40 flex-1">
      <SecretInput
        aria-label={label}
        title={`${label}, saved encrypted`}
        placeholder={label}
        value={value}
        onChange={change}
      />
    </div>
  );
  const plain = (label, field, value = auth[field], change = (next) => set({ [field]: next })) => (
    <Input
      aria-label={label}
      className="w-auto min-w-32 flex-1 font-mono text-xs"
      placeholder={label}
      value={value}
      onChange={(event) => change(event.target.value)}
    />
  );
  const inOAuth = (field) => [oauth2[field], (next) => setOAuth({ [field]: next })];

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Select
        aria-label="Auth type"
        className="w-34"
        value={auth.type}
        onChange={(event) => set({ type: event.target.value })}
      >
        {TYPES.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Select>
      {auth.type === 'BEARER' && secret('Token', 'token')}
      {auth.type === 'BASIC' && (
        <>
          {plain('Username', 'username')}
          {secret('Password', 'password')}
        </>
      )}
      {auth.type === 'API_KEY' && (
        <>
          {plain('Key name', 'keyName')}
          {secret('Key value', 'keyValue')}
          <Select aria-label="Send in" className="w-28" value={auth.keyIn} onChange={(event) => set({ keyIn: event.target.value })}>
            <option value="HEADER">Header</option>
            <option value="QUERY">Query</option>
          </Select>
        </>
      )}
      {auth.type === 'OAUTH2' && (
        <>
          <Select aria-label="Grant" className="w-44" value={oauth2.grant} onChange={(event) => setOAuth({ grant: event.target.value })}>
            <option value="CLIENT_CREDENTIALS">Client credentials</option>
            <option value="PASSWORD">Password</option>
          </Select>
          <div className="basis-full" />
          {plain('Token URL', null, ...inOAuth('tokenUrl'))}
          {plain('Scope', null, ...inOAuth('scope'))}
          <div className="basis-full" />
          {plain('Client id', null, ...inOAuth('clientId'))}
          {secret('Client secret', null, ...inOAuth('clientSecret'))}
          <Select
            aria-label="Send client"
            title="How the client id and secret go to the token endpoint"
            className="w-36"
            value={oauth2.clientIn}
            onChange={(event) => setOAuth({ clientIn: event.target.value })}
          >
            <option value="HEADER">Basic header</option>
            <option value="BODY">In the form</option>
          </Select>
          {oauth2.grant === 'PASSWORD' && (
            <>
              <div className="basis-full" />
              {plain('Username', 'username')}
              {secret('Password', 'password')}
            </>
          )}
          <p className="basis-full text-muted-foreground">
            Reqo gets the token and sends it as a bearer token. It keeps it until it expires, renews it with the refresh
            token, and asks again once when the server answers 401.
          </p>
        </>
      )}
    </div>
  );
}
