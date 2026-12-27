/**
 * React Starter Kit (https://www.reactstarterkit.com/)
 *
 * Copyright © 2014-present Kriasoft, LLC. All rights reserved.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE.txt file in the root directory of this source tree.
 */

import 'whatwg-fetch';
import React from 'react';
import ReactDOM from 'react-dom';
import deepForceUpdate from 'react-deep-force-update';
import queryString from 'query-string';
import { createPath } from 'history';
import StyleContext from 'isomorphic-style-loader/StyleContext';
import cookie from 'cookie';
import * as Sentry from '@sentry/browser';
import { setBatchGroupingSender } from './batchGroupingEvents.js';
import App from './components/App.js';
import createFetch from './createFetch.js';
import history from './history.js';
import updateMeta from './DOMUtils.js';
import reviewAppSentryFields from './reviewAppSentryFields.js';
import router from './router.js';

// Sentry receives errors, unhandled rejections, and console logs in
// production builds only. A development build keeps its console output in
// the browser. The DSN is public by design (it ships in this bundle); leave
// it unset to disable.
if (!__DEV__ && window.App.sentryDsn) {
  Sentry.init({
    dsn: window.App.sentryDsn,
    // The build pins the release so it matches the uploaded source maps.
    release: process.env.SENTRY_RELEASE || window.App.commitHash,
    environment: 'production',
    // Content blockers drop requests to Sentry's own domain, so the SDK
    // sends its envelopes through this app instead (src/server.js).
    tunnel: '/monitoring',
    integrations: defaultIntegrations => [
      ...defaultIntegrations,
      Sentry.consoleLoggingIntegration({
        levels: ['log', 'info', 'warn', 'error'],
      }),
    ],
  });
  const reviewAppFields = reviewAppSentryFields({
    branch: window.App.reviewAppBranch,
    prUrl: window.App.reviewAppPrUrl,
  });
  if (Object.keys(reviewAppFields).length > 0) {
    // Tags show on issues. Attributes show on Sentry Logs.
    Sentry.getGlobalScope().setTags(reviewAppFields);
    Sentry.getGlobalScope().setAttributes(reviewAppFields);
  }

  // The batch's grouping events: the raw data behind a correction, sent as an
  // attachment so the event's own field limits do not trim it. `Home` reaches
  // this through `captureBatchGroupingEvent`.
  setBatchGroupingSender(payload => {
    Sentry.captureEvent({
      message: `batch grouping: ${payload.event}`,
      level: 'info',
      tags: {
        batchEvent: payload.event,
        ...(payload.source ? { batchSource: payload.source } : {}),
      },
      attachments: [
        {
          filename: 'batch.json',
          data: JSON.stringify(payload),
          contentType: 'application/json',
        },
      ],
    });
  });
}

// Parse cookies from document.cookie into a plain object. This must be in
// the client context so that route actions receive the same cookie data
// during client-side hydration as they did during SSR — otherwise React
// hydration will replace the logged-in SSR UI with a logged-out one. The
// session cookie is HttpOnly, so whether the request was logged in comes
// from SSR through window.App instead.
const cookies = cookie.parse(document.cookie);

// Global (context) variables that can be easily accessed from any React component
// https://facebook.github.io/react/docs/context.html
const context = {
  // Universal HTTP client
  fetch: createFetch(fetch, {
    baseUrl: window.App.apiUrl,
  }),
  commitHash: window.App.commitHash,
  parseServerUrl: window.App.parseServerUrl,
  showParseServerBanner: window.App.showParseServerBanner,
  reviewAppUrl: window.App.reviewAppUrl,
  reviewAppLabel: window.App.reviewAppLabel,
  cookies,
  sessionPresent: window.App.sessionPresent,
  enablePotholes: window.App.enablePotholes,
};

