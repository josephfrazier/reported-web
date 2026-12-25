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
    isLoadingAll: false,
    onLoadAll: () => {},
  };

  const wrap = children => (
    <App context={{ insertCss: () => {}, fetch: () => {}, pathname: '' }}>
      {children}
    </App>
  );

  const buttonByText = (tree, text) =>
    tree.root
      .findAllByType('button')
      .find(button => button.children.join('') === text);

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

    const loadMore = buttonByText(tree, 'Load more');
    expect(loadMore).toBeDefined();

    renderer.act(() => {
      loadMore.props.onClick();
    });
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  test('offers Load all and calls onLoadAll', () => {
    const onLoadAll = jest.fn();
    const tree = renderer.create(
      wrap(
        <PreviousSubmissionsList {...props} hasMore onLoadAll={onLoadAll} />,
      ),
    );

    const loadAll = buttonByText(tree, 'Load all');
    expect(loadAll).toBeDefined();

    renderer.act(() => {
      loadAll.props.onClick();
    });
    expect(onLoadAll).toHaveBeenCalledTimes(1);
  });

  test('disables both buttons while the next page is loading', () => {
    const tree = renderer.create(
      wrap(
        <PreviousSubmissionsList
          {...props}
          hasMore
          isLoading
          onLoadMore={() => {}}
          onLoadAll={() => {}}
        />,
      ),
    );

    tree.root
      .findAllByType('button')
      .forEach(button => expect(button.props.disabled).toBe(true));
    expect(buttonByText(tree, 'Loading...')).toBeDefined();
    expect(buttonByText(tree, 'Load all')).toBeDefined();
  });

  test('shows Load all progress while the whole history is loading', () => {
    const tree = renderer.create(
      wrap(
        <PreviousSubmissionsList
          {...props}
          hasMore
          isLoading
          isLoadingAll
          onLoadMore={() => {}}
          onLoadAll={() => {}}
        />,
      ),
    );

    expect(buttonByText(tree, 'Load more')).toBeDefined();
    expect(buttonByText(tree, 'Loading all...')).toBeDefined();
  });

  test('shows no load buttons when there are no more pages', () => {
    const tree = renderer.create(wrap(<PreviousSubmissionsList {...props} />));

    expect(tree.root.findAllByType('button')).toHaveLength(0);
  });
});
