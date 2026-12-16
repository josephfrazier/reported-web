// Test stand-in for the browser's IndexedDB. fake-indexeddb clones stored
// values with `structuredClone`, which jsdom's global does not expose even
// though Node has it; browsers always have it.
import { indexedDB as fakeIndexedDB } from 'fake-indexeddb';
import { deserialize, serialize } from 'v8';

if (typeof structuredClone === 'undefined') {
  global.structuredClone = value => deserialize(serialize(value));
}

global.indexedDB = fakeIndexedDB;
