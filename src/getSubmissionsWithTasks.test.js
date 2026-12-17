/**
 * @jest-environment node
 *
 * Runs against a real Parse Server 9.4.0 (the version production will run once
 * https://github.com/josephfrazier/reported-web/pull/713 is merged) backed by a
 * real MongoDB 4.4 started in-memory by mongodb-memory-server, so the actual
 * query and task-join semantics are exercised instead of a fake.
 */

import Parse from 'parse/node';
import getSubmissionsWithTasks from './getSubmissionsWithTasks.js';
import startRealParseServer from './testUtils/realParseServer.js';

jest.setTimeout(30000);

const username = 'test@example.com';
// Stand-in for src/session.js's authenticate: resolves the request's user.
const authenticate = jest.fn(() =>
  Promise.resolve({ user: { get: () => username } }),
);

describe('getSubmissionsWithTasks', () => {
  let stopParseServer;
  let withTasks;
  let withoutTasks;
  let tlcTask;

  beforeAll(async () => {
    // The master key is passed for getSubmissions()'s listing query; the task
    // join itself runs without it, since task records carry no ACL.
    const { stop } = await startRealParseServer({
      masterKey: 'test-master',
      // parse-server 5+ defaults client class creation to off. These tests
      // save `submission`/`tasks` objects as an ordinary client, and in
      // production both classes already exist in the schema.
      serverOptions: { allowClientClassCreation: true },
    });
    stopParseServer = stop;

    const Submission = Parse.Object.extend('submission');
    // The photo timestamps keep withTasks newer than withoutTasks, so the
    // submissions come back in a known order.
    withTasks = new Submission();
    withTasks.set('Username', username);
    withTasks.set('timeofreport', new Date('2026-09-03T15:00:00.000Z'));
    await withTasks.save();

    withoutTasks = new Submission();
    withoutTasks.set('Username', username);
    withoutTasks.set('timeofreport', new Date('2026-09-03T14:00:00.000Z'));
    await withoutTasks.save();

    const Task = Parse.Object.extend('tasks');
    const createTask = async ({
      submission,
      action,
      // The Parse field is named in snake_case, like prod's task records.
      case_id, // eslint-disable-line camelcase
    }) => {
      const task = new Task();
      task.set('submission', submission);
      task.set('action', action);
      task.set('case_id', case_id);
      await task.save();
      return task;
    };
    tlcTask = await createTask({
      submission: withTasks,
      action: 'submit 311 complaint',
      case_id: 'TLC-12345',
    });
    await createTask({
      submission: withTasks,
      action: 'submit 311 illegal parking complaint',
      case_id: 'NYPD-12345',
    });
  });

  afterAll(() => stopParseServer());

  test('returns the submissions newest-first, each with its tasks joined', async () => {
    const { submissions, total } = await getSubmissionsWithTasks({
      authenticate,
    });

    expect(authenticate).toHaveBeenCalled();
    expect(total).toBe(2);
    expect(submissions).toHaveLength(2);

    expect(submissions[0]).toMatchObject({
      objectId: withTasks.id,
      Username: username,
      tasks: [
        {
          objectId: expect.any(String),
          action: 'submit 311 complaint',
          case_id: 'TLC-12345',
        },
        {
          objectId: expect.any(String),
          action: 'submit 311 illegal parking complaint',
          case_id: 'NYPD-12345',
        },
      ],
    });
    expect(submissions[0].timeofreport).toEqual(
      new Date('2026-09-03T15:00:00.000Z'),
    );
    // The task's `submission` pointer comes back as the raw Parse object the
    // route relies on res.json to serialize.
    submissions[0].tasks.forEach(task => {
      expect(task.submission.id).toBe(withTasks.id);
    });

    expect(submissions[1]).toMatchObject({
      objectId: withoutTasks.id,
      Username: username,
      tasks: [],
    });
    expect(submissions[1].timeofreport).toEqual(
      new Date('2026-09-03T14:00:00.000Z'),
    );
  });

  test('pages the submissions and joins the tasks on that page only', async () => {
    const firstPage = await getSubmissionsWithTasks({
      authenticate,
      limit: 1,
    });
    const secondPage = await getSubmissionsWithTasks({
      authenticate,
      olderThan: {
        timeofreport: withTasks.get('timeofreport'),
        createdAt: withTasks.createdAt,
      },
      limit: 1,
    });

    expect(firstPage.total).toBe(2);
    expect(
      firstPage.submissions.map(submission => submission.objectId),
    ).toEqual([withTasks.id]);
    expect(firstPage.submissions[0].tasks).toHaveLength(2);

    expect(secondPage.total).toBe(2);
    expect(
      secondPage.submissions.map(submission => submission.objectId),
    ).toEqual([withoutTasks.id]);
    expect(secondPage.submissions[0].tasks).toEqual([]);
  });

  test('answers a page past the end without asking Parse to join nothing', async () => {
    const page = await getSubmissionsWithTasks({
      authenticate,
      olderThan: {
        timeofreport: withoutTasks.get('timeofreport'),
        createdAt: withoutTasks.createdAt,
      },
    });

    expect(page).toEqual({ submissions: [], total: 2 });
  });

  test('joins tasks for rows returned by a createdAtAfter query', async () => {
    await new Promise(resolve => setTimeout(resolve, 10));
    const Submission = Parse.Object.extend('submission');
    const newer = new Submission();
    newer.set('Username', username);
    newer.set('timeofreport', new Date('2026-09-02T00:00:00.000Z'));
    await newer.save();

    const Task = Parse.Object.extend('tasks');
    const task = new Task();
    task.set('submission', newer);
    task.set('action', 'submit 311 complaint');
    task.set('case_id', 'TLC-99999');
    await task.save();

    const { submissions } = await getSubmissionsWithTasks({
      authenticate,
      createdAtAfter: newer.createdAt,
    });

    expect(submissions).toHaveLength(1);
    expect(submissions[0]).toMatchObject({
      objectId: newer.id,
      tasks: [
        {
          objectId: task.id,
          action: 'submit 311 complaint',
          case_id: 'TLC-99999',
        },
      ],
    });
  });

  test('returns an empty list when no rows are newer than createdAtAfter', async () => {
    const page = await getSubmissionsWithTasks({
      authenticate,
      createdAtAfter: new Date(Date.now() + 60_000),
    });

    // The count is still the account's whole history.
    expect(page).toEqual({ submissions: [], total: 3 });
  });

  test('refreshes older submissions whose tasks changed after tasksUpdatedAfter', async () => {
    const cursor = new Date();
    await new Promise(resolve => setTimeout(resolve, 10));

    tlcTask.set('case_id', 'TLC-99999');
    await tlcTask.save();

    const Task = Parse.Object.extend('tasks');
    const added = new Task();
    added.set('submission', withoutTasks);
    added.set('action', 'submit 311 illegal parking complaint');
    added.set('case_id', 'NYPD-54321');
    await added.save();

    const { submissions, total } = await getSubmissionsWithTasks({
      authenticate,
      createdAtAfter: new Date(Date.now() + 60_000),
      tasksUpdatedAfter: cursor,
    });

    expect(total).toBe(3);
    expect(submissions.map(submission => submission.objectId)).toEqual([
      withTasks.id,
      withoutTasks.id,
    ]);
    expect(submissions[0].tasks).toContainEqual(
      expect.objectContaining({ objectId: tlcTask.id, case_id: 'TLC-99999' }),
    );
    expect(submissions[1]).toMatchObject({
      objectId: withoutTasks.id,
      tasks: [
        {
          objectId: added.id,
          action: 'submit 311 illegal parking complaint',
          case_id: 'NYPD-54321',
        },
      ],
    });
  });
});
