import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AssetStudio } from './AssetStudio.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AssetStudio />
  </StrictMode>,
)
