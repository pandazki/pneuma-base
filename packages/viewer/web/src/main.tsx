import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './scheme'
import { followShell, IN_SHELL, IN_TRAY, ON_GLASS } from './shell'
import { Tray } from './tray'
import './theme.css'

if (IN_SHELL) {
  document.documentElement.dataset.shell = 'mac'
  followShell()
}
if (IN_TRAY) document.documentElement.dataset.panel = 'tray'
if (ON_GLASS) document.documentElement.dataset.glass = ''

createRoot(document.getElementById('root') as HTMLElement).render(<StrictMode>{IN_TRAY ? <Tray /> : <App />}</StrictMode>)
