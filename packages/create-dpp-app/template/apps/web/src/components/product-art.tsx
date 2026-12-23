// Original illustrations for the example and profile chooser. These describe
// product categories. A passport only shows facts supplied for that item.
import { useId } from 'react'

export function ProductArt({ kind }: { kind: 'satchel' | 'general' | 'battery' | 'textile' }) {
  const id = useId()
  const face = `url(#${id}-face)`
  const side = `url(#${id}-side)`
  const hatch = `url(#${id}-hatch)`
  return (
    <svg viewBox="0 0 192 148" aria-hidden className="product-art" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" fill="none">
      <defs>
        <linearGradient id={id + '-face'} x2="0.25" y2="1">
          <stop stopColor="var(--card)" />
          <stop offset="1" stopColor="var(--illustration-light)" />
        </linearGradient>
        <linearGradient id={id + '-side'} x1="0" y1="0" x2="1" y2=".4">
          <stop stopColor="var(--illustration-light)" />
          <stop offset="1" stopColor="var(--illustration-shade)" />
        </linearGradient>
        <pattern id={id + '-hatch'} patternUnits="userSpaceOnUse" width="3" height="3">
          <path strokeWidth=".7" d="M0 3 3 0" />
        </pattern>
      </defs>
      <ellipse cx="96" cy="127" rx="79" ry="7" fill="currentColor" opacity=".09" stroke="none" />
      {kind === 'satchel' && (
        <g transform="translate(4 0) rotate(-5 92 82)">
          <path fill={side} d="M24 45 45 33h104c5 0 7 4 7 9l8 74-22 11H28c-5 0-8-3-8-7Z" />
          <path fill={hatch} d="m143 50 12-12 9 78-22 11Z" />
          <path d="m154 47-4 13 7 56-11 7m-2-5 6-4-5-47" />
          <path fill={side} d="M65 42V28c0-9 7-16 17-16h17c9 0 16 7 16 16v13h-8V28c0-5-4-9-9-9H82a9 9 0 0 0-9 9v14Z" />
          <path strokeWidth="1" d="M69 40V27a12 12 0 0 1 12-12h18c7 0 13 5 13 12v13" />
          <path d="M59 40V29h7m49 0h6v9" />
          <path fill={face} d="M24 49q0-7 7-7h104q7 0 7 8l2 70q0 7-7 7H27q-7 0-7-7Z" />
          <path fill={side} d="M38 84h41v32H37q-3 0-3-4V86Zm47 0h43l2 28q0 4-4 4H85Z" />
          <path fill={face} d="M23 49q0-8 9-8h104q9 0 9 9v24q0 6-9 8l-41 9H70l-39-9q-9-2-9-9Z" />
          <path strokeDasharray="2 2" strokeWidth="1" d="m27 52-1 20q0 5 6 6l39 9h23l41-9q6-1 6-6V51M26 91l-1 27q0 4 4 4h107q3 0 3-3l-1-28" />
          {[43,110].map(x => <g key={x} transform={`translate(${x} 0)`}>
            <path fill={side} d="M0 41h12v58l-6 7-6-7Z" />
            <rect x="-2" y="72" width="16" height="14" rx="3" fill={face} strokeWidth="2" />
            <path d="M0 76h12M6 74v8M0 91h12" />
            <path d="M6 55v10" strokeDasharray="1 4" />
          </g>)}
          <rect x="72" y="56" width="21" height="9" rx="2" fill={side} />
          <path strokeWidth=".9" d="M77 60.5h11M27 98l-1 19m110-19 1 19" />
        </g>
      )}
      {kind === 'general' && (
        <g>
          <path fill={side} d="M32 46 98 15l62 29v59l-65 32-63-30Z" />
          <path fill={face} d="m32 46 63 30v59l-63-30Z" />
          <path fill={face} d="m32 46 66-31 62 29-65 32Z" />
          <path fill={side} d="m55 35 65 30v20l14-7V57L71 28Z" />
          <path fill={hatch} d="m55 35 65 30v20l14-7V57L71 28Z" />
          <path d="m65 62 66-31M44 89l18 9m-14-7V78m10 18V83m-14-1 4-4 4 8m2 1 4-4 4 8" />
          <path strokeWidth="1" d="m100 124 55-27M38 100l51 24" strokeDasharray="3 3" />
          <path fill={face} d="m104 98 26-13v14l-26 13Z" />
          <path strokeWidth="4" d="m109 102 15-8" />
        </g>
      )}
      {kind === 'battery' && (
        <g>
          <path fill={side} d="M29 54 79 29l86 26v53l-50 25-86-27Z" />
          <path fill={face} d="m29 54 86 26v53l-86-27Z" />
          <path fill={face} d="m29 54 50-25 86 26-50 25Z" />
          <path fill={side} d="M27 47 79 21l88 27v13l-52 26-88-27Z" />
          <path fill={face} d="m27 47 88 27 52-26-88-27Z" />
          <path d="M115 74v13M38 69v32m5-30v32m5-30v32m47-18v32m5-30v32m5-30v32" strokeWidth="2.2" />
          <path fill="currentColor" d="m78 80-17 12 10 3-4 13 17-14-10-3Z" />
          {[0,1].map(i=><g key={i} transform={`translate(${i*62} ${i*19})`}>
            <path fill={side} d="M46 42v-9h17v9c0 6-17 6-17 0Z" />
            <ellipse fill={face} cx="54.5" cy="33" rx="8.5" ry="4" />
            <path d="m66 44 7 2" strokeWidth="2.2" />
            {!i && <path d="m67 48 5-6" strokeWidth="2.2" />}
          </g>)}
          <path fill={hatch} d="m124 91 32-16v29l-32 16Z" />
        </g>
      )}
      {kind === 'textile' && (
        <g>
          <path fill={side} d="M72 24 78 11h36l6 13 26 12q6 4 8 14l17 65-21 7-20-52 2 61H60l2-61-20 52-21-7 17-65q3-11 8-14Z" />
          <path fill={face} d="m73 23 23 17 23-17 25 12-15 25 3 71H60l3-71-15-25Z" />
          <path fill={face} d="m78 11 18 24-13 11-11-22Zm36 0L96 35l13 11 11-22Z" />
          <path d="m88 14 8 9 8-9m-8 22v95M60 122h72m-2-65H62m-6-9-16 61m96-61 16 61m-16-11 11 14 21-7M55 98l-11 14-21-7" />
          <path d="m69 107 15-17m39 17-15-17M91 45v75m10-75v75" strokeDasharray="2 3" />
          <path strokeWidth="3" d="m68 103 13-15m43 15-13-15" />
          <path fill={hatch} d="M66 65h19v12H66zm41 0h19v12h-19z" />
          <path d="M95 39h4v9h-4Z" fill={face} />
        </g>
      )}
    </svg>
  )
}
