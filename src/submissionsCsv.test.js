import submissionsCsv from './submissionsCsv.js';

describe('submissionsCsv', () => {
  test('writes the union of the rows keys as quoted, tab-separated columns', () => {
    const csv = submissionsCsv([
      { objectId: 'b', count: 1 },
      { objectId: 'a', note: null, tasks: [{ id: 1 }] },
    ]);

    expect(csv).toBe(
      '\uFEFF"objectId"\t"count"\t"note"\t"tasks"\n' +
        '"b"\t"1"\t""\t""\n' +
        '"a"\t""\t"null"\t"[{"id":1}]"',
    );
  });

  test('keeps falsy values as cells instead of blanking them', () => {
    const csv = submissionsCsv([
      { count: 0, testify: false, note: '', missing: undefined },
    ]);

    expect(csv).toBe(
      '\uFEFF"count"\t"testify"\t"note"\t"missing"\n"0"\t"false"\t""\t""',
    );
  });
});
