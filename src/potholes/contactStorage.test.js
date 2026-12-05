/**
 * @jest-environment jsdom
 */
import { readStoredContact, writeStoredContact } from './contactStorage.js';

const contact = {
  FirstName: 'Ada',
  LastName: 'Lovelace',
  email: 'ada@example.com',
  Phone: '',
};

describe('contactStorage', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  test('round-trips a user’s contact details', () => {
    writeStoredContact('u1', contact);

    expect(readStoredContact('u1')).toEqual(contact);
  });

  test('ignores another user’s contact details', () => {
    writeStoredContact('u1', contact);

    expect(readStoredContact('u2')).toBeNull();
  });

  test('ignores corrupt storage', () => {
    window.localStorage.setItem('reportedWebPotholesContact', '{');

    expect(readStoredContact('u1')).toBeNull();
  });

  test('returns null without a user', () => {
    expect(readStoredContact(null)).toBeNull();
    expect(readStoredContact(undefined)).toBeNull();
  });
});
