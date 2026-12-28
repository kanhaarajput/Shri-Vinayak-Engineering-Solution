import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import logo from '@assets/logo - Copy.jpeg'

const reduced = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/* Ambient grid + glows + particles behind the whole site */
export function AmbientBackground() {
  return (
    <div className="sv-ambient" aria-hidden="true">
      <div className="sv-ambient-grid" />
      <div className="sv-glow sv-glow-a" />
      <div className="sv-glow sv-glow-b" />
      <div className="sv-particles" />
    </div>
  )
}

/* Short logo preloader — removes itself, never blocks content */
export function Preloader() {
  const [gone, setGone] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setGone(true), reduced() ? 60 : 900)
    return () => clearTimeout(t)
  }, [])
  if (gone) return null
  return (
    <div className="sv-preloader" aria-hidden="true">
      <img src={logo} alt="" className="sv-preloader-logo" />
      <div className="sv-preloader-bar"><span /></div>
      <p>Shri Vinayak Engineering Solutions</p>
    </div>
  )
}

/* Dot + ring cursor, fine-pointer devices only */
export function CustomCursor() {
  const dotRef = useRef(null)
  const ringRef = useRef(null)
  useEffect(() => {
    if (reduced() || !window.matchMedia('(pointer: fine)').matches) return
    const dot = dotRef.current, ring = ringRef.current
    if (!dot || !ring) return
    document.body.classList.add('sv-cursor-on')
    let x = -100, y = -100, rx = -100, ry = -100, raf
    const move = (e) => {
      x = e.clientX; y = e.clientY
      dot.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`
      const hot = e.target.closest('a,button,[role="button"],input,select,textarea,label')
      ring.classList.toggle('sv-cursor-hot', !!hot)
    }
    const loop = () => {
      rx += (x - rx) * 0.16; ry += (y - ry) * 0.16
      ring.style.transform = `translate(${rx}px,${ry}px) translate(-50%,-50%)`
      raf = requestAnimationFrame(loop)
    }
    window.addEventListener('mousemove', move, { passive: true })
    raf = requestAnimationFrame(loop)
    return () => {
      document.body.classList.remove('sv-cursor-on')
      window.removeEventListener('mousemove', move)
      cancelAnimationFrame(raf)
    }
  }, [])
  return (
    <>
      <div ref={ringRef} className="sv-cursor-ring" aria-hidden="true" />
      <div ref={dotRef} className="sv-cursor-dot" aria-hidden="true" />
    </>
  )
}

/* Pulsing back-to-top */
export function BackToTop() {
  const [show, setShow] = useState(false)
  useEffect(() => {
    const on = () => setShow(window.scrollY > 600)
    window.addEventListener('scroll', on, { passive: true })
    on()
    return () => window.removeEventListener('scroll', on)
  }, [])
  if (!show) return null
  return (
    <button
      type="button"
      aria-label="Back to top"
      className="sv-backtotop"
      onClick={() => window.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' })}
    >
      ↑
    </button>
  )
}

/* Infinite services marquee */
const SERVICES = [
  'Laser Welding', 'Laser Engraving', 'VMC Machining', 'Wire Cut EDM',
  'EDM Drilling', 'Die & Mould', 'Jigs & Fixtures', 'Precision Tool Room',
]
export function ServicesMarquee() {
  const row = [...SERVICES, ...SERVICES]
  return (
    <div className="sv-marquee" aria-hidden="true">
      <div className="sv-marquee-track">
        {row.map((s, i) => (
          <span key={i} className="sv-marquee-item">{s}<i>◆</i></span>
          ))}
      </div>
    </div>
  )
}

/* Generic scroll reveal: fade-up with stagger for sections and cards */
export function useScrollReveal() {
  const location = useLocation()
  useEffect(() => {
    if (reduced()) return
    const timer = setTimeout(() => {
      const els = document.querySelectorAll(
        'main section, main article, main .sv-reveal'
      )
      const io = new IntersectionObserver(
        (entries) => {
          entries.forEach((en) => {
            if (en.isIntersecting) {
              en.target.classList.add('sv-in')
              io.unobserve(en.target)
            }
          })
        },
        { threshold: 0.08, rootMargin: '0px 0px -40px 0px' }
      )
      els.forEach((el, i) => {
        if (el.classList.contains('sv-in')) return
        el.classList.add('sv-reveal-init')
        el.style.setProperty('--sv-delay', `${(i % 4) * 90}ms`)
        io.observe(el)
      })
      return () => io.disconnect()
    }, 60)
    return () => clearTimeout(timer)
  }, [location.pathname])
}

/* Count-up number, animates once when visible */
export function CountUp({ value }) {
  const ref = useRef(null)
  const [text, setText] = useState(value)
  useEffect(() => {
    const el = ref.current
    if (!el || reduced()) return
    const m = String(value).match(/^(\d+)(.*)$/)
    if (!m) return
    const target = parseInt(m[1], 10), suffix = m[2]
    const io = new IntersectionObserver(([en]) => {
      if (!en.isIntersecting) return
      io.disconnect()
      const start = performance.now(), dur = 1400
      const tick = (now) => {
        const p = Math.min(1, (now - start) / dur)
        setText(`${Math.round(target * (1 - Math.pow(1 - p, 3)))}${suffix}`)
        if (p < 1) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }, { threshold: 0.4 })
    io.observe(el)
    return () => io.disconnect()
  }, [value])
  return <span ref={ref}>{text}</span>
}
