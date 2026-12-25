import { useSyncExternalStore } from 'react';
import { BLANK_DEFINITION, hasContent, suggestName } from '@/features/requests/definition';
import { api } from '@/services/api';

/** Responses are by far the largest thing kept in memory, so only the latest ones are. */
const MAX_RESPONSES = 30;
const MAX_RESPONSE_CHARS = 30_000_000;

export const tabTitle = (tab) => tab.name || suggestName(tab.definition) || 'New request';

/** Whether closing the tab would lose something. A quick test without any content never does. */
function isUnsaved({ requestId, name, definition, saved }) {
  if (!requestId) return hasContent(definition);
  if (name !== saved.name) return true;
  return definition !== saved.definition && JSON.stringify(definition) !== JSON.stringify(saved.definition);
}

/** The part of a request worth showing first. */
function firstPart({ params, body }) {
  return body.type !== 'NONE' && params.length === 0 ? 'body' : 'params';
}

let lastKey = 0;

/**
 * The open requests. It lives outside React so that the work for a change does not depend on how many requests
 * are open: components subscribe with useStore to the one request or number they show.
 *
 * A tab is replaced, never modified, when it changes. `keys` is modified in place, and `version` changes with it.
 */
export function createRequestStore() {
  const tabs = new Map();
  const unsaved = new Set();
  const keyOfRequest = new Map();
  const responses = new Map(); // key -> size, least recent first
  const listeners = new Set();
  let keys = [];
  let version = 0;
  let activeKey = null;
  let visible = { version: -1, projectId: null, keys: [] };

  const changed = () => listeners.forEach((listener) => listener());

  const store = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get version() {
      return version;
    },
    get activeKey() {
      return activeKey;
    },
    get unsavedCount() {
      return unsaved.size;
    },
    get: (key) => tabs.get(key),
    isUnsaved: (key) => unsaved.has(key),
    unsavedKeys: () => keys.filter((key) => unsaved.has(key)),
    ofRequest: (requestId) => tabs.get(keyOfRequest.get(requestId)),

    /** Requests of other projects stay open in the background until their project is chosen again. */
    visibleKeys(projectId) {
      if (visible.version !== version || visible.projectId !== projectId) {
        visible = {
          version,
          projectId,
          keys: keys.filter((key) => {
            const tab = tabs.get(key);
            return !tab.requestId || tab.projectId === projectId;
          }),
        };
      }
      return visible.keys;
    },

    activate(key) {
      activeKey = key;
      changed();
    },

    /** Opens a tab and shows it. Without fields it is an empty quick test. */
    add(fields) {
      lastKey += 1;
      const key = `tab-${lastKey}`;
      const tab = {
        key,
        requestId: null, // until it is saved
        projectId: null,
        name: '',
        definition: BLANK_DEFINITION,
        saved: null, // { name, definition } as last saved
        part: 'params', // the visible part of the request editor
        note: null,
        imported: false,
        sending: false,
        result: null,
        previous: null, // the body and status of the response before, to compare with
        ...fields,
      };
      tabs.set(key, tab);
      keys.push(key);
      if (tab.requestId) keyOfRequest.set(tab.requestId, key);
      if (isUnsaved(tab)) unsaved.add(key);
      version += 1;
      activeKey = key;
      changed();
      return key;
    },

    patch(key, changes) {
      const tab = tabs.get(key);
      if (!tab) return; // It can be closed while its request is still being sent or saved.
      const next = { ...tab, ...changes };
      tabs.set(key, next);
      if (isUnsaved(next)) unsaved.add(key);
      else unsaved.delete(key);
      if (next.requestId !== tab.requestId) {
        keyOfRequest.set(next.requestId, key);
        version += 1;
      }
      changed();
    },

    /** Closes tabs. If the shown one is among them, its neighbour in `projectId` is shown. */
    remove(removed, projectId) {
      const gone = new Set(removed);
      if (gone.has(activeKey)) {
        const list = store.visibleKeys(projectId);
        const index = list.indexOf(activeKey);
        activeKey =
          list.find((key, i) => i > index && !gone.has(key)) ??
          list.findLast((key, i) => i < index && !gone.has(key)) ??
          null;
      }
      for (const key of gone) {
        const { requestId } = tabs.get(key) ?? {};
        if (requestId) keyOfRequest.delete(requestId);
        tabs.delete(key);
        unsaved.delete(key);
        responses.delete(key);
      }
      keys = keys.filter((key) => !gone.has(key));
      version += 1;
      changed();
    },

    /** Shows a saved request, loading it unless it is open already. */
    async open(requestId, projectId) {
      if (!keyOfRequest.has(requestId)) {
        const { name, definition } = await api.requests.get(requestId);
        // A second click may have opened it while the first was loading.
        if (!keyOfRequest.has(requestId)) {
          store.add({ requestId, projectId, name, definition, saved: { name, definition }, part: firstPart(definition) });
          return;
        }
      }
      store.activate(keyOfRequest.get(requestId));
    },

    /** Shows an imported definition. It fills in the active tab only if that has no content of its own. */
    importDefinition(key, definition, note) {
      const fields = { definition, note, part: firstPart(definition), imported: true, result: null };
      const tab = tabs.get(key);
      if (!tab || tab.requestId || unsaved.has(key)) return store.add(fields);
      store.patch(key, fields);
      store.activate(key);
      return key;
    },

    /** Saves a request to the place it already has, or a quick test to the given one. */
    async save(key, place) {
      const { requestId, name, definition } = tabs.get(key);
      // `saved` is what was sent, not what is shown by then: typing may have continued meanwhile.
      if (requestId) {
        await api.requests.update(requestId, { name, definition });
        store.patch(key, { saved: { name, definition } });
        return;
      }
      const created = await api.requests.create(place.collectionId, { name: place.name, definition });
      store.patch(key, {
        requestId: created.id,
        projectId: place.projectId,
        name: created.name,
        saved: { name: created.name, definition },
      });
    },

    /** `projectId` is the project shown, kept in the history with a request that is not saved. */
    async send(key, environmentId, projectId = null) {
      const { sending, definition, requestId, name } = tabs.get(key);
      if (sending) return;
      const sendId = crypto.randomUUID();
      const from = { projectId: tabs.get(key).projectId ?? projectId, requestId, name, sendId };
      store.patch(key, { sending: true, sendId, progress: null });
      const watching = watchProgress(key, sendId);
      let result;
      try {
        result = await api.requests.send(environmentId, definition, from);
      } catch (cause) {
        result = { url: null, response: null, error: { code: cause.code, message: cause.message } };
      } finally {
        watching.stop();
      }
      if (!tabs.has(key)) return;
      const before = tabs.get(key).result?.response;
      const previous = before && result.response ? { status: before.status, body: before.body } : tabs.get(key).previous;
      responses.delete(key);
      responses.set(key, (result.response?.body?.length ?? 0) + (previous?.body?.length ?? 0));
      store.patch(key, { sending: false, sendId: null, progress: null, result, previous });
      forgetOldResponses(key);
    },

    /** Stops the send of a request. Its result then says it was cancelled. */
    async cancel(key) {
      const sendId = tabs.get(key)?.sendId;
      if (!sendId) return;
      try {
        await api.requests.cancel(sendId);
      } catch {
        // It has finished already, or the backend is gone: either way the send ends by itself.
      }
    },
  };

  /**
   * Shows what has arrived of a response that takes a while, such as an event stream: first after a second, then
   * every 700 ms.
   */
  function watchProgress(key, sendId) {
    let stopped = false;
    let timer = setTimeout(async function look() {
      try {
        const progress = await api.requests.progress(sendId);
        if (!stopped && tabs.get(key)?.sendId === sendId && progress) store.patch(key, { progress });
      } catch {
        // The send ends by itself, and with it this.
      }
      if (!stopped) timer = setTimeout(look, 700);
    }, 1000);
    return {
      stop() {
        stopped = true;
        clearTimeout(timer);
      },
    };
  }

  function forgetOldResponses(latestKey) {
    let total = responses.values().reduce((sum, size) => sum + size, 0);
    for (const [key, size] of responses) {
      if (responses.size <= MAX_RESPONSES && total <= MAX_RESPONSE_CHARS) return;
      if (key === activeKey || key === latestKey) continue;
      responses.delete(key);
      total -= size;
      store.patch(key, { result: { forgotten: true }, previous: null });
    }
  }

  return store;
}

/** Re-renders only when the selected value changes. The selector must not build a new object each time. */
export function useStore(store, selector) {
  return useSyncExternalStore(store.subscribe, () => selector(store));
}
