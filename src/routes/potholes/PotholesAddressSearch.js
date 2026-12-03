import React from 'react';
import PropTypes from 'prop-types';
import s from './Potholes.css';

const MIN_QUERY_LENGTH = 3;
const DEBOUNCE_MS = 250;
const BLUR_CLOSE_MS = 150;

export default class PotholesAddressSearch extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      query: '',
      results: [],
      activeIndex: -1,
      isOpen: false,
      error: null,
    };
    this.mounted = false;
    this.timer = null;
    this.blurTimer = null;
    this.requestId = 0;
    this.controller = null;
  }

  componentDidMount() {
    this.mounted = true;
  }

  componentWillUnmount() {
    this.mounted = false;
    clearTimeout(this.timer);
    clearTimeout(this.blurTimer);
    this.controller?.abort();
  }

  select = result => {
    const { onSelect } = this.props;
    this.setState({
      query: result.label,
      results: [],
      activeIndex: -1,
      isOpen: false,
      error: null,
    });
    onSelect(result);
  };

  search = async (text, requestId) => {
    const controller =
      typeof AbortController === 'undefined' ? null : new AbortController();
    this.controller = controller;
    try {
      const response = await fetch(
        `/api/potholes/geosearch?text=${encodeURIComponent(text)}`,
        { credentials: 'same-origin', signal: controller?.signal },
      );
      if (!response.ok) {
        throw new Error(`Address search failed (${response.status}).`);
      }
      const data = await response.json();
      if (!this.mounted || requestId !== this.requestId) {
        return;
      }
      this.setState({
        results: data.results || [],
        activeIndex: -1,
        isOpen: true,
      });
    } catch (error) {
      if (error.name === 'AbortError') {
        return;
      }
      console.error({ feature: 'potholes', error });
      if (this.mounted && requestId === this.requestId) {
        this.setState({
          results: [],
          isOpen: false,
          error: 'Could not search for that address.',
        });
      }
    }
  };

  handleChange = event => {
    const query = event.target.value;
    const requestId = this.requestId + 1;
    this.requestId = requestId;
    clearTimeout(this.timer);
    this.controller?.abort();
    this.setState({
      query,
      results: [],
      activeIndex: -1,
      isOpen: true,
      error: null,
    });
    const text = query.trim();
    if (text.length < MIN_QUERY_LENGTH) {
      return;
    }
    this.timer = setTimeout(() => this.search(text, requestId), DEBOUNCE_MS);
  };

  handleKeyDown = event => {
    const { results, activeIndex, isOpen } = this.state;
    if (event.key === 'Escape') {
      this.setState({ isOpen: false, activeIndex: -1 });
      return;
    }
    if (!isOpen || results.length === 0) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.setState({ activeIndex: (activeIndex + 1) % results.length });
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.setState({
        activeIndex: activeIndex <= 0 ? results.length - 1 : activeIndex - 1,
      });
    } else if (event.key === 'Enter' && activeIndex >= 0) {
      event.preventDefault();
      this.select(results[activeIndex]);
    }
  };

  handleFocus = () => {
    clearTimeout(this.blurTimer);
    if (this.state.results.length > 0) {
      this.setState({ isOpen: true });
    }
  };

  handleBlur = () => {
    // A result's mousedown fires before the input's blur; close after a short
    // delay so the selection still lands.
    clearTimeout(this.blurTimer);
    this.blurTimer = setTimeout(() => {
      if (this.mounted) {
        this.setState({ isOpen: false });
      }
    }, BLUR_CLOSE_MS);
  };

  render() {
    const { query, results, activeIndex, isOpen, error } = this.state;
    const showResults = isOpen && results.length > 0;
    return (
      <div className={s['address-search']}>
        <input
          className={s['address-search-input']}
          type="text"
          value={query}
          placeholder="Search for an address"
          aria-label="Search for an address"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showResults}
          aria-controls="potholes-address-results"
          aria-activedescendant={
            activeIndex >= 0
              ? `potholes-address-result-${activeIndex}`
              : undefined
          }
          autoComplete="off"
          onChange={this.handleChange}
          onKeyDown={this.handleKeyDown}
          onFocus={this.handleFocus}
          onBlur={this.handleBlur}
        />
        {showResults && (
          <ul
            className={s['address-search-results']}
            id="potholes-address-results"
            role="listbox"
          >
            {results.map((result, index) => (
              <li
                className={
                  index === activeIndex
                    ? s['address-search-result-active']
                    : s['address-search-result']
                }
                id={`potholes-address-result-${index}`}
                key={`${result.label}:${result.latitude}:${result.longitude}`}
                role="option"
                aria-selected={index === activeIndex}
                tabIndex={-1}
                onMouseDown={event => {
                  // Keep the input focused so the blur timer cannot close the
                  // list before this selection runs.
                  event.preventDefault();
                  this.select(result);
                }}
                onMouseEnter={() => this.setState({ activeIndex: index })}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    this.select(result);
                  }
                }}
              >
                {result.label}
              </li>
            ))}
          </ul>
        )}
        {error && <p className={s['address-search-error']}>{error}</p>}
      </div>
    );
  }
}

PotholesAddressSearch.propTypes = {
  onSelect: PropTypes.func.isRequired,
};
