import submissionsCsv from './submissionsCsv.js';

describe('submissionsCsv', () => {
  test('writes the union of the rows keys as quoted, tab-separated columns', () => {
    const csv = submissionsCsv([
      { objectId: 'b', count: 1 },
      { objectId: 'a', note: null, tasks: [{ id: 1 }] },
    ]);

    expect(csv).toBe(
      '﻿"objectId"\t"count"\t"note"\t"tasks"\n' +
        '"b"\t"1"\t""\t""\n' +
        '"a"\t""\t"null"\t"[{"id":1}]"',
    );
  });

  test('returns only the BOM when there is nothing to write', () => {
    expect(submissionsCsv([])).toBe('﻿');
  });
});
