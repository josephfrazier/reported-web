import React from 'react';
import PropTypes from 'prop-types';
import SubmissionDetails from './SubmissionDetails.js';

class PreviousSubmissionsList extends React.Component {
  shouldComponentUpdate(nextProps) {
    return (
      this.props.submissions !== nextProps.submissions ||
      this.props.onDeleteSubmission !== nextProps.onDeleteSubmission ||
      this.props.onEditSubmission !== nextProps.onEditSubmission ||
      this.props.isLoading !== nextProps.isLoading ||
      this.props.hasLoadedPreviousSubmissions !==
        nextProps.hasLoadedPreviousSubmissions ||
      this.props.hasMore !== nextProps.hasMore ||
      this.props.onLoadMore !== nextProps.onLoadMore ||
      this.props.isLoadingAll !== nextProps.isLoadingAll ||
      this.props.onLoadAll !== nextProps.onLoadAll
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
      isLoadingAll,
      onLoadAll,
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
          <>
            <button type="button" onClick={onLoadMore} disabled={isLoading}>
              {isLoading && !isLoadingAll ? 'Loading...' : 'Load more'}
            </button>{' '}
            <button type="button" onClick={onLoadAll} disabled={isLoading}>
              {isLoadingAll ? 'Loading all...' : 'Load all'}
            </button>
          </>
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
  isLoadingAll: PropTypes.bool.isRequired,
  onLoadAll: PropTypes.func.isRequired,
};

export default PreviousSubmissionsList;
