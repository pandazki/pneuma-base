import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './scheme'
import { Desk } from './desk'
import { followShell, IN_DESK, IN_SHELL, IN_TRAY } from './shell'
import { Tray } from './tray'
import './theme.css'

if (IN_SHELL) {
  document.documentElement.dataset.shell = 'mac'
  followShell()
}
if (IN_TRAY) document.documentElement.dataset.panel = 'tray'
if (IN_DESK) document.documentElement.dataset.panel = 'desk'

createRoot(document.getElementById('root') as HTMLElement).render(<StrictMode>{IN_TRAY ? <Tray /> : IN_DESK ? <Desk /> : <App />}</StrictMode>)
