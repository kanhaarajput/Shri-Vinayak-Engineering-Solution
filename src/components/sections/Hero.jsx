import { useState, useEffect } from 'react';
import { CountUp } from '@components/effects/Effects';
import { motion, AnimatePresence } from 'framer-motion';
import { Swiper, SwiperSlide } from 'swiper/react';
import { Autoplay } from 'swiper/modules';
import 'swiper/css';

import { MACHINE_DATA } from '../../data/machineData';

/* ─── Hero Component ─────────────────────────────────────────────────────── */
const CYCLE_WORDS = ['Laser Welding', 'VMC Machining', 'Wire Cut EDM', 'Die & Mould'];

export default function Hero() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [wordIndex, setWordIndex] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setWordIndex((w) => (w + 1) % CYCLE_WORDS.length), 2400);
    return () => clearInterval(t);
  }, []);

  const STATS = [
    { value: '500+', label: 'Projects' },
    { value: '100+', label: 'Clients' },
    { value: '10+',  label: 'Years Experience' },
  ];

  // Real index in the looped swiper (mod by length)
  const currentMachine = MACHINE_DATA[activeIndex % MACHINE_DATA.length];

  return (
    <section className="relative w-full min-h-screen flex flex-col bg-white dark:bg-gray-950">

      {/* ─── Full Background Carousel ──────────────────────────────────── */}
      <div className="absolute inset-0 z-0">
        <Swiper
          speed={800}
          loop={true}
          allowTouchMove={false}
          autoplay={{ delay: 3000, disableOnInteraction: false }}
          modules={[Autoplay]}
          className="w-full h-full"
          onSlideChange={(swiper) => setActiveIndex(swiper.realIndex)}
        >
          {MACHINE_DATA.map((machine) => (
            <SwiperSlide key={machine.id}>
              <img
                src={machine.image}
                alt={machine.name}
                className="w-full h-full object-cover object-center"
              />
              {/* Overlays */}
              <div className="absolute inset-0 bg-black/40" />
              <div className="absolute inset-0 bg-gradient-to-t from-gray-950 via-black/20 to-transparent" />
              <div className="absolute inset-0 bg-gradient-to-r from-gray-950/80 via-transparent to-transparent" />
            </SwiperSlide>
          ))}
        </Swiper>
      </div>

      {/* ─── Company Name — Left Center ────────────────────────────────── */}
      <div className="absolute top-1/2 -translate-y-1/2 left-6 sm:left-10 lg:left-16 z-10">
        <motion.div
          initial={{ opacity: 0, x: -30 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.8, ease: [0.25, 0.46, 0.45, 0.94] }}
        >
          <span className="sv-pill mb-4"><span className="sv-pill-dot" />Precision Engineering | IMT Manesar</span>
          <p className="text-xs font-bold tracking-[0.25em] uppercase text-green-500 mb-1 mt-4">Welcome to</p>
          <h1 className="text-4xl sm:text-5xl font-black text-white leading-tight drop-shadow-xl">
            Shri Vinayak
          </h1>
          <h1 className="text-4xl sm:text-5xl font-black sv-gradient-text leading-tight">
            Engineering Solutions
          </h1>
          <div className="w-12 h-1 rounded-full bg-green-500 mt-3" />
          <p className="mt-4 text-base sm:text-lg font-semibold text-white/90">
            Experts in{' '}
            <AnimatePresence mode="wait">
              <motion.span key={wordIndex} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -14 }} transition={{ duration: 0.35 }} className="sv-cycle sv-gradient-text font-black">
                {CYCLE_WORDS[wordIndex]}
              </motion.span>
            </AnimatePresence>
          </p>
          <div className="mt-6 flex gap-6 sm:gap-8">
            {STATS.map((st) => (
              <div key={st.label} className="rounded-2xl px-4 py-3 bg-black/35 border border-green-400/25 backdrop-blur-md">
                <p className="text-2xl font-black sv-gradient-text"><CountUp value={st.value} /></p>
                <p className="text-[11px] font-semibold tracking-wider uppercase text-white/75">{st.label}</p>
              </div>
            ))}
          </div>
        </motion.div>
      </div>

      <span className="sv-chip hidden lg:block" style={{ top: '24%', right: '8%' }}>Laser Welding</span>
      <span className="sv-chip hidden lg:block" style={{ top: '38%', right: '16%', animationDelay: '1.2s' }}>Wire Cut EDM</span>
      <span className="sv-chip hidden lg:block" style={{ top: '52%', right: '6%', animationDelay: '2.1s' }}>VMC Machining</span>

      {/* ─── Machine Info Overlay — Bottom Right ──────────────────────── */}
      <div className="relative z-10 flex-1 flex items-end justify-end pb-8">
        <div className="px-6 sm:px-10 lg:px-16">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeIndex}
              initial={{ opacity: 0, y: 40 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              transition={{ duration: 0.5, ease: [0.25, 0.46, 0.45, 0.94] }}
              className="max-w-md text-right"
            >
              {/* Machine Name */}
              <h2 className="text-xl sm:text-2xl font-bold text-white leading-tight mb-2 drop-shadow-xl">
                {currentMachine.name}
              </h2>

              {/* Divider */}
              <div className="w-10 h-0.5 rounded-full bg-gradient-to-r from-green-400 to-emerald-500 mb-3 ml-auto" />

              {/* Machine Description */}
              <p className="text-gray-600 dark:text-gray-400 text-sm leading-relaxed max-w-xs">
                {currentMachine.description}
              </p>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* ─── Slide Progress Dots ───────────────────────────────────────── */}
      <div className="relative z-10 flex justify-center gap-2 py-4">
        {MACHINE_DATA.map((_, i) => (
          <div
            key={i}
            className={`rounded-full transition-all duration-500 ${
              i === activeIndex % MACHINE_DATA.length
                ? 'w-8 h-2 bg-green-500'
                : 'w-2 h-2 bg-white/30'
            }`}
          />
        ))}
      </div>

    </section>
  );
}
