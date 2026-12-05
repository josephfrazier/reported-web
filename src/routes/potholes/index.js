import React from 'react';
import Layout from '../../components/Layout/Layout.js';
import Potholes from './Potholes.js';
import notFoundAction from '../not-found/index.js';

async function action({ commitHash, cookies, sessionPresent, enablePotholes }) {
  if (!enablePotholes) {
    return notFoundAction();
  }

  // The home form's state cookie carries the contact details the user last
  // used. The page probes /api/potholes/session on mount and refreshes them,
  // so this is only the first paint.
  let homeState = {};
  const cookieValue = cookies?.reportedWebHomeState;
  if (cookieValue) {
    try {
      homeState = JSON.parse(cookieValue);
    } catch {
      // A corrupted cookie is the same as no cookie.
    }
  }

  const initialState = {
    email: homeState.email || '',
    FirstName: homeState.FirstName || '',
    LastName: homeState.LastName || '',
    Phone: homeState.Phone || '',
    loginSuccessful: Boolean(sessionPresent),
  };

  return {
    title: 'Report a pothole',
    chunks: ['potholes'],
    component: (
      <Layout>
        <Potholes commitHash={commitHash} initialState={initialState} />
      </Layout>
    ),
  };
}

export default action;
