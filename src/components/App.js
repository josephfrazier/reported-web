/**
 * React Starter Kit (https://www.reactstarterkit.com/)
 *
 * Copyright © 2014-present Kriasoft, LLC. All rights reserved.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE.txt file in the root directory of this source tree.
 */

import React from 'react';
import PropTypes from 'prop-types';

const ContextType = {
  // Universal HTTP client
  fetch: PropTypes.func.isRequired,
  pathname: PropTypes.string.isRequired,
  query: PropTypes.object,
  commitHash: PropTypes.string,
  parseServerUrl: PropTypes.string,
  showParseServerBanner: PropTypes.bool,
  reviewAppUrl: PropTypes.string,
  reviewAppLabel: PropTypes.string,
  // Whether the request carried a session cookie. The cookie itself is
  // HttpOnly, so this is how route actions learn the logged-in state.
  sessionPresent: PropTypes.bool,
  // The profile booleans stored on the session's user, merged over the
  // state cookie by the SSR render (src/routes/home/index.js). Absent on
  // the client, where the freshly-written cookie is the newer truth.
  sessionUserFields: PropTypes.object,
  // Whether this deployment exposes /potholes. Comes from ENABLE_POTHOLES.
  enablePotholes: PropTypes.bool,
};

/**
 * The top-level React component setting context (global) variables
 * that can be accessed from all the child components.
 *
 * https://facebook.github.io/react/docs/context.html
 *
 * Usage example:
 *
 *   const context = {
 *     history: createBrowserHistory(),
 *     store: createStore(),
 *   };
 *
 *   ReactDOM.render(
 *     <App context={context}>
 *       <Layout>
 *         <LandingPage />
 *       </Layout>
 *     </App>,
 *     container,
 *   );
 */
class App extends React.PureComponent {
  static propTypes = {
    context: PropTypes.shape(ContextType).isRequired,
    children: PropTypes.element.isRequired,
  };

  static childContextTypes = ContextType;

  getChildContext() {
    // Only return non-insertCss, non-cookies context for legacy components.
    // insertCss is handled via StyleContext; cookies are server-only and
    // don't belong in the React child context.
    const { insertCss, cookies, ...legacyContext } = this.props.context;
    return legacyContext;
  }

  render() {
    // NOTE: If you need to add or modify header, footer etc. of the app,
    // please do that inside the Layout component.
    return (
      <React.StrictMode>
        {React.Children.only(this.props.children)}
      </React.StrictMode>
    );
  }
}

export default App;
