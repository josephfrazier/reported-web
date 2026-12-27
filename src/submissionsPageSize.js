// How many submissions a page of the Previous Submissions list holds. The
// server fixes the page size so a client cannot ask for the whole history at
// once (see the /submissions route); the client shows the same number of rows
// when it renders a cached history.
const SUBMISSIONS_PAGE_SIZE = 100;

export default SUBMISSIONS_PAGE_SIZE;
