import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter, HashRouter } from 'react-router-dom'
import App from './App'
import './index.css'
import { AuthProvider } from './lib/auth'
import { I18nProvider } from './i18n'
import { DEMO_MODE } from './lib/demo'

// The static preview runs from any folder, so it routes with #/ links.
const Router = DEMO_MODE ? HashRouter : BrowserRouter

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <I18nProvider>
      <AuthProvider>
        <Router>
          <App />
        </Router>
      </AuthProvider>
    </I18nProvider>
  </React.StrictMode>
)
