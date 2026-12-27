// Sentry scope fields that identify a Heroku review app. Tags show on issues.
// Attributes show on Sentry Logs.
export default function reviewAppSentryFields({ branch, prNumber } = {}) {
  const fields = {};
  if (branch) {
    fields.heroku_branch = branch;
  }
  if (prNumber) {
    fields.heroku_pr = String(prNumber);
  }
  return fields;
}
