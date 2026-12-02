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

const PotholesMapPure = ({
  center,
  marker,
  onMapClick,
  onMarkerMoved,
  onAutocompleteMounted,
  onPlacesChanged,
}) => (
  <GoogleMap
    defaultZoom={16}
    center={center || DEFAULT_CENTER}
    onClick={event => onMapClick(toLatLng(event.latLng))}
    options={{
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: false,
      zoomControl: true,
      gestureHandling: 'greedy',
    }}
  >
    {marker && (
      <Marker
        position={marker}
        draggable
        onDragEnd={event => onMarkerMoved(toLatLng(event.latLng))}
      />
    )}
    <NycAddressAutocomplete
      onAutocompleteMounted={onAutocompleteMounted}
      onSearchInputMounted={noop}
      onPlacesChanged={onPlacesChanged}
    />
  </GoogleMap>
);

PotholesMapPure.propTypes = {
  center: PropTypes.shape({
    lat: PropTypes.number.isRequired,
    lng: PropTypes.number.isRequired,
  }),
  marker: PropTypes.shape({
    lat: PropTypes.number.isRequired,
    lng: PropTypes.number.isRequired,
  }),
  onMapClick: PropTypes.func.isRequired,
  onMarkerMoved: PropTypes.func.isRequired,
  onAutocompleteMounted: PropTypes.func.isRequired,
  onPlacesChanged: PropTypes.func.isRequired,
};

PotholesMapPure.defaultProps = {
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
)(PotholesMapPure);

export default PotholesMap;
