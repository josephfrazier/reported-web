// The tab-separated table behind both Previous Submissions downloads.
//
// The loaded-pages link is rendered by react-csv in the browser; these rules
// mirror it: the columns are the keys of every row in first-seen order, every
// cell is enclosed in double quotes, objects (including null) become JSON, and
// an undefined value is an empty cell. Keeping the same format here lets the
// server build the "download all" file without sending the browser every
// submission first.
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

  // react-csv marks the file as UTF-8 with a BOM by default. Built from its
  // code point so the source holds no invisible character of its own.
  const bom = String.fromCharCode(0xfeff);
  return `${bom}${lines.join('\n')}`;
}
