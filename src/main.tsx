import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import './fonts.ts'
import './styles.css'

const job = new URLSearchParams(location.search).get('render')
if (job) void import('./render.ts').then(m => m.renderFor(job))
else createRoot(document.getElementById('root')!).render(<App />)
