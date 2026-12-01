import React from 'react';
import ReactDOM from 'react-dom';
import PropTypes from 'prop-types';
import { MAP } from 'react-google-maps/lib/constants';

// Google's SearchBox widget cannot keep its predictions inside a region: the
// `bounds` option only biases them, so a search for a name that also occurs
// outside NYC (e.g. "Foodtown van") still offers the out-of-town matches. The
// Autocomplete widget accepts the same bounds and, with `strictBounds`, uses
// them as a filter rather than a hint, so the list holds NYC locations only.
const NYC_BOUNDS = {
  east: -73.700272,
  north: 40.915256,
  south: 40.496044,
  west: -74.255735,
};

export default class NycAddressAutocomplete extends React.Component {
  constructor(props) {
    super(props);
    // A map control is a plain DOM node, so render the input into a container
    // of our own, then hand it to the map once the map has mounted and its
    // control containers exist.
    this.containerElement = document.createElement('div');
  }

  componentDidMount() {
    const { onAutocompleteMounted, onPlacesChanged } = this.props;
    this.input = this.containerElement.querySelector('input');
    const autocomplete = new window.google.maps.places.Autocomplete(
      this.input,
      {
        bounds: NYC_BOUNDS,
        componentRestrictions: { country: 'us' },
        strictBounds: true,
      },
    );
    autocomplete.addListener('place_changed', onPlacesChanged);
    onAutocompleteMounted(autocomplete);
    this.controls =
      this.context[MAP].controls[window.google.maps.ControlPosition.TOP_LEFT];
    this.controls.push(this.input);
  }

  componentWillUnmount() {
    // React removes the input from `containerElement` as it unmounts, so put
    // the input back in there before that happens.
    const index = this.controls.getArray().indexOf(this.input);
    if (index !== -1) {
      this.containerElement.appendChild(this.controls.removeAt(index));
    }
  }

  render() {
    const { onSearchInputMounted } = this.props;

    return ReactDOM.createPortal(
      <input
        ref={onSearchInputMounted}
        type="text"
        placeholder="Search..."
        style={{
          boxSizing: `border-box`,
          border: `1px solid transparent`,
          width: `calc(100% - 50px)`,
          height: `32px`,
          marginTop: `6px`,
          padding: `0 12px`,
          borderRadius: `3px`,
          boxShadow: `0 2px 6px rgba(0, 0, 0, 0.3)`,
          fontSize: `16px`,
          outline: `none`,
          textOverflow: `ellipses`,
        }}
      />,
      this.containerElement,
    );
  }
}

NycAddressAutocomplete.propTypes = {
  onAutocompleteMounted: PropTypes.func.isRequired,
  onSearchInputMounted: PropTypes.func.isRequired,
  onPlacesChanged: PropTypes.func.isRequired,
};

NycAddressAutocomplete.contextTypes = {
  [MAP]: PropTypes.object,
};
