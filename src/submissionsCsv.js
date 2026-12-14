// The tab-separated table behind the Previous Submissions CSV download.
//
// The columns are the keys of every row in first-seen order, every cell is
// enclosed in double quotes, objects (including null) become JSON, and an
// undefined value is an empty cell. The format matches the file the list
// used to build in the browser, so old and new downloads read the same way.
const cell = value => {
  if (value === undefined) {
    return '""';
  }
  const text =
    typeof value === 'object' ? JSON.stringify(value) : String(value);
  return `"${text}"`;
};

const columnsOf = submissions => {
  const seen = new Set();
  const columns = [];
  submissions.forEach(submission => {
    Object.keys(submission).forEach(key => {
      if (!seen.has(key)) {
        seen.add(key);
        columns.push(key);
      }
    });
  });
  return columns;
};

export default function submissionsCsv(submissions) {
  const columns = columnsOf(submissions);
  const lines = [
    columns.map(cell),
    ...submissions.map(submission =>
      columns.map(column => cell(submission[column])),
    ),
  ].map(cells => cells.join('\t'));

  // Mark the file as UTF-8 with a BOM so spreadsheet programs decode
  // non-ASCII text correctly. Built from its code point so the source holds
  // no invisible character of its own.
  const bom = String.fromCharCode(0xfeff);
  return `${bom}${lines.join('\n')}`;
}
