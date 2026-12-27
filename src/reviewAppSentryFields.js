// Sentry scope fields that identify a Heroku review app. Tags show on issues.
// Attributes show on Sentry Logs.
export default function reviewAppSentryFields({ branch, prUrl } = {}) {
  const fields = {};
  if (branch) {
    fields.heroku_branch = branch;
  }
  if (prUrl) {
    fields.heroku_pr = prUrl;
  }
  return fields;
}
