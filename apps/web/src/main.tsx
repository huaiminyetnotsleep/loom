import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main>
      <h1>Loom</h1>
      <p>域名管理项目正在搭建中。</p>
    </main>
  </StrictMode>,
)
