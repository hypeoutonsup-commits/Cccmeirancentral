import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import { startPwa } from './offline/pwa.js'
import { startConnectivity } from './offline/state.js'
import { startGameSync } from './offline/game.js'
import { startEngineSync } from './offline/engine.js'

startPwa()
startConnectivity()
startGameSync()
startEngineSync()

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { failed: false }
  }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="mx-auto max-w-[720px] p-6">
        <h1 className="text-xl font-semibold">This page could not be opened</h1>
        <p className="mt-2">Please refresh the page to load the latest version.</p>
        <div className="mt-4 flex gap-2">
          <a className="btn-primary inline-flex min-h-11 items-center" href="/daily">Daily Commit</a>
          <button type="button" className="btn-secondary min-h-11" onClick={() => window.location.reload()}>Refresh</button>
        </div>
      </main>
    )
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>,
)
