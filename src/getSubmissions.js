import Parse from 'parse/node';

import accountIdentifiers from './accountIdentifiers.js';

// How many submissions a page of the Previous Submissions list holds. The
// server fixes the page size so a client cannot ask for the whole history at
// once (see the /submissions route).
export const SUBMISSIONS_PAGE_SIZE = 100;

const INVALID_CREATED_AT_AFTER_MESSAGE =
  'Query parameter "createdAtAfter" must be an ISO 8601 timestamp.';

// Parse the optional `createdAtAfter` cursor the client sends with a cached
// list: the newest `createdAt` it already has.
export const parseCreatedAtAfterParam = value => {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new Error(INVALID_CREATED_AT_AFTER_MESSAGE);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(INVALID_CREATED_AT_AFTER_MESSAGE);
  }
  return date;
};

// The query for the submissions this reporter may see, newest first. The
// caller adds the page's limit and skip.
function submissionsQuery(user) {
  const Submission = Parse.Object.extend('submission');
  // Both of the account's identifiers (username and email) are matched, not
  // just the username: logIn() accepts either, and a mobile account's
  // username is not always the address that ends up on its reports. See
  // accountIdentifiers.js.
  const identifiers = accountIdentifiers(user);

  // Search by "Username" (email address) to show submissions made by all
  // users with the same email, since the web and mobile clients create
  // separate users.
  const usernameQuery = new Parse.Query(Submission);
  usernameQuery.containedIn('Username', identifiers);

  // Also search by "email" since submissions from iOS clients don't always
  // have this set.
  const emailQuery = new Parse.Query(Submission);
  emailQuery.containedIn('email', identifiers);

  // The native clients set the `user` pointer but not always either address
  // field, so their submissions would otherwise be invisible to their own
  // reporter. The pointer names the creating account exactly, so it needs
  // no identifier matching.
  const pointerQuery = new Parse.Query(Submission);
  pointerQuery.equalTo('user', user);

  const query = Parse.Query.or(usernameQuery, emailQuery, pointerQuery);
  // Sort by when the photo was taken (timeofreport), newest first, and break
  // ties by when the submission was created (createdAt), newest first, so a
  // later submission appears before an earlier one with the same photo
  // timestamp. NOTE: ParseQuery.descending() resets _order each call, so
  // both keys must be passed together.
  query.descending(['timeofreport', 'createdAt']);
  return query;
}

// `authenticate` is injected for testability; in production it comes from
// src/session.js, so the query runs for whoever the request is authenticated
// as.
//
// Resolves to `{ results, total }`: one page of the reporter's submissions and
// how many there are in all, so the list can tell whether another page exists
// without fetching the whole history.
const getSubmissions = ({
  authenticate,
  skip = 0,
  limit,
  createdAtAfter = null,
}) =>
  authenticate().then(({ user }) => {
    const pageQuery = submissionsQuery(user);
    // Incremental sync: only rows created since the cached list's newest row.
    // This uses createdAt rather than timeofreport because a report can be
    // submitted much later than the violation it describes.
    if (createdAtAfter) {
      pageQuery.greaterThanOrEqualTo('createdAt', createdAtAfter);
    }
    if (skip > 0) {
      pageQuery.skip(skip);
    }
    // Ordinary requests return one page; an incremental sync asks for every
    // row created since the cache's cursor in one response, because the client
    // merges the whole batch at once.
    pageQuery.limit(
      limit ??
        (createdAtAfter ? Number.MAX_SAFE_INTEGER : SUBMISSIONS_PAGE_SIZE),
    );
    // Submissions' ACLs name only the Parse user that created them, and the
    // mobile clients create a separate user for the same reporter (see the
    // Username/email matching above). A query as the logged-in user would
    // therefore hide every mobile submission, so this read uses the master
    // key. The count comes from its own query because count() ignores the
    // page's limit and skip.
    return Promise.all([
      pageQuery.find({ useMasterKey: true }),
      submissionsQuery(user).count({ useMasterKey: true }),
    ]).then(([results, total]) => ({ results, total }));
  });

export default getSubmissions;
