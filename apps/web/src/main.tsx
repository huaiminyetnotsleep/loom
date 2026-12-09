import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from './lib/query-client'
import { setUnauthorizedHandler } from './api/client'
import { ThemeProvider } from './components/theme/ThemeProvider'
import { useAuthStore } from './stores/auth'
import App from './App'
import './style.css'

setUnauthorizedHandler(() => useAuthStore.getState().expire())
// 应用启动时拉取一次认证状态；initialized 标记负责渲染门控。
void useAuthStore.getState().refresh()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ThemeProvider>
          <App />
        </ThemeProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
