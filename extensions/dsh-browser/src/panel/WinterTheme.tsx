/**
 * Bespoke vector artwork and micro-interaction layers for the winter seasonal
 * theme. Designed with optical sizing (hero vs avatar), smooth cubic Bézier
 * snow contours, radial-masked frost dendrites, and zero interference with
 * reading or pointer hit-targets.
 *
 * @module
 */

import { useId, useRef } from 'react'
import type { SeasonalThemePreference } from './seasonal-theme.ts'

export interface SeasonalCopy {
  title: string
  auto: string
  on: string
  off: string
  greeting: string
}

/**
 * Dimensional velvet winter cap tailored to the silhouette of `deepseek-256.png`
 * (225×225, smooth forehead arc from x=16%..46%, y=19%..27%).
 *
 * `hero` renders plush shading and secondary spring motion for the 64px empty
 * mascot; `avatar` uses simplified optical geometry so it stays crisp at 20px.
 */
export function WinterWhaleCap({ variant = 'hero' }: { variant?: 'hero' | 'avatar' }): React.JSX.Element {
  const uid = useId().replace(/:/g, '')
  const coneGrad = `cap-cone-${uid}`
  const foldGrad = `cap-fold-${uid}`
  const brimGrad = `cap-brim-${uid}`
  const pomGrad = `cap-pom-${uid}`

  if (variant === 'avatar') {
    return (
      <svg
        className="winter-whale-cap is-avatar"
        viewBox="0 0 100 100"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={coneGrad} x1="18" y1="4" x2="46" y2="26" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ff6b74" />
            <stop offset="52%" stopColor="#e03543" />
            <stop offset="100%" stopColor="#ad1d2b" />
          </linearGradient>
          <linearGradient id={brimGrad} x1="15" y1="19" x2="47" y2="28" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#dce7ff" />
          </linearGradient>
        </defs>
        <path
          d="M17 26.5 C18.5 11.5, 29 3.5, 38.5 6.5 C43 8, 45 14, 46 21 C36.5 20, 26 22.5, 17 26.5 Z"
          fill={`url(#${coneGrad})`}
        />
        <path
          d="M14.5 25.5 C22 20, 35 18, 46.5 19.8 C49.5 20.3, 49.2 25.2, 45.8 25.6 C36.2 24.4, 25.5 26.5, 18.2 29.5 C15.2 30.6, 13.2 27, 14.5 25.5 Z"
          fill={`url(#${brimGrad})`}
        />
        <circle cx="13.5" cy="14.5" r="6.2" fill="#ffffff" />
      </svg>
    )
  }

  return (
    <svg
      className="winter-whale-cap is-hero"
      viewBox="0 0 100 100"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={coneGrad} x1="20" y1="5" x2="45" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ff7882" />
          <stop offset="42%" stopColor="#e53946" />
          <stop offset="100%" stopColor="#a71928" />
        </linearGradient>
        <linearGradient id={foldGrad} x1="14" y1="11" x2="32" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ff9aa1" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#9e1624" stopOpacity="0.35" />
        </linearGradient>
        <linearGradient id={brimGrad} x1="18" y1="19" x2="46" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="68%" stopColor="#f6f9ff" />
          <stop offset="100%" stopColor="#dce6fb" />
        </linearGradient>
        <radialGradient id={pomGrad} cx="36%" cy="32%" r="68%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="65%" stopColor="#f4f7ff" />
          <stop offset="100%" stopColor="#cfdcf7" />
        </radialGradient>
      </defs>

      {/* Soft contact shadow resting along the whale's forehead */}
      <ellipse
        cx="31.5"
        cy="26.2"
        rx="15.2"
        ry="3.1"
        transform="rotate(-14 31.5 26.2)"
        fill="rgba(18, 32, 74, 0.22)"
      />

      {/* Main sculpted velvet cap body */}
      <path
        d="M17.6 26.2 C18.8 14.2, 26.4 6.2, 35.4 7.4 C40.4 8.1, 43.2 13.4, 44.8 20.6 C36.2 19.6, 25.8 22.1, 17.6 26.2 Z"
        fill={`url(#${coneGrad})`}
      />

      {/* Specular velvet highlight along the upper crown */}
      <path
        d="M21.4 22.8 C23.2 14.4, 28.8 9.2, 34.8 9.4 C31.2 11.2, 26.6 15.8, 24.4 22.2 Z"
        fill="rgba(255, 255, 255, 0.24)"
      />

      {/* Drooping cap tail + plush pom-pom with secondary bounce */}
      <g className="winter-cap-tail">
        <path
          d="M34.2 7.5 C26.2 6.4, 16.8 9.8, 12.6 16.8 C16.6 15.6, 22.2 14.4, 27.4 15.2 Z"
          fill={`url(#${foldGrad})`}
        />
        <path
          d="M33.8 7.5 C25.4 6.6, 17.2 10.2, 12.8 16.6 C15.8 16.4, 19.8 15.2, 24.4 14.8"
          fill="none"
          stroke="#c92534"
          strokeWidth="0.6"
          strokeOpacity="0.45"
        />
        <circle cx="11.6" cy="17.8" r="4.8" fill="rgba(18, 32, 74, 0.14)" />
        <circle cx="11.3" cy="17.1" r="4.6" fill={`url(#${pomGrad})`} />
      </g>

      {/* Cloud-pillowy shearling trim hugging the brow */}
      <path
        d="M15.8 25.6
           C15.2 23.7, 17.4 22.1, 19.8 22.2
           C21.6 20.6, 25.1 20.1, 27.6 20.8
           C30.2 19.2, 34.2 18.8, 36.9 19.6
           C39.6 18.5, 43.4 18.6, 45.6 19.9
           C47.5 21.0, 47.4 23.6, 45.2 24.3
           C36.6 23.0, 26.2 25.2, 18.8 28.2
           C16.9 28.9, 16.1 27.1, 15.8 25.6 Z"
        fill={`url(#${brimGrad})`}
      />
      <path
        d="M17.4 24.2 C25.4 20.8, 35.8 19.2, 44.6 20.4"
        fill="none"
        stroke="#ffffff"
        strokeWidth="0.9"
        strokeLinecap="round"
        strokeOpacity="0.92"
      />
    </svg>
  )
}

