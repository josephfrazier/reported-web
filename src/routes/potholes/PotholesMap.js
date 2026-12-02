import React from 'react';
import PropTypes from 'prop-types';
import { compose, withProps } from 'recompose';
import {
  withScriptjs,
  withGoogleMap,
  GoogleMap,
  Marker,
} from 'react-google-maps';

import NycAddressAutocomplete from '../../components/NycAddressAutocomplete.js';
import GOOGLE_MAPS_API_KEY from '../../googleMapsApiKey.js';

const DEFAULT_CENTER = { lat: 40.7128, lng: -74.006 };

const noop = () => {};

const toLatLng = latLng => ({
  latitude: latLng.lat(),
  longitude: latLng.lng(),
});

export class PotholesMapBase extends React.Component {
  constructor(props) {
    super(props);
    const { center } = props;
    this.state = {
      dragging: false,
      center: center || DEFAULT_CENTER,
    };
  }

  // `react-google-maps` calls `map.setCenter()` whenever the `center` prop
  // is a different object, and calling it during a drag cancels the drag:
  // the map moves a little, snaps back, and the user has to start again.
  // The page updates the marker on every `center_changed`, so hold `center`
  // still while the user drags. The marker still follows the new center.
  // After the drag, take the page's center again so a new place can move the
  // map.
  static getDerivedStateFromProps({ center }, state) {
    if (state.dragging || !center) {
      return null;
    }

    const { center: held } = state;
    if (held && held.lat === center.lat && held.lng === center.lng) {
      return null;
    }

    return { center };
  }

  handleDragStart = () => {
    this.setState({ dragging: true });
  };

  handleDragEnd = () => {
    // The page stores the final center before the held center is released.
    this.props.onDragEnd();
    this.setState({ dragging: false });
  };

  render() {
    const {
      marker,
      onRef,
      onMapClick,
      onCenterChanged,
      onAutocompleteMounted,
      onPlacesChanged,
    } = this.props;

    return (
      <GoogleMap
        defaultZoom={16}
        center={this.state.center}
        ref={onRef}
        onClick={event => onMapClick(toLatLng(event.latLng))}
        onCenterChanged={onCenterChanged}
        onDragStart={this.handleDragStart}
        onDragEnd={this.handleDragEnd}
        options={{
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          zoomControl: true,
          gestureHandling: 'greedy',
        }}
      >
        <Marker position={marker || this.state.center} />
        <NycAddressAutocomplete
          onAutocompleteMounted={onAutocompleteMounted}
          onSearchInputMounted={noop}
          onPlacesChanged={onPlacesChanged}
        />
      </GoogleMap>
    );
  }
}

PotholesMapBase.propTypes = {
  center: PropTypes.shape({
    lat: PropTypes.number.isRequired,
    lng: PropTypes.number.isRequired,
  }),
  marker: PropTypes.shape({
    lat: PropTypes.number.isRequired,
    lng: PropTypes.number.isRequired,
  }),
  onRef: PropTypes.func.isRequired,
  onMapClick: PropTypes.func.isRequired,
  onCenterChanged: PropTypes.func.isRequired,
  onDragEnd: PropTypes.func.isRequired,
  onAutocompleteMounted: PropTypes.func.isRequired,
  onPlacesChanged: PropTypes.func.isRequired,
};

PotholesMapBase.defaultProps = {
  center: DEFAULT_CENTER,
  marker: null,
};

// recompose@0.26.0 and react-google-maps@9.4.5 (both unmaintained) call
// the deprecated `React.createFactory()` when the map HOCs are composed
// below, logging a warning once per page load. React implements
// `createFactory` as `createElement.bind(null, type)` plus the `.type`
// property, so reimplement it here without the deprecation warning.
React.createFactory = type => {
  const factory = React.createElement.bind(null, type);
  factory.type = type;
  return factory;
};

const PotholesMap = compose(
  withProps({
    googleMapURL: `https://maps.googleapis.com/maps/api/js?key=${GOOGLE_MAPS_API_KEY}&v=3.exp&libraries=geometry,drawing,places`,
    loadingElement: <div style={{ height: '100%' }} />,
    containerElement: <div style={{ height: '100%' }} />,
    mapElement: <div style={{ height: '100%' }} />,
  }),
  withScriptjs,
  withGoogleMap,
)(PotholesMapBase);

export default PotholesMap;
