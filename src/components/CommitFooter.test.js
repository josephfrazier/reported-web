/**
 * @jest-environment node
 */
import React from 'react';
import renderer from 'react-test-renderer';

import CommitFooter from './CommitFooter.js';

describe('CommitFooter', () => {
  test('links to the commit', () => {
    const tree = renderer.create(<CommitFooter commitHash="abc123" />).toJSON();

    expect(tree.type).toBe('div');
    expect(tree.children).toHaveLength(1);
    const [link] = tree.children;
    expect(link.type).toBe('a');
    expect(link.props.href).toBe(
      'https://github.com/josephfrazier/reported-web/commit/abc123',
    );
    expect(link.children).toEqual(['abc123']);
  });

  test('renders nothing without a hash', () => {
    expect(renderer.create(<CommitFooter />).toJSON()).toBeNull();
  });
});
