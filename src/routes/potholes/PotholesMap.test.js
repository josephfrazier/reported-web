import React from 'react';
import { act } from 'react-dom/test-utils';
import ShallowRenderer from 'react-test-renderer/shallow';
import { PotholesMapBase } from './PotholesMap.js';

describe('PotholesMapBase', () => {
  const callbacks = {
    onRef: jest.fn(),
    onMapClick: jest.fn(),
    onCenterChanged: jest.fn(),
    onDragEnd: jest.fn(),
    onAutocompleteMounted: jest.fn(),
    onPlacesChanged: jest.fn(),
  };

  const renderMap = (renderer, { center, marker }) =>
    renderer.render(
      <PotholesMapBase {...callbacks} center={center} marker={marker} />,
    );

  test('holds the center still through a drag, then releases it', () => {
    const renderer = new ShallowRenderer();

    act(() => {
      renderMap(renderer, { center: { lat: 40.7, lng: -74 }, marker: null });
    });
    const initialCenter = renderer.getRenderOutput().props.center;
    expect(initialCenter).toEqual({ lat: 40.7, lng: -74 });
    expect(renderer.getRenderOutput().props.children[0].props.position).toEqual(
      { lat: 40.7, lng: -74 },
    );

    act(() => renderer.getRenderOutput().props.onDragStart());

    // The page moves the marker on each center change; the controlled
    // center must hold, or Google Maps cancels the drag.
    act(() => {
      renderMap(renderer, {
        center: { lat: 40.71, lng: -74.01 },
        marker: { lat: 40.71, lng: -74.01 },
      });
    });
    const draggedCenter = renderer.getRenderOutput().props.center;
    expect(draggedCenter).toBe(initialCenter);
    expect(renderer.getRenderOutput().props.children[0].props.position).toEqual(
      { lat: 40.71, lng: -74.01 },
    );

    act(() => renderer.getRenderOutput().props.onDragEnd());
    expect(callbacks.onDragEnd).toHaveBeenCalled();
    act(() => {
      renderMap(renderer, {
        center: { lat: 40.71, lng: -74.01 },
        marker: { lat: 40.71, lng: -74.01 },
      });
    });
    const releasedCenter = renderer.getRenderOutput().props.center;
    expect(releasedCenter).toEqual({ lat: 40.71, lng: -74.01 });
    expect(releasedCenter).not.toBe(initialCenter);
  });

  test('moves the center when the center prop changes outside a drag', () => {
    const renderer = new ShallowRenderer();

    act(() => {
      renderMap(renderer, { center: { lat: 40.7, lng: -74 }, marker: null });
    });
    const initialCenter = renderer.getRenderOutput().props.center;

    act(() => {
      renderMap(renderer, {
        center: { lat: 40.8, lng: -73.9 },
        marker: { lat: 40.8, lng: -73.9 },
      });
    });
    const nextCenter = renderer.getRenderOutput().props.center;
    expect(nextCenter).toEqual({ lat: 40.8, lng: -73.9 });
    expect(nextCenter).not.toBe(initialCenter);
  });
});
