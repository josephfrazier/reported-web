import React from 'react';
import PropTypes from 'prop-types';
import { CSVLink } from 'react-csv';
import SubmissionDetails from './SubmissionDetails.js';

const objectMap = (obj, fn) =>
  Object.fromEntries(Object.entries(obj).map(([k, v], i) => [k, fn(v, k, i)]));

class PreviousSubmissionsList extends React.Component {
  constructor(props) {
    super(props);

    this.state = {
      // react-csv's CSVLink computes its href (a blob URL) during render on
      // the client, so rendering it during SSR/hydration produces an href=""
      // on the server and a blob: URL on the client, causing a hydration
      // mismatch warning. Render it only after the component mounts.
      isMounted: false,
    };
  }

  componentDidMount() {
    this.setState({ isMounted: true });
  }

  shouldComponentUpdate(nextProps, nextState) {
    return (
      this.props.submissions !== nextProps.submissions ||
      this.props.onDeleteSubmission !== nextProps.onDeleteSubmission ||
      this.props.onEditSubmission !== nextProps.onEditSubmission ||
      this.props.isLoading !== nextProps.isLoading ||
      this.props.hasLoadedPreviousSubmissions !==
        nextProps.hasLoadedPreviousSubmissions ||
      this.props.hasMore !== nextProps.hasMore ||
      this.props.onLoadMore !== nextProps.onLoadMore ||
      this.state.isMounted !== nextState.isMounted
    );
  }

  render() {
    const {
      submissions,
      onDeleteSubmission,
      onEditSubmission,
      isLoading,
      hasLoadedPreviousSubmissions,
      hasMore,
      onLoadMore,
    } = this.props;

    // Keep already-rendered (possibly cached) submissions visible while a
    // background refresh is in flight.
    if (isLoading && submissions.length === 0) {
      return 'Loading submissions...';
    }

    if (hasLoadedPreviousSubmissions && submissions.length === 0) {
      return 'No previous submissions found.';
    }

    return (
      <>
        {/* react-csv marks the file as UTF-8 with a BOM by default; state it
            so the downloaded file's BOM is visible in the code. */}
        {this.state.isMounted && (
          <CSVLink
            separator="	"
            filename="previous-submissions-loaded.csv"
            uFEFF
            data={submissions.map(submission =>
              objectMap(submission, value =>
                typeof value === 'object' ? JSON.stringify(value) : value,
              ),
            )}
          >
            Download loaded as CSV
          </CSVLink>
        )}{' '}
        <a href="/submissions.csv" download="previous-submissions-all.csv">
          Download all as CSV
        </a>
        <ul>
          {submissions.map(submission => (
            <li key={submission.objectId}>
              <SubmissionDetails
                submission={submission}
                onDeleteSubmission={onDeleteSubmission}
                onEditSubmission={onEditSubmission}
              />
            </li>
          ))}
        </ul>
        {hasMore && (
          <button type="button" onClick={onLoadMore} disabled={isLoading}>
            {isLoading ? 'Loading...' : 'Load more'}
          </button>
        )}
      </>
    );
  }
}

PreviousSubmissionsList.propTypes = {
  hasLoadedPreviousSubmissions: PropTypes.bool.isRequired,
  isLoading: PropTypes.bool.isRequired,
  submissions: PropTypes.arrayOf(
    PropTypes.shape({
      objectId: PropTypes.string,
    }),
  ).isRequired,
  onDeleteSubmission: PropTypes.func.isRequired,
  onEditSubmission: PropTypes.func.isRequired,
  hasMore: PropTypes.bool.isRequired,
  onLoadMore: PropTypes.func.isRequired,
};

export default PreviousSubmissionsList;
