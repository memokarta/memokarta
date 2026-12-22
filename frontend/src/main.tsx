import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { QueryClientProvider } from '@tanstack/react-query'
import { MotionConfig } from 'motion/react'
import { App } from '@/app/App'
import { TooltipProvider } from '@/components/ui/tooltip'
import { cache } from '@/lib/api'
import { Notices } from '@/lib/notice'
import './index.css'

createRoot(document.getElementById('root')!).render(
  <MotionConfig reducedMotion="user">
    <QueryClientProvider client={cache}>
      <TooltipProvider delayDuration={340}>
        <BrowserRouter>
          <App />
          <Notices />
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  </MotionConfig>,
)
