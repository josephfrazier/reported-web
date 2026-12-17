import { mergeSubmissions, newestCreatedAt } from './submissionsSync.js';

const submission = (objectId, timeofreport, createdAt) => ({
  objectId,
  timeofreport,
  createdAt,
});

describe('newestCreatedAt', () => {
  test('returns null for an empty list', () => {
    expect(newestCreatedAt([])).toBeNull();
  });

  test('returns the latest createdAt regardless of list order', () => {
    const list = [
      submission('a', '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z'),
      submission('b', '2026-01-01T00:00:00.000Z', '2026-01-05T12:00:00.000Z'),
      submission('c', '2026-01-03T00:00:00.000Z', '2026-01-03T00:00:00.000Z'),
    ];
    expect(newestCreatedAt(list)).toEqual(new Date('2026-01-05T12:00:00.000Z'));
  });

  test('returns null when any row lacks a usable createdAt', () => {
    expect(
      newestCreatedAt([
        submission('a', '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00Z'),
        submission('b', '2026-01-01T00:00:00.000Z', undefined),
      ]),
    ).toBeNull();
    expect(
      newestCreatedAt([
        submission('a', '2026-01-02T00:00:00.000Z', 'not a date'),
      ]),
    ).toBeNull();
  });
});

describe('mergeSubmissions', () => {
  test('sorts cached and fresh rows like the server: timeofreport, then createdAt', () => {
    const cached = [
      submission('b', '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z'),
      submission('a', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
    ];
    const fresh = [
      submission('c', '2026-01-03T00:00:00.000Z', '2026-01-04T00:00:00.000Z'),
      submission('a2', '2026-01-01T00:00:00.000Z', '2026-01-05T00:00:00.000Z'),
    ];

    expect(
      mergeSubmissions(cached, fresh).map(({ objectId }) => objectId),
    ).toEqual(['c', 'b', 'a2', 'a']);
  });

  test('places a newly created row with an older violation time where the server would', () => {
    const cached = [
      submission('new', '2026-02-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z'),
      submission('old', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
    ];
    // Submitted in February for a January violation.
    const fresh = [
      submission(
        'late',
        '2026-01-15T00:00:00.000Z',
        '2026-02-10T00:00:00.000Z',
      ),
    ];

    expect(
      mergeSubmissions(cached, fresh).map(({ objectId }) => objectId),
    ).toEqual(['new', 'late', 'old']);
  });

  test('lets a fresh version of a cached row replace the cached one', () => {
    const cached = [
      submission('a', '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z'),
    ];
    const serverRow = {
      ...cached[0],
      tasks: [{ objectId: 'task-1' }],
      status: 1,
    };

    expect(mergeSubmissions(cached, [serverRow])).toEqual([serverRow]);
  });

  test('keeps cached rows when the server returns no fresh rows', () => {
    const cached = [
      submission('b', '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z'),
      submission('a', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
    ];

    expect(mergeSubmissions(cached, [])).toEqual(cached);
  });
});
