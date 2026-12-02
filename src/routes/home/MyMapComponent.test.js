import React from 'react';
import { act } from 'react-dom/test-utils';
import ShallowRenderer from 'react-test-renderer/shallow';
import { MyMapComponentBase } from './Home.js';

describe('MyMapComponentBase', () => {
  const callbacks = {
    onRef: jest.fn(),
    onCenterChanged: jest.fn(),
    onDragStart: jest.fn(),
    onDragEnd: jest.fn(),
    onAutocompleteMounted: jest.fn(),
    onSearchInputMounted: jest.fn(),
    onPlacesChanged: jest.fn(),
  };

  test('holds the center still through a drag, then releases it', () => {
    const renderer = new ShallowRenderer();
    const render = position =>
      renderer.render(
        <MyMapComponentBase {...callbacks} position={position} />,
      );

    act(() => {
      render({ lat: 40.7, lng: -74 });
    });
    const initialCenter = renderer.getRenderOutput().props.center;
    expect(initialCenter).toEqual({ lat: 40.7, lng: -74 });

    act(() => renderer.getRenderOutput().props.onDragStart());
    expect(callbacks.onDragStart).toHaveBeenCalled();

    // Home stores each center change in `position`; the marker follows it,
    // but the controlled center must not, or Google Maps cancels the drag.
    act(() => {
      render({ lat: 40.71, lng: -74.01 });
    });
    const draggedCenter = renderer.getRenderOutput().props.center;
    expect(draggedCenter).toBe(initialCenter);
    expect(renderer.getRenderOutput().props.children[0].props.position).toEqual(
      {
        lat: 40.71,
        lng: -74.01,
      },
    );

    act(() => renderer.getRenderOutput().props.onDragEnd());
    expect(callbacks.onDragEnd).toHaveBeenCalled();
    act(() => {
      render({ lat: 40.71, lng: -74.01 });
    });
    const releasedCenter = renderer.getRenderOutput().props.center;
    expect(releasedCenter).toEqual({ lat: 40.71, lng: -74.01 });
    expect(releasedCenter).not.toBe(initialCenter);
  });

  test('moves the center when the position changes outside a drag', () => {
    const renderer = new ShallowRenderer();
    const render = position =>
      renderer.render(
        <MyMapComponentBase {...callbacks} position={position} />,
      );

    act(() => {
      render({ lat: 40.7, lng: -74 });
    });
    const initialCenter = renderer.getRenderOutput().props.center;
    act(() => {
      render({ lat: 40.8, lng: -73.9 });
    });
    const nextCenter = renderer.getRenderOutput().props.center;
    expect(nextCenter).toEqual({ lat: 40.8, lng: -73.9 });
    expect(nextCenter).not.toBe(initialCenter);
  });
});
