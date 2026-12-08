// CORE FILE (pocketbase-base). Do not edit in an app: brand in src/app/app.css,
// structure in src/app.config.ts.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import './core/core.css'
import './app/app.css'
import App from './core/App'

// PocketBase serves the built app from pb_public with an SPA fallback, so deep
// links (`/notes/abc`) reach the router instead of 404-ing.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