const SPOUT_PARTICLES = [
  { x: '-18px', y: '-28px', rot: '-38deg', scale: '0.95', delay: '0ms', kind: 'crystal' },
  { x: '-5px', y: '-36px', rot: '24deg', scale: '1.08', delay: '45ms', kind: 'star' },
  { x: '11px', y: '-33px', rot: '42deg', scale: '0.9', delay: '90ms', kind: 'crystal' },
  { x: '22px', y: '-23px', rot: '-25deg', scale: '0.78', delay: '65ms', kind: 'star' },
  { x: '2px', y: '-22px', rot: '15deg', scale: '0.7', delay: '120ms', kind: 'dot' },
] as const

/**
 * Crystalline snowflake & champagne-starlight fountain spouted when the user
 * hovers or clicks the whale mascot.
 */
export function WinterSnowSpout({ burstKey }: { burstKey: number }): React.JSX.Element | null {
  if (burstKey === 0) return null
  return (
    <span className="winter-spout" key={burstKey} aria-hidden="true">
      {SPOUT_PARTICLES.map((particle, index) => (
        <span
          key={index}
          className={`winter-spout-particle is-${particle.kind}`}
          style={{
            '--spout-x': particle.x,
            '--spout-y': particle.y,
            '--spout-rot': particle.rot,
            '--spout-scale': particle.scale,
            '--spout-delay': particle.delay,
          } as React.CSSProperties}
        >
          {particle.kind === 'crystal' ? (
            <svg viewBox="0 0 16 16">
              <path
                d="M8 1.5v13M2.4 4.75l11.2 6.5M13.6 4.75l-11.2 6.5M8 3.6L6.5 2.3M8 3.6l1.5-1.3M8 12.4l-1.5 1.3M8 12.4l1.5 1.3"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
              />
            </svg>
          ) : particle.kind === 'star' ? (
            <svg viewBox="0 0 16 16">
              <path
                d="M8 1.5 C8.5 5.6, 10.4 7.5, 14.5 8 C10.4 8.5, 8.5 10.4, 8 14.5 C7.5 10.4, 5.6 8.5, 1.5 8 C5.6 7.5, 7.5 5.6, 8 1.5 Z"
                fill="currentColor"
              />
            </svg>
          ) : (
            <i />
          )}
        </span>
      ))}
    </span>
  )
}