// insertCss function for client-side rendering
const insertCss = (...styles) => {
  // eslint-disable-next-line no-underscore-dangle
  const removeCss = styles.map(x => x._insertCss());
  return () => {
    removeCss.forEach(f => f());
  };
};

const container = document.getElementById('app');
let currentLocation = history.location;
let appInstance;

const scrollPositionsHistory = {};

// Re-render the app when window.location changes
async function onLocationChange(location, action) {
  // Remember the latest scroll position for the previous location
  scrollPositionsHistory[currentLocation.key] = {
    scrollX: window.pageXOffset,
    scrollY: window.pageYOffset,
  };
  // Delete stored scroll position for next page if any
  if (action === 'PUSH') {
    delete scrollPositionsHistory[location.key];
  }
  currentLocation = location;

  const isInitialRender = !action;
  try {
    context.pathname = location.pathname;
    context.query = queryString.parse(location.search);

    // Traverses the list of routes in the order they are defined until
    // it finds the first route that matches provided URL path string
    // and whose action method returns anything other than `undefined`.
    const route = await router.resolve(context);

    // Prevent multiple page renders during the routing process
    if (currentLocation.key !== location.key) {
      return;
    }

    if (route.redirect) {
      history.replace(route.redirect);
      return;
    }

    const renderReactApp = isInitialRender ? ReactDOM.hydrate : ReactDOM.render;
    appInstance = renderReactApp(
      <StyleContext.Provider value={{ insertCss }}>
        <App context={context}>{route.component}</App>
      </StyleContext.Provider>,
      container,
      () => {
        if (isInitialRender) {
          // Switch off the native scroll restoration behavior and handle it manually
          // https://developers.google.com/web/updates/2015/09/history-api-scroll-restoration
          if (window.history && 'scrollRestoration' in window.history) {
            window.history.scrollRestoration = 'manual';
          }

          const elem = document.getElementById('css');
          if (elem) elem.parentNode.removeChild(elem);
          return;
        }

        document.title = route.title;

        updateMeta('description', route.description);
        // Update necessary tags in <head> at runtime here, ie:
        // updateMeta('keywords', route.keywords);
        // updateCustomMeta('og:url', route.canonicalUrl);
        // updateCustomMeta('og:image', route.imageUrl);
        // updateLink('canonical', route.canonicalUrl);
        // etc.

        let scrollX = 0;
        let scrollY = 0;
        const pos = scrollPositionsHistory[location.key];
        if (pos) {
          scrollX = pos.scrollX;
          scrollY = pos.scrollY;
        } else {
          const targetHash = location.hash.substr(1);
          if (targetHash) {
            const target = document.getElementById(targetHash);
            if (target) {
              scrollY = window.pageYOffset + target.getBoundingClientRect().top;
            }
          }
        }

        // Restore the scroll position if it was saved into the state
        // or scroll to the given #hash anchor
        // or scroll to top of the page
        window.scrollTo(scrollX, scrollY);

        // Google Analytics tracking. Don't send 'pageview' event after
        // the initial rendering, as it was already sent
        if (window.ga) {
          window.ga('send', 'pageview', createPath(location));
        }
      },
    );
  } catch (error) {
    if (__DEV__) {
      throw error;
    }

    console.error(error);

    // Do a full page reload if error occurs during client-side navigation
    if (!isInitialRender && currentLocation.key === location.key) {
      console.error('RSK will reload your page after error');
      window.location.reload();
    }
  }
}

// Handle client-side navigation by using HTML5 History API
// For more information visit https://github.com/mjackson/history#readme
history.listen(({ location, action }) => onLocationChange(location, action));
onLocationChange(currentLocation);

// Enable Hot Module Replacement (HMR)
if (module.hot) {
  module.hot.accept('./router', () => {
    if (appInstance && appInstance.updater.isMounted(appInstance)) {
      // Force-update the whole tree, including components that refuse to update
      deepForceUpdate(appInstance);
    }

    onLocationChange(currentLocation);
  });
}
