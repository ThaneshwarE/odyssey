// Purely decorative, self-contained drawings for the two demo restaurants.
export function Storefront({ sushi }: { sushi: boolean }) {
  const accent = sushi ? '#cc4840' : '#ed542d'
  return <svg className="storefront" aria-hidden="true" viewBox="0 0 410 190" fill="none">
    <circle cx="263" cy="152" r="140" fill={sushi ? '#ffdbbc' : '#ffdfa5'}/>
    <g fill="#fffaf1">
      <path d="M47 67q2-10 14-9c4-21 35-23 40-2q12-2 17 11zM312 49q4-9 16-9c5-19 35-17 36 1q15-2 18 8z"/>
    </g>
    <g stroke="#edb572" strokeWidth="1.6">
      <path d="M43 126H8m17-6h32m-1 61v-78h26v78m-1-5V80h32v96m0-65h28m-72-2v12m21-33v10m13-10v10m-13 6v9m13-9v9m-23-33 16-10 18 10m237 98V70h37v108m-27-98v10m15-10v10m-15 9v10m15-10v10m12-4h28"/>
    </g>
    <g stroke="#392c21" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <path d="M128 34q7-1 10 5 1-8 9-9m-39 11q4 0 6 3 2-5 7-5" strokeWidth="1.7"/>
      <path fill="#ffd48b" d="M148 43h180v141H148z"/>
      <path fill="#fff4d6" d="M155 45h167v104H155z"/>
      <rect x="143" y="37" width="190" height="8" rx="3" fill={accent}/>
      <rect x="190" y="18" width="96" height="40" rx="18" fill="#fff6db"/>
      <rect x="195" y="23" width="86" height="30" rx="14" stroke={accent} strokeWidth="1.4"/>
      <text x="238" y="44" fill={accent} stroke="none" fontFamily="Georgia,serif" fontWeight="bold" fontSize="18" textAnchor="middle" letterSpacing="1.3">{sushi ? 'SUSHI' : 'PIZZA'}</text>
      <path fill="#795542" d="M158 92h51v92h-51zM223 93h91v54h-91z"/>
      <path fill="#ffe3a5" d="M164 96h39v61h-39zM229 96h36v45h-36zm42 0h37v45h-37z"/>
      <path stroke="#fff6cd" strokeWidth="4" d="m170 129 18-20m-12 24 10-11m51 2 13-15m26 19 18-19m-12 23 10-11"/>
      <path d="M164 163h39v15h-39zm32-30v10M216 146h104v6H216z" fill="#ffebbe"/>
      <path d="M144 61h188l15 25H129z" fill="#fff7da"/>
      {Array.from({ length: 13 }, (_, i) => <g key={i}>
        <path fill={i % 2 ? '#fff7da' : accent} stroke="none"
          d={'M' + (144 + i*188/13) + ' 62h14.6L' + (129 + (i+1)*218/13) + ' 86H' + (129 + i*218/13) + 'Z'}/>
        <path d={'M' + (129 + i*218/13) + ' 86v5a8.39 8.39 0 0 0 16.78 0v-5z'} fill={i % 2 ? '#fff7da' : accent} strokeWidth="1.6"/>
      </g>)}
      <path d="M129 86l15-25h188l15 25zM136 184h204M25 185h367"/>
      {sushi && <g fill={accent}><rect x="298" y="98" width="19" height="31" rx="9"/><path d="M300 104h15m-15 19h15m-8-25v30"/></g>}
      <g transform="translate(272 136) rotate(6)">
        <path fill="#bb734d" d="M1 0h37v44h-5v-4H6v8H1z"/>
        <path fill="#41443a" d="M6 5h27v30H6z"/>
        <path stroke="#ffefcd" strokeWidth="1.5" d="M12 13h14m-15 6h8m6 0h2m-16 5h10m4 0h2"/>
      </g>
      {[133,352].map(x => <g key={x} transform={'translate(' + x + ' 184)'}>
        <path fill="#91ac65" d="M-5-29c-31-20-17-35-6-23-13-44 17-52 15-10 20-29 29 0 5 19 24-14 19 13-2 15z"/>
        <path d="M0-29v-40m0 32-12-11m12 4 12-16"/>
        <path fill="#eb8357" d="M-16-27h32L11 0h-22z"/>
        <rect x="-18" y="-31" width="36" height="7" rx="2" fill="#ffab6d"/>
      </g>)}
      <g transform="translate(32 117)">
        {[21,87].map(x => <g key={x}><circle cx={x} cy="55" r="13" fill="#44372b"/><circle cx={x} cy="55" r="7" fill="#fff1cd"/></g>)}
        <path fill={accent} d="M5 50Q6 33 26 30h18l3 16h15q15-14 4-35h7l14 30-8 5-8 9H42L31 50z"/>
        <path d="M70 49q8-22 31-7l3 7zM7 49q6-17 28-6l5 7z" fill={accent}/>
        <path fill="#503f33" d="M24 23h23q6 0 6 7H21z"/>
        <path d="M56 10h16m-3-2-5-11"/>
        <circle cx="63" cy="-4" r="4" fill="#fff3da"/>
        <path fill={accent} d="M66 12q-1-9 12-9v12z"/>
        <path fill="#fff0cd" d="M2 9h23v19H2zM1 9h25v5H1z"/>
      </g>
    </g>
  </svg>
}

export function Chef() {
  return <svg className="chef" aria-hidden="true" viewBox="0 0 146 112" fill="none">
    <circle cx="73" cy="60" r="49" fill="#ffefd9"/>
    <g stroke="#372a25" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round">
      <path fill="#fffdf5" d="M47 96q4-16 24-16t26 16q-23 15-50 0Z"/>
      <path fill="#f4582c" d="M55 85q16-7 33 0l-6 8-9-3-10 11-5-4 6-7z"/>
      <rect x="35" y="56" width="74" height="19" rx="7" fill="#f4582c"/>
      <rect x="41" y="38" width="62" height="48" rx="20" fill="#fffdf6"/>
      <rect x="48" y="53" width="48" height="26" rx="13" fill="#372a25"/>
      <path d="M61 66v-4m22 4v-4m-15 7q4 5 8 0" stroke="#fff8e6" strokeWidth="3.5"/>
      <path d="M55 71h4m26 0h4" stroke="#ff8a64"/>
      <g transform="rotate(-8 70 34)">
        <path fill="#fffdf6" d="M51 45V34C32 35 35 7 54 13 60-2 83 0 86 14c19-5 22 22 3 21v10z"/>
        <path d="M62 35q0-4-2-7m17 7q0-5 2-7m-27 11h36"/>
      </g>
      <path fill="#fffdf6" d="M95 94q-4-5 0-10l7-9q2-2 4 1l1 4 6-9q4-3 5 1l-2 5q8 1 4 9l-9 10q-9 5-16-2Z"/>
      <path d="m116 77-3 5m6 0-3 4m-12-3 4 4"/>
      <path stroke="#ed542d" d="m118 55 5-5m0 12 7-1M25 66l-5 3m5-10-7-2"/>
      <path d="m24 21 3 8 8 3-8 3-3 8-3-8-8-3 8-3zm96 2 2 6 6 2-6 2-2 6-2-6-6-2 6-2z" fill="#ffc151" strokeWidth="1.7"/>
    </g>
  </svg>
}