const STAGE_SNOWFLAKES = [
  { left: '14%', size: '3.5px', dur: '7.4s', delay: '-1.2s', drift: '9px', blur: '0px', opacity: 0.72 },
  { left: '26%', size: '5px', dur: '9.2s', delay: '-4.8s', drift: '-11px', blur: '0.8px', opacity: 0.46 },
  { left: '39%', size: '2.8px', dur: '6.8s', delay: '-2.7s', drift: '7px', blur: '0px', opacity: 0.65 },
  { left: '53%', size: '4.2px', dur: '8.5s', delay: '-6.1s', drift: '-8px', blur: '0.4px', opacity: 0.58 },
  { left: '67%', size: '3px', dur: '7.1s', delay: '-3.4s', drift: '10px', blur: '0px', opacity: 0.7 },
  { left: '79%', size: '5.2px', dur: '9.8s', delay: '-0.9s', drift: '-9px', blur: '1px', opacity: 0.42 },
  { left: '87%', size: '2.6px', dur: '6.5s', delay: '-5.0s', drift: '6px', blur: '0px', opacity: 0.6 },
] as const

/**
 * Serene atmospheric backdrop for the empty state: soft borealis veil, radial-
 * masked bokeh snowfall, minimalist Nordic horizon, and a poetic winter line.
 * Unmounts automatically as soon as the conversation starts.
 */
export function WinterEmptyStage({
  greeting,
  children,
}: {
  greeting: string
  children: React.ReactNode
}): React.JSX.Element {
  const uid = useId().replace(/:/g, '')
  const hillBack = `winter-hill-back-${uid}`
  const hillFront = `winter-hill-front-${uid}`
  const pineGrad = `winter-pine-${uid}`

  return (
    <div className="winter-stage">
      <div className="winter-aurora" aria-hidden="true" />
      <div className="winter-snowfall" aria-hidden="true">
        {STAGE_SNOWFLAKES.map((flake, index) => (
          <span
            key={index}
            className="winter-flake"
            style={{
              left: flake.left,
              width: flake.size,
              height: flake.size,
              opacity: flake.opacity,
              filter: flake.blur === '0px' ? undefined : `blur(${flake.blur})`,
              animationDuration: flake.dur,
              animationDelay: flake.delay,
              '--flake-drift': flake.drift,
            } as React.CSSProperties}
          />
        ))}
      </div>

      <div className="winter-mascot-slot">
        {children}
      </div>

      <svg className="winter-horizon" viewBox="0 0 196 32" aria-hidden="true">
        <defs>
          <linearGradient id={hillBack} x1="98" y1="6" x2="98" y2="31" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="var(--winter-hill-back-top)" />
            <stop offset="100%" stopColor="var(--winter-hill-back-bottom)" />
          </linearGradient>
          <linearGradient id={hillFront} x1="98" y1="12" x2="98" y2="31" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="var(--winter-hill-front-top)" />
            <stop offset="100%" stopColor="var(--winter-hill-front-bottom)" />
          </linearGradient>
          <linearGradient id={pineGrad} x1="0" y1="5" x2="0" y2="24" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="var(--winter-pine-top)" />
            <stop offset="100%" stopColor="var(--winter-pine-bottom)" />
          </linearGradient>
        </defs>

        {/* Distant soft snow ridge */}
        <path
          d="M6 28 C42 12, 82 11, 118 19.5 C144 25.5, 166 16.5, 190 28 Z"
          fill={`url(#${hillBack})`}
        />

        {/* Layered evergreen silhouettes with curved boughs */}
        <g fill={`url(#${pineGrad})`}>
          <path
            d="M49 8.2 C47.5 11.4, 45.2 13.8, 43.8 14.8 H46.2 C44.6 17.4, 42.4 19.5, 41.2 20.4 H44.4 C43.2 22.3, 41.8 23.6, 40.8 24.4 H57.2 C56.2 23.6, 54.8 22.3, 53.6 20.4 H56.8 C55.6 19.5, 53.4 17.4, 51.8 14.8 H54.2 C52.8 13.8, 50.5 11.4, 49 8.2 Z"
            opacity="0.82"
          />
          <path
            d="M61.5 12.6 C60.3 15.1, 58.6 16.9, 57.5 17.7 H59.4 C58.2 19.6, 56.6 21.1, 55.6 21.8 H67.4 C66.4 21.1, 64.8 19.6, 63.6 17.7 H65.5 C64.4 16.9, 62.7 15.1, 61.5 12.6 Z"
            opacity="0.56"
          />
          <path
            d="M146 10.4 C144.7 13.2, 142.8 15.2, 141.6 16.1 H143.6 C142.2 18.4, 140.4 20.1, 139.3 20.9 H152.7 C151.6 20.1, 149.8 18.4, 148.4 16.1 H150.4 C149.2 15.2, 147.3 13.2, 146 10.4 Z"
            opacity="0.72"
          />
        </g>

        {/* Delicate snow caps resting on evergreen crowns */}
        <g stroke="var(--winter-snow-highlight)" strokeWidth="1.05" strokeLinecap="round" fill="none" opacity="0.9">
          <path d="M49 8.4 C47.9 10.8, 46.2 12.6, 44.8 13.8" />
          <path d="M146 10.6 C145 12.6, 143.6 14.1, 142.4 15.1" />
        </g>

        {/* Foreground sculpted snowdrift */}
        <path
          d="M2 29 C36 18.5, 74 23, 106 18 C136 13.2, 166 19, 194 29 Z"
          fill={`url(#${hillFront})`}
        />
        <path
          d="M14 26.8 C44 19.2, 76 22.8, 106 18.1 C134 13.8, 162 18.6, 184 26.8"
          fill="none"
          stroke="var(--winter-ridge-outline)"
          strokeWidth="0.75"
          strokeLinecap="round"
        />
        <path
          d="M16 27.6 C45 20.1, 76 23.6, 106 18.9 C134 14.6, 161 19.4, 182 27.6"
          fill="none"
          stroke="var(--winter-snow-highlight)"
          strokeWidth="0.95"
          strokeLinecap="round"
        />

        {/* Warm champagne starlight glints */}
        <path
          d="M124 5.2 C124.32 7.3, 125.5 8.48, 127.6 8.8 C125.5 9.12, 124.32 10.3, 124 12.4 C123.68 10.3, 122.5 9.12, 120.4 8.8 C122.5 8.48, 123.68 7.3, 124 5.2 Z"
          fill="var(--winter-star)"
        />
        <circle cx="76" cy="9.5" r="1.05" fill="var(--winter-star)" opacity="0.55" />
      </svg>

      <p className="winter-greeting">
        <span className="winter-greeting-glyph" aria-hidden="true">❄</span>
        <span>{greeting}</span>
      </p>
    </div>
  )
}

