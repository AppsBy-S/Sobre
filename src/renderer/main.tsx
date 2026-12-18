import { createRoot } from 'react-dom/client'
import type { ApiSobre } from '../compartido/tipos'
import { App } from './App'

declare global {
  interface Window {
    sobre: ApiSobre
  }
}

createRoot(document.getElementById('raiz')!).render(<App />)
