import * as Y from '@y/y';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LocalPersistence } from '../localPersistence';

/** The `updates` store of one database, shared by every tab of a document. */
const records = new Map<number, Uint8Array>();
let nextKey = 1;
const failNextAdd = { value: false };

const add = (value: Uint8Array) => {
  if (failNextAdd.value) {
    failNextAdd.value = false;
    return Promise.reject(new Error('QuotaExceededError'));
  }
  records.set(nextKey, value);
  return Promise.resolve(nextKey++);
};
const getAll = () =>
  Promise.resolve(
    [...records.keys()].sort((a, b) => a - b).map((key) => records.get(key)!),
  );

vi.mock('idb', () => ({
  openDB: () =>
    Promise.resolve({
      add: (_store: string, value: Uint8Array) => add(value),
      getAll: () => getAll(),
      transaction: () => ({
        store: {
          add,
          getAll,
          delete: ({ key }: { key: number }) => {
            [...records.keys()]
              .filter((k) => k < key)
              .forEach((k) => records.delete(k));
            return Promise.resolve();
          },
        },
        done: Promise.resolve(),
      }),
      close: vi.fn(),
    }),
}));

const textUpdate = (text: string) => {
  const doc = new Y.Doc();
  doc.get('content').insert(0, text);
  return Y.encodeStateAsUpdate(doc);
};

/** A document opened from what the database holds now. */
const reopen = async () => {
  const doc = new Y.Doc();
  const persistence = new LocalPersistence('doc-id', doc, () => {});
  await persistence.destroy();
  return doc.get('content').toString();
};

const open = async (doc: Y.Doc) => {
  const synced = vi.fn();
  const persistence = new LocalPersistence('doc-id', doc, synced);
  await vi.waitFor(() => expect(synced).toHaveBeenCalled());
  return persistence;
};

beforeEach(() => {
  records.clear();
  nextKey = 1;
  failNextAdd.value = false;
  vi.stubGlobal('IDBKeyRange', {
    upperBound: (key: number) => ({ key }),
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('LocalPersistence', () => {
  it('keeps the updates of another tab when it compacts the log', async () => {
    // a log about to be compacted
    for (let i = 0; i < 499; i++) {
      records.set(nextKey++, new Uint8Array([0, 0]));
    }
    const doc = new Y.Doc();
    const persistence = await open(doc);

    // another tab of the same document saves an edit this one never applies
    await add(textUpdate('other tab '));

    doc.get('content').insert(0, 'this tab');
    await persistence.destroy();

    expect(records.size).toBe(1);
    const text = await reopen();
    expect(text).toContain('other tab ');
    expect(text).toContain('this tab');
  });

  it('saves an update whose write failed with the next one', async () => {
    const doc = new Y.Doc();
    const persistence = await open(doc);

    failNextAdd.value = true;
    doc.get('content').insert(0, 'first ');
    // the next write succeeds and carries the first update too
    doc.get('content').insert(6, 'second');
    await persistence.destroy();

    expect(await reopen()).toBe('first second');
  });
});