/**
 * Sculpted snow ridge perched along the top rim of `.composer-box` plus
 * radial-masked crystalline window frost in the corners (inspired by
 * Antigravity's winter input chrome).
 */
export function ComposerSnowRidge(): React.JSX.Element {
  const uid = useId().replace(/:/g, '')
  const crestGrad = `snow-crest-${uid}`
  const baseGrad = `snow-base-${uid}`

  return (
    <svg
      className="composer-snow-ridge"
      viewBox="0 0 360 15"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={crestGrad} x1="0" y1="2" x2="0" y2="13" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--winter-ridge-top)" />
          <stop offset="100%" stopColor="var(--winter-ridge-bottom)" />
        </linearGradient>
        <linearGradient id={baseGrad} x1="0" y1="6" x2="0" y2="14.5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--winter-ridge-shadow)" />
          <stop offset="100%" stopColor="var(--winter-ridge-shadow-end)" />
        </linearGradient>
      </defs>

      {/* Soft ice-blue subsurface volume tapering organically to zero at both shoulders */}
      <path
        d="M0 12.8
           C16 7.4, 44 6.2, 76 8.8
           C108 11.4, 142 4.6, 182 6.0
           C220 7.4, 248 10.8, 282 6.8
           C312 3.4, 342 6.8, 360 12.8
           C330 13.6, 294 12.4, 256 13.3
           C210 14.2, 152 12.3, 102 13.4
           C56 14.2, 22 13.5, 0 12.8 Z"
        fill={`url(#${baseGrad})`}
      />

      {/* Sculpted powder crest */}
      <path
        d="M0 12.5
           C16 6.8, 45 5.4, 77 8.0
           C109 10.5, 143 3.7, 183 5.1
           C221 6.5, 249 9.8, 283 5.9
           C313 2.5, 342 6.1, 360 12.5
           C332 12.9, 296 11.4, 258 12.3
           C212 13.4, 154 11.2, 104 12.4
           C58 13.4, 24 12.9, 0 12.5 Z"
        fill={`url(#${crestGrad})`}
      />

      {/* Glacial sky-blue top contour so snow pillows read crisply on light backgrounds */}
      <path
        d="M1 12.3
           C17 6.8, 45 5.4, 77 8.0
           C109 10.5, 143 3.7, 183 5.1
           C221 6.5, 249 9.8, 283 5.9
           C313 2.5, 342 6.1, 359 12.3"
        fill="none"
        stroke="var(--winter-ridge-outline)"
        strokeWidth="0.9"
        strokeLinecap="round"
      />

      {/* Inner pure-white specular sheen */}
      <path
        d="M6 11.8
           C21 7.4, 47 6.3, 77 8.7
           C109 11.1, 143 4.6, 183 5.9
           C221 7.2, 249 10.4, 283 6.7
           C311 3.6, 338 6.6, 354 11.8"
        fill="none"
        stroke="var(--winter-ridge-specular)"
        strokeWidth="0.85"
        strokeLinecap="round"
      />
    </svg>
  )
}

