import React from 'react';
import { act } from 'react-dom/test-utils';
import ShallowRenderer from 'react-test-renderer/shallow';
import PotholesAddressSearch from './PotholesAddressSearch.js';

const GEOSEARCH_URL = 'https://geosearch.planninglabs.nyc/v2/autocomplete';

const features = [
  {
    properties: {
      label: '55 WATER STREET, New York, NY, USA',
      name: '55 WATER STREET',
      housenumber: '55',
      street: 'WATER STREET',
    },
    geometry: { coordinates: [-74.00907, 40.703236] },
  },
];

const results = [
  {
    label: '55 WATER STREET, New York, NY, USA',
    name: '55 WATER STREET',
    housenumber: '55',
    street: 'WATER STREET',
    latitude: 40.703236,
    longitude: -74.00907,
  },
];

describe('PotholesAddressSearch', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = global.fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  const render = onSelect => {
    const renderer = new ShallowRenderer();
    act(() => {
      renderer.render(<PotholesAddressSearch onSelect={onSelect} />);
    });
    const instance = renderer.getMountedInstance();
    // ShallowRenderer does not run componentDidMount for this component.
    act(() => {
      instance.componentDidMount();
    });
    return instance;
  };

  const mockFetch = payload => {
    const fetch = jest.fn(async () => ({
      ok: true,
      json: async () => payload,
    }));
    global.fetch = fetch;
    return fetch;
  };

  test('shows suggestions from the city geosearch directly', async () => {
    const fetch = mockFetch({ features });
    const instance = render(jest.fn());

    instance.requestId = 1;
    await act(async () => {
      await instance.search('55 Water', 1);
    });

    const [url, options] = fetch.mock.calls[0];
    expect(String(url).startsWith(`${GEOSEARCH_URL}?`)).toBe(true);
    expect(options).toEqual(expect.objectContaining({ credentials: 'omit' }));
    expect(instance.state.results).toEqual(results);
    expect(instance.state.isOpen).toBe(true);
  });

  test('selects a suggestion with the keyboard', async () => {
    mockFetch({ features });
    const onSelect = jest.fn();
    const instance = render(onSelect);

    instance.requestId = 1;
    await act(async () => {
      await instance.search('55 Water', 1);
    });

    act(() => {
      instance.handleKeyDown({ key: 'ArrowDown', preventDefault: jest.fn() });
    });
    act(() => {
      instance.handleKeyDown({ key: 'Enter', preventDefault: jest.fn() });
    });

    expect(onSelect).toHaveBeenCalledWith(results[0]);
    expect(instance.state.query).toBe(results[0].label);
    expect(instance.state.isOpen).toBe(false);
  });

  test('does not search for fewer than three characters', () => {
    const fetch = mockFetch({ features });
    const instance = render(jest.fn());

    act(() => {
      instance.handleChange({ target: { value: '55' } });
    });

    expect(fetch).not.toHaveBeenCalled();
    expect(instance.state.results).toEqual([]);
  });

  test('ignores a response for an older query', async () => {
    mockFetch({ features });
    const instance = render(jest.fn());

    instance.requestId = 2;
    await act(async () => {
      await instance.search('55 Water', 1);
    });

    expect(instance.state.results).toEqual([]);
  });

  test('shows an error when both providers fail', async () => {
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const fetch = jest.fn(async () => {
      throw new Error('providers down');
    });
    global.fetch = fetch;
    const instance = render(jest.fn());

    instance.requestId = 1;
    await act(async () => {
      await instance.search('55 Water', 1);
    });

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(instance.state.results).toEqual([]);
    expect(instance.state.isOpen).toBe(false);
    expect(instance.state.error).toBe('Could not search for that address.');
    consoleError.mockRestore();
  });
});
