import React from 'react';
import PropTypes from 'prop-types';
import { DEFAULT_MAP_CENTER } from '../../potholes/constants.js';
import PotholesAddressSearch from './PotholesAddressSearch.js';
import s from './Potholes.css';

const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const CENTER_EPSILON = 1e-9;

const toLngLat = center => [center.lng, center.lat];

const centersDiffer = (a, b) =>
  Math.abs(a.lat - b.lat) > CENTER_EPSILON ||
  Math.abs(a.lng - b.lng) > CENTER_EPSILON;

export default class PotholesMap extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, loading: true };
    this.container = null;
    this.map = null;
    this.mounted = false;
    this.dragging = false;
    this.dragEnded = false;
    this.loadingTimer = null;
  }

  componentDidMount() {
    this.mounted = true;
    this.loadMap();
  }

  componentDidUpdate() {
    const { center } = this.props;
    if (!this.map || !center || this.dragging) {
      return;
    }
    const current = this.map.getCenter();
    if (centersDiffer(current, center)) {
      this.map.jumpTo({ center: toLngLat(center) });
    }
  }

  componentWillUnmount() {
    this.mounted = false;
    clearTimeout(this.loadingTimer);
    const { onRef } = this.props;
    if (this.map) {
      this.map.remove();
      this.map = null;
    }
    onRef(null);
  }

  handleContainer = container => {
    this.container = container;
  };

  loadMap = async () => {
    try {
      // maplibre-gl is an ES module that touches browser globals, so load it
      // only in the browser and only for this route.
      const { default: maplibregl } = await import('./maplibre.js');
      if (!this.mounted || !this.container) {
        return;
      }
      const { center, onMapClick, onRef } = this.props;
      const map = new maplibregl.Map({
        container: this.container,
        style: MAP_STYLE_URL,
        center: toLngLat(center || DEFAULT_MAP_CENTER),
        zoom: 16,
      });
      map.addControl(
        new maplibregl.NavigationControl({ showCompass: false }),
        'top-right',
      );
      map.on('dragstart', () => {
        this.dragging = true;
      });
      map.on('dragend', () => {
        // Inertia can keep moving the map after the pointer is released; take
        // the final center from moveend.
        this.dragEnded = true;
      });
      map.on('moveend', () => {
        if (!this.dragEnded) {
          return;
        }
        this.dragEnded = false;
        this.dragging = false;
        this.props.onDragEnd();
      });
      map.once('load', () => {
        clearTimeout(this.loadingTimer);
        if (this.mounted) {
          this.setState({ loading: false });
        }
      });
      // Do not cover the map forever if its style never loads.
      this.loadingTimer = setTimeout(() => {
        if (this.mounted) {
          this.setState({ loading: false });
        }
      }, 15000);
      map.on('click', event => {
        // The pin is fixed at the center, so a click moves the map under it.
        map.jumpTo({ center: event.lngLat });
        onMapClick({
          latitude: event.lngLat.lat,
          longitude: event.lngLat.lng,
        });
      });
      this.map = map;
      onRef(map);
    } catch (error) {
      console.error({ feature: 'potholes', error });
      clearTimeout(this.loadingTimer);
      if (this.mounted) {
        this.setState({ error: 'The map could not load.', loading: false });
      }
    }
  };

  render() {
    const { error, loading } = this.state;
    const { onPlaceSelected } = this.props;
    return (
      <div className={s['map-canvas']}>
        <div
          className={s['map-view']}
          ref={this.handleContainer}
          onDragStart={event => event.preventDefault()}
        />
        <PotholesAddressSearch onSelect={onPlaceSelected} />
        {loading && !error && (
          <div className={s['map-loading']} role="status">
            <span className={s.spinner} aria-hidden="true" />
            Loading map…
          </div>
        )}
        {!loading && !error && (
          <div
            className={s['map-pin']}
            aria-hidden="true"
            onDragStart={event => event.preventDefault()}
          >
            <svg width="24" height="34" viewBox="0 0 24 34" draggable={false}>
              <path
                d="M12 1C6.5 1 2 5.5 2 11c0 7.5 10 21 10 21s10-13.5 10-21C22 5.5 17.5 1 12 1zm0 14a4 4 0 1 1 0-8 4 4 0 0 1 0 8z"
                fill="#d93025"
                stroke="#fff"
                strokeWidth="2"
              />
            </svg>
          </div>
        )}
        {error && <p className={s['map-error']}>{error}</p>}
      </div>
    );
  }
}

PotholesMap.propTypes = {
  center: PropTypes.shape({
    lat: PropTypes.number.isRequired,
    lng: PropTypes.number.isRequired,
  }),
  onRef: PropTypes.func.isRequired,
  onMapClick: PropTypes.func.isRequired,
  onDragEnd: PropTypes.func.isRequired,
  onPlaceSelected: PropTypes.func.isRequired,
};

PotholesMap.defaultProps = {
  center: null,
};