/**
 * Delicate crystalline window rime tucked inside the right and top-left edges
 * of `.composer-box`. Built from curved feathery fern plumes, etched specular
 * highlights, and a soft radial condensation veil.
 */
export function ComposerCornerFrost(): React.JSX.Element {
  const uid = useId().replace(/:/g, '')
  const rightGlow = `frost-glow-r-${uid}`
  const rightMaskGrad = `frost-mask-grad-r-${uid}`
  const rightMask = `frost-mask-r-${uid}`
  const leftGlow = `frost-glow-l-${uid}`
  const leftMaskGrad = `frost-mask-grad-l-${uid}`
  const leftMask = `frost-mask-l-${uid}`

  return (
    <div className="composer-frost-layer" aria-hidden="true">
      {/* Right-edge feathery window rime */}
      <svg className="composer-frost-right" viewBox="0 0 128 104" preserveAspectRatio="xMaxYMid slice">
        <defs>
          <radialGradient id={rightGlow} cx="100%" cy="28%" r="76%">
            <stop offset="0%" stopColor="var(--winter-frost-wash)" />
            <stop offset="52%" stopColor="var(--winter-frost-wash-mid)" />
            <stop offset="100%" stopColor="transparent" />
          </radialGradient>
          <radialGradient id={rightMaskGrad} cx="102%" cy="42%" r="84%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="38%" stopColor="#c4c4c4" />
            <stop offset="72%" stopColor="#454545" />
            <stop offset="100%" stopColor="#000000" />
          </radialGradient>
          <mask id={rightMask}>
            <rect x="0" y="0" width="128" height="104" fill={`url(#${rightMaskGrad})`} />
          </mask>
        </defs>

        <rect x="0" y="0" width="128" height="104" fill={`url(#${rightGlow})`} />

        <g mask={`url(#${rightMask})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* Etched ice-fern plumes — curved botanical arcs rather than straight sticks */}
          <g stroke="var(--winter-frost-stroke)">
            <path d="M129 2 C113 5, 96 13, 81 26" strokeWidth="0.8" />
            <path d="M116 6 C110 4, 104 2, 99 1 M114 7 C111 12, 108 16, 105 20" strokeWidth="0.58" />
            <path d="M103 12 C96 10, 90 9, 85 9 M101 13 C98 18, 95 23, 93 27" strokeWidth="0.54" />
            <path d="M91 19 C85 18, 80 18, 76 19" strokeWidth="0.48" />

            <path d="M129 18 C115 24, 102 34, 92 48" strokeWidth="0.72" />
            <path d="M118 24 C112 23, 106 23, 101 24 M116 26 C114 31, 112 36, 110 40" strokeWidth="0.52" />
            <path d="M106 33 C100 33, 95 34, 91 35 M104 35 C103 40, 101 44, 100 48" strokeWidth="0.48" />

            <path d="M129 94 C115 88, 103 79, 94 67" strokeWidth="0.72" />
            <path d="M118 88 C112 90, 106 91, 101 91 M116 86 C114 81, 112 76, 110 72" strokeWidth="0.52" />
            <path d="M106 79 C100 80, 95 80, 91 79" strokeWidth="0.46" />
          </g>

          {/* Subtle white specular frost rim offset slightly for glass etching depth */}
          <g stroke="var(--winter-frost-specular)" opacity="0.75">
            <path d="M129 1.3 C113 4.3, 96 12.3, 81 25.3" strokeWidth="0.55" />
            <path d="M129 17.3 C115 23.3, 102 33.3, 92 47.3" strokeWidth="0.5" />
          </g>

          {/* Tiny micro-crystal dust & 4-point ice glints */}
          <g fill="var(--winter-frost-stroke)">
            <circle cx="119" cy="54" r="1.1" opacity="0.65" />
            <circle cx="111" cy="61" r="0.85" opacity="0.48" />
            <circle cx="121" cy="43" r="0.9" opacity="0.55" />
            <circle cx="96" cy="14" r="0.8" opacity="0.45" />
            <path
              d="M114 48 C114.2 49.6, 115.1 50.5, 116.7 50.7 C115.1 50.9, 114.2 51.8, 114 53.4 C113.8 51.8, 112.9 50.9, 111.3 50.7 C112.9 50.5, 113.8 49.6, 114 48 Z"
              opacity="0.62"
            />
          </g>
        </g>
      </svg>

      {/* Whisper-soft frost kiss on the top-left shoulder */}
      <svg className="composer-frost-left" viewBox="0 0 72 52">
        <defs>
          <radialGradient id={leftGlow} cx="0%" cy="0%" r="78%">
            <stop offset="0%" stopColor="var(--winter-frost-wash)" />
            <stop offset="100%" stopColor="transparent" />
          </radialGradient>
          <radialGradient id={leftMaskGrad} cx="0%" cy="0%" r="82%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="48%" stopColor="#7a7a7a" />
            <stop offset="100%" stopColor="#000000" />
          </radialGradient>
          <mask id={leftMask}>
            <rect x="0" y="0" width="72" height="52" fill={`url(#${leftMaskGrad})`} />
          </mask>
        </defs>
        <rect x="0" y="0" width="72" height="52" fill={`url(#${leftGlow})`} />
        <g
          mask={`url(#${leftMask})`}
          fill="none"
          stroke="var(--winter-frost-stroke)"
          strokeLinecap="round"
        >
          <path d="M-1 2 C12 5, 24 11, 34 20" strokeWidth="0.72" />
          <path d="M10 6 C15 4, 20 3, 24 3 M12 7 C14 11, 16 15, 18 18" strokeWidth="0.5" />
          <path d="M21 12 C26 11, 30 11, 33 12" strokeWidth="0.45" />
        </g>
      </svg>
    </div>
  )
}

/**
 * Settings card for switching the seasonal theme (`Auto` / `On` / `Off`),
 * styled as a sibling to `TextSizePanel`.
 */
export function SeasonalThemePanel({
  preference,
  copy,
  onChange,
}: {
  preference: SeasonalThemePreference
  copy: SeasonalCopy
  onChange: (next: SeasonalThemePreference) => void
}): React.JSX.Element {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([])
  const options: Array<{ value: SeasonalThemePreference; label: string }> = [
    { value: 'auto', label: copy.auto },
    { value: 'on', label: copy.on },
    { value: 'off', label: copy.off },
  ]

  function handleKeyDown(index: number, event: React.KeyboardEvent<HTMLButtonElement>): void {
    let nextIndex: number | null = null
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        nextIndex = (index + 1) % options.length
        break
      case 'ArrowLeft':
      case 'ArrowUp':
        nextIndex = (index - 1 + options.length) % options.length
        break
      case 'Home':
        nextIndex = 0
        break
      case 'End':
        nextIndex = options.length - 1
        break
    }
    if (nextIndex === null) return
    event.preventDefault()
    const target = options[nextIndex]
    if (target === undefined) return
    onChange(target.value)
    buttonRefs.current[nextIndex]?.focus()
  }

  return (
    <section className="seasonal-theme-panel" aria-label={copy.title}>
      <span className="seasonal-theme-label">
        <span className="seasonal-theme-badge" aria-hidden="true">❄</span>
        <strong>{copy.title}</strong>
      </span>
      <div className="seasonal-theme-segmented" role="radiogroup" aria-label={copy.title}>
        {options.map((option, index) => {
          const checked = preference === option.value
          return (
            <button
              key={option.value}
              ref={(el) => { buttonRefs.current[index] = el }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              className={checked ? 'is-active' : undefined}
              onClick={() => onChange(option.value)}
              onKeyDown={(event) => handleKeyDown(index, event)}
            >
              {option.label}
            </button>
          )
        })}
      </div>
    </section>
  )
}
