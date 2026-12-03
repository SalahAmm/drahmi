import '@fontsource-variable/alexandria'
import '@fontsource-variable/plus-jakarta-sans'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import './index.css'
import { ErrorBoundary } from './app/ErrorBoundary'
import { App } from './app/App'

const rootElement = document.getElementById('root')

if (!rootElement) {
  throw new Error("L'élément racine #root est introuvable.")
}

createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
