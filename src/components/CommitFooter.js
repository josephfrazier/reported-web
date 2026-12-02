import React from 'react';
import PropTypes from 'prop-types';

const CommitFooter = ({ commitHash }) => {
  if (!commitHash) {
    return null;
  }

  return (
    <div
      style={{
        clear: 'both',
        textAlign: 'center',
        fontSize: '0.75rem',
        color: '#999',
        paddingTop: '1rem',
      }}
    >
      <a
        href={`https://github.com/josephfrazier/reported-web/commit/${commitHash}`}
        target="_blank"
        rel="noopener noreferrer"
        // marx.css colours anchors blue and strips their underline, so keep
        // the footer's grey and put the underline back to mark the hash as a
        // link.
        style={{ color: 'inherit', textDecoration: 'underline' }}
      >
        {commitHash}
      </a>
    </div>
  );
};

CommitFooter.propTypes = {
  commitHash: PropTypes.string,
};

CommitFooter.defaultProps = {
  commitHash: null,
};

export default CommitFooter;
