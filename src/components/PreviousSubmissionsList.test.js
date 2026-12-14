import React from 'react';
import renderer from 'react-test-renderer';
import ReactDOMServer from 'react-dom/server';
import App from './App.js';
import PreviousSubmissionsList from './PreviousSubmissionsList.js';

describe('PreviousSubmissionsList', () => {
  const props = {
    isLoading: false,
    hasLoadedPreviousSubmissions: true,
    submissions: [
      {
        objectId: 'objectId',
        reqnumber: 'reqnumber',
        timeofreport: new Date(Date.now()).toISOString(),
      },
    ],
    onDeleteSubmission: () => {},
    onEditSubmission: () => {},
    hasMore: false,
    onLoadMore: () => {},
  };

  const wrap = children => (
    <App context={{ insertCss: () => {}, fetch: () => {}, pathname: '' }}>
      {children}
    </App>
  );

  test('renders the all-submissions link on the server', () => {
    const html = ReactDOMServer.renderToString(
      wrap(<PreviousSubmissionsList {...props} />),
    );
    expect(html).toContain('Download all as CSV');
    expect(html).toContain('href="/submissions.csv"');
  });

  test('links the all-submissions download to the CSV route', () => {
    const tree = renderer.create(wrap(<PreviousSubmissionsList {...props} />));

    const link = tree.root.findByProps({ href: '/submissions.csv' });
    expect(link.children).toEqual(['Download all as CSV']);
  });

  test('offers Load more while another page exists and calls onLoadMore', () => {
    const onLoadMore = jest.fn();
    const tree = renderer.create(
      wrap(
        <PreviousSubmissionsList {...props} hasMore onLoadMore={onLoadMore} />,
      ),
    );

    const button = tree.root.findByType('button');
    expect(button.children).toEqual(['Load more']);

    renderer.act(() => {
      button.props.onClick();
    });
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  test('disables Load more while the next page is loading', () => {
    const tree = renderer.create(
      wrap(
        <PreviousSubmissionsList
          {...props}
          hasMore
          isLoading
          onLoadMore={() => {}}
        />,
      ),
    );

    const button = tree.root.findByType('button');
    expect(button.props.disabled).toBe(true);
    expect(button.children).toEqual(['Loading...']);
  });

  test('shows no Load more when there are no more pages', () => {
    const tree = renderer.create(wrap(<PreviousSubmissionsList {...props} />));

    expect(tree.root.findAllByType('button')).toHaveLength(0);
  });
});
