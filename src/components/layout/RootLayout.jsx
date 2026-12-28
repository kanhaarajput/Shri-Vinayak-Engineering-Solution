import Navbar from '@components/layout/Navbar'
import Footer from '@components/layout/Footer'
import { Outlet } from 'react-router-dom'
import ScrollToTop from '@components/layout/ScrollToTop'
import {
  AmbientBackground, Preloader, CustomCursor, BackToTop,
  ServicesMarquee, useScrollReveal,
} from '@components/effects/Effects'

export default function RootLayout() {
  useScrollReveal()
  return (
    <div className="min-h-screen bg-white dark:bg-gray-950 text-gray-900 dark:text-white overflow-x-hidden">
      <Preloader />
      <AmbientBackground />
      <CustomCursor />
      <ScrollToTop />
      <Navbar />
      {/* No top padding — hero sections handle their own full-bleed layout */}
      <main>
        <Outlet />
      </main>
      <ServicesMarquee />
      <Footer />
      <BackToTop />
    </div>
  )
}
