/**
 * @jest-environment node
 */

import reviewAppSentryFields from './reviewAppSentryFields.js';

describe('reviewAppSentryFields', () => {
  test('sends both the branch and the PR link for a review app', () => {
    expect(
      reviewAppSentryFields({
        branch: 'review-app-tags',
        prUrl: 'https://github.com/josephfrazier/reported-web/pull/1246',
      }),
    ).toEqual({
      heroku_branch: 'review-app-tags',
      heroku_pr: 'https://github.com/josephfrazier/reported-web/pull/1246',
    });
  });

  test('sends the branch when Heroku provides no PR link', () => {
    expect(
      reviewAppSentryFields({ branch: 'dependabot/npm_and_yarn/foo-1.2.3' }),
    ).toEqual({
      heroku_branch: 'dependabot/npm_and_yarn/foo-1.2.3',
    });
  });

  test('sends the PR link when Heroku provides no branch', () => {
    expect(
      reviewAppSentryFields({
        prUrl: 'https://github.com/josephfrazier/reported-web/pull/1246',
      }),
    ).toEqual({
      heroku_pr: 'https://github.com/josephfrazier/reported-web/pull/1246',
    });
  });

  test('sends nothing outside a review app', () => {
    expect(reviewAppSentryFields({})).toEqual({});
    expect(reviewAppSentryFields()).toEqual({});
  });
});
