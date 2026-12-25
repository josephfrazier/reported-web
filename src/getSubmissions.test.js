/**
 * @jest-environment node
 *
 * Runs against a real Parse Server 9.4.0 (the version production will run once
 * https://github.com/josephfrazier/reported-web/pull/713 is merged) backed by a
 * real MongoDB 4.4 started in-memory by mongodb-memory-server, so the actual
 * query semantics are exercised instead of a fake.
 */

import Parse from 'parse/node';
import getSubmissions, {
  parseCreatedAtAfterParam,
  parseTasksUpdatedAfterParam,
} from './getSubmissions.js';
import startRealParseServer from './testUtils/realParseServer.js';

jest.setTimeout(30000);

const username = 'test@example.com';
// Stand-in for src/session.js's authenticate: resolves the request's user.
const authenticate = jest.fn(() =>
  Promise.resolve({ user: { get: () => username } }),
);

describe('getSubmissions', () => {
  let stopParseServer;
  let labelsById;
  let emailAccount;
  let emailOnlySubmission;
  let pointerAccount;
  let pointerOnlySubmission;
  let refreshedSubmission;

  beforeAll(async () => {
    // getSubmissions() lists with the master key, because submissions made by
    // the mobile clients belong to a different Parse user with the same email
    // address (see the test's iOS-style entries below), so it is passed here.
    const { stop } = await startRealParseServer({
      masterKey: 'test-master',
      // parse-server 5+ defaults client class creation to off. These tests
      // save `submission`/`tasks` objects as an ordinary client, and in
      // production both classes already exist in the schema.
      serverOptions: { allowClientClassCreation: true },
    });
    stopParseServer = stop;

    // Create the newest-photo submissions FIRST and the oldest-photo ones
    // LAST, so photo time is anti-correlated with createdAt (which the server
    // sets in creation order). That is the only arrangement that distinguishes
    // "timeofreport, then createdAt, both descending" from the "createdAt
    // descending only" regression.
    const Submission = Parse.Object.extend('submission');
    const create = async ({ timeofreport, useUsername = username }) => {
      const submission = new Submission();
      if (useUsername) {
        submission.set('Username', useUsername);
      } else {
        // iOS-style submissions target the "email" field instead.
        submission.set('email', username);
      }
      submission.set('timeofreport', new Date(timeofreport));
      await submission.save();
      return submission;
    };

    const f1 = await create({ timeofreport: '2026-09-03T15:00:00.000Z' });
    const f2 = await create({ timeofreport: '2026-09-03T15:00:00.000Z' });
    const s1 = await create({
      timeofreport: '2026-09-03T14:58:00.000Z',
      useUsername: null,
    });
    const s2 = await create({ timeofreport: '2026-09-03T14:58:00.000Z' });
    labelsById = { [f1.id]: 'F1', [f2.id]: 'F2', [s1.id]: 'S1', [s2.id]: 'S2' };
    refreshedSubmission = s1;

    // The mobile clients create accounts whose username is not the address
    // that ends up on their reports (their email is). This is one of those
    // accounts, and a report carrying its email address.
    emailAccount = new Parse.User();
    emailAccount.setUsername('mobile-account');
    emailAccount.set('email', 'reports@example.com');
    emailAccount.setPassword('password');
    await emailAccount.signUp();

    emailOnlySubmission = new Submission();
    emailOnlySubmission.set('Username', 'reports@example.com');
    emailOnlySubmission.set(
      'timeofreport',
      new Date('2026-09-03T13:00:00.000Z'),
    );
    await emailOnlySubmission.save();

    // A native-client report: the `user` pointer, and neither address field,
    // so only the pointer can find it.
    pointerAccount = new Parse.User();
    pointerAccount.setUsername('pointer-account');
    pointerAccount.setPassword('password');
    await pointerAccount.signUp();

    pointerOnlySubmission = new Submission();
    pointerOnlySubmission.set('user', pointerAccount);
    pointerOnlySubmission.set(
      'timeofreport',
      new Date('2026-09-03T12:00:00.000Z'),
    );
    await pointerOnlySubmission.save();
  });

  afterAll(() => stopParseServer());

  test('sorts by photo time, breaking ties by when they were submitted', async () => {
    const { results, total } = await getSubmissions({ authenticate });

    // F1 and F2 both have a photo timestamp of 3:00 PM; F2 was created after
    // F1, so F2 must come first. The same holds for S2/S1 at 2:58 PM.
    expect(authenticate).toHaveBeenCalled();
    expect(results.map(result => labelsById[result.id])).toEqual([
      'F2',
      'F1',
      'S2',
      'S1',
    ]);
    expect(total).toBe(4);
  });

  test('pages from the last row it has, not an offset', async () => {
    const firstPage = await getSubmissions({ authenticate, limit: 2 });
    const last = firstPage.results[1];
    const secondPage = await getSubmissions({
      authenticate,
      olderThan: {
        timeofreport: last.get('timeofreport'),
        createdAt: last.createdAt,
      },
      limit: 2,
    });

    expect(firstPage.results.map(result => labelsById[result.id])).toEqual([
      'F2',
      'F1',
    ]);
    expect(secondPage.results.map(result => labelsById[result.id])).toEqual([
      'S2',
      'S1',
    ]);
    // count() ignores the page's cursor and limit, so every page still knows
    // how much history there is.
    expect(firstPage.total).toBe(4);
    expect(secondPage.total).toBe(4);
  });

  test('a report filed between pages does not shift the next page', async () => {
    const firstPage = await getSubmissions({ authenticate, limit: 2 });
    const last = firstPage.results[1];

    // Newest createdAt within the 3:00 PM photo time, so it sorts onto the
    // first page, not into the second.
    const inserted = new (Parse.Object.extend('submission'))();
    inserted.set('Username', username);
    inserted.set('timeofreport', new Date('2026-09-03T15:00:00.000Z'));
    await inserted.save();

    const secondPage = await getSubmissions({
      authenticate,
      olderThan: {
        timeofreport: last.get('timeofreport'),
        createdAt: last.createdAt,
      },
      limit: 2,
    });

    expect(secondPage.results.map(result => labelsById[result.id])).toEqual([
      'S2',
      'S1',
    ]);
    // The new row is part of the total, but not of this page.
    expect(secondPage.total).toBe(5);
  });

  test("matches the account's email as well as its username", async () => {
    const { results, total } = await getSubmissions({
      authenticate: () => Promise.resolve({ user: emailAccount }),
    });

    // Only the report carrying the account's email comes back; the entries
    // above use a different address, and emailAccount's username (which no
    // submission carries) must not matter.
    expect(results.map(result => result.id)).toEqual([emailOnlySubmission.id]);
    expect(total).toBe(1);
  });

  test('matches a submission by its user pointer when it has no address fields', async () => {
    const { results, total } = await getSubmissions({
      authenticate: () => Promise.resolve({ user: pointerAccount }),
    });

    expect(results.map(result => result.id)).toEqual([
      pointerOnlySubmission.id,
    ]);
    expect(total).toBe(1);
  });

  test('returns only submissions created at or after createdAtAfter', async () => {
    // Keep the new row's createdAt strictly later than the rows created in
    // beforeAll, even on a fast server clock.
    await new Promise(resolve => setTimeout(resolve, 10));
    const Submission = Parse.Object.extend('submission');
    const latest = new Submission();
    latest.set('Username', username);
    // Older violation time, later createdAt: the cursor must use createdAt.
    latest.set('timeofreport', new Date('2026-09-01T00:00:00.000Z'));
    await latest.save();

    const { results } = await getSubmissions({
      authenticate,
      createdAtAfter: latest.createdAt,
    });

    expect(results.map(result => result.id)).toEqual([latest.id]);
  });

  test('returns no submissions when createdAtAfter is after every row', async () => {
    const { results } = await getSubmissions({
      authenticate,
      createdAtAfter: new Date(Date.now() + 60_000),
    });

    expect(results).toEqual([]);
  });

  test('returns the reporter submissions whose tasks changed after tasksUpdatedAfter', async () => {
    const Task = Parse.Object.extend('tasks');
    const task = new Task();
    task.set('submission', refreshedSubmission);
    task.set('case_id', 'TLC-1');
    await task.save();

    // A task on another reporter's submission must not bring that submission
    // back, even though tasks carry no ACL.
    const otherTask = new Task();
    otherTask.set('submission', emailOnlySubmission);
    otherTask.set('case_id', 'TLC-OTHER');
    await otherTask.save();

    const cursor = new Date();
    await new Promise(resolve => setTimeout(resolve, 10));
    task.set('case_id', 'TLC-2');
    await task.save();
    otherTask.set('case_id', 'TLC-OTHER-2');
    await otherTask.save();

    const { results, total } = await getSubmissions({
      authenticate,
      createdAtAfter: new Date(Date.now() + 60_000),
      tasksUpdatedAfter: cursor,
    });

    expect(results.map(result => result.id)).toEqual([refreshedSubmission.id]);
    expect(total).toBe(6);
  });

  test('combines newer rows with submissions whose tasks changed', async () => {
    await new Promise(resolve => setTimeout(resolve, 10));
    const Submission = Parse.Object.extend('submission');
    const created = new Submission();
    created.set('Username', username);
    created.set('timeofreport', new Date('2026-09-04T00:00:00.000Z'));
    await created.save();

    const tasksUpdatedAfter = new Date(Date.now() - 60_000);
    const { results, total } = await getSubmissions({
      authenticate,
      createdAtAfter: created.createdAt,
      tasksUpdatedAfter,
    });

    expect(results.map(result => result.id)).toEqual([
      created.id,
      refreshedSubmission.id,
    ]);
    expect(total).toBe(7);

    // A row returned by both queries appears once.
    const all = await getSubmissions({
      authenticate,
      createdAtAfter: new Date(0),
      tasksUpdatedAfter,
    });
    expect(all.results).toHaveLength(7);
    expect(new Set(all.results.map(result => result.id)).size).toBe(7);
  });
});

