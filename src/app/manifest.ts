import type { MetadataRoute } from 'next'

// Nome e ícones do app quando instalado (atalho do Chrome no Android).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Trip | Milhas e pontos',
    short_name: 'Trip',
    description: 'Controle de milhas e pontos de programas de fidelidade',
    start_url: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#1f5e34',
    icons: [
      { src: '/icone-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icone-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icone-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