describe('parseCreatedAtAfterParam', () => {
  test('returns null when absent', () => {
    expect(parseCreatedAtAfterParam(undefined)).toBeNull();
  });

  test('parses an ISO timestamp', () => {
    expect(parseCreatedAtAfterParam('2026-09-03T15:00:00.000Z')).toEqual(
      new Date('2026-09-03T15:00:00.000Z'),
    );
  });

  test.each([null, '', '  ', 'not a date', ['2026-09-03']])(
    'rejects invalid value %p',
    value => {
      expect(() => parseCreatedAtAfterParam(value)).toThrow(
        'Query parameter "createdAtAfter" must be an ISO 8601 timestamp.',
      );
    },
  );
});

describe('parseTasksUpdatedAfterParam', () => {
  test('returns null when absent', () => {
    expect(parseTasksUpdatedAfterParam(undefined)).toBeNull();
  });

  test('parses an ISO timestamp', () => {
    expect(parseTasksUpdatedAfterParam('2026-09-03T15:00:00.000Z')).toEqual(
      new Date('2026-09-03T15:00:00.000Z'),
    );
  });

  test.each([null, '', '  ', 'not a date', ['2026-09-03']])(
    'rejects invalid value %p',
    value => {
      expect(() => parseTasksUpdatedAfterParam(value)).toThrow(
        'Query parameter "tasksUpdatedAfter" must be an ISO 8601 timestamp.',
      );
    },
  );
});
